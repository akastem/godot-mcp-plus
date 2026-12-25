// Run from the repository root. Never launch Godot against the source directories.
import fs from 'node:fs';
import {resolve,join,basename,relative} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {catalog} from '../build/live.js';
// Both suites expect the scenes of two specific projects, adapt the paths below to your own.
assert(process.env.LIGHTING_PROJECT&&process.env.GAMEPLAY_PROJECT,'Set LIGHTING_PROJECT and GAMEPLAY_PROJECT');
const base=resolve('build/qa');
fs.mkdirSync(base,{recursive:true});
const run=fs.mkdtempSync(join(base,'writes-'));
console.log('RUN',run);
const required=fs.readFileSync('docs/VERIFICATION.md','utf8').split(/\r?\n/).filter(s=>s.startsWith('| ')&&s.includes(' dry_run')).map(s=>s.split('|')[1].trim());
assert.equal(required.length,30);
const trace=[],errors=[];
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
async function project(name,source,scene,steps,verify){
 const root=join(run,name);
 const file=p=>join(root,p.replace(/^res:\/\//,''));
 const write=(p,s)=>fs.writeFileSync(file(p),s);
 const original=join(source,scene.slice(6));
 const untouched=[original,join(source,'project.godot'),join(source,name==='lighting'?'hall.gd':'scripts/combat_hud.gd')];
 const before=untouched.map(sha);
 fs.cpSync(source,root,{recursive:true,filter:p=>{
   // Some Node versions pass extended-length paths to the filter.
   const top=relative(source,p.replace(/^\\\\\?\\/,'')).split(/[\\/]/)[0];
   if(!top)return true;
   if(top.startsWith('.')||fs.lstatSync(p).isSymbolicLink())return false;
   // The gameplay project references the exported GLBs under assets. The raw FBX animation
   // sources in npc*/player are offline authoring inputs, outside the game.
   return name==='lighting'||['project.godot','default_bus_layout.tres','scenes','assets','scripts'].includes(top);
 }});
 write('qa_editor.gd','@tool\nextends Node\nfunc _process(_delta):\n\tif Engine.is_editor_hint() and FileAccess.file_exists("res://.godot/end-qa"):\n\t\tget_tree().quit()\n');
 write('qa_editor.tscn','[gd_scene format=3]\n[ext_resource type="Script" path="res://qa_editor.gd" id="1"]\n[node name="QA" type="Node"]\nscript = ExtResource("1")\n');
 if(name==='gameplay'){
   fs.mkdirSync(file('tools'));
   fs.copyFileSync(join(source,'tools/level_source.json'),file('tools/level_source.json'));
   write('qa_strings.csv','keys,en,fr\nQA_HEALTH,Health,Santé\n');
   fs.copyFileSync(file('scripts/combat_hud.gd'),file('qa_copy.txt'));
   write('qa_tiles.tscn',`[gd_scene format=3]
[ext_resource type="Texture2D" path="res://assets/items/battery.svg" id="1"]
[sub_resource type="TileSetAtlasSource" id="atlas"]
texture = ExtResource("1")
texture_region_size = Vector2i(20,20)
0:0/0 = 0
1:0/0 = 0
0:1/0 = 0
0:1/0/terrain_set = 0
0:1/0/terrain = 0
[sub_resource type="TileSet" id="tiles"]
tile_size = Vector2i(20,20)
terrain_set_0/mode = 0
terrain_set_0/terrain_0/name = "Battery"
terrain_set_0/terrain_0/color = Color(1,0,0,1)
sources/0 = SubResource("atlas")
[node name="BatteryMap" type="TileMapLayer"]
tile_set = SubResource("tiles")
`);
 }
 function engine(label,...args){
   const r=spawnSync(process.env.GODOT_PATH,['--headless','--path',root,...args],{windowsHide:true,encoding:'utf8',timeout:160000,maxBuffer:16000000});
   const log=r.stdout+'\n'+r.stderr;
   fs.writeFileSync(join(run,name+'-'+label+'.log'),log);
   assert.equal(r.status,0,r.error?.message??log.slice(-900));
   return log;
 }
 console.log(name,'import');
 // Give asynchronous resource imports time to finish before closing the editor.
 engine('import','--editor','--max-fps','60','--quit-after','150','res://qa_editor.tscn');
 const client=new Client({name:'studio-write-test',version:'1'},{capabilities:{}});
 await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('build/index.js')],env:{...process.env},stderr:'ignore'}));
 async function call(key,args={}){
    const row=catalog.byKey.get(key);
    const tool=row?.tool.name??key;
    const r=await client.callTool({name:tool,arguments:args},undefined,{timeout:85000});
    let data;
    try{data=JSON.parse(r.content[0].text)}catch{data={error:r.content[0].text}}
    if(r.isError)throw Error(key+' '+JSON.stringify(data).slice(0,1200));
    return data;
 }
 async function apply(key,args){
   assert(required.includes(key),key);
   const target=file(args.scene_path??args.edit?.file??args.old_path??args.path??(key==='rename_symbol_project_wide'?'scripts/combat_hud.gd':'project.godot'));
   const hash=()=>fs.existsSync(target)?sha(target):null;
   const event={name,key,tool:catalog.byKey.get(key).tool.name,args:{...args,dry_run:false},before:hash()};
   trace.push(event);
   try{
      event.result=await call(key,event.args);
      event.after=hash();
      assert(!event.result.dry_run);
      assert.notEqual(event.before,event.after,'No change on disk');
      console.log(key,'wrote',basename(target));
   }catch(e){event.error=e.message;errors.push([key,e.message]);console.log('FAIL',key,e.message)}
   finally{fs.writeFileSync(join(run,'writes.json'),JSON.stringify(trace,null,2))}
   return event.result??{};
 }
 try{
    await call('catalog_groups',{action:'enable',groups:['all']});
    await call('open',{projectPath:root,scene:'res://qa_editor.tscn',install:true});
    await sleep(1800);
    await steps(apply,call,file);
 }finally{
    write('.godot/end-qa','yes');
    try{
      let status;
      for(let i=0;i<100;i++){
        await sleep(200);
        status=await call('status');
        if(!status.editorRunning && !status.connected)break;
      }
      console.log(name,'editor exit',status.editorExitCode);
      assert.equal(status.editorExitCode,0);
    }finally{await client.close();}
    assert.deepEqual(untouched.map(sha),before);
 }
 write('qa_verify.gd',`extends SceneTree
func check(key:String,ok:bool):
	print("VERIFY ",key," ",ok)
func _init():
	var scene: Node = load("${scene}").instantiate()
${verify}
	scene.free()
	quit()
`);
 const report=engine('verify','--script','res://qa_verify.gd');
 for(const item of trace.filter(x=>x.name===name)){
    item.reloaded=report.includes('VERIFY '+item.key+' true');
    if(!item.reloaded)errors.push([item.key,'reload failed']);
 }
 fs.writeFileSync(join(run,'writes.json'),JSON.stringify(trace,null,2));
 for(const path of [join(run,name+'-import.log'),file('.godot/live-editor.log'),join(run,name+'-verify.log')]){
    const log=fs.readFileSync(path,'utf8');
    const issues=log.split(/\r?\n/).filter(s=>/^(?:ERROR:|SCRIPT ERROR:|WARNING:|Leaked instance:)/.test(s));
    if(issues.length)errors.push([path,issues.length,issues.slice(0,3)]);
    if(path.endsWith('live-editor.log'))assert(log.includes('Plugin unloaded'));
 }
 console.log(name,'reload',report.split(/\r?\n/).filter(x=>x.includes('false')||x.startsWith('ERROR')||x.includes('SCRIPT ERROR')).slice(0,8));
}

