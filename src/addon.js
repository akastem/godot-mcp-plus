import fs from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const job='preload("res://addons/godot_mcp/runtime/job.gd")';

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
  for(const name of ['workbench.gd','watch.gd','script_profile.gd'])fs.copyFileSync(join(here,'scripts',name),join(dst,name));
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
  patch(projectTools,'["--path", project_dir, target])','PackedStringArray(["--path", project_dir, target]) + _editor_plugin.user_args())');
  // A started process can be stopped and its log read while it runs.
  patch(projectTools,'var argv := ["--path", temp_dir, "--headless", mode_flag,','var log_file := temp_dir.path_join(".godot/export.log")\n\tvar argv := ["--path", temp_dir, "--headless", "--log-file", log_file, mode_flag,');
  patch(projectTools,'var exit_code := OS.execute(OS.get_executable_path(), argv, out_lines, true, false)\n\t_rm_dir_recursive(temp_dir)',[
    'var pid := OS.create_process(OS.get_executable_path(), argv)',
    '_export_mutex.lock()',
    '_export_jobs[job_id]["log_file"] = log_file',
    '_export_mutex.unlock()',
    'var cancelled := false',
    'while pid > 0 and OS.is_process_running(pid):',
    '\tOS.delay_msec(100)',
    '\t_export_mutex.lock()',
    '\tvar stop: bool = _export_jobs[job_id].get("cancel", false)',
    '\t_export_mutex.unlock()',
    '\tif stop and not cancelled:',
    '\t\tcancelled = true',
    '\t\tOS.kill(pid)',
    'var exit_code := OS.get_process_exit_code(pid) if pid > 0 else -1',
    'out_lines.append(FileAccess.get_file_as_string(log_file))',
    '# A process that was just stopped may hold its files for a moment.',
    'for i in 20:',
    '\t_rm_dir_recursive(temp_dir)',
    '\tif not DirAccess.dir_exists_absolute(temp_dir): break',
    '\tOS.delay_msec(100)'].join('\n\t'));
  patch(projectTools,'job["status"] = "done" if (exit_code == 0 and written) else "failed"','job["status"] = "cancelled" if cancelled else ("done" if (exit_code == 0 and written) else "failed")');
  patch(projectTools,'\tvar status := str(job.get("status"))\n\tvar thread = job.get("thread")\n\tvar preset','\tif args.get("cancel", false) and job.status == "running":\n\t\tjob["cancel"] = true\n\tvar status := str(job.get("status"))\n\tvar log_file := str(job.get("log_file", ""))\n\tvar thread = job.get("thread")\n\tvar preset');
  patch(projectTools,'result[&"message"] = "Export still running…"','result[&"message"] = "Export still running…"\n\t\tresult[&"log_file"] = log_file');
  patch(projectTools,'func _clone_should_skip(rel: String) -> bool:',[
    'func _clone_should_skip(rel: String) -> bool:',
    '\tif rel == ".godot_mcp" or rel.begins_with(".godot/live-"): return true'].join('\n'));
  patch(projectTools,'DirAccess.copy_absolute(src_root.path_join(child_rel), d)',[
    'if DirAccess.copy_absolute(src_root.path_join(child_rel), d) != OK:',
    '\tda.list_dir_end()',
    '\treturn "Cannot copy " + child_rel'].join('\n\t\t\t\t\t'));
  // Warnings are no errors. They are dropped first when the list is too long.
  patch(projectTools,'var start := maxi(0, all_errors.size() - max_errors)\n\tvar errors := all_errors.slice(start)',[
    'var is_warning := func(e: Dictionary) -> bool: return e[&"severity"] == "warning"',
    'var warnings := all_errors.filter(is_warning).size()',
    'var surplus := maxi(0, all_errors.size() - max_errors)',
    'var errors: Array = []',
    'for entry: Dictionary in all_errors:',
    '\tif surplus > 0 and is_warning.call(entry):',
    '\t\tsurplus -= 1',
    '\telse:',
    '\t\terrors.append(entry)',
    'errors = errors.slice(surplus)'].join('\n\t'));
  patch(projectTools,'&"error_count": errors.size(),\n\t\t&"summary": "%d error(s) found" % errors.size()}',[
    '&"error_count": all_errors.size() - warnings,',
    '\t\t&"summary": "%d error(s) found" % (all_errors.size() - warnings)}',
    '\tif include_warnings:',
    '\t\tout[&"warning_count"] = warnings',
    '\t\tout[&"summary"] = "%d error(s), %d warning(s) found" % [all_errors.size() - warnings, warnings]',
    '\tif errors.size() < all_errors.size():',
    '\t\tout[&"omitted"] = all_errors.size() - errors.size()'].join('\n'));
  // A snippet that does not use both parameters is not a problem of the game.
  patch(runtime,'"extends RefCounted\\nfunc _mcp_eval(tree, node):\\n"','"extends RefCounted\\n@warning_ignore(\\"unused_parameter\\") func _mcp_eval(tree, node):\\n"');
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
    'var game_args := PackedStringArray()',
    'var _workbench: Node',
    'func _run_scene(_scene: String, args: PackedStringArray) -> PackedStringArray:',
    '\targs.append_array(extra_run_args)',
    '\targs.append_array(user_args())',
    '\treturn args',
    '# The game reads these with OS.get_cmdline_user_args(), which starts at the first separator.',
    'func user_args() -> PackedStringArray:',
    '\treturn game_args if game_args.is_empty() else PackedStringArray(["--"]) + game_args',
    'func _enter_tree() -> void:'].join('\n'));
  patch(plugin,'\t_tool_executor = ', '\t_workbench = preload("res://addons/godot_mcp/pro/workbench.gd").new()\n\tadd_child(_workbench)\n\t_workbench.setup(self)\n\t_tool_executor = ');
  patch(plugin,'await _tool_executor.execute_tool(tool_name, args)','await _workbench.dispatch(tool_name, args, _tool_executor.execute_tool)');
  // Events of the start are neither actions of the developer nor of the client.
  const activity=join(dir,'utils/activity_log.gd');
  patch(activity,'var _ring: Array = []','var starting := false\nvar _ring: Array = []');
  patch(activity,'_agent_deadline_ms else "human"','_agent_deadline_ms else ("startup" if starting else "human")');
  patch(plugin,'func _connect_awareness_signals() -> void:','func _connect_awareness_signals() -> void:\n\t_attach.watch_startup(_activity)');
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
  for(const name of ['job.gd','step.gd','strip.gd','ui_check.gd','picture.gd','shots.gd'])fs.copyFileSync(join(here,'scripts',name),join(dir,'runtime',name));
  patch(runtime,'if tool_name == "studio":',[
    'if tool_name == "take_screenshot" and args.has("count"):',
    '\t\t\t\tvar strip = preload("res://addons/godot_mcp/runtime/strip.gd").new()',
    '\t\t\t\tvar series: Dictionary = await strip.run(self,args)',
    '\t\t\t\t_send_async_result(rid, not series.has("error"), series)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name == "studio":'].join('\n'));
  patch(runtime,'if tool_name == "studio":',[
    'if tool_name == "ui_check":',
    '\t\t\t\tvar screens = preload("res://addons/godot_mcp/runtime/ui_check.gd").new()',
    '\t\t\t\tvar checked: Dictionary = await screens.run(self,args)',
    '\t\t\t\t_send_async_result(rid, not checked.has("error"), checked)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name == "studio":'].join('\n'));
  patch(runtime,'if tool_name == "studio":',[
    'if tool_name == "camera_shots":',
    '\t\t\t\tvar shots = preload("res://addons/godot_mcp/runtime/shots.gd").new()',
    '\t\t\t\tvar taken: Dictionary = await shots.run(self,args)',
    '\t\t\t\t_send_async_result(rid, not taken.has("error"), taken)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name == "studio":'].join('\n'));
  // The server tells the addon that the client no longer waits.
  patch(runtime,'\t\t"ping":\n',[
    '\t\t"tool_cancel":',
    '\t\t\tvar gone := str(msg.get("id", ""))',
    '\t\t\t'+job+'.stopped[gone] = true',
    '\t\t\t'+job+'.cancel_waiting(self, gone)',
    '\t\t"ping":\n'].join('\n'));
  patch(join(dir,'mcp_client.gd'),'\t\t"ping":\n','\t\t"tool_cancel":\n\t\t\t'+job+'.stopped[str(message.get(&"id", ""))] = true\n\t\t"ping":\n');
  patch(runtime,'func _send(msg: Dictionary) -> void:','func _send(msg: Dictionary) -> void:\n\tif msg.get("type") == "tool_result":\n\t\t'+job+'.rest(str(msg.get("id", "")))');
  patch(runtime,'\t\t\targs.erase("__proof")','\t\t\targs.erase("__proof")\n\t\t\t'+job+'.wake(rid, tool_name)\n\t\t\t'+job+'.current = rid\n\t\t\t'+job+'.send = _send');
  patch(join(dir,'mcp_client.gd'),'\t\t\targs.erase("__proof")','\t\t\targs.erase("__proof")\n\t\t\t'+job+'.current = request_id\n\t\t\t'+job+'.send = _send_message');
  // Smoke tests and bug replays wait for a process, a C# build for one of its own.
  const waits=job+'.child != null and '+job+'.child.over()';
  const child=join(dst,'commands/headless_commands.gd');
  patch(child,'stalled = is_stalled.is_valid()','stalled = '+waits+' or is_stalled.is_valid()');
  patch(child,'\tvar pid := OS.create_process(shell[0], shell[1])','\tif '+waits+':\n\t\tpaths.cleanup()\n\t\treturn error_internal("Cancelled")\n\tvar pid := OS.create_process(shell[0], shell[1])');
  const csharp=join(dst,'commands/csharp_commands.gd');
  patch(csharp,'func build(params: Dictionary) -> Dictionary:','func build(params: Dictionary) -> Dictionary:\n\tvar job = '+job+'.new()');
  patch(csharp,'if (Time.get_ticks_msec() - started) / 1000.0 >= timeout_sec and OS','if (job.over() or (Time.get_ticks_msec() - started) / 1000.0 >= timeout_sec) and OS');
  // A batch answers at once, a series needs time.
  const single='func _take_screenshot(args: Dictionary) -> Dictionary:';
  patch(runtime,single,single+'\n\tif args.has("count"):\n\t\treturn {"ok": false, "error": "A series of pictures does not work inside a batch, call take_screenshot directly"}');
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
