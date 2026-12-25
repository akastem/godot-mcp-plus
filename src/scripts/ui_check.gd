extends RefCounted
## Looks for texts and controls that do not fit, over several screens and
## languages. The window keeps its size: the check gives the root viewport the
## area it would have on such a screen, so it does not depend on the monitor.

const Job := preload("res://addons/godot_mcp/runtime/job.gd")
const Strip := preload("res://addons/godot_mcp/runtime/strip.gd")
const WIDE := ["1280x720", "1920x1080", "2560x1080", "1280x800", "1024x768"]
const TALL := ["720x1280", "1080x1920", "1080x2400", "1536x2048"]
const PSEUDO := "pseudo"
const EXPANSION := "internationalization/pseudolocalization/expansion_ratio"
## Smaller differences come from rounding.
const SLACK := 2.0
const MAX_VARIANTS := 120
const MAX_PICTURES := 8

class Item:
	var node: Control
	var path := ""
	var text := ""
	var ink := Rect2()       # What the player sees: the text itself, or the whole control.
	var clip := Rect2()
	var clipped := false     # Some parent cuts off its children.
	var scrolls := false
	var world := false       # Below a Node2D: moves with a camera, not with the screen.
	var box := false         # Hides what lies under it.
	var content := false     # A text, or something the player operates.
	var order := []
	var parents: Array[Node] = []

var runtime: Node
var window: Window
var items: Array[Item] = []
var skipped := {}
var solid := {}
var found := {}
var names: Array[String] = []

func run(owner: Node, args: Dictionary) -> Dictionary:
	runtime = owner
	window = runtime.get_tree().root
	var target: Dictionary = runtime.PathGuard.sanitize(str(args.get("save_to", "")))
	if not target[&"ok"]:
		return {"error": target[&"error"]}
	var top: Node = window
	if args.has("node_path"):
		top = runtime._resolve_runtime_node(str(args.node_path))
		if not top:
			return {"error": "Node not found: " + str(args.node_path)}
		if top.get_viewport() != window:
			return {"error": "The node belongs to a window or viewport of its own, which this check does not cover"}
		if _outside(top).is_empty():
			return {"error": "The node is not visible now. Open its menu first."}
	var base := _base()
	var sizes: Array = args.get("sizes", TALL if base.y > base.x else WIDE)
	var known := _languages()
	var locales: Array = args.get("locales", known)
	for locale: String in locales:
		if locale != PSEUDO and not _speaks(known, locale):
			return {"error": "No translation for %s. Loaded: %s. \"%s\" makes all texts longer without a translation." % [locale, ", ".join(known), PSEUDO]}
	# Screens with the same shape often get the same layout. One check is enough.
	var areas := {}
	for size: String in sizes:
		areas.get_or_add(_area(Vector2(int(size.get_slice("x", 0)), int(size.get_slice("x", 1))), base), []).append(size)
	if areas.size() * locales.size() > MAX_VARIANTS:
		return {"error": "Too many screens and languages together, at most %d" % MAX_VARIANTS}

	var job := Job.new()
	var settle := int(args.get("settle_frames", 3))
	var before := {"mode": window.content_scale_mode, "aspect": window.content_scale_aspect, "size": window.content_scale_size,
		"factor": window.content_scale_factor, "stretch": window.content_scale_stretch}
	var locale_before := TranslationServer.get_locale()
	var pseudo_before := TranslationServer.pseudolocalization_enabled
	var expansion: Variant = ProjectSettings.get_setting(EXPANSION)
	var pictures: Array[Image] = []
	var titles := []
	var problem := ""
	window.content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS
	window.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_KEEP
	window.content_scale_stretch = Window.CONTENT_SCALE_STRETCH_FRACTIONAL
	window.content_scale_factor = 1.0
	for locale: String in locales:
		_speak(locale, locale_before)
		for area: Vector2i in areas:
			if job.over(names.size(), areas.size() * locales.size(), "screen"):
				problem = Job.CANCELLED
				break
			window.content_scale_size = area
			for i in settle:
				await runtime.get_tree().process_frame
			if not is_instance_valid(top):
				problem = "The checked node was freed"
				break
			if Vector2i(window.get_visible_rect().size) != area:
				problem = "The game sets its own stretch settings, the area %s is not possible" % area
				break
			var title: String = areas[area][0] + ("" if locales.size() == 1 and not args.has("locales") else " " + locale)
			names.append(title)
			var fresh := _inspect(top, title)
			if not fresh.is_empty() and pictures.size() < MAX_PICTURES:
				await RenderingServer.frame_post_draw
				pictures.append(_picture(fresh))
				titles.append(title)
		if not problem.is_empty():
			break
	_speak("", locale_before)
	# Parked controls are outside on the screen of the project as well.
	var home := _area(base, base)
	var parked := {}
	for row: Dictionary in found.values():
		if row.problem == "off_screen" and row.screens.size() == names.size():
			parked[row.node] = true
	if problem.is_empty() and not parked.is_empty() and not areas.has(home):
		window.content_scale_size = home
		for i in settle:
			await runtime.get_tree().process_frame
		if is_instance_valid(top):
			_gather(top)
			var screen := window.get_visible_rect()
			for item in items:
				if screen.intersects(item.ink):
					parked.erase(item.path)
	ProjectSettings.set_setting(EXPANSION, expansion)
	TranslationServer.pseudolocalization_enabled = pseudo_before
	window.content_scale_size = before.size
	window.content_scale_mode = before.mode
	window.content_scale_aspect = before.aspect
	window.content_scale_stretch = before.stretch
	window.content_scale_factor = before.factor
	for i in 2:
		await runtime.get_tree().process_frame
	if not problem.is_empty():
		return {"error": problem}
	return await _report(args, areas, locales, pictures, titles, str(target[&"path"]), parked)

