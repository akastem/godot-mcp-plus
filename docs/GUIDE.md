# Guide

[All commands](CATALOG.md) · [Checks](VERIFICATION.md) · [Editor and game](LIVE.md) · [Diagnostics](LABS.md) · [Lighting](LIGHTING.md) · [Shaders](SHADER_LAB.md)

The server publishes 329 commands: 312 `live_` commands for the open editor and the running game, 14 `cli_` commands that start a Godot process of their own and 3 `catalog_` commands.

## Finding commands

Clients see 53 commands by default, enough to build and check an ordinary game: open a project, edit and save scenes and scripts, set up controls and collisions, run the game, send input, take pictures, read errors, measure the speed. The rest are in groups and are found by search.

1. `catalog_find` with `{"query":"picture flickers"}` searches all commands. The first three results come with their schema. `{"group":"lighting"}` lists a group.
2. `catalog_call` runs any command by name, also one that the client does not list:

```json
{"name":"live_gd_definition","args":{"path":"res://player.gd","line":12,"column":6}}
```

3. `catalog_groups` without arguments lists the groups. This opens some of them:

```json
{"action":"enable","groups":["performance","debug","testing"]}
```

Groups for looking at the picture and the game:

| Group | Commands for |
|---|---|
| `performance` | Frame time, graphics card, scripts, draw calls, memory, geometry |
| `lighting` | Lights, brightness, shadows, environment and effects |
| `picture` | Flicker, z-fighting, diagnostic views, pictures from several cameras |
| `shaders` | Compile, preview, compare and measure shaders |
| `layout` | Distances, overlaps, placement on the ground |
| `gameplay` | Input scenarios, recordings, checkpoints, navigation |
| `animation`, `audio` | Clips, sliding feet, levels and events of sounds |
| `reports` | Plans of several checks with an HTML report |

`["all"]` opens everything, `disable` and `reset` close groups again. The server sends `tools/list_changed`. If the client keeps its old list, use `catalog_call`. Where a description names a command outside the current list, it adds `(via catalog_call)`.

Groups only change what is listed. They are not a permission system. In `catalog_call` the prefix `live_` may be left out, `cli_` may not.

`GODOT_PLUS_CATALOG` sets the first list: `compact`, `base` or `all`.

## A normal session

1. `live_open` with `projectPath`, the first time also `install:true`.
2. Edit the scene. `live_save_scene` writes it to disk.
3. `live_run_scene`, then input, screenshots and checks.
4. `live_get_errors`, then `live_stop_scene`.
5. `live_close_editor` if you no longer need the editor.

`live_status` shows both connections, editor and game. With `projectPath` it also checks the setup.

Use a separate copy of the project for smoke tests, input recordings and bulk edits. They press buttons for real: payments, network requests and absolute paths of the game are not isolated.

## Similar commands

| Task | Command |
|---|---|
| Work with files without an open editor | `cli_` commands such as `cli_create_scene` and `cli_add_node` |
| Work with the open editor, including unsaved changes | `live_` commands |
| Read the current tab or any scene file | `live_scene_tree_dump`, `live_read_scene` |
| Change one scene in the editor | `live_editor_batch_edit` |
| Try visual changes in the running game and undo them | `live_scene_batch_edit`, then `live_transaction`. `live_fx_apply` changes the same properties at once and without undo |
| Change visual properties of the open scene | `live_set_material`, `live_assign_shader_material`, for everything else `live_fx_edit` |
| Run GDScript in the editor, or in the running game | `live_editor_eval`, `live_game_eval` |
| Move the game camera or the editor view | `live_set_game_camera`, `live_set_editor_camera` |
| Pictures over time, or from several places at one moment | `live_take_screenshot` with `count`, `live_camera_shots` |
| What takes the time: the frame, the graphics card or a script | `live_performance_measure`, `live_gpu_profile`, `live_script_profile` |
| What is expensive in the picture: geometry, a group of nodes, shadow cascades | `live_geometry_audit`, `live_performance_breakdown`, `live_cascade_profile` |
| Cost of one visual change, or the best of several within a budget | `live_fx_compare`, `live_quality_optimizer` |
| Class reflection or class documentation | `live_classdb_query`, `live_get_class_reference` |
| Rename a symbol by meaning or as text | `live_gd_rename`, `live_rename_symbol_text` |
| Repeat player movement in this run, or keep a bug as a file | `live_player_record`, `live_repro_record` |
| Save the game state, or project files | `live_game_checkpoint`, `live_checkpoint_create` |

