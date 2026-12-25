@tool
extends Node

# Single editor entry point for Bridge and the selected MIT commands.
const Resources := preload("res://addons/godot_mcp/pro/utils/resource_files.gd")
const Job := preload("res://addons/godot_mcp/runtime/job.gd")
const Effects := preload("res://addons/godot_mcp/pro/utils/tool_effects.gd")
var panel: Control
var commands := {}
var history: Node
var scenes: Node
var plugin: EditorPlugin
var expected := ""

func setup(owner_plugin: EditorPlugin) -> void:
	plugin = owner_plugin
	for family in ["scene", "resource", "reference", "checkpoint", "editor", "batch", "animation_tree", "class_reference", "gdscript_lint", "smoke", "repro", "csharp"]:
		var handler: Node = load("res://addons/godot_mcp/pro/commands/%s_commands.gd" % family).new()
		handler.editor_plugin = plugin
		add_child(handler)
		if family == "scene":
			scenes = handler
		elif family == "checkpoint":
			history = handler
		commands.merge(handler.get_commands())
	commands.script_profile = func(args): return await preload("res://addons/godot_mcp/pro/script_profile.gd").new().run(plugin, args)

	panel = preload("res://addons/godot_mcp/pro/ui/history_tab.gd").new()
	plugin.add_control_to_bottom_panel(panel,"MCP History")
	panel.setup(history)

func detach() -> void:
	if is_instance_valid(panel):
		plugin.remove_control_from_bottom_panel(panel)
		panel.queue_free()

func failure(problem: Dictionary) -> Dictionary:
	return {"ok":false, "error":str(problem.error.message), "details":problem.error.get("data", {})}

# Godot 4.7.2 ScriptEditorDebugger::set_breakpoint detaches both TreeItems
# on removal. Remember only IDs from the debugger's own breakpoint widget.
# An ID may be invalid after DAP completes (including on patched engines).
var breakpoint_rows := {}

func _track_breakpoints(finish: bool) -> Dictionary:
	var freed := 0
	var version := Engine.get_version_info()
	if version.major != 4 or version.minor != 7 or version.patch != 2:
		return {"ok":true,"freed":0}
	if finish:
		for id in breakpoint_rows:
			var row := instance_from_id(id) as TreeItem
			if row and not row.get_parent() and not row.get_tree() and row.get_child_count() == 0:
				row.free()
				freed += 1
		breakpoint_rows.clear()
		return {"ok":true,"freed":freed}
	for widget: Tree in EditorInterface.get_base_control().find_children("*","Tree",true,false):
		if not widget.get_root():
			continue
		if widget.theme_type_variation != &"TreeSecondary" or not widget.column_titles_visible:
			continue
		if not widget.find_parent("Debugger"):
			continue
		for file: TreeItem in widget.get_root().get_children():
			if not file.get_text(0).begins_with("res://"):
				continue
			for line: TreeItem in file.get_children():
				if line.has_meta("line"):
					breakpoint_rows[line.get_instance_id()] = true
					breakpoint_rows[file.get_instance_id()] = true
	return {"ok":true,"tracked":breakpoint_rows.size()}

## Quits an editor that the server has started, also in an earlier session.
func _close_editor(args: Dictionary, execute: Callable) -> Dictionary:
	if OS.get_environment("GODOT_LIVE_MANAGED") != "1":
		return {"ok":false,"error":"The developer opened this editor, so it is not closed from here. Ask them to close it."}
	var state: Dictionary = (await commands.get_unsaved_state.call({})).result
	var unsaved := {}
	for key in ["unsaved_scenes","unsaved_scripts","buffers_differ_from_disk","untitled_open_scenes"]:
		if state.get(key):
			unsaved[key] = state[key]
	# Null means that this Godot cannot tell.
	if state.unsaved_scenes == null:
		unsaved.unsaved_scenes = "unknown"
	if not unsaved.is_empty() and not args.get("discard_unsaved",false):
		return {"ok":false,"error":"Unsaved changes would be lost. Save them with live_save_scene, or pass discard_unsaved=true if the developer agrees.","unsaved":unsaved}
	await execute.call("stop_scene",{})
	# The answer has to leave first.
	get_tree().create_timer(0.5,true,false,true).timeout.connect(get_tree().quit)
	return {"ok":true,"discarded":unsaved}