## All translations, and the language of texts that have none: the current one and
## the fallback of the project.
func _languages() -> Array:
	var known := Array(TranslationServer.get_loaded_locales())
	known.sort()
	var own := [TranslationServer.get_locale()]
	if not known.is_empty():
		own.append(str(ProjectSettings.get_setting("internationalization/locale/fallback", "en")))
	for locale: String in own:
		if not locale.is_empty() and not _speaks(known, locale):
			known.append(locale)
	return known

## Godot takes the translation "en" for "en_US" too.
func _speaks(known: Array, locale: String) -> bool:
	return known.any(func(k): return k == locale or k.get_slice("_", 0) == locale.get_slice("_", 0))

func _speak(locale: String, original: String) -> void:
	var pseudo := locale == PSEUDO
	if pseudo:
		# About how much longer German or Russian is than English.
		ProjectSettings.set_setting(EXPANSION, 0.35)
	if pseudo or TranslationServer.pseudolocalization_enabled:
		TranslationServer.pseudolocalization_enabled = pseudo
		TranslationServer.reload_pseudolocalization()
	TranslationServer.set_locale(original if pseudo or locale.is_empty() else locale)

func _base() -> Vector2:
	if window.content_scale_size.x > 0 and window.content_scale_size.y > 0:
		return Vector2(window.content_scale_size)
	return Vector2(ProjectSettings.get_setting("display/window/size/viewport_width"), ProjectSettings.get_setting("display/window/size/viewport_height"))

## The area a screen gives to the interface, by the stretch settings of the project.
func _area(screen: Vector2, base: Vector2) -> Vector2i:
	var area := base
	if window.content_scale_mode == Window.CONTENT_SCALE_MODE_DISABLED or window.content_scale_size.x <= 0 or window.content_scale_size.y <= 0:
		area = screen
	elif window.content_scale_aspect != Window.CONTENT_SCALE_ASPECT_IGNORE:
		var aspect := window.content_scale_aspect
		var scale := minf(screen.x / base.x, screen.y / base.y)
		if window.content_scale_stretch == Window.CONTENT_SCALE_STRETCH_INTEGER:
			scale = maxf(1.0, floorf(scale))
		var expand := aspect == Window.CONTENT_SCALE_ASPECT_EXPAND
		if expand or aspect == Window.CONTENT_SCALE_ASPECT_KEEP_HEIGHT and screen.aspect() > base.aspect():
			area.x = screen.x / scale
		if expand or aspect == Window.CONTENT_SCALE_ASPECT_KEEP_WIDTH and screen.aspect() < base.aspect():
			area.y = screen.y / scale
	return Vector2i((area / window.content_scale_factor).round())

