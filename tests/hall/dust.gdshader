shader_type spatial;
render_mode unshaded, blend_add, shadows_disabled;

uniform float gain = 2.0;

void vertex() {
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], MODEL_MATRIX[3]);
}

void fragment() {
	ALBEDO = vec3(1.0, 0.8, 0.5) * gain;
	ALPHA = smoothstep(0.5, 0.0, distance(UV, vec2(0.5)));
}
