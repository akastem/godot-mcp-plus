// Run only on the generated coverage project. All paths belong to this copy.
export async function editor(call,group){
 const scene_path='res://sandbox.tscn',file={scene_path},base={...file,parent_path:'.'};
 const live={scene_path:'res://lab.tscn'};
 const node={...live,node_path:'Amber'},path='res://lab.gd';
 const entry={...file,node_path:'Holder'};
 const script='res://agent.gd',theme={theme_path:'res://qa_theme.tres'};
 const test=async(...steps)=>{for(const step of steps){
   const [key,args]=typeof step==='string'?[step,{}]:step;
   await group('editor.'+key,()=>call(key,args));
 }};
 await test(['list_dir',{root:'res://'}],['read_file',{path,max_bytes:1000}],['search_project',{query:'var moves'}],
   ['classdb_query',{class_name:'Node3D',filter:'position'}],['node_property_defaults',{node_type:'Node2D'}],
   'get_project_settings','get_console_log','get_performance_monitors',['catalog_call',{name:'get_editor_performance'}],'get_editor_activity',
   ['list_settings',{filter:'window/size/viewport'}],'get_input_map','get_collision_layers','get_collision_presets',
   'get_audio_bus_layout','list_export_presets','csharp_status','list_scripts','get_editor_selection','clear_editor_selection',
   ['get_uid',{path}],['get_scene_dependencies',live],['find_nodes_by_type',{...live,node_type:'MeshInstance3D'}],
   ['list_signal_connections',node],['scene_diff',live],['get_node_spatial_info',node],['get_skeleton_info',{...live,node_path:'Rig'}],
   ['analyze_2d_layout',{scene_path:'res://other.tscn'}],['texture_info',{path:'res://new.svg'}],
   ['get_resource_info',{path:'res://new.svg'}],['get_project_statistics'],['find_unused_resources'],['detect_circular_dependencies'],
   ['analyze_scene_complexity',live],['analyze_signal_flow',live],['validate_script_references'],['validate_scene_integrity',live],['validate_meshes',live],
   ['create_scene',{...file,root_node_name:'Sandbox',root_node_type:'Node2D'}],['add_node',{...base,node_name:'Holder',node_type:'Node2D'}],
   ['set_node_groups',{...entry,groups:['qa']}],['get_node_groups',entry],['find_nodes_in_group',{...file,group:'qa'}],
   ['duplicate_node',{...entry,new_name:'Duplicate'}],['rename_node',{...file,node_path:'Duplicate',new_name:'Child'}],
   ['move_node',{...file,node_path:'Child',new_parent_path:'Holder'}],['remove_node',{...file,node_path:'Holder/Child'}],
   ['add_raycast',{...base,dimension:'2D'}],['add_audio_player',{...base,player_type:'2D'}],['setup_navigation_agent',{...base,dimension:'2D'}],
   ['add_node',{...base,node_name:'Tiles',node_type:'TileMapLayer'}],['tilemap_get_info',{...file,node_path:'Tiles'}],
   ['tilemap_get_used_cells',{...file,node_path:'Tiles'}],['tilemap_get_cell',{...file,node_path:'Tiles',coords:{x:1,y:2}}],
   ['tilemap_clear',{...file,node_path:'Tiles'}],['create_theme',theme],
   ['set_theme_color',{...theme,control_type:'Label',color_name:'font_color',color:{r:1,g:0,b:0,a:1}}],
   ['set_theme_font_size',{...theme,control_type:'Label',value:18}],['set_theme_constant',{...theme,control_type:'Label',constant_name:'line_spacing',value:4}],
   ['get_theme_info',theme],['create_folder',{path:'res://qa'}],['create_resource',{resource_path:'res://qa/material.tres',resource_type:'StandardMaterial3D'}],
   ['create_script',{path:script,content:'extends Node2D\nvar counter := 1\n@export var target: Node2D\n'}],['attach_script',{...entry,script_path:script}],['set_node_reference',{...entry,property:'target',target_path:'Tiles',dry_run:true}],
   ['wire_signal',{...file,from_node:'Tiles',signal:'visibility_changed',to_node:'Holder',method:'_on_tiles_visibility_changed'}],['detach_script',entry],
   ['scaffold_entity',{scene_path:'res://qa/pawn.tscn',entity_name:'Pawn',movement:'none'}],['mp_diagnose',file],
   ['mp_wire_rpc',{script_path:script,method:'greet'}],['mp_add_spawner',{...file,spawn_path:'Holder'}],
   ['render_svg_asset',{svg_code:'<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="8" height="8" /></svg>',filename:'pixel.png'}],
   ['add_mesh_instance',{...live,parent_path:'.',mesh_type:'box',dry_run:true}],['add_gridmap',{...live,parent_path:'.',dry_run:true}],
   ['get_animation_tree_structure',{...live,node_path:'AnimationTree'}]);
 const tile={scene_path:'res://tiles.tscn',node_path:'Tiles',source_id:0,atlas_coords:{x:0,y:0},dry_run:true};
 const connect={...file,from_node:'Holder',signal:'visibility_changed',to_node:'.',method:'hide'};
 const rig={...live,node_path:'Rig',dry_run:true};
 const texture='res://new.svg', prop={...live,node_path:'Amber/Mesh',resource_path:'mesh',dry_run:true};
 await test(['instance_scene',{...base,instance_path:'res://other.tscn',dry_run:true}],
   ['connect_signal',connect],['disconnect_signal',connect],
   ['editor_batch_edit',{...file,operations:[{op:'add_node',parent_path:'.',node_type:'Sprite2D',node_name:'Hero'}]}],
   ['set_sprite_texture',{...file,node_path:'Hero',texture_type:'FromPath',texture_params:{path:texture}}],
   ['create_sprite_frames',{path:'res://qa/run.tres',animations:[{name:'run',texture,hframes:2}]}],
   ['edit_script',{edit:{type:'snippet_replace',file:script,old_snippet:'var counter := 1',new_snippet:'var counter := 2'},dry_run:true}],
   ['delete_file',{path:script,confirm:false,dry_run:true}],
   ['rename_file',{old_path:script,new_path:'res://qa/newname.gd',dry_run:true}],
   ['rename_symbol_text',{old_name:'counter',new_name:'steps',dry_run:true,root:script}],
   ['generate_onready_refs',file],['generate_property_forwarder',{script_path:script,property_name:'hp',target_expression:'$Status',target_property:'hp',type_hint:'int'}],
   ['mp_add_synchronizer',{...entry,parent_path:'Holder',properties:['.:position'],dry_run:true}],
   ['mp_scaffold_lobby',{script_path:'res://qa/lobby.gd'}],['mp_set_authority',{script_path:script,peer_id:1}],
   ['select_nodes',{...live,node_paths:['Amber']}],['set_main_scene',live],
   ['update_project_settings',{settings:{'qa/mark':1}}],
   ['configure_input_map',{operation:'add',action:'qa_walk'}],['configure_input_map',{operation:'remove',action:'qa_walk'}],
   ['setup_autoload',{operation:'add',name:'QAAgent',path:script}],['catalog_call',{name:'remove_autoload',args:{name:'QAAgent'}}],
   ['set_resource_property',{...prop,property_name:'resource_name',value:'qa'}],['save_resource_to_file',{...prop,save_to:'res://qa/mesh.tres'}],
   ['batch_set_property',{...live,node_paths:['Amber','Mint'],property_name:'visible',value:true,dry_run:true}],
   ['set_anchor_preset',{...live,node_path:'HUD/Title',preset:'center',dry_run:true}],
   ['set_mesh',{...live,node_path:'Amber/Mesh',mesh_type:'BoxMesh',dry_run:true}],
   ['set_collision_shape',{...live,node_path:'Amber/Shape',shape_type:'BoxShape3D',dry_run:true}],
   ['measure_node_distance',{...live,from_node_path:'Mint',to_node_path:'Amber'}],
   ['snap_node_to_grid',{...node,grid_size:1,dry_run:true}],['setup_collision',{...node,shape_type:'box',dry_run:true}],
   ['set_physics_layers',{...node,collision_layer:1,dry_run:true}],['set_collision_preset',{name:'qa',collision_layer:1,collision_mask:1}],
   ['apply_collision_preset',{...node,name:'qa'}],['add_audio_bus',{bus_name:'TestFX'}],
   ['tilemap_set_cell',{...tile,coords:{x:1,y:2}}],['tilemap_fill_rect',{...tile,from_coords:{x:0,y:0},to_coords:{x:1,y:1}}],
   ['tilemap_autotile',{...tile,cells:[{x:0,y:0}],mask_to_atlas:{0:{x:0,y:0}}}],
   ['setup_camera_3d',{...live,parent_path:'.',dry_run:true}],
   ['add_bone',{...rig,bone_name:'toe',parent_bone:'foot'}],['set_bone_pose',{...rig,bone_name:'foot',position:{x:0,y:1,z:0}}],
   ['set_theme_stylebox',{...theme,control_type:'Button',stylebox_name:'normal',style:{corner_radius:4}}],
   ['tilemap_set_terrain_cells',{scene_path:tile.scene_path,node_path:'Tiles',cells:[{x:0,y:0}],terrain_set:0,terrain:0,dry_run:true}],
   ['add_node',{...base,node_type:'AnimationPlayer',node_name:'Player'}],
   ['create_sprite_animation',{...file,node_path:'Player',sprite_path:'Hero',animation_name:'flip',texture,hframes:2,dry_run:true}],
   ['scaffold_state_machine',{...file,states:['idle','run'],out_dir:'res://qa/fsm'}],
   ['sync_localization',{csv_path:'res://strings.csv',dry_run:true}],['get_export_info',{preset_index:0}],
   ['render_scene_preview',{scene_path:'res://other.tscn',width:320,height:180,save_to:'res://.godot/preview.png'}],
   ['create_csharp_script',{path:'res://qa/TestScript.cs'}],
   ['open_in_godot',{path:scene_path}],['close_scene_tab',file],
   'rescan_filesystem',['wait',{ms:50}],['open_in_godot',{path,line:30}]);
 const anim={...live,node_path:'AnimationPlayer',animation_name:'Test'};
 await test(['create_animation',anim],['list_animations',{...live,node_path:'AnimationPlayer'}],
   ['add_animation_track',{...anim,track_type:'value',track_node_path:'Amber',property:'visible'}],
   ['set_animation_keyframe',{...anim,track_index:0,time:0,value:true}],['get_animation_info',anim],['remove_animation',{...anim,dry_run:true}]);
}
export async function runtime(call,group){
 const node_path='/root/Lab';
 const link={from_node_path:node_path+'/HUD/Play',signal:'pressed',to_node_path:node_path+'/HUD/Title',method:'hide'};
 for(const item of [['call_rpc_runtime',{node_path,method:'local_ping'}],['connect_signal_runtime',link],['disconnect_signal_runtime',link],['click_control_runtime',{text:'Done'}],
   ['tween_property_runtime',{node_path:node_path+'/View',property:'fov',final_value:50,duration:0.1}],
   ['play_animation_runtime',{node_path:node_path+'/AnimationPlayer',animation_name:'Test'}],'get_runtime_status','get_runtime_log','get_multiplayer_status',['await_condition',{node_path,condition:'node.ticks > 0'}],
   ['await_signal_runtime',{node_path,signal:'ticked'}],['monitor_properties',{node_path,properties:['ticks'],frames:8}],
   ['call_method_runtime',{node_path,method:'get_name'}],['seed_rng',{seed:42}],['time_scale',{scale:1}],
   ['list_signal_connections',{node_path,source:'runtime'}],['batch_runtime',{operations:[{tool:'get_focused_control',args:{}}]}],
   'start_input_recording','stop_input_recording',['assert_screen_text',{text:'Done'}]]){
   const [key,args]=typeof item==='string'?[item,{}]:item;
   await group('game.'+key,()=>call(key,args));
 }
}
