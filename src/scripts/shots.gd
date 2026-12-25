extends RefCounted
## Pictures of the running game from a list of camera poses. Game time stands
## still in the meantime, so all pictures show the same moment.

const Job := preload("res://addons/godot_mcp/runtime/job.gd")
const Step := preload("res://addons/godot_mcp/runtime/step.gd")
const Strip := preload("res://addons/godot_mcp/runtime/strip.gd")
const Picture := preload("res://addons/godot_mcp/runtime/picture.gd")

var runtime: Node
var tree: SceneTree
var camera: Camera3D
var rows: Array[Dictionary] = []
var images: Array[Image] = []

func run(owner: Node, args: Dictionary) -> Dictionary:
	runtime = owner
	tree = runtime.get_tree()
	if not tree.current_scene:
		return {"error": "No running scene"}
	var views: Array = args.views
	var folder: Dictionary = runtime.PathGuard.sanitize(str(args.folder))
	if not folder[&"ok"]:
		return {"error": folder[&"error"]}
	camera = tree.root.get_camera_3d()
	if args.has("node_path"):
		camera = runtime._resolve_runtime_node(str(args.node_path)) as Camera3D
	if not camera and (args.has("node_path") or views.any(func(v): return v.has("position") or v.has("look_at") or v.has("fov"))):
		return {"error": "Camera3D not found"}
	var snippets := []
	for code: String in [str(args.get("setup", ""))] + views.map(func(v): return str(v.get("code", ""))):
		if code.strip_edges().is_empty():
			snippets.append(null)
			continue
		var compiled: Dictionary = runtime._compile_eval(code)
		if not compiled.ok:
			return {"error": compiled.error}
		snippets.append(compiled.instance)

	var path := str(folder[&"path"]).trim_suffix("/") + "/"
	var failed := DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(path))
	if failed != OK:
		return {"error": "Cannot create %s: %s" % [path, error_string(failed)]}
	var was_frozen := runtime.has_meta(Step.FROZEN)
	if not was_frozen:
		await Step.new().run(runtime, {"frames": 0, "freeze": true})
	var previous := tree.root.get_camera_3d()
	var pose := camera.global_transform if camera else Transform3D()
	var fov := camera.fov if camera else 0.0
	var problem := await _collect(views, snippets, pose, fov, path, int(args.get("settle_frames", 12)))
	var restored := true
	if camera:
		restored = is_instance_valid(camera) and camera.is_inside_tree()
		if restored:
			camera.global_transform = pose
			camera.fov = fov
			camera.reset_physics_interpolation()
			if is_instance_valid(previous) and previous != camera:
				previous.make_current()
	var strip := Strip.new()
	var sheet: Image = null
	if problem.is_empty():
		sheet = await strip.sheet(runtime, images, rows.map(func(row): return row.name))
	if not was_frozen:
		await Step.new().run(runtime, {"frames": 0, "freeze": false})
	if not problem.is_empty():
		return {"error": problem, "camera_restored": restored}
	return strip._save(sheet, path + "sheet.png", bool(args.get("return_base64", true)),
		{"views": rows, "columns": strip.columns, "camera_restored": restored, "frozen": was_frozen})

func _collect(views: Array, snippets: Array, pose: Transform3D, fov: float, path: String, settle: int) -> String:
	var job := Job.new()
	if snippets[0]:
		var problem := await job.finish(tree, "setup", snippets[0]._mcp_eval.bind(tree, null))
		if not problem.is_empty():
			return problem
	for i in views.size():
		if job.over(i, views.size(), "view"):
			return Job.CANCELLED
		var view: Dictionary = views[i]
		if snippets[i + 1]:
			var problem := await job.finish(tree, "code of view %d" % (i + 1), snippets[i + 1]._mcp_eval.bind(tree, null))
			if not problem.is_empty():
				return problem
		var wanted := pose
		if camera:
			if not is_instance_valid(camera) or not camera.is_inside_tree():
				return "The camera was removed before view %d" % (i + 1)
			if view.has("position"):
				wanted.origin = Vector3(view.position[0], view.position[1], view.position[2])
			if view.has("look_at"):
				var target := Vector3(view.look_at[0], view.look_at[1], view.look_at[2])
				if target.is_equal_approx(wanted.origin):
					return "View %d: the camera cannot look at itself" % (i + 1)
				var up := Vector3.RIGHT if absf(wanted.origin.direction_to(target).dot(Vector3.UP)) > 0.999 else Vector3.UP
				wanted = wanted.looking_at(target, up)
			camera.global_transform = wanted
			camera.fov = view.get("fov", fov)
			camera.reset_physics_interpolation()
			camera.make_current()
		for k in settle:
			if job.over():
				return Job.CANCELLED
			await RenderingServer.frame_post_draw
		var image := Picture.grab(tree.root)
		if image == null or image.is_empty():
			return "The viewport returned no image"
		image.convert(Image.FORMAT_RGB8)
		var title := str(view.get("name", ""))
		var file := path + "%02d%s.png" % [i + 1, "-" + title if title else ""]
		var failed := image.save_png(ProjectSettings.globalize_path(file))
		if failed != OK:
			return "Cannot save %s: %s" % [file, error_string(failed)]
		var row := {"name": title if title else str(i + 1), "resource_path": file}
		if camera:
			if not is_instance_valid(camera):
				return "The camera was removed in view %d" % (i + 1)
			var at := camera.global_position
			row.merge({"position": [at.x, at.y, at.z], "fov": camera.fov})
			# A node that ignores the pause may drive the camera.
			if tree.root.get_camera_3d() != camera or not camera.global_transform.is_equal_approx(wanted):
				row.camera_overridden = true
		var light := Picture.light(image, Rect2i(Vector2i.ZERO, image.get_size()))
		for key: String in ["display_luma", "dark_pct", "highlight_pct"]:
			row[key] = snappedf(light[key], 0.0001)
		for key: String in ["percentiles", "range", "deviation", "saturation"]:
			row[key] = light[key]
		row.draw_calls = int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME))
		row.primitives = int(Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME))
		rows.append(row)
		images.append(image)
	return ""
