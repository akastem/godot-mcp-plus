// Tests, exports and smoke tests run in a Godot of their own: progress, cancellation and no process left behind.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','jobs-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p),read=p=>fs.readFileSync(file(p),'utf8');
fs.writeFileSync(file('project.godot'),read('project.godot').replace('Live Bridge Test','Jobs Test'));
// Prints like GUT, but slowly.
fs.mkdirSync(file('addons/gut'),{recursive:true});
fs.mkdirSync(file('test'));
fs.writeFileSync(file('addons/gut/gut_cmdln.gd'),`extends SceneTree
func _initialize():
	for i in 40:
		print("* test_%d" % i)
		OS.delay_msec(200)
		if FileAccess.file_exists("res://test/short") and i == 4:
			break
	print("Scripts              1\\nTests                5\\nPassing Tests        5\\n---- All tests passed! ----")
	quit()
`);
// Without a window a game runs faster than real time, this one does not.
fs.writeFileSync(file('slow.gd'),'extends Node\nfunc _physics_process(_delta):\n\tif not FileAccess.file_exists("res://test/short"):\n\t\tOS.delay_msec(20)\n');
fs.writeFileSync(file('slow.tscn'),'[gd_scene format=3]\n[ext_resource type="Script" path="res://slow.gd" id="1"]\n[node name="Slow" type="Node"]\nscript = ExtResource("1")\n');
fs.writeFileSync(file('export_presets.cfg'),'[preset.0]\n\nname="Pack"\nplatform="Windows Desktop"\nrunnable=true\nexport_filter="all_resources"\ninclude_filter=""\nexclude_filter=""\nexport_path=""\n\n[preset.0.options]\n\n');
// A C# build without the .NET SDK: this dotnet is Node, and "build" is its script.
const dotnet=file('.dotnet/dotnet'+(process.platform==='win32'?'.exe':''));
fs.mkdirSync(file('.dotnet'));
fs.mkdirSync(file('build'));
fs.writeFileSync(file('.dotnet/.gdignore'),'');
fs.copyFileSync(process.execPath,dotnet);
fs.writeFileSync(file('build/.gdignore'),'');
fs.writeFileSync(file('build/package.json'),'{"type":"commonjs"}');
fs.writeFileSync(file('build/index.js'),"setTimeout(()=>require('fs').writeFileSync('build/built','1'),6000);");
fs.writeFileSync(file('Jobs.csproj'),'<Project Sdk="Godot.NET.Sdk/4.8.0"></Project>\n');
const client=new Client({name:'jobs-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('build/index.js')],cwd:root,env:{...process.env,DOTNET_ROOT:file('.dotnet')},stderr:'ignore'}));
const raw=async(name,args={},options={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000,...options});return {error:r.isError===true,text:r.content[0].text};};
const call=async(name,args,options)=>{const r=await raw(name,args,options);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const evaluate=async code=>String((await call('game_eval',{code})).result);
const processes=()=>{
  const out=process.platform==='win32'?execFileSync('powershell',['-NoProfile','-Command',"Get-CimInstance Win32_Process -Filter \"Name like 'Godot%'\" | ForEach-Object { $_.CommandLine }"],{encoding:'utf8'}):execFileSync('ps',['-eo','args'],{encoding:'utf8'});
  return out.split(/\r?\n/).filter(l=>l.includes('--headless')&&/jobs[-_ ]|Jobs Test/i.test(l));
};
// Starts a call, cancels it after ms, and measures how long the next command waits.
async function cancel(name,args,ms=700,expected){
  const stop=new AbortController(),seen=[],started=Date.now();
  const running=raw(name,args,{signal:stop.signal,onprogress:p=>seen.push(p)}).then(r=>({r}),e=>({e}));
  await sleep(ms);
  stop.abort();
  const {r,e}=await running;
  assert(e,name+' ended before it was cancelled: '+r?.text.slice(0,300));
  const from=Date.now();
  await call('list_export_presets');
  const waited=Date.now()-from;
  console.log(name,'cancelled after',from-started,'ms, next command after',waited,'ms,',seen.length,'messages, last:',seen.at(-1)?.message);
  assert(waited<2500,name+' blocks for '+waited+' ms');
  grows(seen);
  if(expected)assert.match(seen.at(-1)?.message??'',expected);
  return seen;
}
const grows=seen=>{for(let i=1;i<seen.length;i++)assert(seen[i].progress>seen[i-1].progress,JSON.stringify(seen));for(const p of seen)assert(!p.total||p.progress<=p.total+0.01,JSON.stringify(p));};
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});

  // Tests: progress by name, the process ends, the editor stays free meanwhile.
  await cancel('run_gut_tests',{},2500,/^Test \d+: test_\d+$/);
  await sleep(500);
  assert.deepEqual(processes(),[]);
  let job=await call('run_gut_tests',{async:true});
  await sleep(1500);
  job=await call('get_gut_status',{job_id:job.job_id});
  assert(job.status==='running'&&job.finished>0&&/^test_/.test(job.last_test),JSON.stringify(job));
  assert.equal((await call('cancel_job',{job_id:job.job_id})).status,'cancelled');
  assert.equal((await call('get_gut_status',{job_id:job.job_id})).status,'cancelled');
  await sleep(500);
  assert.deepEqual(processes(),[]);
  fs.writeFileSync(file('test/short'),'');
  const tests=await call('run_gut_tests',{});
  assert.deepEqual([tests.total,tests.passed,tests.failed,tests.all_passed,tests.scripts],[5,5,0,true,1]);

  // An export in one call, and one that is stopped. Nothing of the copied project stays.
  const user=(await call('editor_eval',{code:'return OS.get_user_data_dir()'})).return_value;
  const copies=()=>fs.readdirSync(user).filter(n=>n.startsWith('godot_shadow_ws_'));
  const old=copies();
  const steps=[];
  const done=await call('export_project',{preset_name:'Pack',output_path:'res://build/game.pck',wait:true},{onprogress:p=>steps.push(p)});
  console.log('export',done.status,JSON.stringify(steps.slice(-2)),(done.log??'').slice(-300));
  assert(steps.some(p=>/^Export \d+%, /.test(p.message))&&done.log_file===undefined);
  grows(steps);
  assert(done.status==='done'&&fs.statSync(file('build/game.pck')).size>1000);
  assert.deepEqual(copies(),old);
  const {job_id}=await call('export_project',{preset_name:'Pack',output_path:'res://build/other.pck'});
  assert.equal((await call('cancel_job',{job_id})).status,'cancelled');
  assert.equal((await call('get_export_status',{job_id})).status,'cancelled');
  await cancel('export_project',{preset_name:'Pack',output_path:'res://build/third.pck',wait:true},900);
  await sleep(500);
  assert.deepEqual([processes(),copies()],[[],old]);
  for(const id of ['nothing','export_1'])assert((await raw('cancel_job',{job_id:id})).error);

  // A smoke test plays in a process of its own.
  await call('save_scene');
  fs.rmSync(file('test/short'));
  const smoke=new AbortController(),playing=raw('run_smoke_test',{scene:'res://slow.tscn',max_sec:60,headless:true},{signal:smoke.signal}).then(r=>r.text,()=>'cancelled');
  await sleep(1000);
  const build=raw('run_scene',{scene:'res://slow.tscn',build_csharp:true});
  await sleep(3000);
  assert(processes().length>0);
  const second=await raw('run_smoke_test',{scene:'res://slow.tscn',max_sec:10,headless:true});
  assert(second.error&&/still running/.test(second.text),second.text);
  assert(!fs.existsSync(file('build/built')));
  smoke.abort();
  assert.equal(await playing,'cancelled');
  let left=99;
  for(let i=0;i<20&&left;i++){await sleep(300);left=processes().length;}
  assert.equal(left,0);
  await sleep(1000);
  assert.deepEqual(processes(),[]);
  // Only the smoke test was cancelled, the build beside it goes on.
  const built=await build;
  assert(!built.error&&JSON.parse(built.text).build.success&&fs.existsSync(file('build/built')),built.text.slice(0,600));
  await call('stop_scene');
  fs.writeFileSync(file('test/short'),'');
  const again=await raw('run_smoke_test',{scene:'res://lab.tscn',max_sec:10,headless:true});
  assert(!/already|busy/i.test(again.text),again.text.slice(0,300));
  // A client that closes takes its tests along.
  fs.rmSync(file('test/short'));
  await call('run_gut_tests',{async:true});
  await sleep(1500);
  assert.equal(processes().length>0,true);
  fs.writeFileSync(file('.godot/finish-test'),'quit');
  await client.close();
  await sleep(1500);
  assert.deepEqual(processes(),[]);
  console.log('JOBS PASS');
}finally{
  const {editorRunning}=await call('status').catch(()=>({}));
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
