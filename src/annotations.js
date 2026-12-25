// MCP hints for tools that Bridge does not annotate itself.
// read: nothing in the project or the game stays changed. Probes that alter the
// picture and restore it count as read, as do captures saved under .godot.
const names=s=>s.trim().split(/\s+/);
const read=names(`
  pixel_inspect render_debug z_fighting_scan shadow_analyze motion_analyze artifact_bisect scene_search scene_measure
  placement_validate performance_breakdown geometry_audit cascade_profile overdraw_analyze drawcall_analyze lod_analyze
  memory_analyze quality_optimizer animation_inspect audio_analyze audio_timeline_record capabilities_check review_report
  foot_sliding_check
  shader_compile_check shader_preview shader_variants shader_parameter_sweep shader_debug_view shader_benchmark
  flicker_measure light_inventory fx_inspect light_meter gpu_profile fx_compare light_trace
  status performance_measure intersection_scan
  wait_for_import get_unsaved_state get_editor_camera find_broken_references checkpoint_list checkpoint_diff
  get_class_reference repro_list project_audit ui_check
  cli_get_debug_output cli_get_godot_version cli_list_projects cli_get_project_info cli_get_uid
  catalog_find`);
// Changes only memory, the view or new files, and is easy to take back.
const change=names(`
  object_snap scene_scatter scene_batch_edit game_checkpoint player_record player_replay interaction_test navigation_test
  game_regression animation_scrub animation_collision transaction review_run review_plan shader_library shader_hot_reload fx_edit fx_apply
  open scenario_run set_game_camera set_editor_camera focus_node checkpoint_create watch script_profile
  cancel_job setup_ik_modifier set_blend_tree_node set_tree_parameter repro_finish repro_replay
  cli_launch_editor cli_run_project cli_stop_project catalog_groups`);
// Can overwrite saved files or run arbitrary operations.
const overwrite=names(`
  execute_editor_script repro_record repair_references cross_scene_set_property checkpoint_restore camera_shots close_editor lint_gdscript run_smoke_test
  cli_create_scene cli_add_node cli_load_sprite cli_export_mesh_library cli_save_scene cli_update_project_uids catalog_call`);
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
