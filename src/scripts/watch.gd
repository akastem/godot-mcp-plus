extends RefCounted

const Job := preload("res://addons/godot_mcp/runtime/job.gd")

var events := []
var overflow := false
var frame := 0

func note(a=null,b=null,c=null,d=null,e=null,f=null,g=null,h=null,i=null,j=null):
	var data := [a,b,c,d,e,f,g,h,i,j]
	for n in range(8,-1,-1):
		if data[n] is Dictionary and data[n].has("_watch"):
			if events.size() < 512:
				events.append({"frame":frame,"source":data[n]._watch,"args":data.slice(0,n)})
			else:
				overflow = true
			return

# The expected value comes from JSON, where a vector is a list or an object.
# Comparing those with == stops the script, and the caller never gets an answer.
func matches(actual: Variant, expected: Variant) -> bool:
	if (actual is int or actual is float) and (expected is int or expected is float):
		return is_equal_approx(actual, expected)
	if actual is StringName or actual is NodePath:
		actual = str(actual)
	var parts := []
	match typeof(actual):
		TYPE_VECTOR2, TYPE_VECTOR2I: parts = ["x","y"]
		TYPE_VECTOR3, TYPE_VECTOR3I: parts = ["x","y","z"]
		TYPE_VECTOR4, TYPE_VECTOR4I, TYPE_QUATERNION: parts = ["x","y","z","w"]
		TYPE_COLOR: parts = ["r","g","b","a"]
	if not parts.is_empty():
		if expected is Array:
			return expected.size() == parts.size() and range(parts.size()).all(func(i):return matches(actual[parts[i]],expected[i]))
		return expected is Dictionary and parts.all(func(k):return expected.has(k) and matches(actual[k],expected[k]))
	if typeof(actual) >= TYPE_PACKED_BYTE_ARRAY:
		actual = Array(actual)
	if actual is Array and expected is Array:
		return actual.size() == expected.size() and range(actual.size()).all(func(i):return matches(actual[i],expected[i]))
	if actual is Dictionary and expected is Dictionary:
		return actual.size() == expected.size() and actual.keys().all(func(k):return expected.has(str(k)) and matches(actual[k],expected[str(k)]))
	return typeof(actual) == typeof(expected) and actual == expected

func run(runtime: Node, args: Dictionary) -> Dictionary:
	var job := Job.new()
	var target: Node = runtime._resolve_runtime_node(args.node_path)
	if not target:
		return {"error":"Unknown runtime node"}
	var until: Dictionary = args.get("until",{})
	if args.has("until") and not (until.has("signal") != until.has("property") and (until.has("signal") or until.has("equals"))):
		return {"error":"Expected until {signal} or {property,equals}"}
	var inputs := {}
	for item in args.get("sequence",[]):
		var at := int(item.at_frame)
		if at >= int(args.frames) or not runtime._build_input_event(item.event):
			return {"error":"Invalid input or frame outside watch window"}
		if not inputs.has(at):
			inputs[at] = []
		inputs[at].append(item)
	var connections := {}
	if until.has("signal") and not until.signal in args.get("signals",[]):
		return {"error":"Add the expected signal to signals"}
	if until.has("property") and not until.property in args.get("properties",[]):
		return {"error":"Add the expected property to properties"}
	for sig: String in args.get("signals",[]):
		var info := target.get_signal_list().filter(func(s):return s.name == sig)
		if info.is_empty() or info[0].args.size() > 8 or connections.has(sig):
			return {"error":"Unknown, repeated or unsupported signal: "+sig}
		connections[sig] = note.bind({"_watch":sig})
	for sig in connections:
		target.connect(sig,connections[sig])
	var samples := []
	var actions := []
	var passed := until.is_empty()
	var problem := ""
	var sent := -1
	for k in range(int(args.frames)):
		frame = k
		if job.over(k, int(args.frames)):
			problem = Job.CANCELLED
			break
		if k == 0 and args.has("click"):
			var click: Dictionary = runtime._click_control_runtime({"text":args.click,"exact":true})
			if not click.ok:
				problem = click.error
				break
			actions.append({"frame":k,"click":click.node_path})
		sent = k
		for item in inputs.get(k,[]):
			runtime._send_input(item)
			actions.append(item)
		await runtime.get_tree().process_frame
		if not is_instance_valid(target):
			problem = "Watched node was freed at frame %d" % k
			break
		var row := {}
		for key: String in args.get("properties",[]):
			row[key] = target.get_indexed(NodePath(key))
		samples.append(row)
		if until.has("signal") and events.any(func(e):return e.source == until.signal):
			passed = true
			break
		if until.has("property") and matches(row[until.property],until.equals):
			passed = true
			break
	for at: int in inputs:
		if at > sent:
			Job.release(runtime, inputs[at])
	if is_instance_valid(target):
		for sig in connections:
			target.disconnect(sig,connections[sig])
	if not problem.is_empty():
		return {"error":problem}
	return {"passed":passed,"actions":actions,"signals":events,"samples":samples,"truncated":overflow}