## What the parents of a node do to it. Empty if it is not visible.
func _outside(top: Node) -> Dictionary:
	var state := {"layer": 0, "z": 0, "clip": window.get_visible_rect(), "clipped": false, "scrolls": false, "alpha": 1.0, "world": false}
	var chain: Array[Node] = []
	var node := top
	while node != window:
		chain.push_front(node)
		node = node.get_parent()
	for parent in chain:
		if not _enter(parent, state):
			return {}
		if parent != top:
			_cut(parent, state)
	return state

func _gather(top: Node) -> void:
	items.clear()
	var state := {"layer": 0, "z": 0, "clip": window.get_visible_rect(), "clipped": false, "scrolls": false, "alpha": 1.0, "world": false}
	if top != window:
		state = _outside(top.get_parent()) if top.get_parent() != window else state
		if state.is_empty():
			return
		_cut(top.get_parent(), state)
	var none: Array[Node] = []
	_collect(top, state, none)

func _inspect(top: Node, title: String) -> Array[Rect2]:
	var before := skipped
	skipped = {}
	_gather(top)
	var screen := window.get_visible_rect()
	var camera := window.get_camera_2d() != null
	var marks: Array[Rect2] = []
	var shown: Array[Item] = []
	for item in items:
		if not item.content:
			continue
		if _hidden(item):
			if not item.clipped or _visible(item).has_area():
				skipped.covered = int(skipped.get("covered", 0)) + 1
			continue
		shown.append(item)
		var cut := _cut_text(item)
		if not cut.is_empty():
			_add(marks, "text_cut", item, null, cut, title, item.ink)
		if item.world and camera:
			skipped.in_world = int(skipped.get("in_world", 0)) + 1
			continue
		if not screen.grow(SLACK).encloses(item.ink) and not item.clipped:
			if screen.intersects(item.ink):
				_add(marks, "over_the_edge", item, null, _overhang(item.ink, screen), title, item.ink)
			else:
				_add(marks, "off_screen", item, null, _overhang(item.ink, screen), title, item.ink)
		elif item.clipped and not item.scrolls and item.clip.intersects(item.ink) and not item.clip.grow(SLACK).encloses(item.ink):
			_add(marks, "cut_by_parent", item, null, _overhang(item.ink, item.clip), title, item.ink)
		elif not item.text.is_empty():
			var panel := _panel(item)
			if panel and not panel.ink.grow(SLACK).encloses(item.ink):
				_add(marks, "out_of_panel", item, panel, _overhang(item.ink, panel.ink), title, item.ink)
	for i in shown.size():
		for j in range(i + 1, shown.size()):
			_compare(marks, shown[i], shown[j], title)
		for box in items:
			if box.box and not box.content:
				_compare(marks, shown[i], box, title)
	for key: String in before:
		skipped[key] = maxi(before[key], skipped.get(key, 0))
	return marks

## Adds what a node does to itself and all below it. False if it is not visible.
func _enter(node: Node, state: Dictionary) -> bool:
	if node is CanvasLayer:
		if not node.visible:
			return false
		state.merge({"layer": node.layer, "z": 0, "world": node.follow_viewport_enabled}, true)
	if node is CanvasItem:
		if not node.visible:
			return false
		state.alpha *= node.modulate.a
		if state.alpha < 0.05:
			return false
		state.z = node.z_index + (state.z if node.z_as_relative else 0)
		if node is Node2D:
			state.world = true
	return true

## Adds what a node does only to its children.
func _cut(node: Node, state: Dictionary) -> void:
	if node is Control and (node.clip_contents or node is ScrollContainer):
		state.clip = state.clip.intersection(_place(node, Rect2(Vector2.ZERO, node.size)))
		state.clipped = true
		state.scrolls = state.scrolls or node is ScrollContainer

