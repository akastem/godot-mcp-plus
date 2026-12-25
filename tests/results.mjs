// Answers that must match reality: colors with 2D HDR, edits inside instances, held keys, restored poses, a stretched window, two clients.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','results-'));
console.log('PROJECT',root);
const write=(f,t)=>fs.writeFileSync(join(root,f),t),read=f=>fs.readFileSync(join(root,f),'utf8');
write('project.godot','config_version=5\n\n[application]\n\nconfig/name="Results Test"\nconfig/features=PackedStringArray("4.8")\n\n[display]\n\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\nwindow/size/window_width_override=640\nwindow/size/window_height_override=360\nwindow/stretch/mode="canvas_items"\n\n[rendering]\n\nviewport/hdr_2d=true\n');
write('lamp.tscn','[gd_scene format=3]\n[node name="Lamp" type="Node3D"]\n[node name="Bulb" type="OmniLight3D" parent="."]\n');
const track=(i,path,value)=>`tracks/${i}/type = "value"\ntracks/${i}/path = NodePath("${path}")\ntracks/${i}/interp = 1\ntracks/${i}/keys = {"times": PackedFloat32Array(0, 1), "transitions": PackedFloat32Array(1, 1), "update": 0, "values": [${value}]}\n`;
write('main.gd','extends Node3D\nvar turned := 0.0\nfunc _ready():\n\t$Player.play("idle")\n\t$Player.pause()\nfunc _input(event):\n\tif event is InputEventMouseMotion:\n\t\tturned += event.relative.x\n\t\t$Camera.rotate_y(-event.relative.x * 0.01)\n');
write('main.tscn',`[gd_scene format=3]
[ext_resource type="PackedScene" path="res://lamp.tscn" id="1"]
[ext_resource type="Script" path="res://main.gd" id="2"]
[sub_resource type="Animation" id="3"]
length = 1.0
${track(0,'Box:position','Vector3(0, 0, 0), Vector3(1, 0, 0)')}[sub_resource type="Animation" id="4"]
length = 1.0
${track(0,'Box:scale','Vector3(1, 1, 1), Vector3(5, 5, 5)')}${track(1,'Box:rotation:y','0.0, 1.0')}[sub_resource type="AnimationLibrary" id="5"]
_data = {"grow": SubResource("4"), "idle": SubResource("3")}
[node name="Main" type="Node3D"]
script = ExtResource("2")
[node name="Lamp" parent="." instance=ExtResource("1")]
[node name="Open" parent="." instance=ExtResource("1")]
[node name="Camera" type="Camera3D" parent="."]
[node name="Box" type="Node3D" parent="."]
[node name="Player" type="AnimationPlayer" parent="."]
libraries = {"": SubResource("5")}
[node name="Grey" type="ColorRect" parent="."]
offset_right = 3000.0
offset_bottom = 3000.0
color = Color(0.5, 0.5, 0.5, 1)
mouse_filter = 2
[editable path="Open"]
`);
async function connect(){
  const client=new Client({name:'results-test',version:'1'},{capabilities:{}});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
  const raw=async(tool,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+tool,args}},undefined,{timeout:60000});return {error:!!r.isError,text:r.content[0].text};};
  const call=async(tool,args)=>{const r=await raw(tool,args);assert(!r.error,tool+' '+r.text.slice(0,600));return JSON.parse(r.text);};
  return {client,raw,call,ev:async code=>(await call('game_eval',{code})).result};
}
const scene='res://main.tscn',close=(x,y,by=0.01)=>assert(Math.abs(x-y)<=by,x+' instead of '+y);
const a=await connect(),b=await connect();
const {raw,call,ev}=a;
try{
  await call('open',{projectPath:root,install:true,scene});
  for(let i=0;i<50&&(await raw('fx_edit',{scene_path:scene,node_path:'Lamp/Bulb'})).error;i++)await sleep(100);

  // A change inside an instance reaches the file, or is refused.
  const bulb=path=>({scene_path:scene,changes:[{node_path:path,properties:{light_energy:7}}]});
  const refused=await raw('fx_edit',bulb('Lamp/Bulb'));
  assert(refused.error&&refused.text.includes('res://lamp.tscn'),refused.text);
  await call('fx_edit',bulb('Open/Bulb'));
  await call('save_scene',{scene_path:scene});
  assert.equal(read('main.tscn').match(/light_energy = 7\.0/g)?.length,1);

  await call('run_scene',{scene});
  // The gray of the project is the gray of the picture.
  close((await call('light_meter')).display_luma,0.5);
  const {views}=await call('camera_shots',{views:[{name:'a'}],settle_frames:3,return_base64:false});
  close(views[0].display_luma,0.5);
  await call('take_screenshot',{save_to:'res://.godot/gray.png',return_base64:false});
  close(await ev('return Image.load_from_file("res://.godot/gray.png").get_pixel(100, 100).r'),0.5);

  // A sequence that ends early lets go of its keys.
  const sequence=[{at_frame:0,event:{type:'key',key:'D',pressed:true}},{at_frame:200,event:{type:'key',key:'D',pressed:false}}];
  const down=()=>ev('return Input.is_key_pressed(KEY_D)');
  const stepped=await call('step_frames',{frames:300,node_path:'/root',until:'node.get_child_count() > 0 and tree.get_frame() >= '+(await ev('return tree.get_frame()'))+' + 30',sequence});
  assert(stepped.met&&stepped.frames>0,JSON.stringify(stepped));
  assert.equal(await down(),false);
  await ev('var t = tree.create_timer(0.3)\nt.timeout.connect(func(): tree.current_scene.position.x = 1.0)\nreturn 1');
  const watched=await call('watch',{node_path:'/root/Main',frames:300,properties:['position:x'],until:{property:'position:x',equals:1},sequence});
  assert(watched.passed&&watched.actions.length===1,JSON.stringify(watched).slice(0,300));
  assert.equal(await down(),false);

  // Everything the previewed clip moved goes back.
  const scrubbed=await call('animation_scrub',{node_path:'Player',clip:'grow',time:0.5});
  assert.equal(scrubbed.restored,true);
  assert.equal(await ev('return $Box.scale.is_equal_approx(Vector3.ONE) and is_zero_approx($Box.rotation.y)'.replaceAll('$Box','tree.current_scene.get_node("Box")')),true);

  // Half of the size: the same mouse movement in the recording and in the replay.
  const taken=await call('player_record',{name:'look',frames:20,events:[{at_frame:3,relative:[20,0]}]});
  close(taken.events.find(e=>e.relative).relative[0],20);
  await ev('tree.current_scene.get_node("Camera").rotation = Vector3.ZERO\nreturn 1');
  const replay=await call('player_replay',{name:'look'});
  assert(replay.passed&&replay.max_angle_deg<0.1,JSON.stringify(replay).slice(0,400));

  // Another client may take the editor over, and the first one can come back.
  const second=await b.call('open',{projectPath:root});
  assert(second.attached&&/does not belong/.test(second.hint),JSON.stringify(second));
  const lost=await raw('read_scene',{scene_path:scene});
  assert(lost.error&&/take it back/.test(lost.text),lost.text);
  assert.equal((await call('open',{projectPath:root})).attached,true);
  await call('read_scene',{scene_path:scene});
  const again=await raw('open',{projectPath:root});
  assert(again.error&&/already open/.test(again.text),again.text);
  await call('stop_scene');
  assert.equal((await call('run_scene',{scene})).runtime_connected,true);
  close((await call('light_meter')).display_luma,0.5);
  console.log('RESULTS PASS');
}finally{
  for(const c of [a,b])await c.raw('close_editor',{discard_unsaved:true}).catch(()=>{});
  await a.client.close();
  await b.client.close();
}
