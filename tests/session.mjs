// Opening and closing: another Godot version, who caused the events of the start, arguments for the game, closing the editor.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {engineVersion,otherVersion,tooOld} from '../build/version.js';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','session-'));
fs.cpSync('tests/fixture',root,{recursive:true});
// ADDONS_DIR starts from the addons folder of an earlier version and checks the update.
if(process.env.ADDONS_DIR)fs.cpSync(process.env.ADDONS_DIR,join(root,'addons'),{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p),read=p=>fs.readFileSync(file(p),'utf8');
fs.writeFileSync(file('project.godot'),read('project.godot').replace('Live Bridge Test','Session Test').replace('PackedStringArray(','PackedStringArray("4.1", '));
fs.writeFileSync(file('new.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>');
// Selects a node like a developer would, without a command.
fs.writeFileSync(file('hand.gd'),`@tool
extends Node
func _process(_delta):
	if Engine.is_editor_hint() and FileAccess.file_exists("res://.godot/hand"):
		DirAccess.remove_absolute(ProjectSettings.globalize_path("res://.godot/hand"))
		EditorInterface.get_selection().clear()
		EditorInterface.get_selection().add_node(self)
`);
fs.writeFileSync(file('hand.tscn'),'[gd_scene format=3]\n[ext_resource type="Script" path="res://hand.gd" id="1"]\n[node name="Hand" type="Node"]\nscript = ExtResource("1")\n');
const client=new Client({name:'session-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:name.startsWith('cli_')?name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content.map(c=>c.text).join('\n')};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const refuse=async(name,args,why)=>{const r=await raw(name,args);assert(r.error,'must fail: '+r.text.slice(0,300));assert.match(r.text,why);};
const editorPid=()=>JSON.parse(read('.godot/mcp-editor.json')).pid;
const runs=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
let closed=false;
try{
  const engine=engineVersion(process.env.GODOT_PATH).match(/^\d+\.\d+/)[0];
  assert.deepEqual(['3.6.1','4.4.1.stable','4.5.stable','4.10.stable',null].map(tooOld),[true,true,false,false,false]);
  assert.deepEqual(otherVersion('config/features=PackedStringArray("Forward Plus", "4.1")\n','4.8.stable'),{project:'4.1',engine:'4.8'});
  for(const text of ['config/features=PackedStringArray("4.8", "C#")','config/features=PackedStringArray("Mobile")',''])assert.equal(otherVersion(text,'4.8.1.stable'),null);

  // Nothing may change without consent, not even by installing the addon.
  const before=read('project.godot'),names=fs.readdirSync(root).sort();
  await refuse('open',{projectPath:root,install:true},/Godot 4\.1.*allow_upgrade/);
  await refuse('cli_launch_editor',{projectPath:root},/Godot 4\.1[\s\S]*allowUpgrade/);
  const doctor=async()=>(await call('status',{projectPath:root})).doctor;
  let report=await doctor();
  assert(!report.ok&&/4\.1/.test(report.checks.find(c=>c.name==='project_version').detail));
  assert.equal(spawnSync(process.execPath,['build/index.js','doctor',root],{windowsHide:true}).status,1);
  assert.equal(read('project.godot'),before);
  assert.deepEqual(fs.readdirSync(root).sort(),names);

  const opened=await call('open',{projectPath:root,scene:'res://hand.tscn',install:true,allow_upgrade:true});
  assert.equal(opened.upgraded_from,'4.1');
  assert.equal(fs.readFileSync(opened.backup,'utf8'),before);
  // The editor itself imports, opens the scene and selects.
  let log;
  for(let i=0;i<60;i++){
    log=await call('get_editor_activity',{});
    assert(!log._editor_activity,JSON.stringify(log._editor_activity));
    if(i>12&&log.events.some(e=>e.type==='scene_opened'))break;
    await sleep(500);
  }
  console.log(log.events.map(e=>e.source+':'+e.type).join(' '));
  assert(log.events.some(e=>e.type==='scene_opened')&&log.events.every(e=>e.source!=='human'),JSON.stringify(log.events));
  assert.equal((await call('get_editor_activity',{source:'startup'})).count,log.events.filter(e=>e.source==='startup').length);
  // Afterwards the developer is heard again.
  await sleep(1000);
  fs.writeFileSync(file('.godot/hand'),'1');
  await sleep(1200);
  log=await call('get_editor_activity',{since_id:log.latest_id});
  assert(log.events.some(e=>e.type==='selection'&&e.source==='human'&&e.detail[0]==='Hand'),JSON.stringify(log));
  assert(log._editor_activity.human_events_since_last_call>0);
  assert.match(read('project.godot'),new RegExp('"'+engine.replace('.','\\.')+'"'));
  report=await doctor();
  assert(!report.checks.some(c=>c.name==='project_version'));

  // The game sees its arguments, in both ways to start it, and only once.
  const seen=async()=>(await call('game_eval',{code:'return Array(OS.get_cmdline_user_args())'})).result;
  for(const attach_debugger of [true,false]){
    await call('run_scene',{scene:'res://lab.tscn',game_args:['--morning','--name=a b'],attach_debugger});
    assert.deepEqual(await seen(),['--morning','--name=a b']);
    await call('stop_scene');
  }
  await call('run_scene',{scene:'res://lab.tscn'});
  assert.deepEqual(await seen(),[]);
  await call('stop_scene');
  // Arguments of the project come after them. Engine options there would get lost.
  await call('editor_eval',{code:'ProjectSettings.set_setting("editor/run/main_run_args", "--verbose -- --own")'});
  await refuse('run_scene',{scene:'res://lab.tscn',game_args:['--porch']},/main_run_args.*--verbose/);
  await call('editor_eval',{code:'ProjectSettings.set_setting("editor/run/main_run_args", "-- --own")'});
  await call('run_scene',{scene:'res://lab.tscn',game_args:['--porch']});
  assert.deepEqual(await seen(),['--porch','--','--own']);

  // Unsaved work is safe, then the game and the editor end.
  const pid=editorPid();
  await call('editor_eval',{code:'EditorInterface.mark_scene_as_unsaved()'});
  await refuse('close_editor',{},/hand\.tscn/);
  assert((await call('status')).runtimeConnected&&runs(pid));
  const end=await call('close_editor',{discard_unsaved:true});
  console.log(JSON.stringify(end));
  assert(end.closed&&!runs(pid));
  const status=await call('status');
  assert(!status.connected&&!status.runtimeConnected&&!status.editorRunning,JSON.stringify(status));
  await refuse('close_editor',{},/live_open/);

  // An editor of an earlier session is still ours. The same server can open it again.
  await call('open',{projectPath:root,scene:'res://hand.tscn'});
  const again=editorPid(),second=new Client({name:'session-test',version:'1'},{capabilities:{}});
  await client.close();
  await second.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
  const other=async(name,args={})=>{const r=await second.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:60000});assert(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text);};
  try{
    await sleep(3000);
    assert((await other('open',{projectPath:root})).attached);
    assert((await other('close_editor')).closed&&!runs(again));
    assert.equal((await other('status')).editorRunning,false);
    closed=true;
  }finally{await second.close();}
  console.log('SESSION PASS');
}finally{
  if(!closed)try{const pid=editorPid();if(runs(pid))process.kill(pid);}catch{}
  await client.close();
}