func _collect(node: Node, state: Dictionary, parents: Array[Node]) -> void:
	if node == runtime:
		return
	if node is Window and node != window:
		if node.visible:
			skipped.windows = int(skipped.get("windows", 0)) + 1
		return
	if node is SubViewport:
		skipped.viewports = int(skipped.get("viewports", 0)) + 1
		return
	state = state.duplicate()
	if not _enter(node, state):
		return
	if node is Control:
		var item := _item(node, state, parents)
		if item:
			items.append(item)
	_cut(node, state)
	var chain: Array[Node] = parents.duplicate()
	chain.append(node)
	for child in node.get_children():
		_collect(child, state, chain)

func _place(control: Control, rect: Rect2) -> Rect2:
	return control.get_global_transform_with_canvas() * rect

func _item(control: Control, state: Dictionary, parents: Array[Node]) -> Item:
	if control.size.x <= 0 or control.size.y <= 0 or state.alpha * control.self_modulate.a < 0.05:
		return null
	var item := Item.new()
	item.node = control
	item.path = str(control.get_path())
	item.text = _text(control)
	item.content = not item.text.is_empty() or control is BaseButton or control is LineEdit or control is TextEdit or control is Range and not control is ScrollBar
	item.box = _is_box(control, state.alpha * control.self_modulate.a)
	if not item.content and not item.box:
		return null
	item.ink = _place(control, _ink(control, item.text))
	item.clip = state.clip
	item.clipped = state.clipped
	item.scrolls = state.scrolls
	item.world = state.world
	item.order = [state.layer, state.z, items.size()]
	item.parents = parents
	return item

func _text(control: Control) -> String:
	if control is RichTextLabel:
		return control.get_parsed_text().strip_edges()
	if not (control is Label or control is Button or control is LinkButton):
		return ""
	var text: String = control.atr(control.text) if control.can_auto_translate() else control.text
	return text.to_upper() if control is Label and control.uppercase else text

## Whether one cannot see through it. A shader may draw anything, so it does not count.
func _is_box(control: Control, alpha: float) -> bool:
	if alpha <= 0.5 or control.material is ShaderMaterial:
		return false
	if control is ColorRect:
		return control.color.a * alpha > 0.5
	if control is TextureRect:
		return _is_solid(control.texture)
	if control is NinePatchRect:
		return control.draw_center and _is_solid(control.texture)
	if control is TextureButton:
		return _is_solid(control.texture_normal)
	var style: StyleBox = null
	if control is Panel or control is PanelContainer:
		style = control.get_theme_stylebox("panel")
	elif control is Button and not control.flat:
		style = control.get_theme_stylebox("normal")
	if style is StyleBoxTexture:
		return style.draw_center and style.modulate_color.a * alpha > 0.5 and _is_solid(style.texture)
	return style is StyleBoxFlat and style.draw_center and style.bg_color.a * alpha > 0.5

## Round corners and shadows are fine, but the middle has to be closed.
func _is_solid(texture: Texture2D) -> bool:
	if texture == null:
		return false
	var key := texture.get_instance_id()
	if not solid.has(key):
		solid[key] = _is_closed(texture.get_image())
	return solid[key]

func _is_closed(image: Image) -> bool:
	if image == null or image.is_empty() or image.is_compressed() and image.decompress() != OK:
		return false
	if image.detect_alpha() == Image.ALPHA_NONE:
		return true
	image.convert(Image.FORMAT_RGBA8)
	image.resize(16, 16, Image.INTERPOLATE_BILINEAR)
	for x in range(4, 12):
		for y in range(4, 12):
			if image.get_pixel(x, y).a <= 0.5:
				return false
	return true

## The space a text really takes. A label is often much larger than its text.
func _ink(control: Control, text: String) -> Rect2:
	var whole := Rect2(Vector2.ZERO, control.size)
	if text.is_empty() or not (control is Label or control is RichTextLabel):
		return whole
	var inner := _inside(control)
	var size := Vector2.ZERO
	if control is RichTextLabel:
		size = Vector2(control.get_content_width(), control.get_content_height())
	else:
		var lines: int = control.get_visible_line_count()
		if lines == 0:
			return whole
		var width := inner.size.x if control.autowrap_mode != TextServer.AUTOWRAP_OFF else INF
		size = _measure(control, text, width)
		size.y = lines * float(control.get_line_height())
	size = size.min(inner.size)
	var at := inner.position
	match control.horizontal_alignment:
		HORIZONTAL_ALIGNMENT_CENTER: at.x += (inner.size.x - size.x) / 2
		HORIZONTAL_ALIGNMENT_RIGHT: at.x += inner.size.x - size.x
	match control.vertical_alignment:
		VERTICAL_ALIGNMENT_CENTER: at.y += (inner.size.y - size.y) / 2
		VERTICAL_ALIGNMENT_BOTTOM: at.y += inner.size.y - size.y
	return Rect2(at, size)

