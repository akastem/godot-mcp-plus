extends RefCounted
## A series of pictures of the running game, joined into one. The game stands
## still while a picture is read, so the pictures are exactly `every` physics
## frames apart, no matter how long reading takes.

const MAX_SIDE := 1600
const GAP := 4
const MAX_FRAMES := 1200
const Job := preload("res://addons/godot_mcp/runtime/job.gd")
const Step := preload("res://addons/godot_mcp/runtime/step.gd")
const Picture := preload("res://addons/godot_mcp/runtime/picture.gd")

var runtime: Node
var cells: Array[Image] = []
var pictures: Array[Dictionary] = []
var columns := 1
var cell := Vector2i.ZERO
## Input up to this frame was sent.
var played := 0

func run(owner: Node, args: Dictionary) -> Dictionary:
	runtime = owner
	var count := int(args.get("count", 0))
	var every := int(args.get("every", 6))
	if count < 2 or count > 24 or every < 1 or (count - 1) * every > MAX_FRAMES:
		return {"error": "Expected count 2..24, every from 1, and at most %d frames in total" % MAX_FRAMES}
	var target: Dictionary = runtime.PathGuard.sanitize(str(args.get("save_to", "")))
	if not target[&"ok"]:
		return {"error": target[&"error"]}
	var inputs: Array = args.get("sequence", [])
	for item: Dictionary in inputs:
		var at := int(item.get("at_frame", 0))
		if at < 0 or at >= (count - 1) * every or not item.get("event") is Dictionary or not runtime._build_input_event(item.event):
			return {"error": "Invalid input event, or at_frame outside the %d frames of the series" % ((count - 1) * every)}

	var was_frozen := runtime.has_meta(Step.FROZEN)
	if not was_frozen:
		await Step.new().run(runtime, {"frames": 0, "freeze": true})
	var problem := await _collect(count, every, inputs, args.get("roi", []))
	var sheet: Image = null
	if not problem.is_empty():
		Job.release(runtime, inputs.filter(func(item): return int(item.get("at_frame", 0)) >= played))
	else:
		sheet = await _join(range(count).map(func(i): return str(i * every)))
	if not was_frozen:
		await Step.new().run(runtime, {"frames": 0, "freeze": false})
	if not problem.is_empty():
		return {"error": problem}
	return _save(sheet, str(target[&"path"]), bool(args.get("return_base64", false)), {
		"count": count, "every": every, "seconds": float((count - 1) * every) / Engine.physics_ticks_per_second,
		"columns": columns, "cell": [cell.x, cell.y], "pictures": pictures, "frozen": was_frozen})

func _collect(count: int, every: int, inputs: Array, roi: Array) -> String:
	var job := Job.new()
	var size := Vector2i.ZERO
	for i in count:
		job.over(i, count, "picture")
		if i > 0:
			var first := (i - 1) * every
			var part: Array = []
			for item: Dictionary in inputs:
				var at := int(item.get("at_frame", 0)) - first
				if at >= 0 and at < every:
					part.append({"at_frame": at, "event": item.event})
			var stepped: Dictionary = await Step.new().run(runtime, {"frames": every, "freeze": true, "sequence": part, "quiet": true})
			played = first + every
			if stepped.has("error"):
				return str(stepped.error)
		await RenderingServer.frame_post_draw
		var image := Picture.grab(runtime.get_viewport())
		if image == null or image.is_empty():
			return "The viewport returned no image"
		if i == 0:
			size = image.get_size()
		elif image.get_size() != size:
			return "The window changed its size during the series"
		if roi.size() == 4:
			var rect := Rect2i(int(roi[0]), int(roi[1]), int(roi[2]), int(roi[3]))
			if rect.size.x < 1 or rect.size.y < 1 or not Rect2i(Vector2i.ZERO, size).encloses(rect):
				return "roi is outside the picture of %d x %d" % [size.x, size.y]
			image = image.get_region(rect)
		if i == 0:
			_layout(count, image.get_size())
		image.convert(Image.FORMAT_RGB8)
		if image.get_size() != cell:
			image.resize(cell.x, cell.y, Image.INTERPOLATE_LANCZOS)
		var row := {"frame": i * every}
		if i > 0:
			row.change = snappedf(image.compute_image_metrics(cells[-1], false).mean, 0.001)
		cells.append(image)
		pictures.append(row)
	return ""