`cli_` commands keep inherited scenes, scene instances and UIDs. `cli_create_scene`, and `cli_save_scene` with `newPath`, replace an existing scene only with `overwrite:true`. `cli_add_node` leaves the scene unchanged if a property does not exist or its value does not fit. `cli_get_debug_output` also works after the game has ended and then shows its `exitCode`. It returns the end of the output, `limit` sets how much, and `omitted` says that older text was left out.

These commands do not write a scene that would lose data, for example because one of its scripts does not compile, and name the reason. `cli_update_project_uids` skips such scenes and lists them. In a project that was never opened, open it once in the editor first or run `godot --headless --import`. `cli_export_mesh_library` replaces only a mesh library.

Some commands of godot-mcp-bridge were merged or got clearer names. The old names still work in `catalog_call`:

| Bridge name | Published as |
|---|---|
| `modify_node_property` | `live_set_node_properties` |
| `validate_script` | `live_validate_scripts` |
| `assert_node_property` | `live_run_scene_assertions` |
| `is_playing` | `live_get_runtime_status` |
| `remove_autoload` | `live_setup_autoload` |
| `get_editor_performance` | `live_get_performance_monitors` |
| `set_material_3d` | `live_set_material` |
| `find_nodes_by_type`, `find_nodes_in_group` | `live_find_nodes` |
| `get_collision_layers` | `live_get_collision_info` |
| `get_node_properties` | `live_node_property_defaults` |
| `validate_references` | `live_validate_script_references` |
| `batch_scene_edit` | `live_editor_batch_edit` |
| `rename_symbol_project_wide` | `live_rename_symbol_text` |
| `generate_2d_asset` | `live_render_svg_asset` |

`studio_find`, `studio_call`, `studio_groups` and the `GODOT_STUDIO_*` variables of earlier versions work too.

## GDScript in the editor

`live_editor_eval` runs a snippet inside the open editor. Use it for work that has no command of its own, such as a TileSet, a VisualShader or a MultiMesh:

```json
{"scene_path":"res://level.tscn","code":"var atlas := TileSetAtlasSource.new()\natlas.texture = load(\"res://tiles.png\")\natlas.create_tile(Vector2i(0, 0))\nvar tiles := TileSet.new()\ntiles.add_source(atlas, 0)\nEditorInterface.get_edited_scene_root().get_node(\"Tiles\").tile_set = tiles\nEditorInterface.mark_scene_as_unsaved()"}
```

- `return` gives back a value as text, `_mcp_print(x)` adds a line to `output`. `print` only writes to the console.
- With `scene_path` the snippet runs only if this scene is active.
- Direct changes of nodes cannot be undone. For undo use `EditorInterface.get_editor_undo_redo()`. New nodes need an `owner`, otherwise they are not saved.
- `live_save_scene` writes the scene. Direct file writes such as `ResourceSaver.save` need `allow_unsafe_editor_io:true`. This check catches accidents, it is not a sandbox.
- After an error, what the snippet did before it stays done. An endless loop freezes the editor.
- Changed project files are recorded, `live_checkpoint_restore` takes them back.

## Exact time steps

`live_run_scene` with `frozen:true` starts the game with time stopped before the first frame. Then time moves only on command:

| `live_step_frames` | Effect |
|---|---|
| `{"frames":10}` | Exactly 10 physics frames, then stop again |
| `{"until":"node.is_on_floor()","node_path":"/root/Main/Player"}` | Until the condition is true, at most 600 frames |
| `{"frames":30,"sequence":[{"at_frame":5,"event":{...}}]}` | Input on a given frame of the step |
| `{"frames":1,"freeze":false}` | Time runs normally again |

`freeze:true` also stops a normal run. Nodes with `PROCESS_MODE_ALWAYS` keep running. While time is stopped the game does not see `live_send_input`, pass input in `sequence`.

## Arguments for the game

`game_args` in `live_run_scene` starts the game with command line arguments, for example to reach a certain mode:

```json
{"scene":"res://main.tscn","game_args":["--level=2","--no-intro"]}
```

The game reads them with `OS.get_cmdline_user_args()`. Godot 4.5 and older need `attach_debugger:false` for this. The command refuses if the project setting `editor/run/main_run_args` has engine options, because Godot would ignore them in this combination. With `attach_debugger:false` the game starts without the arguments of the project.

## Tests

`live_run_gut_tests` runs GUT or gdUnit4, whichever is installed. `framework` chooses one. For long suites pass `async:true`, poll `live_get_gut_status` and stop them with `live_cancel_job`.

Checked with gdUnit4 6.2.3 and GUT 9.7.1 on Godot 4.8. Good to know:

- If one test file does not compile, gdUnit4 runs none of them and GUT leaves out this one. The answer lists `script_errors`, and `all_passed` is false.
- For GUT `pending` counts the tests that are pending or assert nothing. They are no failures.
- Tests run without a window, so `InputEvent` does not reach the game. Check input with `live_run_scene` and `live_send_input`.
- `warning` means that the tests passed but left orphan nodes.
- When two strings differ, gdUnit4 may merge them in its message: `a < b` instead of the expected `other` is reported as `othera < b`.

Other ways to test:

- `live_scenario_run`: input, two pictures and exact checks in one call.
- `live_watch`: subscribes to signals and properties before it acts and returns what happened on each frame. In `until` write vectors and colors as lists: `{"property":"position","equals":[0,1,0]}`.
- `live_repro_record`, `live_repro_finish`, `live_repro_replay`: keep a bug as a file and replay it in a separate process.
- `live_run_smoke_test`: random input from a seed. Look at `problems` and `not_tested` in the answer.
- `live_game_regression`: compares numbers or a part of the picture with a saved state.

## C#

`live_run_scene` with `build_csharp:true` builds the project first. If the build fails, the scene does not start and the answer has the file, line and message of each error. Godot 4.8 needs its .NET edition and .NET SDK 10.

## Several commands in one plan

`live_review_run` and `live_review_plan` take short names:

```json
{
  "temporary": false,
  "steps": [
    {"tool":"project_audit","args":{"scene_path":"res://main.tscn"}},
    {"tool":"gd_document_symbols","args":{"path":"res://player.gd"}},
    {"tool":"geometry_audit","args":{"frames":30}}
  ]
}
```

By default temporary changes in the running game are undone after the plan. Set `temporary:false` for input, tests, shader and file commands. Call debugger commands directly, because they pause the game. They also work while a measurement or `live_scenario_run` waits for a game that stopped on a breakpoint. For long plans raise the timeout of the client. The status `running` does not mean success.

## Files and references

- Before bulk edits make a file checkpoint with `live_checkpoint_create`. `live_checkpoint_diff` shows the changes, `live_checkpoint_restore` first shows a plan and keeps later manual edits.
- `live_find_broken_references` checks resources, UIDs, scripts and settings. `live_repair_references` shows proposals and writes only with `apply:true`.
- `live_cross_scene_set_property` changes a property in all saved scenes. It is a preview until you pass `force:true` and `dry_run:false`.
- `live_wait_for_import` waits until changed assets are imported.
