// MCP hints for tools that Bridge does not annotate itself.
// read: nothing in the project or the game stays changed. Probes that alter the
// picture and restore it count as read, as do captures saved under .godot.
const names=s=>s.trim().split(/\s+/);
const read=names(`
  pixel_inspect render_debug z_fighting_scan shadow_analyze motion_analyze artifact_bisect scene_search scene_measure
  placement_validate performance_breakdown geometry_audit cascade_profile overdraw_analyze drawcall_analyze lod_analyze
  memory_analyze quality_optimizer animation_inspect audio_analyze audio_timeline capabilities review_report
  foot_sliding_check
  shader_compile_check shader_preview shader_variants shader_parameter_sweep shader_debug_view shader_benchmark
  flicker light_inventory fx_inspect light_meter gpu_profile fx_compare light_ray
  status performance intersections
  wait_for_import get_unsaved_state get_editor_camera find_broken_references checkpoint_list checkpoint_diff
  get_class_reference repro_list project_audit ui_check
  get_debug_output get_godot_version list_projects get_project_info get_uid
  catalog_find`);
// Changes only memory, the view or new files, and is easy to take back.
const change=names(`
  object_snap scene_scatter scene_batch_edit game_checkpoint player_record player_replay interaction_test navigation_test
  game_regression animation_scrub animation_collision transaction batch review_plan shader_library shader_hot_reload fx_editor fx_apply
  open scenario camera set_editor_camera focus_node checkpoint_create watch script_profile
  cancel_job setup_ik_modifier set_blend_tree_node set_tree_parameter repro_finish repro_replay
  launch_editor run_project stop_project catalog_groups`);
// Can overwrite saved files or run arbitrary operations.
const overwrite=names(`
  execute_editor_script repro_record repair_references cross_scene_set_property checkpoint_restore lint_gdscript run_smoke_test
  create_scene add_node load_sprite export_mesh_library save_scene update_project_uids catalog_call`);
const table=new Map([
  ...read.map(k=>[k,{readOnlyHint:true}]),
  ...change.map(k=>[k,{readOnlyHint:false,destructiveHint:false}]),
  ...overwrite.map(k=>[k,{readOnlyHint:false,destructiveHint:true}])
]);
export function annotate(key,tool){
  const annotations=tool.annotations??table.get(key);
  if(!annotations)throw Error('Missing annotations for '+key);
  return {...tool,annotations:{openWorldHint:false,...annotations}};
}
