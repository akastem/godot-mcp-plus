# Editor and running game

The `live_` commands work through an addon in the project. It is [godot-mcp-bridge 1.3.0](https://github.com/TomasLucasUTN/godot-mcp-bridge) with changes, its license is copied along with it.

## Opening a project

**The project is closed.** Call `live_open`, the first time with `install:true`:

```json
{"projectPath":"/path/to/my-game","scene":"res://main.tscn","install":true}
```

This copies `addons/godot_mcp`, enables it in `project.godot` and adds the `MCPRuntime` autoload. The original `project.godot` is saved as `.godot/live-backup-*.txt`. If another addon already uses the folder, nothing is changed. `.godot` is a cache, so keep the project in version control as well.

**The editor is already open and has the addon.** `live_open` joins it.

**The editor is open without the addon.** Call `live_open` with `attach:true, install:true`, return to the editor window and enable Godot MCP in Project Settings > Plugins.

When the client closes, the editor stays open and the next session joins it again. One server controls one editor. To switch projects, close the editor first: `live_close_editor` ends one that `live_open` has started, also in an earlier session, and the game in it. It refuses if there are unsaved changes, unless you pass `discard_unsaved:true`. An editor that you opened yourself is never closed.

`live_status` shows `connected` for the editor and `runtimeConnected` for the game. A long import delays the connection, see `.godot/live-editor.log`.

## Projects of another Godot version

Godot writes its version into `project.godot` as soon as its editor opens a project, and it may convert scenes and resources. If the project was saved with another minor version than the one in `GODOT_PATH`, `live_open` changes nothing and names both versions. Either set `GODOT_PATH` to the right Godot, or pass `allow_upgrade:true` to convert the project. The answer then has the old version in `upgraded_from` and a copy of `project.godot` in `backup`. Scenes and resources are not copied, so commit the project first.

`live_status` with `projectPath` and `doctor` report the difference as `project_version`.

## Updating and removing

After an update of the server call `live_open` with `install:true` once. Only unchanged files of known versions are replaced, the old ones are kept in `.godot`. If you edited a file of the addon, the update stops.

To remove the addon, close the editor and run this in the folder of the server:

```sh
node build/index.js remove "/path/to/my-game"
```

It takes the plugin and the `MCPRuntime` autoload out of `project.godot` and leaves all other settings as they are. The files of the addon move to `.godot/live-removed-*`, so your own edits in them are not lost. Recordings and checkpoints in `.godot_mcp` stay.

Do this before you export a release. If you only delete the folder or exclude it from the export, the game reports errors about the missing autoload at start. `doctor` finds such leftovers and `remove` cleans them up. `live_open` with `install:true` brings the addon back.

## Safety

- The connection is a WebSocket on `127.0.0.1` with a random port. The keys are passed in the environment of the started processes.
- An editor that is already open gets the keys in the one-time file `.godot/mcp-session.json`. It names one process, is valid for 30 seconds and is deleted after reading. When the server disconnects, the addon forgets the keys.
- One client at a time works with an editor. If another client opens the same project, it takes the editor over. The first one gets it back with `live_open`.
- In a normal start of the project the handlers are off.
- `live_editor_eval`, `live_game_eval` and conditions such as in `live_await_condition` run GDScript with your user rights. Connect only clients you trust and open only projects you trust.

## Main commands

| Commands | What they do |
|---|---|
| `live_scene_tree_dump`, `live_read_scene` | Read the tree and chosen properties. Unsaved changes of an open scene are visible |
| `live_add_node`, `live_set_node_properties` | Change nodes. A scene that is not open may be written to disk at once. Look at `live_editor_scene` and `failed` in the answer. `dry_run` is available |
| `live_undo_last`, `live_save_scene` | Undo through the editor history, save on request |
| `live_serialize_runtime_tree`, `live_query_runtime_node`, `live_set_runtime_property` | Read and change the running game. Changes are temporary |
| `live_set_game_camera` | Camera3D of the game: `position` and `look_at` in world space, `fov` in degrees. Without arguments returns the pose. A camera script may overwrite it on the next frame |
| `live_send_input`, `live_replay_input_sequence`, `live_step_frames` | Single input, input by frames, waiting for frames |
| `live_take_screenshot`, `live_compare_screenshots` | PNG files, by default in `.godot/live-frames`. `diff_output` saves a map of the differences |
| `live_take_screenshot` with `count` | A series of 2 to 24 moments in one picture, see [below](#a-series-of-pictures) |
| `live_scenario_run` | Pictures before and after an input sequence, pixel comparison and exact checks. A failed check returns an error and `passed=false` |
| `live_performance_measure` | Frame intervals, average FPS, p95, draw calls and primitives. `source_triangles` counts the source meshes, not the triangles after LOD and culling |
| `live_script_profile` | GDScript functions by time, see [below](#slow-scripts) |
| `live_ui_check` | Problems of the interface on other screens and in other languages, see [below](#the-interface-on-other-screens) |
| `live_intersection_scan` | Collision shapes that overlap, and triangle intersections of visible meshes. Full containment and skinned meshes need a separate check. Look at `truncated` and `skipped` |
| `live_get_errors` | Errors and warnings of the editor and the debugger. `error_count` and `warning_count` count them separately. `max_errors` limits the list, not the counts: warnings are left out first, `omitted` tells how many entries are missing |

An example for `live_scenario_run` is in the [README](../README.md#play-and-check-in-one-call). It works on the test project in `tests/fixture`: the right arrow moves the orange cube, R puts it back.

## A series of pictures

`live_take_screenshot` with `count` shows how an animation, an effect or a camera moves:

| Parameter | Meaning |
|---|---|
| `count` | Number of pictures, 2 to 24. They are read from left to right and carry their frame number |
| `every` | Physics frames between two pictures, 6 by default. A series covers at most 1200 frames |
| `roi` | `[x, y, width, height]`: only a part of the picture, so that details stay large |
| `sequence` | Input by frame, as in `live_step_frames` |

- The joined picture has at most 1600 pixels per side. Few pictures or a small `roi` show more detail.
- `change` is the average difference to the picture before, from 0 to 255. 0 means that nothing visible moved.
- The game is paused while a picture is read, so the distance in physics frames is exact. It then runs on, or stays frozen if it was. What moves in `_process` follows real time and may vary a little between runs. Shaders with `TIME` and nodes with `PROCESS_MODE_ALWAYS` do not stop.

## The same views before and after

`live_camera_shots` takes pictures from a list of camera poses. Use it to compare light, weather or materials with the same views before and after a change:

```json
{"folder":"res://.godot/live-frames/before","setup":"tree.current_scene.set_weather(0.3)","views":[{"name":"door","position":[1.3,1.6,3.5],"look_at":[0,1.4,-0.5]},{"name":"window","position":[-0.4,1.5,-2.7],"look_at":[-0.4,1.2,0],"fov":60}]}
```

- The answer has one picture of all views, and for each view its own full-size PNG, brightness, percentiles, `range`, `deviation`, `saturation`, draw calls and primitives. The numbers are explained in [Lighting](LIGHTING.md#in-the-running-game). `live_compare_screenshots` compares two of the PNG files.
- `setup` runs once before the first view, `code` runs before its own view. Both are GDScript as in `live_game_eval`. What they change stays. They cannot wait for timers, tweens or animations, because game time stands still. Do that before with `live_game_eval`.
- Game time stands still, so scripts, physics and particles show the same moment in every view. Shaders with `TIME` and nodes with `PROCESS_MODE_ALWAYS` do not stop. `camera_overridden` marks a view in which something else moved the camera.
- Things that follow the camera in a script stay where they are. Move them in `code`.
- `settle_frames` is the number of rendered frames before each picture. Raise it for global illumination or auto exposure.
- The camera returns to its pose afterwards.

## The interface on other screens

Open the menu, then call `live_ui_check`. Without arguments it takes common screens in the orientation of the project and all its translations:

```json
{"sizes":["1920x1080","1024x768","2560x1080"],"locales":["en","de","pseudo"]}
```

| Problem | Meaning |
|---|---|
| `text_cut` | The text needs more room than its control has |
| `over_the_edge`, `off_screen` | The control is partly or completely outside the screen |
| `cut_by_parent`, `out_of_panel` | A parent cuts it off, or it sticks out of its panel |
| `overlap`, `covered` | Two texts or buttons lie on each other, or something hides the text |

- Each problem names the node, the text and the `screens` with the language. A picture marks the places in red.
- `pseudo` makes every text about a third longer. It shows where a translation will not fit before there is one.
- The window keeps its size. The game gets the area it would have on that screen according to the stretch settings of the project, and everything is restored afterwards. Screens with the same area are checked once, see `layouts`.
- Code that reads the real window size, and settings that depend on the device such as safe areas, are not covered.
- Without `locales` all translations are checked, and the current and the fallback language if they have none, because then the texts in the scene are what the player reads.
- Only what is visible at that moment is checked, and texts that the game drew itself are not found. Controls that are outside on every screen, also on that of the project itself, are taken for parked ones and listed in `always_off_screen`.
- `not_checked` counts what was left out: `covered` controls below something one cannot see through, controls that move with a 2D camera (`in_world`, only the edges are not checked), separate `windows` and `viewports`.

## Slow scripts

`live_script_profile` measures the running game for `seconds` and lists the functions with the most time:

- `self_ms` is the time in the function itself, `total_ms` includes what it calls. `sort:"total"` shows which branch is expensive.
- `worst_frame` has the functions of the slowest frame. It explains a stutter that disappears in the average.
- `sequence` plays input during the measurement and ends with it, see `input_cut`. `path` limits the list to a folder, `native:true` adds the engine methods that scripts call.

It uses the profiler of Godot, which makes scripts slower. Small functions that are called often look more expensive than they are. Compare functions with each other and take the frame rate from `live_performance_measure`. C# and the time that the engine spends on physics or drawing are not in the list.

## Progress and cancellation

Long commands report how far they are, such as `Frame 120 of 600`, `Test 14: test_jump` or `Export 42%`. A client sees this if it asks for progress, as the MCP standard describes. Others work as before.

When the client cancels a call, the command stops, restores what it changed, releases held keys, and the next command can run. Tests, exports and smoke tests also end the Godot they started.

What runs in the background goes on when the call ends, tests for at most an hour. Closing the client stops its tests. `live_cancel_job` stops a test run with `async:true` or an export by its `job_id`. For an export in one call, with progress, use `live_export_project` with `wait:true`.

Not everything can be interrupted: a script that blocks the game or the editor, such as an endless loop in `live_editor_eval`, has to end by itself.
