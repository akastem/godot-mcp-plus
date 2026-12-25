// Pictures from a list of camera poses, light numbers against known pictures, real render size in a stretched window.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','shots-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p);
fs.writeFileSync(file('project.godot'),fs.readFileSync(file('project.godot'),'utf8').replace('Live Bridge Test','Shots Test').replace('mode="viewport"','mode="canvas_items"\nwindow/stretch/aspect="expand"'));
// Turning the camera shows another plain color: gray ahead, red behind, black to the right.
fs.writeFileSync(file('room.gd'),`extends Node3D
var ticks := 0
var weather := "none"
func _physics_process(_delta):
	ticks += 1
	$Eye.position.x = 0.001 * (ticks % 100)
`);
const wall=(name,at,color)=>`[node name="${name}" type="MeshInstance3D" parent="."]\nposition = Vector3(${at})\nmesh = SubResource("box")\nmaterial_override = SubResource("${color}")\n`;
const paint=(id,color)=>`[sub_resource type="StandardMaterial3D" id="${id}"]\nshading_mode = 0\nalbedo_color = Color(${color})\n`;
fs.writeFileSync(file('room.tscn'),`[gd_scene format=3]
[ext_resource type="Script" path="res://room.gd" id="1"]
[sub_resource type="BoxMesh" id="box"]
size = Vector3(8, 8, 8)
${paint('gray','0.5,0.5,0.5,1')}${paint('red','1,0,0,1')}${paint('black','0,0,0,1')}
[node name="Room" type="Node3D"]
script = ExtResource("1")
[node name="Eye" type="Camera3D" parent="."]
current = true
fov = 40.0
[node name="Other" type="Camera3D" parent="."]
${wall('Front','0,0,-10','gray')}${wall('Back','0,0,10','red')}${wall('Right','10,0,0','black')}`);
const client=new Client({name:'shots-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content[0].text,image:r.content[1]};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const refuse=async(name,args,why)=>{const r=await raw(name,args);assert(r.error,'must fail: '+r.text.slice(0,300));assert.match(r.text,why);};
const near=(a,b,by=0.02)=>assert(Math.abs(a-b)<=by,a+' is not '+b);
const evaluate=async code=>(await call('game_eval',{code})).result;
const eye=()=>evaluate('var c = tree.root.get_camera_3d()\nreturn [str(c.name), c.rotation.y, c.fov, tree.paused]');
const pngSize=p=>{const b=fs.readFileSync(file(p.slice(6)));return [b.readUInt32BE(16),b.readUInt32BE(20)];};
const at=[0,0,0];
const views=[{name:'front',position:at,look_at:[0,0,-5]},{name:'back',position:at,look_at:[0,0,5],fov:30},{position:at,look_at:[5,0,0],code:'tree.current_scene.weather += "+snow"'}];
let opened=false;
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  opened=true;
  await call('run_scene',{scene:'res://room.tscn'});
  const before=await eye();
  const shot=await raw('camera_shots',{views,setup:'tree.current_scene.weather = "storm"',folder:'res://.godot/live-frames/before'});
  assert(!shot.error,shot.text);
  assert.equal(shot.image?.mimeType,'image/png');
  const s=JSON.parse(shot.text);
  console.log(shot.text.slice(0,700));
  assert.deepEqual(s.views.map(v=>v.name),['front','back','3']);
  assert.deepEqual(s.views.map(v=>v.resource_path.split('/').at(-1)),['01-front.png','02-back.png','03.png']);
  assert.deepEqual(s.views.map(v=>v.fov),[40,30,40]);
  assert(s.camera_restored&&!s.frozen&&s.views.every(v=>!v.camera_overridden&&v.draw_calls>0));
  const [gray,red,black]=s.views;
  near(gray.display_luma,0.5);near(gray.range,0);near(gray.deviation,0);near(gray.saturation,0);
  near(red.display_luma,0.2126);near(red.saturation,1);near(red.highlight_pct,100);
  near(black.dark_pct,100);near(black.saturation,0);
  // The game goes on where it was, with the state from the snippets.
  assert.deepEqual(await eye(),before);
  assert.equal(await evaluate('return tree.current_scene.weather'),'storm+snow');
  const ticks=await evaluate('return tree.current_scene.ticks');
  await sleep(300);
  assert(await evaluate('return tree.current_scene.ticks')>ticks+5);

  // Frozen time stays frozen and does not move at all. Another camera, and no pose at all.
  await call('step_frames',{frames:1,freeze:true});
  const still=await evaluate('return tree.current_scene.ticks');
  const frozen=await call('camera_shots',{views:[{},{look_at:[0,0,5],fov:40}],node_path:'Other',return_base64:false});
  assert(frozen.frozen&&frozen.views.length===2);
  near(frozen.views[1].saturation,1);
  assert.equal(await evaluate('return tree.current_scene.ticks'),still);
  assert.equal((await eye())[0],'Eye');
  await call('step_frames',{frames:1,freeze:false});
  // The same view twice is the same picture.
  await call('camera_shots',{views:views.slice(0,2),folder:'res://.godot/live-frames/after'});
  const same=await call('compare_screenshots',{baseline:s.views[1].resource_path,current:'res://.godot/live-frames/after/02-back.png'});
  assert.equal(same.changed_pixels,0);

  // Snippets leave no warnings of their own. Warnings of the game are no errors and make room for them.
  const clean=await call('get_errors');
  assert.deepEqual([clean.error_count,clean.warning_count,clean.errors],[0,0,[]]);
  await evaluate('push_error("real problem")\nfor i in 3:\n\tpush_warning("harmless " + str(i))');
  let list;
  for(let i=0;i<20&&!(list?.warning_count>=3);i++){await sleep(200);list=await call('get_errors');}
  assert.deepEqual([list.error_count,list.warning_count,list.errors.length,list.omitted],[1,3,4,undefined],JSON.stringify(list));
  assert.match(list.summary,/^1 error\(s\), 3 warning/);
  list=await call('get_errors',{max_errors:2});
  assert.deepEqual([list.error_count,list.warning_count,list.omitted],[1,3,2]);
  assert.match(list.errors[0].message,/real problem/);
  assert.match(list.errors[1].message,/harmless 2/);
  list=await call('get_errors',{include_warnings:false});
  assert.deepEqual([list.error_count,list.errors.length,list.warning_count],[1,1,undefined]);

  await refuse('camera_shots',{views:[{code:'this is no code'}]},/compile/);
  await refuse('camera_shots',{views:[{position:at,look_at:at}]},/itself/);
  await refuse('camera_shots',{views:[{look_at:at}],node_path:'Front'},/not found/);
  await refuse('camera_shots',{views:[]},/fewer than 1/);
  await refuse('camera_shots',{views:[{}],folder:'res://../out'},/folder/);
  await refuse('review_run',{steps:[{tool:'camera_shots',args:{views:[{}]}}]},/temporary=false/);
  assert.deepEqual(await eye(),before,'a refusal restores the camera');

  // Half dark, half light, measured from the picture.
  await evaluate(`var layer = CanvasLayer.new()
layer.name = "Halves"
tree.current_scene.add_child(layer)
for i in 2:
	var half = ColorRect.new()
	half.color = Color(0.2, 0.2, 0.2) if i == 0 else Color(0.8, 0.8, 0.8)
	half.position = Vector2(i * 400, 0)
	half.size = Vector2(400, 2000)
	layer.add_child(half)`);
  await sleep(200);
  const meter=await call('light_meter',{roi:[200,0,400,400]});
  console.log(JSON.stringify(meter));
  for(const [p,v] of Object.entries({p1:.2,p10:.2,p90:.8,p99:.8}))near(meter.percentiles[p],v,.01);
  near(meter.range,.6,.01);near(meter.deviation,.3,.01);near(meter.saturation,0);
  assert((await raw('light_meter',{heatmap:true})).image);

  // Detached, so that the window can have any size. The reported size is the rendered one.
  await call('stop_scene');
  await call('run_scene',{scene:'res://room.tscn',attach_debugger:false});
  await evaluate('tree.root.size = Vector2i(1000, 560)');
  await sleep(700);
  const picture=await call('take_screenshot',{return_base64:false});
  assert.deepEqual([picture.width,picture.height],[1000,560]);
  const gpu=await call('gpu_profile',{frames:10,warmup:5});
  console.log(JSON.stringify(gpu));
  assert.deepEqual([gpu.resolution,gpu.window,gpu.scale_3d],[[1000,560],[1000,560],1]);
  assert.equal((await call('flicker_measure',{frames:4,warmup:0,roi:[900,500,100,60],inline_heatmap:false})).valid!==false,true);
  assert((await raw('overdraw_analyze',{roi:[900,500,100,60]})).error===false);
  const wide=await call('camera_shots',{views:[{}],return_base64:false});
  assert.deepEqual(pngSize(wide.views[0].resource_path),[1000,560]);
  await call('close_editor');
  opened=false;
  console.log('SHOTS PASS');
}finally{
  if(opened)await raw('stop_scene').then(()=>raw('close_editor',{discard_unsaved:true})).catch(()=>{});
  await client.close();
}
