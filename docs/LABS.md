# Diagnostics

Commands that measure the running game. All names below have the prefix `live_`. Exact parameters come from `catalog_find`. Work on a copy of the project if you change anything.

## Picture

| Command | Use and limits |
|---|---|
| `pixel_inspect` | What is under a pixel: color, up to eight surfaces, material. Transparent, skinned, particle and UI pixels need a separate check |
| `render_debug` | `view`: `depth`, `normal`, `lighting`, `ssao`, `reflections`, `ssr_delta`, `cascades`, `unshaded`, `motion`, `overdraw`. Not every renderer supports every view |
| `z_fighting_scan` | Close parallel surfaces of different nodes. Can miss thin details and faces of the same mesh |
| `shadow_analyze` | Flicker and edges with and without the shadows of one light |
| `artifact_bisect` | Tries `variants` with changes one by one and compares the flicker that remains. Confirm the cause by eye |
| `motion_analyze` | Flicker while the camera turns or moves. Start with 500 points and check `excluded` and `truncated` |

## Cost

| Command | Use and limits |
|---|---|
| `geometry_audit` | Primitives and draw calls of the main view and the shadow passes, the largest meshes. Optional `budgets` for p95 |
| `cascade_profile` | Compares the shadow modes of a DirectionalLight3D and restores the settings. The project must stand still |
| `performance_breakdown` | Frame time with and without groups of nodes. The differences influence each other |
| `overdraw_analyze` | Share of bright points in the overdraw view, a relative estimate |
| `drawcall_analyze` | Draw calls, repeated meshes with the same material, MultiMesh instances |
| `lod_analyze` | Triangles per screen area and missing LOD |
| `memory_analyze` | Video memory counters and an estimate for unique resources |
| `quality_optimizer` | Finds the variant closest to the original picture within `budget_ms` |

Source triangles are those of the original meshes, before LOD and culling. Do not add them up as drawn primitives.

## Placement

| Command | Use |
|---|---|
| `scene_search` | Find nodes by name, class, material, distance or size |
| `scene_measure` | Size, distance, angle and gap between two nodes |
| `placement_validate` | Nodes that float or sink |
| `object_snap` | Put a node on the ground, a preview until `dry_run:false` |
| `scene_scatter` | Place copies of a mesh on the ground with `count`, `seed`, `spacing` and `max_slope` |
| `scene_batch_edit` | Temporary changes of many nodes, a preview until `dry_run:false` |
| `transaction` | `begin`, `rollback`, `commit` for the three commands above. A commit keeps the changes in memory, it does not save the scene |

## Game, animation, sound

Some checks need help from the game: one trusted node in the group `mcp_qa` with the methods named below.

| Command | Use and limits |
|---|---|
| `game_checkpoint` | Saves and restores a state inside the running scene through `mcp_save()` and `mcp_restore(state)` |
| `player_record`, `player_replay` | Records keyboard, mouse and camera, up to 600 frames, and shows how far the camera is from the recording |
| `interaction_test` | Compares `mcp_interact(false)` with the expected text and with `use:true` performs the action |
| `navigation_test` | Checks a chain of points. `radii` checks the physical clearance, `agent_path` whether the agent really arrives |
| `game_regression` | Saves and compares values or a part of the picture |
| `animation_inspect`, `animation_scrub` | Lists clips and skeletons, shows a clip at a given time |
| `foot_sliding_check` | How far a foot moves while it touches the floor |
| `animation_collision` | Whether a point or bone goes through objects |
| `audio_analyze` | Peak, RMS and clipping of a source file, before the mix |
| `audio_timeline_record` | When sources start and stop, frame by frame |

## Plans and reports

- `review_run` runs `steps` in order and writes an HTML and a JSON report. Temporary scene changes are undone even after an error. For input and game actions set `temporary:false`.
- `review_plan` saves, lists and runs named plans in `.godot/studio`.
- `review_report` builds a report from the last run. Move it together with the `live-frames` folder.
- `capabilities_check` with `expected` checks that the client sees the current command list.

```json
{"steps":[{"tool":"geometry_audit","args":{"frames":90}},{"tool":"cascade_profile","args":{"node_path":"Sun","frames":90,"modes":[0,1,2,4]}}]}
```
