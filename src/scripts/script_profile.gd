@tool
extends RefCounted
## Which GDScript functions take the time of the running game. The numbers come
## from the profiler of the engine: the game measures, the debugger of the
## editor receives. The Profiler tab uses the same data.

const Job := preload("res://addons/godot_mcp/runtime/job.gd")
const OWN := "res://addons/godot_mcp/"
const MAX_FUNCTIONS := 512

## Everything is added up on arrival, so a long measurement neither fills the
## memory nor blocks the editor at its end.
var names := {}
var ours := {}
var total := {}
var frame_ms := []
var script_ms := []
var worst := {}
var finished := false

func run(plugin: EditorPlugin, args: Dictionary) -> Dictionary:
	var job := Job.new()
	var link := EditorDebuggerPlugin.new()
	plugin.add_debugger_plugin(link)
	var problem := await _measure(link, job, float(args.get("seconds", 3)), bool(args.get("native", false)))
	plugin.remove_debugger_plugin(link)
	if not problem.is_empty():
		return {"error": {"message": problem}}
	return {"result": _report(args)}

func _measure(link: EditorDebuggerPlugin, job: RefCounted, seconds: float, native: bool) -> String:
	var tree: SceneTree = Engine.get_main_loop()
	var active := link.get_sessions().filter(func(s): return s.is_active())
	if active.is_empty():
		return "No game runs under the debugger of the editor. Start it with live_run_scene."
	var session: EditorDebuggerSession = active[0]
	if session.is_breaked():
		return "The game is stopped at a breakpoint or an error. Continue it first."
	var debuggers := EditorInterface.get_base_control().find_children("*", "ScriptEditorDebugger", true, false)
	for debugger in debuggers:
		if not debugger.has_signal("debug_data"):
			return "This Godot version does not hand out the data of its profiler."
		debugger.connect("debug_data", _receive)
	session.toggle_profiler("servers", true, [MAX_FUNCTIONS, native])
	var started := Time.get_ticks_msec()
	var limit := int(seconds * 1000)
	var problem := ""
	while true:
		var passed := Time.get_ticks_msec() - started
		if job.over(passed / 1000, int(seconds), "second"):
			problem = Job.CANCELLED
		elif not session.is_active():
			problem = "The game stopped during the measurement."
		elif session.is_breaked():
			problem = "The game stopped at a breakpoint or an error during the measurement."
		if not problem.is_empty() or passed >= limit:
			break
		await tree.process_frame
	# Also after a problem: the profiler slows the game down.
	if session.is_active():
		session.toggle_profiler("servers", false, [])
	started = Time.get_ticks_msec()
	while problem.is_empty() and not finished and Time.get_ticks_msec() - started < 3000:
		await tree.process_frame
	for debugger in debuggers:
		if is_instance_valid(debugger):
			debugger.disconnect("debug_data", _receive)
	if problem.is_empty() and not finished:
		return "The game sent no profiler data. Is it busy or stopped?"
	return problem

func _receive(message: String, data: Array) -> void:
	match message:
		"servers:function_signature":
			names[int(data[1])] = str(data[0])
			if str(data[0]).begins_with(OWN):
				ours[int(data[1])] = true
		"servers:profile_frame":
			_add(data)
		"servers:profile_total":
			# Its sums are wrong in Godot 4.8: the time of a frame is added many times.
			finished = true

## Layout: frame, frame time, process, physics, physics step, script time, number
## of servers, name and size and values of each, then the functions, 5 values each.
func _add(data: Array) -> void:
	var at := 7
	for i in int(data[6]):
		at += 2 + int(data[at + 1])
	var game := 0.0
	var first := at + 1
	var last := first + int(data[at])
	for i in range(first, last, 5):
		if data[i + 1] <= 0:
			continue
		var id := int(data[i])
		var sum: Array = total.get_or_add(id, [0, 0.0, 0.0])
		sum[0] += int(data[i + 1])
		sum[1] += data[i + 2] * 1000.0
		sum[2] += data[i + 3] * 1000.0
		if not ours.has(id):
			game += data[i + 2] * 1000.0
	frame_ms.append(data[1] * 1000.0)
	script_ms.append(game)
	if worst.is_empty() or game > worst.script_ms:
		worst = {"frame": data[0], "script_ms": game, "data": data.slice(first, last)}

func _describe(id: int) -> Dictionary:
	var signature := str(names.get(id, "?"))
	var parts := signature.split("::")
	if parts.size() < 3 or not parts[1].is_valid_int():
		return {"function": signature}
	var info := {"function": "::".join(parts.slice(2)), "file": parts[0]}
	# Methods of the engine come with the script that called them and line 0.
	info.merge({"line": int(parts[1])} if int(parts[1]) > 0 else {"native": true})
	return info

func _statistics(values: Array) -> Dictionary:
	values.sort()
	return {"mean": snappedf(values.reduce(func(a, b): return a + b, 0.0) / values.size(), 0.001),
		"p95": snappedf(values[ceili(0.95 * values.size()) - 1], 0.001), "max": snappedf(values.back(), 0.001)}

func _report(args: Dictionary) -> Dictionary:
	if frame_ms.is_empty():
		return {"frames": 0, "functions": [], "note": "No frame was finished. Measure longer."}
	var count := float(frame_ms.size())
	var order := "total" if args.get("sort", "self") == "total" else "self"
	var filter := str(args.get("path", ""))
	var own := 0.0
	var all := 0.0
	var rows := []
	for id: int in total:
		var info := _describe(id)
		var row := {"calls": total[id][0], "self": total[id][1], "total": total[id][2]}
		if ours.has(id):
			own += row.self
			continue
		all += row.self
		if filter.is_empty() or str(info.get("file", "")).begins_with(filter):
			rows.append(row.merged(info))
	rows.sort_custom(func(a, b): return a[order] > b[order])
	var limit := int(args.get("limit", 20))
	var functions := rows.slice(0, limit).map(func(row): return _row(row, count, all))
	# The slowest frame shows what an average hides.
	var top := []
	for i in range(0, worst.data.size(), 5):
		var id := int(worst.data[i])
		if worst.data[i + 1] > 0 and not ours.has(id):
			top.append({"calls": int(worst.data[i + 1]), "self": worst.data[i + 2] * 1000.0, "total": worst.data[i + 3] * 1000.0}.merged(_describe(id)))
	top.sort_custom(func(a, b): return a.self > b.self)
	return {"seconds": args.get("seconds", 3), "frames": frame_ms.size(),
		"frame_ms": _statistics(frame_ms),
		"script_ms": _statistics(script_ms),
		"functions": functions, "functions_total": rows.size(), "truncated": rows.size() > limit,
		"worst_frame": {"frame": worst.frame, "script_ms": snappedf(worst.script_ms, 0.001),
			"functions": top.slice(0, 5).map(func(row): return _row(row))},
		"addon_ms_per_frame": snappedf(own / count, 0.001)}

func _row(row: Dictionary, count := 0.0, all := 0.0) -> Dictionary:
	var result := {"function": row.function}
	if row.has("file"):
		result.file = row.file
		result.merge({"line": row.line} if row.has("line") else {"native": true})
	result.merge({"calls": row.calls, "self_ms": snappedf(row.self, 0.001), "total_ms": snappedf(row.total, 0.001)})
	if count > 0:
		result.merge({"self_ms_per_frame": snappedf(row.self / count, 0.001), "share": snappedf(100.0 * row.self / maxf(all, 0.000001), 0.1)})
	return result
