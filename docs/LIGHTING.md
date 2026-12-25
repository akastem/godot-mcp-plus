# Lighting, materials and effects

Shader commands are described in [Shaders](SHADER_LAB.md).

## In the editor

| Task | Commands with the prefix `live_` |
|---|---|
| Light and environment | `setup_lighting`, `setup_environment` |
| Materials | `set_material` |
| Shader source and parameters | `create_shader`, `read_shader`, `edit_shader`, `assign_shader_material`, `set_shader_param`, `get_shader_params` |
| Particles | `create_particles`, `set_particle_material`, `set_particle_color_gradient`, `apply_particle_preset`, `get_particle_info` |
| Read and change several properties of the open scene with one undo step | `fx_edit` |

`live_fx_edit` changes properties of nodes and of their local resources:

```json
{"scene_path":"res://hall.tscn","changes":[{"node_path":"World","resource":"environment","properties":{"tonemap_exposure":0.65}},{"node_path":"Sun","properties":{"light_energy":3.2,"shadow_enabled":true}}]}
```

To read, leave out `changes` and pass `node_path` and `resource`. External resources are protected from writing. `live_save_scene` saves the result.

## In the running game

| Command | What it does |
|---|---|
| `live_light_inventory` | Lights, shadows, environment, probes and emissive materials |
| `live_fx_inspect` | Fields and types of a node or resource. Examples of paths: World → `environment`, a particle node → `process_material`, a mesh → `surface_0` |
| `live_fx_apply` | Temporary changes in the same format as above, without `scene_path`. A shared resource changes for every object that uses it |
| `live_light_meter` | Brightness histogram and contrast of the picture or of `roi`, see [below](#contrast). On the heatmap blue is below 3%, red is a channel above 98%. It measures the picture after tone mapping |
| `live_gpu_profile` | GPU and CPU time of the viewport and frame intervals: `{"frames":100,"warmup":40}`. The times belong to `resolution`, the size that was rendered. `window` is the size of the window, `scale_3d` the scale of the 3D picture in it |
| `live_camera_shots` | Pictures and light numbers from a list of camera poses, see [Editor and game](LIVE.md#the-same-views-before-and-after) |
| `live_fx_compare` | Measures before and after a change, saves both pictures and the difference, restores the settings |
| `live_light_trace` | First visible surface between two points. A geometric check that ignores alpha masks, skinning and light layers |
| `live_flicker_measure` | Brightness changes over time, see below |

What do screen-space reflections cost?

```json
{"frames":60,"warmup":40,"changes":[{"node_path":"World","resource":"environment","properties":{"ssr_enabled":false}}]}
```

Repeat a comparison with the same camera and without motion. The phase of particles, the TAA history and a running simulation are not restored.

## Contrast

`live_light_meter` and `live_camera_shots` describe the picture with a few numbers, brightness from 0 to 1:

| Field | Meaning |
|---|---|
| `percentiles` | `p10` is the brightness that 10% of the picture stay below, also `p1`, `p50`, `p90` and `p99` |
| `range` | `p99` − `p1`. Close to 0 the picture is flat, single bright or dark points do not count |
| `deviation` | Standard deviation of the brightness |
| `saturation` | 0 is gray, 1 is a pure color. Dark points count less |

## Flicker

For a still camera:

```json
{"roi":[1078,639,205,156],"frames":16,"warmup":30,"threshold":3}
```

Without `roi` the whole picture is checked. Turn off animation, auto exposure and moving UI first. The result is the standard deviation of brightness from 0 to 255. On the heatmap blue is close to the threshold, orange and red are above it, black points were excluded.

For a moving camera add the plane of the surface as n·X = d in world space, for example `"plane":[0,1,0,0.003]` for the floor. The same points of the plane are followed from frame to frame, and a linear trend is removed. Other objects in front of the plane, reflections and changing light can give false results. `yaw_step` turns the camera by the same angle for each sample. Check `camera_moved`, `pose_restored`, `valid` and `excluded`.

For fades and lamps that blink on purpose use `timeline:true`. It returns the average brightness and the share of dark and bright points for each sample, `black_frames` and `largest_step`. `frame_step` sets the interval, 1 or 2 for short blinks. An event between two samples is not seen.

Reading pictures slows the game down, so measure performance separately.
