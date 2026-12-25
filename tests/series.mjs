// A series of screenshots in one picture: exact spacing with free and with frozen time, input, crop, refusals.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','series-'));
fs.cpSync('tests/fixture',root,{recursive:true});
// ADDONS_DIR starts from the addons folder of an earlier version and checks the update.
if(process.env.ADDONS_DIR)fs.cpSync(process.env.ADDONS_DIR,join(root,'addons'),{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p);
fs.writeFileSync(file('project.godot'),fs.readFileSync(file('project.godot'),'utf8').replace('Live Bridge Test','Series Test'));
// The square moves 3 pixels in each physics frame, and jumps down while the key is held.
fs.writeFileSync(file('move.gd'),`extends Node2D
var count := 0
func _physics_process(_delta):
	count += 1
	position = Vector2(20 + (count * 3) % 700, 300 if Input.is_action_pressed("ui_accept") else 100)
func _draw():
	draw_rect(Rect2(0, 0, 30, 30), Color.WHITE)
`);
fs.writeFileSync(file('move.tscn'),`[gd_scene format=3]
[ext_resource type="Script" path="res://move.gd" id="1"]
[node name="Root" type="Node2D"]
[node name="Back" type="ColorRect" parent="."]
offset_right = 800.0
offset_bottom = 450.0
color = Color(0, 0, 0.4, 1)
[node name="Square" type="Node2D" parent="."]
script = ExtResource("1")
`);
const client=new Client({name:'series-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content[0].text,image:r.content[1]};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const refuse=async(name,args,why)=>{const r=await raw(name,args);assert(r.error,'must fail: '+r.text.slice(0,300));assert.match(r.text,why);};
const count=async()=>(await call('query_runtime_node',{node_path:'/root/Root/Square',properties:['count']})).properties.count;
// Finds the square in every cell. Numbers of the frames are above it.
async function squares(s){
  const {result}=await call('game_eval',{code:`var image := Image.load_from_file(ProjectSettings.globalize_path("${s.resource_path}"))
var found := []
for i in ${s.count}:
	var at := Vector2i(i % ${s.columns}, i / ${s.columns}) * Vector2i(${s.cell[0]+4}, ${s.cell[1]+4})
	var hit := Vector2i(-1, -1)
	for y in range(30, ${s.cell[1]}):
		for x in ${s.cell[0]}:
			if hit.x < 0 and image.get_pixel(at.x + x, at.y + y).g > 0.5:
				hit = Vector2i(x, y)
	found.append([hit.x, hit.y])
return found`});
  return typeof result==='string'?JSON.parse(result):result;
}
const moved=(found,scale,pixels)=>{for(let i=1;i<found.length;i++){const step=found[i][0]-found[i-1][0],dx=step/scale+(step<0?700:0);assert(Math.abs(dx-pixels)<=2/scale,JSON.stringify(found));}};
const scene='res://move.tscn';
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  await call('run_scene',{scene,frozen:true});
  await call('step_frames',{frames:5});
  let before=await count();
  const shot=await raw('take_screenshot',{count:6,every:8});
  assert(!shot.error,shot.text);
  assert.equal(shot.image?.mimeType,'image/png');
  let s=JSON.parse(shot.text);
  console.log(shot.text);
  assert.deepEqual([s.count,s.every,s.frozen,s.pictures.map(p=>p.frame)],[6,8,true,[0,8,16,24,32,40]]);
  assert(s.width<=1600&&s.height<=1600&&s.pictures.slice(1).every(p=>p.change>0));
  assert.equal(await count(),before+40);
  await sleep(200);
  assert.equal(await count(),before+40,'time is still frozen');
  moved(await squares(s),s.cell[0]/800,24);

  // Input arrives on its frame.
  const key=pressed=>({type:'key',keycode:4194309,pressed});
  s=await call('take_screenshot',{count:4,every:5,sequence:[{at_frame:5,event:key(true)},{at_frame:10,event:key(false)}]});
  const scale=s.cell[1]/450;
  assert.deepEqual((await squares(s)).map(p=>Math.round(p[1]/scale/100)),[1,1,3,1]);

  // Only a part, not enlarged.
  s=await call('take_screenshot',{count:3,every:1,roi:[0,60,800,120]});
  assert.deepEqual([s.cell,s.columns],[[800,120],1]);
  moved(await squares(s),1,3);
  s=await call('take_screenshot',{count:2,every:1,roi:[0,0,40,40]});
  assert.deepEqual(s.pictures[1].change,0);

  for(const [args,why] of [[{every:3},/need count/],[{count:24,every:100},/at most/],[{count:2,roi:[700,0,200,50]},/roi is outside/],
    [{count:2,every:2,sequence:[{at_frame:2,event:key(true)}]},/at_frame/],[{count:1},/count/]])await refuse('take_screenshot',args,why);
  await refuse('batch_runtime',{operations:[{tool:'take_screenshot',args:{count:2}}]},/inside a batch/);
  await refuse('review_run',{steps:[{tool:'take_screenshot',args:{count:2,sequence:[{at_frame:0,event:key(true)}]}}]},/directly/);
  const plan=await call('review_run',{steps:[{tool:'take_screenshot',args:{count:3,every:2}}]});
  assert.match(JSON.stringify(plan.rows),/"count":3/);

  // A free game stands still only while it is photographed, and runs on afterwards.
  await call('step_frames',{frames:1,freeze:false});
  s=await call('take_screenshot',{count:9,every:4});
  assert.equal(s.frozen,false);
  const found=await squares(s);
  moved(found,s.cell[0]/800,12);
  before=await count();
  await sleep(300);
  assert(await count()>before+5,'the game runs on');
  await call('take_screenshot',{count:2,roi:[0,0,9999,9999]}).then(()=>assert.fail(),()=>{});
  before=await count();
  await sleep(300);
  assert(await count()>before+5,'the game runs on after an error');
  assert(!JSON.parse((await raw('take_screenshot',{return_base64:false})).text).count);
  await call('stop_scene');
  console.log('SERIES PASS');
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
