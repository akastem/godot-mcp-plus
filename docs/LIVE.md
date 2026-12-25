# Editor and running game

The `live_` commands work through an addon in the project. It is [godot-mcp-bridge 1.3.0](https://github.com/TomasLucasUTN/godot-mcp-bridge) with changes, its license is copied along with it.

## Opening a project

**The project is closed.** Call `live_open`, the first time with `install:true`:

```json
{"projectPath":"C:/Games/MyProject","scene":"res://main.tscn","install":true}
```

This copies `addons/godot_mcp`, enables it in `project.godot` and adds the `MCPRuntime` autoload. The original `project.godot` is saved as `.godot/live-backup-*.txt`. If another addon already uses the folder, nothing is changed. `.godot` is a cache, so keep the project in version control as well.

**The editor is already open and has the addon.** `live_open` joins it.

**The editor is open without the addon.** Call `live_open` with `attach:true, install:true`, return to the editor window and enable Godot MCP in Project Settings > Plugins.

When the client closes, the editor stays open and the next session joins it again. One server controls one editor. To switch projects, close the window first.

`live_status` shows `connected` for the editor and `runtimeConnected` for the game. A long import delays the connection, see `.godot/live-editor.log`.

## Updating and removing

After an update of the server call `live_open` with `install:true` once. Only unchanged files of known versions are replaced, the old ones are kept in `.godot`. If you edited a file of the addon, the update stops.

To remove the addon, disable Godot MCP in the plugin settings, check that the `MCPRuntime` autoload is gone, close the editor and delete `addons/godot_mcp`. Do the same before you export a release.

## Safety

- The connection is a WebSocket on `127.0.0.1` with a random port. The keys are passed in the environment of the started processes.
- An editor that is already open gets the keys in the one-time file `.godot/mcp-session.json`. It names one process, is valid for 30 seconds and is deleted after reading. When the server disconnects, the addon forgets the keys.
- In a normal start of the project the handlers are off.
- `live_game_eval` and conditions such as in `live_await_condition` run GDScript with your user rights. Connect only clients you trust and open only projects you trust.

## Main commands

| Commands | What they do |
|---|---|
| `live_scene_tree_dump`, `live_read_scene` | Read the tree and chosen properties. Unsaved changes of an open scene are visible |
| `live_add_node`, `live_set_node_properties` | Change nodes. A scene that is not open may be written to disk at once. Look at `live_editor_scene` and `failed` in the answer. `dry_run` is available |
| `live_undo_last`, `live_save_scene` | Undo through the editor history, save on request |
| `live_serialize_runtime_tree`, `live_query_runtime_node`, `live_set_runtime_property` | Read and change the running game. Changes are temporary |
| `live_camera` | Camera3D of the game: `position` and `look_at` in world space, `fov` in degrees. Without arguments returns the pose. A camera script may overwrite it on the next frame |
| `live_send_input`, `live_replay_input_sequence`, `live_step_frames` | Single input, input by frames, waiting for frames |
| `live_take_screenshot`, `live_compare_screenshots` | PNG files, by default in `.godot/live-frames`. `diff_output` saves a map of the differences |
| `live_scenario` | Pictures before and after an input sequence, pixel comparison and exact checks. A failed check returns an error and `passed=false` |
| `live_performance` | Frame intervals, average FPS, p95, draw calls and primitives. `source_triangles` counts the source meshes, not the triangles after LOD and culling |
| `live_intersections` | Collision shapes that overlap, and triangle intersections of visible meshes. Full containment and skinned meshes need a separate check. Look at `truncated` and `skipped` |
| `live_get_errors` | Errors of the editor and the debugger |

An example for `live_scenario` is in the [README](../README.md#play-and-check-in-one-call). It works on the test project in `tests/fixture`: the right arrow moves the orange cube, R puts it back.
