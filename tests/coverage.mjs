import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {resolve,join} from 'node:path';
import fs from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

import * as families from './families.mjs';
import {framework} from './addons.mjs';
const base=resolve('build/qa');
fs.mkdirSync(base,{recursive:true});
const root=fs.mkdtempSync(join(base,'coverage-in-a-folder-with-a-long-name-'));
console.log('PROJECT',root);
const scene='res://lab.tscn',path='res://lab.gd';
const file=p=>join(root,p);
fs.cpSync('tests/fixture',root,{recursive:true});
fs.cpSync(framework('gut'),file('addons/gut'),{recursive:true});
fs.mkdirSync(file('.godot/editor'),{recursive:true});
// Godot DAP expects an editor cache entry even in a freshly generated project.
fs.writeFileSync(file('.godot/editor/script_editor_cache.cfg'),'[res://lab.gd]\nstate={}\n');
fs.writeFileSync(file('tiles.tscn'),`[gd_scene format=3]
[ext_resource type="Texture2D" path="res://new.svg" id="1"]
[sub_resource type="TileSetAtlasSource" id="atlas"]
texture = ExtResource("1")
0:0/0 = 0
[sub_resource type="TileSet" id="tiles"]
terrain_set_0/mode = 0
terrain_set_0/terrain_0/name = "Test"
terrain_set_0/terrain_0/color = Color(1,0,0,1)
sources/0 = SubResource("atlas")
[node name="World" type="Node2D"]
[node name="Tiles" type="TileMapLayer" parent="."]
tile_set = SubResource("tiles")
`);
fs.mkdirSync(file('test'));
fs.writeFileSync(file('test/test_add.gd'),'extends GutTest\nfunc test_sum():\n\tassert_eq(2+2,4)\n');
fs.writeFileSync(file('export_presets.cfg'),'[preset.0]\nname="Test"\nplatform="Windows Desktop"\nrunnable=true\nexport_filter="all_resources"\ninclude_filter=""\nexclude_filter=""\n[preset.0.options]\narchitecture="x86_64"\n');
fs.writeFileSync(file('strings.csv'),'keys,en,fr\nPLAY,Play,Jouer\n');
fs.appendFileSync(file('lab.gd'),`
signal ticked(number: int)
var ticks := 0
func _physics_process(_dt: float) -> void:
	if not Engine.is_editor_hint():
		ticks += 1
		ticked.emit(ticks)
func _ready() -> void:
	if not Engine.is_editor_hint():
		$HUD/Play.pressed.connect(func(): $HUD/Play.text = "Done")
@rpc("any_peer", "call_local")
func local_ping():
	pass
`);
fs.appendFileSync(file('lab.tscn'),`
[node name="Play" type="Button" parent="HUD"]
offset_left = 100.0
offset_top = 200.0
offset_right = 200.0
offset_bottom = 240.0
text = "Play"

[node name="AnimationPlayer" type="AnimationPlayer" parent="."]

[node name="Rig" type="Skeleton3D" parent="."]
`+['hip','knee','foot'].map((name,i)=>`bones/${i}/name = "${name}"
bones/${i}/parent = ${i-1}
bones/${i}/rest = Transform3D(1,0,0,0,1,0,0,0,1,0,1,0)
bones/${i}/enabled = true
bones/${i}/position = Vector3(0,1,0)
bones/${i}/rotation = Quaternion(0,0,0,1)
bones/${i}/scale = Vector3(1,1,1)
`).join(''));
fs.writeFileSync(file('other.tscn'),'[gd_scene format=3]\n[node name="Other" type="Node2D"]\n');
function triangle(width){
 const json=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Probe',mesh:0}],
   meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],
   bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[width,1,0]}]});
 const len=Math.ceil(json.length/4)*4;
 const out=Buffer.alloc(64+len);
 out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
 out.writeUInt32LE(len,12);out.write('JSON',16);out.write(json.padEnd(len),20);
 out.writeUInt32LE(36,20+len);out.write('BIN',24+len);
 out.writeFloatLE(width,40+len);out.writeFloatLE(1,56+len);
 fs.writeFileSync(file('probe.glb'),out);
}
triangle(1);
fs.writeFileSync(file('new.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="12" cy="12" r="10"/></svg>');
fs.writeFileSync(file('missing.gd'),'extends Node\nfunc texture():\n\treturn load("res://old.svg")\n');
const client=new Client({name:'studio-coverage',version:'1'},{capabilities:{}});
const history=[],errors=[];
await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('build/index.js')],env:{...process.env},stderr:'ignore'}));
async function call(t,a={},expect=false){
 const r=await client.callTool({name:t.startsWith('catalog_')?t:'live_'+t,arguments:a},undefined,{timeout:t.startsWith('repro')||t==='run_smoke_test'?120000:30000});
 const raw=r.content[0].text;
 let d;try{d=JSON.parse(raw)}catch{d={error:raw}}
 console.log(t,r.isError?'ERR':'OK',raw.slice(0,185));
 history.push({t,a,d,error:!!r.isError});
 fs.writeFileSync(root+'.json',JSON.stringify(history,null,2));
 if(!!r.isError!==expect)throw Error(raw.slice(0,420));
 return d;
}
async function group(label,fn){
 try{await fn(); console.log('PASS',label)}
 catch(e){errors.push([label,e.message]);console.error('FAIL',label,e.message)}
}
const live={scene_path:scene};
try{
 const before=(await client.listTools()).tools;
 await call('catalog_groups',{action:'enable',groups:['all']});
 const tools=(await client.listTools()).tools;
 assert(tools.length>300&&tools.length>before.length);
 assert.equal(tools.length,new Set(tools.map(t=>t.name)).size);
 await call('catalog_find',{query:'gd_definition'});
 await call('open',{projectPath:root,scene,install:true});
 await sleep(2600);
 await call('clear_console_log');
 await group('peers',async()=>{
   try{assert.equal((await call('spawn_headless_peers',{scene:'res://other.tscn',count:1})).spawned,1);await sleep(800)}
   finally{assert.equal((await call('stop_headless_peers')).killed,1)}
 });
 await group('import',async()=>{const paths=['res://new.svg','res://probe.glb'];
   assert((await call('wait_for_import',{paths})).all_imported);
   triangle(3);
   fs.writeFileSync(file('new.svg'),fs.readFileSync(file('new.svg'),'utf8').replace('r="10"','r="8"'));
   const {job_id}=await call('wait_for_import',{paths,async:true});
   let status;
   for(let i=0;i<60;i++){
     await sleep(250);
     status=await call('wait_for_import',{job_id});
     if(status.status!=='running')break;
   }
   assert(status.all_imported)});
 await group('guard',async()=>{await call('save_scene',{scene_path:'res://other.tscn'},true);await call('get_unsaved_state')});
 await group('reference',async()=>{
   const p={path:'res://missing.gd'};
   assert((await call('find_broken_references',p)).broken_count>0);
   const fixes=[{from:'res://old.svg',to:'res://new.svg'}];
   await call('repair_references',{...p,fixes});
   await call('repair_references',{...p,fixes,apply:true});
   assert(fs.readFileSync(file('missing.gd'),'utf8').includes('new.svg'));
 });
 await group('history',async()=>{
   await call('checkpoint_create',{name:'before'});
   const p='res://example.gd';
   await call('create_script',{path:'res://person.gd',content:'extends Node\n'});
   fs.writeFileSync(file('person.gd'),'extends Node\n# manual change\n');
   await call('create_script',{path:p,content:'extends Node\n'});
   await call('checkpoint_list');await call('checkpoint_diff',{path:p});
   await call('checkpoint_restore',{paths:[p]});
   await call('checkpoint_restore',{paths:[p],apply:true});
   assert(!fs.existsSync(file('example.gd')));
   await call('checkpoint_restore',{paths:['res://person.gd'],apply:true});
   assert(fs.readFileSync(file('person.gd'),'utf8').includes('manual change'));
 });
 await group('aliases',async()=>{
   const p=await call('catalog_call',{name:'get_editor_performance'});
   assert.equal(p.memory_static_mb,p.memory_static/1048576);
   assert('scene' in await call('catalog_call',{name:'is_playing'}));
   await call('catalog_call',{name:'validate_script',args:{path}});
   await call('validate_scripts',{paths:[path]});
   await call('run_scene_assertions',{...live,assertions:[{node_path:'Amber',property:'visible',expected:true}]});
   await call('run_scene_assertions',{...live,node_path:'Amber',property:'visible',expected:true});
   await call('set_node_properties',{...live,node_path:'Amber',property_name:'visible',value:false,dry_run:true});
   const batch=await call('batch_execute',{operations:[{tool:'save_scene',args:{scene_path:'res://other.tscn'}}]});
   assert.equal(batch.all_ok,false);
 });
 await group('audit',async()=>{await call('project_audit',live)});
 await group('lint',async()=>{await call('get_class_reference',{class_name:'Node3D',member:'position'});await call('lint_gdscript',{code:'extends Node\nvar sample = 1\n'})});
 await group('LSP',async()=>{
   assert((await call('gd_lsp_status')).reachable);
   const loc={path,line:16,column:6};
   await call('gd_document_symbols',{path});
   await call('gd_diagnostics',{path});
   for(const k of ['gd_definition','gd_references','gd_hover','gd_completion','gd_rename'])await call(k,k==='gd_rename'?{...loc,new_name:'new_moves'}:loc);
 });
 await group('camera',async()=>{await call('get_editor_camera');await call('set_editor_camera',{position:[3,3,6],look_at:[0,0,0]});await call('focus_node',{node_path:'Amber/Mesh'})});
 await group('map',async()=>{const r=await call('map_project');assert((await fetch(r.visualization_url)).ok)});
 await group('cross',async()=>{
   const a={type:'Node2D',property:'visible',value:false,path_filter:'res://other.tscn'};
   await call('cross_scene_set_property',a);
   await call('cross_scene_set_property',{...a,force:true,dry_run:false});
   assert(fs.readFileSync(file('other.tscn'),'utf8').includes('visible = false'));
 });
 await group('GUT',async()=>{
   const {job_id}=await call('run_gut_tests',{async:true});
   let status;
   for(let i=0;i<35;i++){
     await sleep(350);
     status=await call('get_gut_status',{job_id});
     if(status.all_passed)break;
   }
   assert(status.all_passed);
   const r=await call('review_run',{temporary:false,steps:[{tool:'run_gut_tests'},{tool:'get_project_statistics'}]});
   assert(r.passed&&r.rows[0].data.all_passed);
   fs.writeFileSync(file('test/test_add.gd'),'extends GutTest\nfunc test_sum():\n\tassert_eq(2+2,5)\n');
   const failing=await call('review_run',{temporary:false,steps:[{tool:'run_gut_tests'}]});
   assert(!failing.passed&&failing.rows[0].data.failed===1);
   const stopped=await call('run_gut_tests',{async:true});
   assert.equal((await call('cancel_job',{job_id:stopped.job_id})).status,'cancelled');
   fs.writeFileSync(file('test/test_add.gd'),'extends GutTest\nfunc test_sum():\n\tassert_eq(2+2,4)\n');
 });
 await group('navigation',async()=>{
   await call('get_collision_info',{...live,node_path:'Amber'});
   const nav={scene_path:'res://other.tscn'};
   await call('setup_navigation_region',{...nav,node_name:'Nav',parent_path:'.',dimension:'2D'});
   const region={...nav,node_path:'Nav'};
   await call('bake_navigation_mesh',{...region,outline:[{x:0,y:0},{x:300,y:0},{x:300,y:300},{x:0,y:300}]});
   await call('set_navigation_layers',{...region,layers:3});
   await call('get_navigation_info',region);
 });
 await group('animation',async()=>{
   await call('create_animation_tree',{...live,parent_path:'.',anim_player_path:'../AnimationPlayer'});
   const tree={...live,node_path:'AnimationTree'};
   await call('add_state_machine_state',{...tree,state_name:'Walk',state_type:'blend_space_1d'});
   await call('get_animation_tree_structure',tree);
   await call('set_tree_parameter',{node_path:'AnimationTree',parameter:'Walk/blend_position',value:0.5});
   await call('add_state_machine_state',{...tree,state_name:'Mix',state_type:'blend_tree'});
   await call('set_blend_tree_node',{node_path:'AnimationTree',blend_tree_state:'Mix',bt_node_name:'Mix2',bt_node_type:'Blend2'});
   await call('add_state_machine_transition',{...tree,from:'Walk',to:'Mix'});
   await call('remove_state_machine_transition',{...tree,from:'Walk',to:'Mix'});
   await call('remove_state_machine_state',{...tree,state_name:'Mix',dry_run:true});
   await call('setup_ik_modifier',{skeleton_path:'Rig',active:false,settings:[{root_bone:'hip',middle_bone:'knee',end_bone:'foot'}]});
   await call('save_scene',live);
 });
 await families.editor(call,group);
 assert(fs.existsSync(file('agent.gd'))&&!fs.existsSync(file('agent.gd.bak')));
 await call('save_scene',live);
 await group('undo-redo',async()=>{
   await call('set_node_properties',{...live,node_path:'View',properties:{fov:51}});
   await call('undo_last');
   await call('redo_last');
   await call('save_scene',live);
 });
 await group('export',async()=>{
   const {job_id}=await call('export_project',{preset_index:0,output_path:'res://.godot/test.pck'});
   let status;
   for(let i=0;i<80;i++){
     await sleep(500);
     status=await call('get_export_status',{job_id});
     if(status.status!=='running')break;
   }
   assert.equal(status.status,'done');
   assert.equal(fs.readFileSync(file('.godot/test.pck')).subarray(0,4).toString(),'GDPC');
 });
 await group('camera shots',async()=>{
   await call('run_scene',{scene,wait_for_runtime:true,startup_timeout_ms:20000});
   try{const shots=await call('camera_shots',{views:[{name:'one'},{position:[0,2,6],look_at:[0,0,0]}]});
     assert(shots.views.length===2&&shots.camera_restored);}
   finally{await call('stop_scene');}
 });
 await group('debug',async()=>{
   await call('debug_set_breakpoints',{path,lines:[30]});
   await call('debug_launch',{scene,wait_ms:4000});
   await sleep(500);
   const st=await call('debug_status');
   assert.equal(st.state,'stopped');
   await call('debug_stack_trace');
   const scopes=await call('debug_scopes');
   await call('debug_variables',{variables_reference:scopes.scopes[1].variables_reference});
   await call('debug_evaluate',{expression:'moves'});
   await call('debug_step',{mode:'over'});
   await call('debug_set_breakpoints',{path,lines:[]});
   await call('debug_continue');
 });
 await call('debug_disconnect');await sleep(600);
 await call('stop_scene').catch(()=>{});await sleep(700);
 await call('run_scene',{scene}); await sleep(950);
 await group('attach',async()=>{assert((await call('debug_attach')).attached);await call('debug_disconnect')});
 await group('UI',async()=>{
   await call('dump_control_tree');await call('get_focused_control');
   const result=await call('scenario_run',{watch:{node_path:'/root/Lab/HUD/Play',signals:['pressed'],frames:60,until:{signal:'pressed'},click:'Play'},ui:[{text:'Done',frames:6}]});
   assert.equal(result.observed.signals[0].source,'pressed');
   await call('scenario_run',{watch:{node_path:'/root/Lab',properties:['ticks'],frames:4,until:{property:'ticks',equals:-1}}},true);
 });
 await families.runtime(call,group);
 await group('watch',async()=>{
   const row=await call('watch',{node_path:'/root/Lab',frames:10,properties:['ticks'],signals:['ticked']});
   assert(row.signals.length>0&&row.samples.length===10);
   const mesh=await call('game_eval',{code:'var root = load("res://probe.glb").instantiate()\nvar size = root.get_aabb().size.x if root is MeshInstance3D else root.find_children("*", "MeshInstance3D", true, false)[0].get_aabb().size.x\nroot.free()\nreturn size'});
   assert.equal(mesh.result,3);
 });
 await group('interface',async()=>{
   const r=await call('ui_check',{sizes:['800x450','1280x720'],return_base64:false});
   assert(r.checked>=1&&Array.isArray(r.issues));
   assert((await call('script_profile',{seconds:1})).frames>0);
   await call('cancel_job',{job_id:'nothing'},true);
 });
 await call('stop_scene');await sleep(1000);
 await group('repro',async()=>{
   const name='regression';
   // Input right after the answer: the command waits for the game.
   assert.equal((await call('repro_record',{name,scene,checks:[{node_path:'/root/Lab',property:'moves',when:'end',value:2}]})).runtime_connected,true);
   await call('send_input',{event:{type:'key',key:'Right',pressed:true}});
   await call('send_input',{event:{type:'key',key:'Right',pressed:false}});
   assert((await call('repro_finish',{name,headless:true})).confirmed);
   await call('repro_list');
   fs.writeFileSync(file('lab.gd'),fs.readFileSync(file('lab.gd'),'utf8').replace('moves += 1','moves += 2'));
   const fixed=await call('repro_replay',{name,headless:true});
   assert.equal(fixed.checks[0].status,'pass');
   assert.equal(fixed.verdict,'passes');
 });
 await group('smoke',async()=>{const result=await call('run_smoke_test',{scene,max_sec:10,actions:['ui_left','ui_right'],save_routes:true,all_scenes:false,headless:true,seed:42});
   assert(result.passed&&result.routes[0].inputs>0);
   const replay=await call('repro_replay',{name:result.routes[0].repro,headless:true,checks:[{node_path:'/root/Lab/HUD/Play',property:'text',when:'eventually',value:'Done'}]});
   assert.equal(replay.checks[0].status,'pass')});
 if(process.env.TEST_RESTART)await group('restart',async()=>{
   await call('restart_editor',{save:true});
   await sleep(4200);
   for(let i=0;i<60;i++){
     if((await call('status')).connected){
       await call('get_project_settings');
       // The editor answers before it has opened its scenes again.
       for(let j=0;j<40;j++){
         const r=await client.callTool({name:'catalog_call',arguments:{name:'live_editor_eval',args:{code:'return 1'}}});
         if(!r.isError)return;
         assert.match(r.content[0].text,/current scene changed|came to the front/);
         await sleep(250);
       }
       throw Error('The editor did not settle');
     }
     await sleep(1000);
   }
   throw Error('Editor did not reconnect');
 });
 await call('catalog_groups',{action:'reset'});
 assert.equal((await client.listTools()).tools.length,before.length);
 await call('catalog_call',{name:'get_project_statistics'});
 assert.equal((await call('catalog_call',{name:'live_editor_eval',args:{code:'return 1'}})).return_value,'1');
 assert((await call('catalog_call',{name:'live_close_editor',args:{discard_unsaved:true}})).closed);
}finally{
 fs.writeFileSync(file('.godot/finish-test'),'quit');
 await sleep(1600);
 await client.close();
}
console.log('RESULTS',errors);
assert.deepEqual(errors,[]);
