// GDScript in the editor: results, errors, refusals, undo, checkpoints, and resources that have no command of their own.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','editor-eval-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p),read=p=>fs.readFileSync(file(p),'utf8');
// Other suites use the name of the fixture, and equal names share user://.
fs.writeFileSync(file('project.godot'),read('project.godot').replace('Live Bridge Test','Editor Eval Test'));
fs.writeFileSync(file('tiles.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="red"/></svg>');
fs.writeFileSync(file('level.tscn'),'[gd_scene format=3]\n[node name="Level" type="Node2D"]\n[node name="Tiles" type="TileMapLayer" parent="."]\n');
const client=new Client({name:'editor-eval-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}});return {error:!!r.isError,text:r.content[0].text};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,600));return JSON.parse(r.text);};
const refuse=async(args,why,name='editor_eval')=>{const r=await raw(name,args);assert(r.error,'must fail: '+r.text);assert.match(r.text,why);};
const run=(code,args={})=>call('editor_eval',{code,...args});
const scene='res://lab.tscn',level='res://level.tscn';
try{
  await call('open',{projectPath:root,scene,install:true});
  await call('wait_for_import',{paths:['res://tiles.svg']});

  const sum=await run('_mcp_print("half")\nawait get_tree().process_frame\nreturn twice(21)\nfunc twice(x):\n\treturn x * 2');
  assert.deepEqual([sum.output,sum.return_value],[['half'],'42']);
  assert.equal((await run('return EditorInterface.get_edited_scene_root().scene_file_path',{scene_path:scene})).return_value,scene);
  assert.equal((await call('execute_editor_script',{code:'return 1'})).return_value,'1');

  await refuse({code:'var x = = 1'},/compilation failed/);
  await refuse({code:'var n: Node = null\nn.queue_free()\nreturn 1'},/stopped before its end/);
  await refuse({code:'return 1',scene_path:level},/Select the intended scene/);
  await refuse({},/code/);
  const save='var g := Gradient.new()\nreturn ResourceSaver.save(g, "res://made.tres")';
  await refuse({code:save},/direct file/);
  assert(!fs.existsSync(file('made.tres')));

  // A file written by the snippet can be taken back.
  const {id}=await call('checkpoint_create',{name:'before'});
  assert.equal((await run(save,{allow_unsafe_editor_io:true})).return_value,'0');
  assert(fs.existsSync(file('made.tres')));
  assert.match(JSON.stringify(await call('checkpoint_diff',id?{id}:{})),/made\.tres/);
  await call('checkpoint_restore',{...(id?{id}:{}),paths:['res://made.tres'],apply:true});
  assert(!fs.existsSync(file('made.tres')));

  // MultiMesh with undo.
  const count=async()=>+(await run('return EditorInterface.get_edited_scene_root().find_children("Grass", "MultiMeshInstance3D").size()')).return_value;
  await run(`var root := EditorInterface.get_edited_scene_root()
var mesh := MultiMesh.new()
mesh.transform_format = MultiMesh.TRANSFORM_3D
mesh.mesh = QuadMesh.new()
mesh.instance_count = 3
for i in 3:
	mesh.set_instance_transform(i, Transform3D(Basis(), Vector3(i, 0, 0)))
var node := MultiMeshInstance3D.new()
node.name = "Grass"
node.multimesh = mesh
var undo := EditorInterface.get_editor_undo_redo()
undo.create_action("Add grass", UndoRedo.MERGE_DISABLE, root)
undo.add_do_method(root, "add_child", node)
undo.add_do_property(node, "owner", root)
undo.add_do_reference(node)
undo.add_undo_method(root, "remove_child", node)
undo.commit_action()`,{scene_path:scene});
  assert.equal(await count(),1);
  assert(JSON.stringify(await call('get_unsaved_state')).includes(scene));
  await call('undo_last');
  assert.equal(await count(),0);
  await call('redo_last');
  await call('save_scene',{scene_path:scene});
  assert.match(read('lab.tscn'),/type="MultiMesh"[\s\S]*instance_count = 3[\s\S]*name="Grass"/);

  // A TileSet from nothing, used by the tile commands.
  await call('open_in_godot',{path:level});
  await run(`var atlas := TileSetAtlasSource.new()
atlas.texture = load("res://tiles.svg")
atlas.texture_region_size = Vector2i(16, 16)
for x in 2:
	atlas.create_tile(Vector2i(x, 0))
var tiles := TileSet.new()
tiles.add_source(atlas, 0)
EditorInterface.get_edited_scene_root().get_node("Tiles").tile_set = tiles
EditorInterface.mark_scene_as_unsaved()`,{scene_path:level});
  await call('save_scene',{scene_path:level});
  await call('tilemap_set_cell',{scene_path:level,node_path:'Tiles',coords:{x:2,y:1},source_id:0,atlas_coords:{x:1,y:0}});
  const cell=await call('tilemap_get_cell',{scene_path:level,node_path:'Tiles',coords:{x:2,y:1}});
  assert.equal(cell.source_id,0,JSON.stringify(cell));
  assert.match(read('level.tscn'),/type="TileSetAtlasSource"/);
  console.log('EDITOR EVAL PASS');
}finally{
  // Only the scene in the front tab runs, and the fixture closes the editor.
  await raw('open_in_godot',{path:scene});
  const {editorRunning}=JSON.parse((await raw('status')).text);
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!JSON.parse((await raw('status')).text).editorRunning)break;}
  await client.close();
}