func dispatch(method: String, args: Dictionary, execute: Callable) -> Dictionary:
	var job := Job.new()
	if method == "workbench._editor_ports":
		return preload("res://addons/godot_mcp/attach.gd").ports()
	if method == "workbench.close_editor":
		return await _close_editor(args, execute)
	if method == "workbench._breakpoint_rows":
		return _track_breakpoints(args.get("finish",false))
	var extra := method.begins_with("workbench.")
	var key := method.trim_prefix("workbench.")
	if key == "cross_scene_set_property" and not args.has("dry_run"):
		args.dry_run = true
	var saving := key == "save_scene"
	var front := EditorInterface.get_edited_scene_root()
	var path := front.scene_file_path if front else ""
	if expected.is_empty():
		expected = path
	var previous_hash := ""
	if saving:
		previous_hash = FileAccess.get_md5(path) if FileAccess.file_exists(path) else ""
		var intended := str(args.get("scene_path", expected))
		if path.is_empty() or intended != path:
			return {"ok":false,"error":"Save refused. Expected %s, active %s. Open the intended tab first." % [intended, path]}
		args = {"path":path}
	if extra and args.has("scene_path") and path != args.scene_path:
		return {"ok":false,"error":"Select the intended scene first"}
	if key == "focus_node" and args.get("from_game",false):
		var rel := NodePath(str(args.node_path))
		if rel.is_absolute() or ".." in str(rel).split("/"):
			return {"ok":false,"error":"Expected scene relative node path"}
		if not front or not front.has_node(rel):
			return {"ok":true,"matched":false,"runtime_only_or_other_scene":true,"scene":path,"node_path":str(rel),"position":args.get("position")}
	if key == "lint_gdscript":
		args["lsp_port"] = preload("res://addons/godot_mcp/attach.gd").ports().lsp
	var effect := Effects.of(key, args)
	var write: bool = effect != Effects.READ and not args.get("dry_run",false)
	if not extra and not saving:
		write = not args.get("dry_run",false) and (key.begins_with("visualizer._internal_") or key in execute.get_object()._DESTRUCTIVE_TOOLS or key in ["run_scene","undo_last","redo_last","restart_editor"])
	if (write or args.get("apply",false) or args.get("apply_fixes",false) or args.has("undo")) and OS.get_environment("GODOT_MCP_READ_ONLY").to_lower() == "true":
		return {"ok":false,"error":"Read-only editor session"}
	var ticket := {}
	if write:
		if not await history.files_settled(true, 15000):
			return failure(history.error_files_unsettled())
		if front != EditorInterface.get_edited_scene_root() and (saving or extra):
			return {"ok":false,"error":"The current scene changed during the operation"}
		if key in ["run_scene","restart_editor","export_project"]:
			var blocked: Dictionary = scenes.guard_save_before_play()
			if blocked.has("error"):
				return failure(blocked)
		# Bridge may edit a closed scene on disk as well as an open tab.
		var action := key if extra or saving else ("play_scene" if key == "run_scene" else "bridge_" + key)
		var tracked := args.duplicate()
		if action.begins_with("bridge_"):
			if key in ["create_script","edit_script","create_shader","edit_shader","create_resource"]:
				action = key
				if key == "edit_script":
					tracked.path = args.get("edit",{}).get("file","")
				elif key in ["create_shader","edit_shader"]:
					tracked.path = args.get("shader_path","")
			elif args.has("scene_path"):
				tracked.save_path = args.scene_path
			elif key in ["delete_file","create_csharp_script"]:
				tracked.save_path = args.get("path","")
		ticket = await history.before(action,tracked)
		if ticket.has("error"):
			return failure(ticket)
		Resources.look(true)
	var response: Dictionary
	if (saving or extra) and front != EditorInterface.get_edited_scene_root() and write:
		history.not_begun(ticket)
		return {"ok":false,"error":"Scene changed while creating checkpoint"}
	if extra or saving:
		if not commands.has(key):
			return {"ok":false,"error":"Unregistered operation"}
		# Commands that start a Godot of their own. Only one of them runs at a time,
		# so a cancellation cannot stop the process of another command.
		var starts: bool = key in ["run_smoke_test","repro_replay","repro_finish"]
		if starts and Job.child:
			return {"ok":false,"error":"Another smoke test or repro command is still running"}
		if starts:
			Job.child = job
		Job.current = job.id
		response = await commands[key].call(args)
		if starts:
			Job.child = null
		if write:
			history.after(ticket,response)
		if job.over():
			return {"ok":false,"error":Job.CANCELLED}
		if response.has("error"):
			return failure(response)
		var data: Dictionary = response.result
		if saving:
			data.scene_path = path
			data.changed = previous_hash != FileAccess.get_md5(path)
		if key == "open_scene":
			expected = str(args.path)
		if key == "focus_node":
			data.matched = true
			data.hit_position = args.get("position")
		if data.has("ok"):
			data.passed = data.ok
		data.ok = true
		return data
	# The game inherits the variable, so it is frozen before its first frame.
	if key == "run_scene":
		var game_args := PackedStringArray(args.get("game_args",[]))
		if not game_args.is_empty() and args.get("attach_debugger",true) and Engine.get_version_info().hex < 0x040600:
			return {"ok":false,"error":"game_args needs Godot 4.6 or newer, or attach_debugger=false"}
		# Godot adds the arguments of the project behind these, where it no longer reads its own options.
		var own := str(ProjectSettings.get_setting("editor/run/main_run_args","")).strip_edges()
		if not game_args.is_empty() and args.get("attach_debugger",true) and not own.is_empty() and not own.get_slice(" ",0) in ["--","++"]:
			return {"ok":false,"error":"The project setting editor/run/main_run_args has engine options that would be ignored together with game_args: " + own + ". Pass attach_debugger=false to start without them."}
		plugin.game_args = game_args
		OS.set_environment("GODOT_MCP_FROZEN","1" if args.get("frozen",false) else "")
	var result: Dictionary = await execute.call(key,args)
	if key == "run_scene":
		plugin.game_args = PackedStringArray()
		OS.set_environment("GODOT_MCP_FROZEN","")
	if key == "stop_scene":
		# The end of the old game would also stop one that starts too early.
		var gone := Time.get_ticks_msec() + 3000
		while Time.get_ticks_msec() < gone and plugin._debugger_watch and plugin._debugger_watch.get_sessions().any(func(s): return s.is_active()):
			await get_tree().process_frame
	if write:
		history.after(ticket,{"result":result} if result.get("ok",false) else result)
	if result.get("ok",false) and (key == "open_in_godot" or result.get("live_editor_scene",false)):
		var root := EditorInterface.get_edited_scene_root()
		expected = root.scene_file_path if root else ""
	return result


