// The script profiler against functions of known cost: time, calls, the slowest frame, input, refusals.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','script-profile-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p);
fs.writeFileSync(file('project.godot'),fs.readFileSync(file('project.godot'),'utf8').replace('Live Bridge Test','Script Profile Test'));
fs.writeFileSync(file('slow.gd'),`extends Node
var frame := 0
var spent := 0
func _process(_delta):
	frame += 1
	parent()
	for i in 5:
		small()
	if frame % 40 == 0:
		spike()
	if Input.is_action_pressed("ui_accept"):
		pressed()
func parent():
	wait(2000)
func spike():
	wait(12000)
func pressed():
	get_children()
func small():
	return 1
func wait(usec: int):
	var until := Time.get_ticks_usec() + usec
	while Time.get_ticks_usec() < until:
		pass
	spent += usec
`);
fs.writeFileSync(file('slow.tscn'),'[gd_scene format=3]\n[ext_resource type="Script" path="res://slow.gd" id="1"]\n[node name="Slow" type="Node"]\nscript = ExtResource("1")\n');
const client=new Client({name:'script-profile-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content[0].text};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const refuse=async(args,why)=>{const r=await raw('script_profile',args);assert(r.error,'must fail: '+r.text.slice(0,300));assert.match(r.text,why);};
const near=(value,wanted,part)=>assert(Math.abs(value-wanted)<=wanted*part,value+' is not about '+wanted);
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  await refuse({},/live_run_scene/);
  await call('run_scene',{scene:'res://slow.tscn'});
  const r=await call('script_profile',{seconds:3});
  console.log(JSON.stringify(r,null,1).slice(0,2500));
  const row=(name,data=r)=>data.functions.find(f=>f.function===name);
  assert(r.frames>60);
  // 2 ms in each frame and 12 ms in each 40th.
  near(row('wait').self_ms_per_frame,2+12/40,0.15);
  assert.equal(r.functions[0].function,'wait');
  assert(row('wait').share>95);
  near(row('parent').total_ms/r.frames,2,0.1);
  assert(row('parent').self_ms<row('parent').total_ms/20);
  // The measurement may begin in the middle of a frame.
  assert(Math.abs(row('small').calls-5*row('parent').calls)<=5);
  near(row('parent').calls,r.frames,0.05);
  assert.deepEqual([row('spike').file,row('spike').line],['res://slow.gd',16]);
  near(r.worst_frame.script_ms,14,0.25);
  near(r.script_ms.mean,2.3,0.2);
  assert(!r.functions.some(f=>f.file?.startsWith('res://addons/godot_mcp')));
  assert(!row('pressed'));

  const total=await call('script_profile',{seconds:0.6,sort:'total',limit:3});
  // wait and _process differ by microseconds, so their order may change.
  assert.deepEqual([total.functions.length,total.truncated],[3,true]);
  assert(row('_process',total)&&total.functions.every((f,i,all)=>!i||f.total_ms<=all[i-1].total_ms),JSON.stringify(total.functions));
  assert.deepEqual((await call('script_profile',{seconds:0.3,path:'res://none/'})).functions,[]);
  // Input during the measurement, and the engine methods it calls.
  const key=pressed=>({type:'key',keycode:4194309,pressed});
  const input=await call('script_profile',{seconds:1.5,native:true,limit:50,sequence:[{at_frame:5,event:key(true)},{at_frame:25,event:key(false)}]});
  assert.equal(input.events_played,2);
  near(row('pressed',input).calls,20,0.3);
  assert.equal(input.functions.find(f=>f.native&&f.function==='Node.get_children')?.calls,row('pressed',input).calls);
  assert(!r.functions.some(f=>f.native));
  // The measurement ends the input, not the other way round. Keys do not stay down.
  const from=Date.now(),long=await call('script_profile',{seconds:1,sequence:[{at_frame:5,event:key(true)},{at_frame:3000,event:key(false)}]});
  assert(Date.now()-from<8000&&long.input_cut&&row('pressed',long).calls>10,JSON.stringify([Date.now()-from,long.input_cut]));
  assert.equal(row('pressed',await call('script_profile',{seconds:0.5})),undefined);
  // A plan that takes everything back accepts the measurement, but no input.
  assert.equal((await call('review_run',{steps:[{tool:'script_profile',args:{seconds:0.3}}]})).passed,true);
  const plan=await raw('review_run',{steps:[{tool:'script_profile',args:{seconds:0.3,sequence:[{at_frame:1,event:key(true)}]}}]});
  assert(plan.error&&/temporary=false/.test(plan.text),plan.text);
  // The game is not slowed down afterwards: no more profiler data arrives.
  await call('stop_scene');
  await refuse({},/live_run_scene/);
  console.log('SCRIPT PROFILE PASS');
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
