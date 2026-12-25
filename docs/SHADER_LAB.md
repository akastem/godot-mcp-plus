# Shaders

Eight commands compile, show, compare and measure shaders in the running game. Open the project with `live_open` and start `live_run_scene` first.

`node_path` names a MeshInstance3D relative to the scene root. `resource` chooses the material: `surface_0`, `surface_1` and so on, by default `material_override`. Only the material binding of the test node changes, the source resource stays as it is. Pictures are saved in `res://.godot/live-frames`.

| Command | Input and result |
|---|---|
| `live_shader_compile_check` | `code` or a node. Returns `compiled` and diagnostics with line numbers |
| `live_shader_preview` | `shape`: `scene`, `sphere` or `plane`. The last two use a temporary 640 × 640 viewport |
| `live_shader_variants` | Up to 16 variants with a unique `label` and optional `code`, `replace` and `params`. A text in `replace` must occur exactly once. Returns pictures and the mean brightness difference from the first one |
| `live_shader_parameter_sweep` | `grid` with lists of values, up to 16 combinations of numbers, flags, vectors and colors |
| `live_shader_debug_view` | `view`: `normal`, `normal_map`, `depth`, `uv`, `mask`, `noise` or `custom`. For the last three pass an `expression`, for example `coverage*4.0` |
| `live_shader_benchmark` | `variants`, `frames` 5–300, `warmup` 5–180, `repeats` 1–8. Alternates the order. Returns GPU and CPU time of the viewport and the frame interval with p95 |
| `live_shader_library` | Works without an editor. `save`, `list` or `get` shaders and snippets in `~/.godot-mcp-shaders`. Textures and includes are not packed |
| `live_shader_hot_reload` | Applies `code`, `replace` or `params`. On an error the current version stays. `action:"restore"` returns the original |

A parameter sweep:

```json
{"node_path":"SnowLab","grid":{"grain_detail":[0.24,0.42,0.60,0.78],"glint_strength":[0.65,1,1.35,1.7]}}
```

A benchmark of two variants:

```json
{"node_path":"SnowLab","variants":[{"label":"base"},{"label":"no-glint","params":{"glint_strength":0}}],"warmup":60,"frames":180,"repeats":4}
```

## Limits

- The benchmark measures the whole scene. Keep resolution and camera, turn VSync off for the test and take no pictures meanwhile. GPU time is `null` if the driver has no counter.
- A sphere or plane preview does not show effects that depend on the world position, vertex colors or the original mesh.
- The debug view needs a `fragment` function with one exit. Expand includes into `code` if needed. The result still goes through post-processing.
- The running game may overwrite the material or keep updating the old one. Stop the simulation for comparable pictures.
