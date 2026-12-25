extends RefCounted
## What a rendered picture says about itself: its real size and its light.

## The picture as the screen shows it. With 2D HDR the texture holds linear light.
static func grab(viewport: Viewport) -> Image:
	var image := viewport.get_texture().get_image()
	if image and not image.is_empty() and viewport.use_hdr_2d:
		# Before 4.8 the conversion may know only this format.
		if Engine.get_version_info().hex < 0x040800:
			image.convert(Image.FORMAT_RGBA8)
		image.linear_to_srgb()
		image.convert(Image.FORMAT_RGBA8)
	return image

## Pixels the graphics card renders, the same as in a screenshot. The size that
## ViewportTexture reports is multiplied by the stretch factor of the window.
static func size(viewport: Viewport) -> Vector2i:
	var image := viewport.get_texture().get_image()
	return image.get_size() if image else Vector2i.ZERO

## Light of a part of the picture after tone mapping, from about 90000 samples.
## With heat, a dictionary, adds a color map to it as heat.image.
static func light(image: Image, rect: Rect2i, heat = null) -> Dictionary:
	var stride := maxi(1, ceili(sqrt(rect.get_area() / 90000.0)))
	var bins := []
	bins.resize(16)
	bins.fill(0)
	var values := PackedFloat32Array()
	var dark := 0
	var hot := 0
	var sum := 0.0
	var squares := 0.0
	var brightest := 0.0
	var chroma := 0.0
	var map: Image = null
	if heat != null:
		map = Image.create(ceili(float(rect.size.x) / stride), ceili(float(rect.size.y) / stride), false, Image.FORMAT_RGB8)
		heat.image = map
	for y in range(rect.position.y, rect.end.y, stride):
		for x in range(rect.position.x, rect.end.x, stride):
			var c := image.get_pixel(x, y)
			var l := c.get_luminance()
			var top := maxf(c.r, maxf(c.g, c.b))
			values.append(l)
			sum += l
			squares += l * l
			brightest += top
			chroma += top - minf(c.r, minf(c.g, c.b))
			bins[clampi(int(l * 16), 0, 15)] += 1
			var swatch := Color(l, l, l)
			if l < 0.03:
				dark += 1
				swatch = Color(0.06, 0.3, 1)
			if top >= 0.98:
				hot += 1
				swatch = Color(1, 0.17, 0.03)
			if map:
				map.set_pixel((x - rect.position.x) / stride, (y - rect.position.y) / stride, swatch)
	var total := values.size()
	var mean := sum / total
	values.sort()
	var percentiles := {}
	for p: int in [1, 10, 50, 90, 99]:
		percentiles["p%d" % p] = snappedf(values[clampi(ceili(p * total / 100.0) - 1, 0, total - 1)], 0.0001)
	return {"display_luma": mean, "dark_pct": 100.0 * dark / total, "highlight_pct": 100.0 * hot / total, "histogram": bins,
		"percentiles": percentiles, "range": snappedf(percentiles.p99 - percentiles.p1, 0.0001),
		"deviation": snappedf(sqrt(maxf(0.0, squares / total - mean * mean)), 0.0001),
		"saturation": snappedf(chroma / brightest if brightest > 0.0 else 0.0, 0.0001),
		"samples": total, "stride": stride}