const hall='res://hall.tscn',hud='res://scenes/combat_hud.tscn';
if(process.argv[2]!=='gameplay')await project('lighting',process.env.LIGHTING_PROJECT,hall,async(apply,call)=>{
 const s={scene_path:hall},base={...s,parent_path:'.'};
 const add=(node_type,node_name)=>call('add_node',{...base,node_type,node_name});
 await apply('modify_node_property',{...s,node_path:'Sun',property_name:'light_energy',value:3.75});
 await apply('batch_set_property',{...s,node_paths:['Lamp0','Lamp1'],property_name:'light_energy',value:2.25});
 await apply('snap_node_to_grid',{...s,node_path:'Lens',grid_size:1,space:'local'});
 const env={...s,node_path:'World',resource_path:'environment'};
 await apply('set_resource_property',{...env,property_name:'tonemap_exposure',value:1.125});
 await apply('save_resource_to_file',{...env,save_to:'res://qa_light.tres'});
 await apply('setup_camera_3d',{...base,node_name:'ReviewLens',fov:67});
 await apply('add_gridmap',{...base,node_name:'PlacementGrid'});
 await apply('add_mesh_instance',{...base,node_name:'LampCover',mesh_type:'box'});
 await apply('set_mesh',{...s,node_path:'LampCover',mesh_type:'SphereMesh',mesh_params:{radius:0.6,height:1.2}});
 await add('StaticBody3D','LampBody');
 const body={...s,node_path:'LampBody'};
 await apply('setup_collision',{...body,node_name:'Bounds',shape_type:'box'});
 await apply('set_collision_shape',{...s,node_path:'LampBody/Bounds',shape_type:'SphereShape3D',shape_params:{radius:0.7}});
 await apply('set_physics_layers',{...body,collision_layer:4,collision_mask:8});
 await apply('mp_add_synchronizer',{...s,parent_path:'Lamp0',node_name:'LightSync',properties:['.:light_energy']});
 await add('Skeleton3D','LampRig');
 const rig={...s,node_path:'LampRig',bone_name:'Arm'};
 await apply('add_bone',rig);
 await apply('set_bone_pose',{...rig,position:{x:1,y:2,z:3}});
},`	check("modify_node_property",scene.get_node("Sun").light_energy==3.75)
	check("batch_set_property",scene.get_node("Lamp0").light_energy==2.25 and scene.get_node("Lamp1").light_energy==2.25)
	check("snap_node_to_grid",scene.get_node("Lens").position==Vector3(1,4,12))
	check("set_resource_property",scene.get_node("World").environment.tonemap_exposure==1.125)
	check("save_resource_to_file",ResourceLoader.exists("res://qa_light.tres") and load("res://qa_light.tres").tonemap_exposure==1.125)
	check("setup_camera_3d",scene.has_node("ReviewLens") and scene.get_node("ReviewLens").fov==67)
	check("add_gridmap",scene.get_node_or_null("PlacementGrid") is GridMap)
	check("add_mesh_instance",scene.get_node_or_null("LampCover") is MeshInstance3D)
	check("set_mesh",scene.has_node("LampCover") and scene.get_node("LampCover").mesh is SphereMesh)
	check("setup_collision",scene.has_node("LampBody/Bounds"))
	check("set_collision_shape",scene.has_node("LampBody/Bounds") and scene.get_node("LampBody/Bounds").shape is SphereShape3D)
	check("set_physics_layers",scene.get_node("LampBody").collision_layer==4 and scene.get_node("LampBody").collision_mask==8)
	check("mp_add_synchronizer",scene.has_node("Lamp0/LightSync") and scene.get_node("Lamp0/LightSync").replication_config.has_property(NodePath(".:light_energy")))
	var rig=scene.get_node("LampRig")
	check("add_bone",rig.find_bone("Arm")==0)
	check("set_bone_pose",rig.get_bone_count()>0 and rig.get_bone_pose_position(0)==Vector3(1,2,3))`);