func _inside(control: Control) -> Rect2:
	var style := control.get_theme_stylebox("normal")
	return Rect2(style.get_offset(), (control.size - style.get_minimum_size()).max(Vector2.ZERO))

func _measure(control: Control, text: String, width: float) -> Vector2:
	var font := control.get_theme_font("font")
	var size := control.get_theme_font_size("font_size")
	if control is Label and control.label_settings:
		font = control.label_settings.font if control.label_settings.font else font
		size = control.label_settings.font_size
	return font.get_multiline_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1 if width == INF else width, size)

func _cut_text(item: Item) -> String:
	var control := item.node
	if item.text.is_empty() or control is LinkButton:
		return ""
	var inner := _inside(control)
	if control is RichTextLabel:
		if not control.scroll_active and control.get_content_height() > inner.size.y + SLACK:
			return "needs %d px of height, has %d" % [control.get_content_height(), inner.size.y]
		return ""
	if control is Label and (control.visible_ratio < 1.0 or control.visible_characters >= 0):
		return ""  # The text is still being typed.
	if control.autowrap_mode == TextServer.AUTOWRAP_OFF:
		var needs := _measure(control, item.text, INF).x
		if control is Button and control.icon:
			inner.size.x -= control.get_theme_constant("icon_max_width") if control.get_theme_constant("icon_max_width") > 0 else control.icon.get_width()
			inner.size.x -= control.get_theme_constant("h_separation")
		if needs > inner.size.x + SLACK:
			return "needs %d px of width, has %d" % [ceili(needs), inner.size.x]
	elif control is Button:
		var needs := _measure(control, item.text, inner.size.x).y
		if needs > inner.size.y + SLACK:
			return "needs %d px of height, has %d" % [ceili(needs), inner.size.y]
	elif control.autowrap_mode != TextServer.AUTOWRAP_ARBITRARY:
		for word in item.text.split(" ", false):
			var needs := _measure(control, word, INF).x
			if needs > inner.size.x + SLACK:
				return "the word \"%s\" needs %d px of width, has %d" % [word.left(30), ceili(needs), inner.size.x]
	if control is Label and control.get_visible_line_count() < control.get_line_count():
		return "shows %d of %d lines" % [control.get_visible_line_count(), control.get_line_count()]
	return ""

func _above(a: Item, b: Item) -> bool:
	return a.order > b.order

func _related(a: Item, b: Item) -> bool:
	return a.node in b.parents or b.node in a.parents

func _visible(item: Item) -> Rect2:
	return item.ink.intersection(item.clip) if item.clipped else item.ink

## The same, without the part that lies outside the screen.
func _on_screen(item: Item) -> Rect2:
	var part := _visible(item).intersection(window.get_visible_rect())
	return part if part.has_area() else _visible(item)

## A window or a menu that lies over something on purpose covers it completely.
func _hidden(item: Item) -> bool:
	var area := _on_screen(item)
	if not area.has_area():
		return item.clipped
	return items.any(func(box): return box.box and _above(box, item) and not _related(box, item) and _visible(box).encloses(area))

func _panel(item: Item) -> Item:
	var nearest: Item = null
	for box in items:
		if box.box and box.node in item.parents:
			nearest = box
	return nearest

