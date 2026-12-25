// The server joins an editor that the user opened, installs the addon into it, and can come back after a restart.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {spawn,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','attach-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p);
fs.writeFileSync(file('user.gd'),`@tool
extends Node
func _process(_delta):
	if not Engine.is_editor_hint(): return
	if FileAccess.file_exists("res://.godot/enable-plugin"):
		DirAccess.remove_absolute(ProjectSettings.globalize_path("res://.godot/enable-plugin"))
		# The editor rescans by itself when its window gets focus.
		var files := EditorInterface.get_resource_filesystem()
		files.scan()
		while files.is_scanning(): await get_tree().process_frame
		await get_tree().create_timer(0.5).timeout
		EditorInterface.set_plugin_enabled("godot_mcp", true)
	if FileAccess.file_exists("res://.godot/end-user"):
		get_tree().quit()
`);
fs.writeFileSync(file('user.tscn'),'[gd_scene format=3]\n[ext_resource type="Script" path="res://user.gd" id="1"]\n[node name="User" type="Node"]\nscript = ExtResource("1")\n');
const free=()=>new Promise(ok=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>ok(port));});});
const env={...process.env};
for(const k of ['GODOT_MCP_PORT','GODOT_MCP_SECRET','GODOT_LIVE_PROOF'])delete env[k];
fs.mkdirSync(file('.godot'),{recursive:true});
const log=fs.openSync(file('.godot/user-editor.log'),'a');
const [lsp,dap]=[await free(),await free()];
const editor=spawn(env.GODOT_PATH,['--editor','--path',root,'--lsp-port',String(lsp),'--dap-port',String(dap),'res://user.tscn'],{stdio:['ignore',log,log],windowsHide:true,env:{...env,GODOT_MCP_LSP_PORT:String(lsp),GODOT_MCP_DAP_PORT:String(dap)}});
async function until(check,what,ms=30000){
  for(const end=Date.now()+ms;Date.now()<end;await sleep(100))if(await check())return;
  throw Error('Timeout: '+what);
}
async function connect(env_={}){
  const client=new Client({name:'attach-test',version:'1'},{capabilities:{}});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...env,...env_},stderr:'ignore'}));
  const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}});return {error:r.isError===true,text:r.content[0].text};};
  return {client,raw,call:async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,500));return JSON.parse(r.text);}};
}
const doctor=(...args)=>spawnSync(process.execPath,['build/index.js','doctor',...args],{encoding:'utf8',env,windowsHide:true});
const remove=()=>spawnSync(process.execPath,['build/index.js','remove',root],{encoding:'utf8',env,windowsHide:true});
const alive=()=>editor.exitCode===null;
// Only the scene in the front tab runs, so signal both.
const flags=['end-user','finish-test'].map(f=>file('.godot/'+f));
const quit=()=>{for(const f of flags)fs.writeFileSync(f,'1');};
let mcp;
try{
  await until(()=>fs.existsSync(file('.godot/editor')),'editor start');
  await sleep(2500);
  mcp=await connect();
  assert.equal(doctor(root).status,1);
  assert((await mcp.raw('open',{projectPath:root,attach:true})).error);
  const before=fs.readFileSync(file('project.godot'),'utf8');
  const installed=await mcp.call('open',{projectPath:root,attach:true,install:true});
  assert(installed.installed&&!installed.connected);
  assert.equal(fs.readFileSync(file('project.godot'),'utf8'),before);
  fs.writeFileSync(file('.godot/enable-plugin'),'1');
  await until(()=>fs.existsSync(file('.godot/mcp-editor.json')),'plugin enabled');
  await until(()=>/MCPRuntime=/.test(fs.readFileSync(file('project.godot'),'utf8')),'project settings saved',15000);
  const report=doctor(root);
  assert.equal(report.status,0,report.stdout);
  assert.match(remove().stderr,/Close the editor/);
  // A stale session is dropped, one for another process is left alone.
  // On Windows the console executable is a wrapper, the editor has its own process id.
  const {pid}=JSON.parse(fs.readFileSync(file('.godot/mcp-editor.json'),'utf8'));
  const keys={port:await free(),secret:'a'.repeat(64),proof:'b'.repeat(64)},session=file('.godot/mcp-session.json');
  fs.writeFileSync(session,JSON.stringify({pid,time:Date.now()/1000-600,...keys}));
  await until(()=>!fs.existsSync(session),'stale session removed',5000);
  fs.writeFileSync(session,JSON.stringify({pid:pid+1,time:Date.now()/1000,...keys}));
  await sleep(1500);
  assert(fs.existsSync(session));
  fs.rmSync(session);
  assert(!fs.readFileSync(file('.godot/user-editor.log'),'utf8').includes('127.0.0.1:'+keys.port));

  // An attempt that the client gives up leaves nothing half open.
  const stop=new AbortController();
  const given=mcp.client.callTool({name:'catalog_call',arguments:{name:'live_open',args:{projectPath:root}}},undefined,{signal:stop.signal}).catch(()=>'cancelled');
  await sleep(100);
  stop.abort();
  assert.equal(await given,'cancelled');
  await sleep(3000);
  const opened=await mcp.call('open',{projectPath:root,scene:'res://lab.tscn'});
  assert.equal(opened.attached,true);
  // The editor of the user stays open, whatever the arguments say.
  const kept=await mcp.raw('close_editor',{discard_unsaved:true});
  assert(kept.error&&/developer opened/.test(kept.text)&&alive(),kept.text);
  assert.equal(opened.pid,pid);
  assert(!fs.existsSync(session));
  await until(async()=>!(await mcp.raw('read_scene',{scene_path:'res://lab.tscn'})).error,'scene tab');
  await mcp.call('add_node',{scene_path:'res://lab.tscn',node_name:'Joined',node_type:'Node3D'});
  await mcp.call('save_scene',{scene_path:'res://lab.tscn'});
  assert(fs.readFileSync(file('lab.tscn'),'utf8').includes('Joined'));
  await mcp.call('gd_diagnostics',{path:'res://lab.gd'});
  await mcp.call('lint_gdscript',{path:'res://lab.gd'});
  await mcp.call('run_scene',{scene:'res://lab.tscn'});
  await mcp.call('gpu_profile',{frames:20,warmup:5});
  await mcp.call('stop_scene');
  await mcp.client.close();
  await sleep(1200);
  assert(alive(),'closing the client must not close the editor');
  assert(fs.readFileSync(file('.godot/user-editor.log'),'utf8').includes('Disconnected from MCP server'));

  // Tests run in the Godot of the open editor, not in the one of the server.
  mcp=await connect({GODOT_PATH:join(root,'other-godot.exe')});
  assert.equal((await mcp.call('open',{projectPath:root})).attached,true);
  fs.mkdirSync(file('addons/gut'),{recursive:true});
  fs.mkdirSync(file('test'));
  fs.writeFileSync(file('addons/gut/gut_cmdln.gd'),'extends SceneTree\nfunc _initialize():\n\tprint("Scripts 1\\nTests 1\\nPassing Tests 1\\n---- All tests passed! ----")\n\tquit()\n');
  const tests=await mcp.call('run_gut_tests',{});
  assert.deepEqual([tests.total,tests.all_passed],[1,true],JSON.stringify(tests));
  fs.rmSync(file('addons/gut'),{recursive:true});
  await mcp.client.close();
  await sleep(1200);
  mcp=await connect();
  assert.equal((await mcp.call('open',{projectPath:root})).attached,true);
  const status=await mcp.call('status',{projectPath:root});
  assert(status.attached&&status.editorRunning&&status.connected&&status.doctor.ok,JSON.stringify(status));
  console.log(fs.readFileSync(file('project.godot'),'utf8').match(/MCPRuntime=.*/)?.[0]);
  quit();
  await until(()=>!alive(),'editor exit');
  assert(!fs.existsSync(file('.godot/mcp-editor.json')));
  // The same project now opens the usual way with the settings the editor wrote.
  await until(async()=>!(await mcp.call('status')).connected,'disconnect');
  for(const f of flags)fs.rmSync(f);
  assert(!(await mcp.call('open',{projectPath:root,scene:'res://user.tscn'})).attached);
  await sleep(1500);
  quit();
  await until(async()=>!(await mcp.call('status')).editorRunning,'managed editor exit');
  const issues=fs.readFileSync(file('.godot/user-editor.log'),'utf8').split(/\r?\n/).filter(l=>/^(SCRIPT )?ERROR/.test(l));
  assert.deepEqual(issues,[]);
  // Godot wrote these settings itself.
  const removed=remove();
  assert.equal(removed.status,0,removed.stderr);
  assert(!/godot_mcp|MCPRuntime/.test(fs.readFileSync(file('project.godot'),'utf8')));
  assert(!fs.existsSync(file('addons')));
  console.log('ATTACH PASS');
}finally{
  quit();
  await mcp?.client.close();
  await until(()=>!alive(),'editor exit',15000).catch(()=>editor.kill());
}