## The number of columns that leaves the largest pictures.
func _layout(count: int, source: Vector2i) -> void:
	var best := 0.0
	for n in range(1, count + 1):
		var rows := ceili(float(count) / n)
		var scale := minf(1.0, minf(
			float(MAX_SIDE - GAP * (n - 1)) / (n * source.x), float(MAX_SIDE - GAP * (rows - 1)) / (rows * source.y)))
		if scale > best:
			best = scale
			columns = n
	cell = Vector2i((Vector2(source) * best).floor()).max(Vector2i.ONE)

## Joins pictures of any size, also for other scripts.
func sheet(owner: Node, images: Array[Image], names: Array) -> Image:
	runtime = owner
	var largest := Vector2i.ONE
	for image in images:
		largest = largest.max(image.get_size())
	_layout(images.size(), largest)
	for image in images:
		var fit := minf(float(cell.x) / image.get_width(), float(cell.y) / image.get_height())
		if fit != 1.0:
			image.resize(maxi(1, int(image.get_width() * fit)), maxi(1, int(image.get_height() * fit)), Image.INTERPOLATE_LANCZOS)
	cells = images
	return await _join(names)

## A viewport of its own draws the names. The game does not see it.
func _join(names: Array) -> Image:
	var rows := ceili(float(cells.size()) / columns)
	var view := SubViewport.new()
	view.size = Vector2i(columns * (cell.x + GAP) - GAP, rows * (cell.y + GAP) - GAP)
	view.disable_3d = true
	view.gui_disable_input = true
	view.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	# Without it the lines between the pictures have the background color of the game.
	var back := ColorRect.new()
	back.size = view.size
	back.color = Color(0.5, 0.5, 0.5)
	view.add_child(back)
	for i in cells.size():
		var place := Vector2(i % columns, i / columns) * Vector2(cell + Vector2i(GAP, GAP))
		var picture := Sprite2D.new()
		picture.centered = false
		picture.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		picture.texture = ImageTexture.create_from_image(cells[i])
		picture.position = place
		view.add_child(picture)
		var label := Label.new()
		label.text = names[i]
		label.auto_translate_mode = Node.AUTO_TRANSLATE_MODE_DISABLED
		label.position = place + Vector2(6, 2)
		label.add_theme_font_override("font", ThemeDB.fallback_font)
		label.add_theme_font_size_override("font_size", 20)
		label.add_theme_color_override("font_color", Color.WHITE)
		label.add_theme_color_override("font_outline_color", Color.BLACK)
		label.add_theme_constant_override("outline_size", 8)
		view.add_child(label)
	runtime.add_child(view)
	for i in 2:
		await RenderingServer.frame_post_draw
	var sheet := view.get_texture().get_image()
	view.queue_free()
	return sheet

func _save(sheet: Image, path: String, inline: bool, result: Dictionary) -> Dictionary:
	if sheet == null or sheet.is_empty():
		return {"error": "Could not join the pictures"}
	sheet.convert(Image.FORMAT_RGB8)
	var absolute := ProjectSettings.globalize_path(path)
	DirAccess.make_dir_recursive_absolute(absolute.get_base_dir())
	var failed := sheet.save_png(absolute)
	if failed != OK:
		return {"error": "Cannot save %s: %s" % [path, error_string(failed)]}
	result.merge({"ok": true, "resource_path": path, "absolute_path": absolute, "width": sheet.get_width(), "height": sheet.get_height()})
	if inline:
		var bytes := FileAccess.get_file_as_bytes(absolute)
		if bytes.size() > 4000000:
			result.inline_omitted = "Large PNG saved to disk"
		else:
			result.base64_png = Marshalls.raw_to_base64(bytes)
	return result