if(process.argv[2]!=='lighting')await project('gameplay',process.env.GAMEPLAY_PROJECT,hud,async(apply,call,file)=>{
 const s={scene_path:hud},base={...s,parent_path:'.'};
 const add=(node_type,node_name)=>call('add_node',{...base,node_type,node_name});
 const script='res://scripts/combat_hud.gd';
 await apply('edit_script',{edit:{type:'snippet_replace',file:script,old_snippet:'var focus: Zombie',new_snippet:'var focus: Zombie # QA readout'}});
 await apply('rename_symbol_project_wide',{root:'res://scripts/',old_name:'zombie_row',new_name:'qa_enemy_row'});
 await apply('rename_file',{old_path:'res://qa_copy.txt',new_path:'res://qa_renamed.txt',update_references:false});
 assert.equal(sha(file('qa_renamed.txt')),sha(join(process.env.GAMEPLAY_PROJECT,'scripts/combat_hud.gd')));
 await apply('delete_file',{path:'res://qa_renamed.txt',confirm:true,create_backup:true});
 await apply('sync_localization',{csv_path:'res://qa_strings.csv'});
 await apply('set_anchor_preset',{...s,node_path:'Vitals',preset:'center'});
 await apply('set_node_reference',{...s,node_path:'Vitals',property:'focus_neighbor_bottom',target_path:'Result'});
 await apply('instance_scene',{...base,node_name:'Indicator',instance_path:'res://qa_tiles.tscn'});
 const tile={...s,node_path:'Indicator'};
 await apply('tilemap_set_cell',{...tile,coords:{x:1,y:2},source_id:0,atlas_coords:{x:0,y:0}});
 await apply('tilemap_fill_rect',{...tile,from_coords:{x:3,y:3},to_coords:{x:4,y:4},source_id:0,atlas_coords:{x:1,y:0}});
 await apply('tilemap_autotile',{...tile,source_id:0,cells:[{x:7,y:8}],mask_to_atlas:{0:{x:1,y:0}}});
 await apply('tilemap_set_terrain_cells',{...tile,terrain_set:0,terrain:0,cells:[{x:12,y:12}]});
 await add('Sprite2D','BatterySprite');
 await add('AnimationPlayer','Player');
 const player={...s,node_path:'Player'};
 await apply('create_sprite_animation',{...player,sprite_path:'BatterySprite',animation_name:'battery',texture:'res://assets/items/battery.svg',hframes:2,fps:4});
 await call('create_animation',{...player,animation_name:'unused'});
 await call('create_animation_tree',{...base,anim_player_path:'../Player'});
 const tree={...s,node_path:'AnimationTree'};
 for(const state_name of ['Keep','Drop'])await call('add_state_machine_state',{...tree,state_name,animation_name:'battery'});
 await apply('remove_state_machine_state',{...tree,state_name:'Drop'});
 await apply('remove_animation',{...player,animation_name:'unused'});
},`	var src=FileAccess.get_file_as_string("res://scripts/combat_hud.gd")
	check("edit_script",src.contains("# QA readout"))
	check("rename_symbol_project_wide",src.count("qa_enemy_row")>=2 and not src.contains("zombie_row"))
	check("rename_file",not FileAccess.file_exists("res://qa_copy.txt") and FileAccess.file_exists("res://qa_renamed.txt.bak"))
	check("delete_file",not FileAccess.file_exists("res://qa_renamed.txt") and FileAccess.file_exists("res://qa_renamed.txt.bak"))
	var locales=ProjectSettings.get_setting("internationalization/locale/translations",[])
	check("sync_localization","res://qa_strings.en.translation" in locales and "res://qa_strings.fr.translation" in locales)
	var panel=scene.get_node("Vitals")
	check("set_anchor_preset",panel.anchor_left==0.5 and panel.anchor_top==0.5)
	check("set_node_reference",panel.get_node_or_null(panel.focus_neighbor_bottom)==scene.get_node("Result"))
	var t=scene.get_node_or_null("Indicator")
	check("instance_scene",t is TileMapLayer and t.scene_file_path=="res://qa_tiles.tscn")
	if t:
		check("tilemap_set_cell",t.get_cell_atlas_coords(Vector2i(1,2))==Vector2i.ZERO)
		var count=0
		for x in [3,4]:
			for y in [3,4]:
				if t.get_cell_atlas_coords(Vector2i(x,y))==Vector2i(1,0):count+=1
		check("tilemap_fill_rect",count==4)
		check("tilemap_autotile",t.get_cell_atlas_coords(Vector2i(7,8))==Vector2i(1,0))
		var td=t.get_cell_tile_data(Vector2i(12,12))
		check("tilemap_set_terrain_cells",td!=null and td.terrain==0 and td.terrain_set==0)
	var p=scene.get_node("Player")
	var anim=p.get_animation("battery")
	var track=anim.find_track(NodePath("BatterySprite:frame"),Animation.TYPE_VALUE)
	check("create_sprite_animation",track>=0 and anim.track_get_key_count(track)==2 and anim.track_get_key_value(track,0)==0 and anim.track_get_key_value(track,1)==1 and anim.track_get_key_time(track,1)==0.25)
	check("remove_animation",not p.has_animation("unused") and p.has_animation("battery"))
	var tree=scene.get_node("AnimationTree").tree_root
	check("remove_state_machine_state",tree.has_node("Keep") and not tree.has_node("Drop"))`);
if(!process.argv[2])assert.deepEqual(trace.map(x=>x.key).sort(),required.sort());
console.log('RESULTS',errors);
assert.deepEqual(errors,[]);