func _compare(marks: Array[Rect2], a: Item, b: Item, title: String) -> void:
	if a == b or _related(a, b) or a.world != b.world:
		return
	var common := _visible(a).intersection(_visible(b))
	if common.size.x <= SLACK or common.size.y <= SLACK:
		return
	# A button that one sees through, over a whole card or screen, is meant to be there.
	if _is_area(a, b) or _is_area(b, a):
		return
	if not b.content:
		if _above(b, a):
			_add(marks, "covered", a, b, "%d x %d px" % [common.size.x, common.size.y], title, common)
		return
	_add(marks, "overlap", a, b, "%d x %d px" % [common.size.x, common.size.y], title, common)

func _is_area(button: Item, other: Item) -> bool:
	return button.node is BaseButton and not button.box and _visible(button).encloses(_on_screen(other))

func _overhang(rect: Rect2, area: Rect2) -> String:
	var parts := []
	for side in [["left", area.position.x - rect.position.x], ["top", area.position.y - rect.position.y],
		["right", rect.end.x - area.end.x], ["bottom", rect.end.y - area.end.y]]:
		if side[1] > SLACK:
			parts.append("%s %d px" % [side[0], roundi(side[1])])
	return ", ".join(parts)

func _add(marks: Array[Rect2], problem: String, item: Item, other: Item, detail: String, title: String, place: Rect2) -> void:
	var key := "%s|%s|%s" % [problem, item.path, other.path if other else ""]
	if not found.has(key):
		var row := {"problem": problem, "node": item.path}
		if not item.text.is_empty():
			row.text = item.text.left(60)
		if other:
			row.with = other.path
		row.merge({"detail": detail, "rect": [roundi(place.position.x), roundi(place.position.y), roundi(place.size.x), roundi(place.size.y)], "screens": []})
		found[key] = row
		# What always stays off the screen is not worth a picture.
		if problem != "off_screen":
			marks.append(place)
	found[key].screens.append(title)

func _picture(marks: Array[Rect2]) -> Image:
	var texture := window.get_texture()
	var image := texture.get_image()
	image.convert(Image.FORMAT_RGB8)
	var to_image := Transform2D().scaled(Vector2(image.get_size()) / Vector2(window.size)) * window.get_final_transform()
	var bounds := Rect2i(Vector2i.ZERO, image.get_size())
	for mark in marks:
		var rect := Rect2i((to_image * mark).grow(3)).intersection(bounds)
		for edge in [Rect2i(rect.position, Vector2i(rect.size.x, 3)), Rect2i(rect.position, Vector2i(3, rect.size.y)),
			Rect2i(Vector2i(rect.position.x, rect.end.y - 3), Vector2i(rect.size.x, 3)), Rect2i(Vector2i(rect.end.x - 3, rect.position.y), Vector2i(3, rect.size.y))]:
			image.fill_rect(edge, Color.RED)
	var area := Rect2i(to_image * window.get_visible_rect()).intersection(bounds)
	return image.get_region(area) if area.has_area() else image

func _report(args: Dictionary, areas: Dictionary, locales: Array, pictures: Array[Image], titles: Array, path: String, parked: Dictionary) -> Dictionary:
	var issues := []
	for row: Dictionary in found.values():
		if row.screens.size() == names.size():
			# A menu that waits outside for its turn is there on every screen.
			if row.problem == "off_screen" and parked.has(row.node):
				continue
			row.screens = "all"
		issues.append(row)
	var weight := ["off_screen", "over_the_edge", "text_cut", "cut_by_parent", "out_of_panel", "overlap", "covered"]
	issues.sort_custom(func(a, b): return weight.find(a.problem) < weight.find(b.problem))
	var limit := int(args.get("limit", 40))
	var layouts := {}
	for area: Vector2i in areas:
		layouts["%dx%d" % [area.x, area.y]] = areas[area]
	var result := {"passed": issues.is_empty(), "checked": names.size(), "layouts": layouts, "locales": locales,
		"issues": issues.slice(0, limit), "issues_total": issues.size(), "truncated": issues.size() > limit}
	if not parked.is_empty():
		result.always_off_screen = parked.keys().slice(0, 20)
	if not skipped.is_empty():
		result.not_checked = skipped
	if pictures.is_empty():
		return result
	var strip := Strip.new()
	result.pictures = titles
	return strip._save(await strip.sheet(runtime, pictures, titles), path, bool(args.get("return_base64", true)), result)
