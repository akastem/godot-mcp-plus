extends RefCounted
## Exact stepping of the running game. The frame signals fire before any node is
## processed, so pausing right after the signal lets nodes and physics run for
## exactly the requested number of frames.

const Job := preload("res://addons/godot_mcp/runtime/job.gd")
const FROZEN := &"mcp_frozen"
const GAME_PAUSED := &"mcp_game_paused"

func run(runtime: Node, args: Dictionary) -> Dictionary:
	var tree := runtime.get_tree()
	var job := Job.new()
	var limit := int(args.get("frames", 600 if args.has("until") else 1))
	var mode := str(args.get("mode", "physics"))
	if limit < 0 or limit > 3600 or mode not in ["physics", "process"]:
		return {"error": "Expected frames 0..3600 and mode physics or process"}
	var node: Node = null
	if args.has("node_path"):
		node = runtime._resolve_runtime_node(str(args.node_path))
		if not node:
			return {"error": "Node not found: " + str(args.node_path)}
	var until: Expression = null
	if args.has("until"):
		until = Expression.new()
		if until.parse(str(args.until), ["tree", "node"]) != OK:
			return {"error": "Cannot parse until: " + until.get_error_text(), "hint": "An expression such as node.is_on_floor(), without return"}
	var inputs := {}
	for item: Dictionary in args.get("sequence", []):
		var at := int(item.get("at_frame", 0))
		if at < 0 or at >= limit or not item.get("event") is Dictionary or not runtime._build_input_event(item.event):
			return {"error": "Invalid input event or at_frame outside frames"}
		inputs.get_or_add(at, []).append(item)

	var frozen := runtime.has_meta(FROZEN)
	var freeze := bool(args.get("freeze", frozen))
	var tick: Signal = tree.physics_frame if mode == "physics" else tree.process_frame
	await tick
	if frozen:
		tree.paused = runtime.get_meta(GAME_PAUSED, false)
	var done := 0
	var met := false
	var value: Variant = null
	var problem := ""
	while true:
		if job.over(-1 if args.has("quiet") else done, limit):
			problem = Job.CANCELLED
			for at: int in inputs:
				if at >= done:
					Job.release(runtime, inputs[at])
			break
		if until:
			if args.has("node_path") and not is_instance_valid(node):
				problem = "The node was freed at frame %d" % done
				break
			value = until.execute([tree, node], null, false)
			if until.has_execute_failed():
				problem = "until failed: " + until.get_error_text()
				break
			if value:
				met = true
				break
		if done >= limit:
			break
		for item: Dictionary in inputs.get(done, []):
			runtime._send_input(item)
		if inputs.has(done):
			Input.flush_buffered_events()
		await tick
		done += 1
	if freeze:
		# The game may have paused itself. The next step gives that state back.
		runtime.set_meta(GAME_PAUSED, tree.paused)
		runtime.set_meta(FROZEN, true)
		tree.paused = true
	elif frozen:
		runtime.remove_meta(FROZEN)
	if not problem.is_empty():
		return {"error": problem, "frames": done, "frozen": freeze}
	var result := {"frames": done, "mode": mode, "frozen": freeze}
	if until:
		result.met = met
		result.value = value if value == null or value is bool or value is int or value is float or value is String else str(value)
	return result
