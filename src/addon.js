import fs from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));

// Godot MCP Pro 1.30.2 MIT addon only. No other transport, editor UI or server.
export function installWorkbench(dir,patch) {
  const dst=join(dir,'pro');
  fs.cpSync(join(here,'../vendor/pro'),dst,{recursive:true});
  for (const rel of fs.readdirSync(dst,{recursive:true})) {
    if(!rel.endsWith('.gd'))continue;
    const file=join(dst,rel);
    let code=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
    code=code.replaceAll('res://addons/godot_mcp/','res://addons/godot_mcp/pro/');
    // Keep only the replay hook and its helpers active. Never listen to file IPC.
    if(rel==='mcp_game_inspector_service.gd')code=code.replace('func _ready() -> void:', 'func _ready() -> void:\n\tset_process(false)\n\nfunc _unused_ready() -> void:');
    fs.writeFileSync(file,code);
  }
  for(const name of ['workbench.gd','watch.gd'])fs.copyFileSync(join(here,'scripts',name),join(dst,name));
  const plugin=join(dir,'plugin.gd'),runtime=join(dir,'runtime/mcp_runtime.gd');
  patch(plugin,'func _exit_tree() -> void:', 'func _exit_tree() -> void:\n\tif is_instance_valid(_workbench):\n\t\t_workbench.detach()\n\t\t_workbench.queue_free()');
  // Keep the save guards and the write journal around each batch operation.
  patch(join(dir,'tool_executor.gd'),'var r = await execute_tool(op_tool, op_args)',
    'var r = {&"ok":false, &"error":"Internal operation"} if op_tool.begins_with("workbench.") or op_tool.begins_with("visualizer.") else await get_parent()._workbench.dispatch(op_tool, op_args, execute_tool)');
  for (const kind of ['action','group','emit']){
    const loop='for m in re_'+kind+'.search_all(text):';
    patch(join(dir,'tools/analysis_tools.gd'),loop,loop+'\n\t\t\tif not text.substr(m.get_end()).strip_edges().left(1) in [")", ","]:\n\t\t\t\tcontinue');
  }
  const scripts=join(dir,'tools/script_tools.gd');
  patch(scripts,'if not confirm:', 'if not confirm and not _dry_run:');
  patch(scripts,'if create_backup:', 'if create_backup and not _dry_run:');
  // Save the actual generated InputEvents, including their frame numbers.
  const smoke=join(dst,'commands/smoke_commands.gd');
  patch(join(dst,'mcp_smoke_session.gd'),'_known_events[event.get_instance_id()] = event','_known_events[event.get_instance_id()] = event\n\t_write_event(event, Engine.get_process_frames(), "in", _how)');
  patch(smoke,'"actions": _own_actions()', '"actions": params.get("actions", _own_actions()), "routes": []');
  patch(smoke,'return _read_run(state, out, shots, result["result"], request)',[
    'var run := _read_run(state, out, shots, result["result"], request)',
    'if not request.get("alone",false):',
    '\tstate.routes.append({"file":out,"seed":request.seed})',
    'return run'].join('\n\t'));
  patch(smoke,'return _report(state, main, all_scenes, (Time.get_ticks_msec() - started) / 1000.0)',[
    'var report := _report(state, main, all_scenes, (Time.get_ticks_msec() - started) / 1000.0)',
    'if report.has("result"):',
    '\treport.result.routes = state.routes',
    '\tif params.get("save_routes",false) or not report.result.ok or report.result.has("look_at"):',
    '\t\tfor route in state.routes:',
    '\t\t\t_save_route(route,main)',
    'return report'].join('\n\t'));
  fs.appendFileSync(smoke,fs.readFileSync(join(here,'scripts/route.gd.inc'),'utf8'));
  // A single filesystem scan after all scripts and scene nodes are ready.
  const sceneBase=join(dir,'tools/scene_tool_base.gd');
  patch(sceneBase,'func _refresh_filesystem() -> void:', 'var _defer_scans := false\nfunc _refresh_filesystem() -> void:\n\tif _defer_scans: return');
  patch(sceneBase,'func _refresh_and_reload(scene_path: String) -> void:', 'func _refresh_and_reload(scene_path: String) -> void:\n\tif _defer_scans: return');
  const scaffold='func scaffold_state_machine(args: Dictionary) -> Dictionary:';
  patch(join(dir,'tools/scene_tools.gd'),scaffold,[scaffold,
    '\t_defer_scans = true',
    '\tvar result := _build_state_machine(args)',
    '\t_defer_scans = false',
    '\t_refresh_filesystem()',
    '\treturn result',
    'func _build_state_machine(args: Dictionary) -> Dictionary:'].join('\n'));
  patch(join(dir,'tools/project_tools.gd'),'var mode_flag := "--export-debug" if debug else "--export-release"',
    'var mode_flag := "--export-pack" if artifact_abs.get_extension().to_lower() == "pck" else ("--export-debug" if debug else "--export-release")');
  const projectTools=join(dir,'tools/project_tools.gd');
  patch(projectTools,'func _clone_should_skip(rel: String) -> bool:',[
    'func _clone_should_skip(rel: String) -> bool:',
    '\tif rel == ".godot_mcp" or rel.begins_with(".godot/live-"): return true'].join('\n'));
  patch(projectTools,'DirAccess.copy_absolute(src_root.path_join(child_rel), d)',[
    'if DirAccess.copy_absolute(src_root.path_join(child_rel), d) != OK:',
    '\tda.list_dir_end()',
    '\treturn "Cannot copy " + child_rel'].join('\n\t\t\t\t\t'));
  const reparent='func _reparent_node(node: Node, parent: Node, owners: Dictionary, index: int) -> void:';
  patch(join(dir,'tools/scene_tools.gd'),reparent,reparent+'\n\tfor owned: Node in owners:\n\t\towned.owner = null');
  // NavigationServer requires a node inside SceneTree even for offline bakes.
  const navigation=join(dir,'tools/navigation_tools.gd');
  for(const method of ['bake_navigation_polygon','bake_navigation_mesh']){
    const bake='target.call(&"'+method+'", false)';
    patch(navigation,bake,[
      'var preview: SubViewport',
      'if not root.is_inside_tree():',
      '\tpreview = SubViewport.new()',
      '\tpreview.own_world_3d = true',
      '\tpreview.world_2d = World2D.new()',
      '\tpreview.process_mode = Node.PROCESS_MODE_DISABLED',
      '\tpreview.render_target_update_mode = SubViewport.UPDATE_DISABLED',
      '\tadd_child(preview)',
      '\tpreview.add_child(root)',
      bake,
      'if preview:',
      '\tpreview.remove_child(root)',
      '\tpreview.free()'
    ].join('\n\t\t'));
  }
  patch(plugin,'func _enter_tree() -> void:',[
    'var extra_run_args := PackedStringArray()',
    'var _workbench: Node',
    'func _run_scene(_scene: String, args: PackedStringArray) -> PackedStringArray:',
    '\targs.append_array(extra_run_args)',
    '\treturn args',
    'func _enter_tree() -> void:'].join('\n'));
  patch(plugin,'\t_tool_executor = ', '\t_workbench = preload("res://addons/godot_mcp/pro/workbench.gd").new()\n\tadd_child(_workbench)\n\t_workbench.setup(self)\n\t_tool_executor = ');
  patch(plugin,'await _tool_executor.execute_tool(tool_name, args)','await _workbench.dispatch(tool_name, args, _tool_executor.execute_tool)');
  const center='var center := control.get_global_rect().get_center()';
  patch(runtime,center,[center,
    'if control is BaseButton and control.disabled:',
    '\treturn {"ok":false,"error":"Disabled button: "+node_path}',
    'var viewport := control.get_viewport()',
    'var hover := InputEventMouseMotion.new()',
    'hover.position = control.get_global_transform_with_canvas() * (control.size * 0.5)',
    'hover.global_position = hover.position',
    'viewport.push_input(hover,true)',
    'var hit := viewport.gui_get_hovered_control()',
    'if not is_instance_valid(control) or not hit or (hit != control and not control.is_ancestor_of(hit)):',
    '\treturn {"ok":false,"error":"Control is covered or outside viewport: "+node_path}',
    'center = viewport.get_final_transform() * hover.position'].join('\n\t'));
  patch(runtime,'func _ready() -> void:',[
    'func _enter_tree() -> void:',
    '\tif OS.has_feature("editor") and not OS.get_environment("GODOT_LIVE_PROOF").is_empty() and not OS.get_cmdline_user_args().has("--no-mcp"):',
    '\t\tvar hook = preload("res://addons/godot_mcp/pro/mcp_game_inspector_service.gd").new()',
    '\t\tadd_child(hook)',
    '\t\tif OS.get_environment("GODOT_MCP_FROZEN") == "1":',
    '\t\t\tset_meta("mcp_frozen", true)',
    '\t\t\tget_tree().paused = true',
    'func _ready() -> void:'].join('\n'));
  patch(runtime,'if not OS.has_feature("editor") or ', 'if OS.has_environment("GODOT_MCP_HEADLESS_CHILD") or OS.has_environment("GODOT_MCP_REPRO") or not OS.has_feature("editor") or ');
  fs.copyFileSync(join(here,'scripts/step.gd'),join(dir,'runtime/step.gd'));
  patch(runtime,'if tool_name == "studio":',[
    'if tool_name == "step_frames" and (has_meta("mcp_frozen") or args.has("until") or args.has("freeze") or args.has("sequence")):',
    '\t\t\t\tvar step = preload("res://addons/godot_mcp/runtime/step.gd").new()',
    '\t\t\t\tvar stepped: Dictionary = await step.run(self,args)',
    '\t\t\t\t_send_async_result(rid, not stepped.has("error"), stepped)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name == "studio":'].join('\n'));
  patch(runtime,'if tool_name == "studio":',[
    'if tool_name == "watch":',
    '\t\t\t\tvar watch = preload("res://addons/godot_mcp/pro/watch.gd").new()',
    '\t\t\t\tvar watched: Dictionary = await watch.run(self,args)',
    '\t\t\t\t_send_async_result(rid, not watched.has("error"), watched)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name == "studio":'].join('\n'));
}
