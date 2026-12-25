// A small game built, run and checked with nothing but the default list: no catalog_call, no files written by hand.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','first-game-'));
console.log('PROJECT',root);
fs.writeFileSync(join(root,'project.godot'),'config_version=5\n\n[application]\n\nconfig/name="First Game Test"\nconfig/features=PackedStringArray("4.8")\n\n[display]\n\nwindow/size/viewport_width=640\nwindow/size/viewport_height=360\n');
fs.writeFileSync(join(root,'hero.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="orange"/></svg>');
const client=new Client({name:'first-game-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env,GODOT_PLUS_CATALOG:'base'},stderr:'ignore'}));
const listed=new Set((await client.listTools()).tools.map(t=>t.name));
const call=async(name,args={})=>{
  assert(listed.has('live_'+name),name+' is not in the default list');
  const r=await client.callTool({name:'live_'+name,arguments:args},undefined,{timeout:60000});
  assert(!r.isError,name+' '+r.content[0].text.slice(0,700));
  return JSON.parse(r.content[0].text);
};
const player='res://player.tscn',coin='res://coin.tscn',level='res://level.tscn';
const vec=(x,y)=>({type:'Vector2',x,y});
try{
  await call('open',{projectPath:root,install:true});
  assert(JSON.stringify(await call('list_dir',{root:'res://'})).includes('hero.svg'));

  // Look up the API, then write the scripts.
  assert(JSON.stringify(await call('classdb_query',{class_name:'CharacterBody2D',query:'methods',filter:'move_and'})).includes('move_and_slide'));
  await call('create_script',{path:'res://player.gd',content:'extends CharacterBody2D\nvar coins := 0\nfunc _physics_process(_delta: float) -> void:\n\tvelocity.x = Input.get_axis("walk_left", "walk_right") * 100.0\n\tmove_and_slide()\n'});
  await call('edit_script',{edit:{type:'snippet_replace',file:'res://player.gd',old_snippet:'* 100.0',new_snippet:'* 300.0'}});
  assert(JSON.stringify(await call('read_file',{path:'res://player.gd'})).includes('300.0'));
  await call('create_script',{path:'res://coin.gd',content:'extends Area2D\nfunc _on_body_entered(body: Node2D) -> void:\n\tbody.coins += 1\n\tprint("coin taken")\n\tqueue_free()\n'});
  assert.deepEqual((await call('validate_scripts',{paths:['res://player.gd','res://coin.gd']})).invalid??[],[]);
  for(const [action,key] of [['walk_left','A'],['walk_right','D']])await call('configure_input_map',{operation:'add',action,events:[{type:'key',key}]});

  // Parts with a picture and a shape.
  await call('create_scene',{scene_path:player,root_node_name:'Player',root_node_type:'CharacterBody2D'});
  await call('add_node',{scene_path:player,node_name:'Picture',node_type:'Sprite2D'});
  await call('set_sprite_texture',{scene_path:player,node_path:'Picture',texture_type:'FromPath',texture_params:{path:'res://hero.svg'}});
  await call('setup_collision',{scene_path:player,node_path:'.',shape_type:'rectangle',size:{x:32,y:32}});
  await call('attach_script',{scene_path:player,node_path:'.',script_path:'res://player.gd'});
  await call('create_scene',{scene_path:coin,root_node_name:'Coin',root_node_type:'Area2D'});
  await call('setup_collision',{scene_path:coin,node_path:'.',shape_type:'circle',size:12});
  await call('attach_script',{scene_path:coin,node_path:'.',script_path:'res://coin.gd'});
  await call('connect_signal',{scene_path:coin,from_node:'.',signal:'body_entered',to_node:'.',method:'_on_body_entered'});

  // The level is put together from them.
  await call('create_scene',{scene_path:level,root_node_name:'Level',root_node_type:'Node2D'});
  await call('instance_scene',{scene_path:level,instance_path:player,node_name:'Hero',properties:{position:vec(100,180)}});
  await call('instance_scene',{scene_path:level,instance_path:coin,node_name:'Gold',properties:{position:vec(200,180)}});
  await call('add_node',{scene_path:level,node_name:'Model',node_type:'MeshInstance3D'});
  await call('set_mesh',{scene_path:level,node_path:'Model',mesh_type:'BoxMesh'});
  await call('rename_node',{scene_path:level,node_path:'Gold',new_name:'Coin'});
  await call('open_in_godot',{path:level});
  await call('save_scene',{scene_path:level});
  const text=JSON.stringify(await call('read_scene',{scene_path:level}));
  for(const name of ['Hero','Coin','Model'])assert(text.includes(name),name);

  // Play it: walk right over the coin.
  await call('run_scene',{scene:level,wait_for_runtime:true,startup_timeout_ms:20000,frozen:true});
  const x=async()=>{const r=JSON.stringify(await call('query_runtime_node',{node_path:'/root/Level/Hero',properties:['position','coins']}));return r;};
  const before=await x();
  await call('step_frames',{frames:60,freeze:true,sequence:[{at_frame:0,event:{type:'key',key:'D',pressed:true}},{at_frame:50,event:{type:'key',key:'D',pressed:false}}]});
  const after=await x();
  assert.notEqual(after,before);
  assert.equal((await call('game_eval',{code:'return tree.current_scene.get_node("Hero").coins'})).result,1,after);
  assert(!(await call('game_eval',{code:'return tree.current_scene.has_node("Coin")'})).result);
  assert(JSON.stringify(await call('get_console_log',{filter:'coin taken'})).includes('coin taken'));
  await call('take_screenshot');
  assert.equal((await call('get_errors')).error_count,0);
  await call('stop_scene');
  await call('remove_node',{scene_path:level,node_path:'Model'});
  assert(!JSON.stringify(await call('read_scene',{scene_path:level})).includes('Model'));
  console.log('FIRST GAME PASS');
}finally{
  await client.callTool({name:'catalog_call',arguments:{name:'live_close_editor',args:{discard_unsaved:true}}}).catch(()=>{});
  await client.close();
}
