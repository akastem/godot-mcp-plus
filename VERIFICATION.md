# Проверки Studio и Bridge в Godot 4.7.2

В таблице указаны номер вызова в JSON (с единицы) и сценарий из tests. Учитываются вызовы с ответом MCP без ошибки транспорта. dry_run означает предварительную проверку, expected refusal — проверку отказа, running и started — промежуточный статус. Содержательные утверждения находятся в соответствующих тестах. Один вызов не проверяет все параметры.

В 30 строках write + reload подтверждает дополнительную запись на копии и проверку результата новым процессом Godot. См. [QA v9](docs/history/QA_V9.md).

| Bridge | Studio | Набор и вызов |
|---|---|---|
| list_dir | live_list_dir | coverage #72 response |
| read_file | live_read_file | coverage #73 response |
| search_project | live_search_project | coverage #74 response |
| scene_tree_dump | live_scene_tree_dump | live #6 response, live #9 response |
| read_scene | live_read_scene | live #11 response |
| classdb_query | live_classdb_query | coverage #75 response |
| get_project_settings | live_get_project_settings | coverage #77 response, coverage #276 response |
| create_scene | live_create_scene | coverage #110 response |
| add_node | live_add_node | coverage #111 response, coverage #122 response, coverage #190 response, live #7 response |
| remove_node | live_remove_node | coverage #118 response |
| set_node_properties | live_set_node_properties | coverage #209 response, live #10 response |
| set_node_reference | live_set_node_reference | coverage #136 dry_run, gameplay #22 write + reload |
| rename_node | live_rename_node | coverage #116 response |
| move_node | live_move_node | coverage #117 response |
| duplicate_node | live_duplicate_node | coverage #115 response |
| instance_scene | live_instance_scene | coverage #147 dry_run, gameplay #23 write + reload |
| attach_script | live_attach_script | coverage #135 response |
| connect_signal | live_connect_signal | coverage #148 response |
| batch_scene_edit | live_editor_batch_edit | coverage #150 response |
| create_script | live_create_script | coverage #17 response, coverage #18 response, coverage #134 response |
| edit_script | live_edit_script | coverage #153 dry_run, gameplay #16 write + reload |
| list_scripts | live_list_scripts | coverage #89 response |
| validate_scripts | live_validate_scripts | coverage #27 response |
| delete_file | live_delete_file | coverage #154 dry_run, gameplay #19 write + reload |
| run_scene | live_run_scene | coverage #236 response, live #13 response, lighting #22 response, studio #3 response |
| stop_scene | live_stop_scene | coverage #235 response, coverage #265 response, live #41 response, lighting #56 response |
| is_playing | live_get_runtime_status | coverage #25 response |
| get_runtime_log | live_get_runtime_log | coverage #250 response |
| take_screenshot | live_take_screenshot | live #17 response, live #24 response, live #30 response |
| get_errors | live_get_errors | live #40 response, lighting #55 response, studio #55 response |
| get_console_log | live_get_console_log | coverage #78 response |
| rescan_filesystem | live_rescan_filesystem | coverage #199 response |
| restart_editor | live_restart_editor | coverage #274 response |
| render_scene_preview | live_render_scene_preview | coverage #195 response |
| batch_execute | live_batch_execute | coverage #31 expected refusal |
| find_nodes_by_type | live_find_nodes_by_type | coverage #94 response |
| get_scene_dependencies | live_get_scene_dependencies | coverage #93 response |
| get_runtime_status | live_get_runtime_status | coverage #249 response |
| wait | live_wait | coverage #200 response |
| send_input | live_send_input | coverage #267 response, coverage #268 response, live #35 response, live #36 response |
| query_runtime_node | live_query_runtime_node | live #22 response |
| batch_runtime | live_batch_runtime | coverage #259 response |
| connect_signal_runtime | live_connect_signal_runtime | coverage #244 response |
| disconnect_signal_runtime | live_disconnect_signal_runtime | coverage #245 response |
| tween_property_runtime | live_tween_property_runtime | coverage #247 response |
| play_animation_runtime | live_play_animation_runtime | coverage #248 response |
| dump_control_tree | live_dump_control_tree | coverage #239 response |
| click_control_runtime | live_click_control_runtime | coverage #246 response |
| get_focused_control | live_get_focused_control | coverage #240 response |
| assert_screen_text | live_assert_screen_text | coverage #262 response |
| monitor_properties | live_monitor_properties | coverage #254 response |
| game_eval | live_game_eval | coverage #264 response |
| replay_input_sequence | live_replay_input_sequence | live #21 response |
| start_input_recording | live_start_input_recording | coverage #260 response |
| stop_input_recording | live_stop_input_recording | coverage #261 response |
| get_multiplayer_status | live_get_multiplayer_status | coverage #251 response |
| call_rpc_runtime | live_call_rpc_runtime | coverage #243 response |
| call_method_runtime | live_call_method_runtime | coverage #255 response |
| set_runtime_property | live_set_runtime_property | live #33 response |
| await_signal_runtime | live_await_signal_runtime | coverage #253 response |
| serialize_runtime_tree | live_serialize_runtime_tree | live #15 response |
| spawn_headless_peers | live_spawn_headless_peers | coverage #5 response |
| stop_headless_peers | live_stop_headless_peers | coverage #6 response |
| seed_rng | live_seed_rng | coverage #256 response |
| step_frames | live_step_frames | live #28 response |
| time_scale | live_time_scale | coverage #257 response |
| await_condition | live_await_condition | coverage #252 response |
| wire_signal | live_wire_signal | coverage #137 response |
| generate_onready_refs | live_generate_onready_refs | coverage #157 response |
| scaffold_entity | live_scaffold_entity | coverage #139 response |
| scaffold_state_machine | live_scaffold_state_machine | coverage #192 response |
| generate_property_forwarder | live_generate_property_forwarder | coverage #158 response |
| create_csharp_script | live_create_csharp_script | coverage #196 response |
| csharp_status | live_csharp_status | coverage #88 response |
| mp_add_spawner | live_mp_add_spawner | coverage #142 response |
| mp_add_synchronizer | live_mp_add_synchronizer | coverage #159 dry_run, lighting #13 write + reload |
| mp_wire_rpc | live_mp_wire_rpc | coverage #141 response |
| mp_scaffold_lobby | live_mp_scaffold_lobby | coverage #160 response |
| mp_set_authority | live_mp_set_authority | coverage #161 response |
| get_project_statistics | live_get_project_statistics | coverage #102 response, coverage #278 response |
| find_unused_resources | live_find_unused_resources | coverage #103 response |
| detect_circular_dependencies | live_detect_circular_dependencies | coverage #104 response |
| analyze_scene_complexity | live_analyze_scene_complexity | coverage #105 response |
| analyze_signal_flow | live_analyze_signal_flow | coverage #106 response |
| compare_screenshots | live_compare_screenshots | live #25 response, live #26 response, live #31 response |
| mp_diagnose | live_mp_diagnose | coverage #140 response |
| validate_references | live_validate_script_references | coverage #107 response |
| analyze_2d_layout | live_analyze_2d_layout | coverage #99 response |
| texture_info | live_texture_info | coverage #100 response |
| scene_diff | live_scene_diff | coverage #96 response |
| get_editor_activity | live_get_editor_activity | coverage #81 response |
| get_editor_selection | live_get_editor_selection | coverage #90 response |
| select_nodes | live_select_nodes | coverage #162 response |
| clear_editor_selection | live_clear_editor_selection | coverage #91 response |
| close_scene_tab | live_close_scene_tab | coverage #198 response |
| open_in_godot | live_open_in_godot | coverage #197 response, coverage #201 response |
| get_performance_monitors | live_get_performance_monitors | coverage #79 response |
| get_editor_performance | live_get_performance_monitors | coverage #24 response, coverage #80 response |
| clear_console_log | live_clear_console_log | coverage #4 response |
| get_uid | live_get_uid | coverage #92 response |
| get_node_properties | live_node_property_defaults | coverage #76 response |
| undo_last | live_undo_last | coverage #210 response, live #8 response, lighting #5 response |
| redo_last | live_redo_last | coverage #211 response |
| save_scene | live_save_scene | coverage #71 response, coverage #208 response, coverage #212 response, live #12 response |
| list_settings | live_list_settings | coverage #82 response |
| update_project_settings | live_update_project_settings | coverage #164 response |
| set_main_scene | live_set_main_scene | coverage #163 response |
| configure_input_map | live_configure_input_map | coverage #165 response, coverage #166 response |
| get_input_map | live_get_input_map | coverage #83 response |
| setup_autoload | live_setup_autoload | coverage #167 response |
| remove_autoload | live_setup_autoload | coverage #168 response |
| create_resource | live_create_resource | coverage #133 response |
| sync_localization | live_sync_localization | coverage #193 dry_run, gameplay #20 write + reload |
| get_collision_layers | live_get_collision_layers | coverage #84 response |
| set_resource_property | live_set_resource_property | coverage #169 dry_run, lighting #4 write + reload |
| save_resource_to_file | live_save_resource_to_file | coverage #170 dry_run, lighting #5 write + reload |
| get_resource_info | live_get_resource_info | coverage #101 response |
| list_export_presets | live_list_export_presets | coverage #87 response |
| get_export_info | live_get_export_info | coverage #194 response |
| export_project | live_export_project | coverage #213 started |
| get_export_status | live_get_export_status | coverage #214 running, coverage #215 running, coverage #216 running, coverage #217 running, coverage #218 running, coverage #219 running, coverage #220 running, coverage #221 running, coverage #222 running, coverage #223 done |
| rename_symbol_project_wide | live_rename_symbol_text | coverage #156 dry_run, gameplay #17 write + reload |
| rename_file | live_rename_file | coverage #155 dry_run, gameplay #18 write + reload |
| create_folder | live_create_folder | coverage #132 response |
| batch_set_property | live_batch_set_property | coverage #171 dry_run, lighting #2 write + reload |
| validate_script | live_validate_scripts | coverage #26 response |
| gd_definition | live_gd_definition | coverage #38 response |
| gd_references | live_gd_references | coverage #39 response |
| gd_rename | live_gd_rename | coverage #42 response |
| gd_diagnostics | live_gd_diagnostics | coverage #37 response |
| gd_hover | live_gd_hover | coverage #40 response |
| gd_document_symbols | live_gd_document_symbols | coverage #36 response |
| gd_completion | live_gd_completion | coverage #41 response |
| gd_lsp_status | live_gd_lsp_status | coverage #35 response |
| debug_launch | live_debug_launch | coverage #225 response |
| debug_attach | live_debug_attach | coverage #237 response |
| debug_set_breakpoints | live_debug_set_breakpoints | coverage #224 response, coverage #232 response |
| debug_continue | live_debug_continue | coverage #233 response |
| debug_step | live_debug_step | coverage #231 response |
| debug_stack_trace | live_debug_stack_trace | coverage #227 response |
| debug_scopes | live_debug_scopes | coverage #228 response |
| debug_variables | live_debug_variables | coverage #229 response |
| debug_evaluate | live_debug_evaluate | coverage #230 response |
| debug_status | live_debug_status | coverage #226 response |
| debug_disconnect | live_debug_disconnect | coverage #234 response, coverage #238 response |
| modify_node_property | live_set_node_properties | coverage #30 dry_run, lighting #1 write + reload |
| set_anchor_preset | live_set_anchor_preset | coverage #172 dry_run, gameplay #21 write + reload |
| detach_script | live_detach_script | coverage #138 response |
| set_collision_shape | live_set_collision_shape | coverage #174 dry_run, lighting #11 write + reload |
| set_sprite_texture | live_set_sprite_texture | coverage #151 response |
| set_mesh | live_set_mesh | coverage #173 dry_run, lighting #9 write + reload |
| set_material | live_set_material | lighting #9 response |
| get_node_spatial_info | live_get_node_spatial_info | coverage #97 response |
| measure_node_distance | live_measure_node_distance | coverage #175 response |
| snap_node_to_grid | live_snap_node_to_grid | coverage #176 dry_run, lighting #3 write + reload |
| set_node_groups | live_set_node_groups | coverage #112 response |
| get_node_groups | live_get_node_groups | coverage #113 response |
| find_nodes_in_group | live_find_nodes_in_group | coverage #114 response |
| list_signal_connections | live_list_signal_connections | coverage #95 response, coverage #258 response |
| disconnect_signal | live_disconnect_signal | coverage #149 response |
| list_animations | live_list_animations | coverage #203 response |
| create_animation | live_create_animation | coverage #202 response |
| add_animation_track | live_add_animation_track | coverage #204 response |
| create_sprite_animation | live_create_sprite_animation | coverage #191 dry_run, gameplay #28 write + reload |
| create_sprite_frames | live_create_sprite_frames | coverage #152 response |
| set_animation_keyframe | live_set_animation_keyframe | coverage #205 response |
| get_animation_info | live_get_animation_info | coverage #206 response |
| remove_animation | live_remove_animation | coverage #207 dry_run, gameplay #30 write + reload |
| create_animation_tree | live_create_animation_tree | coverage #61 response |
| get_animation_tree_structure | live_get_animation_tree_structure | coverage #63 response, coverage #146 response |
| add_state_machine_state | live_add_state_machine_state | coverage #62 response, coverage #65 response |
| remove_state_machine_state | live_remove_state_machine_state | coverage #69 dry_run, gameplay #29 write + reload |
| add_state_machine_transition | live_add_state_machine_transition | coverage #67 response |
| remove_state_machine_transition | live_remove_state_machine_transition | coverage #68 response |
| add_raycast | live_add_raycast | coverage #119 response |
| setup_collision | live_setup_collision | coverage #177 dry_run, lighting #10 write + reload |
| set_physics_layers | live_set_physics_layers | coverage #178 dry_run, lighting #12 write + reload |
| get_collision_info | live_get_collision_info | coverage #56 response |
| set_collision_preset | live_set_collision_preset | coverage #179 response |
| get_collision_presets | live_get_collision_presets | coverage #85 response |
| apply_collision_preset | live_apply_collision_preset | coverage #180 response |
| add_audio_player | live_add_audio_player | coverage #120 response |
| add_audio_bus | live_add_audio_bus | coverage #181 response |
| get_audio_bus_layout | live_get_audio_bus_layout | coverage #86 response |
| tilemap_set_cell | live_tilemap_set_cell | coverage #182 dry_run, gameplay #24 write + reload |
| tilemap_fill_rect | live_tilemap_fill_rect | coverage #183 dry_run, gameplay #25 write + reload |
| tilemap_get_cell | live_tilemap_get_cell | coverage #125 response |
| tilemap_clear | live_tilemap_clear | coverage #126 response |
| tilemap_get_info | live_tilemap_get_info | coverage #123 response |
| tilemap_get_used_cells | live_tilemap_get_used_cells | coverage #124 response |
| tilemap_set_terrain_cells | live_tilemap_set_terrain_cells | coverage #189 dry_run, gameplay #27 write + reload |
| tilemap_autotile | live_tilemap_autotile | coverage #184 dry_run, gameplay #26 write + reload |
| add_mesh_instance | live_add_mesh_instance | coverage #144 dry_run, lighting #8 write + reload |
| setup_lighting | live_setup_lighting | lighting #7 response |
| set_material_3d | live_set_material_3d | lighting #10 response |
| setup_environment | live_setup_environment | lighting #8 response |
| setup_camera_3d | live_setup_camera_3d | coverage #185 dry_run, lighting #6 write + reload |
| get_skeleton_info | live_get_skeleton_info | coverage #98 response |
| add_bone | live_add_bone | coverage #186 dry_run, lighting #14 write + reload |
| set_bone_pose | live_set_bone_pose | coverage #187 dry_run, lighting #15 write + reload |
| add_gridmap | live_add_gridmap | coverage #145 dry_run, lighting #7 write + reload |
| create_shader | live_create_shader | lighting #11 response |
| read_shader | live_read_shader | lighting #13 response |
| edit_shader | live_edit_shader | lighting #12 response |
| assign_shader_material | live_assign_shader_material | lighting #14 response |
| set_shader_param | live_set_shader_param | lighting #15 response |
| get_shader_params | live_get_shader_params | lighting #16 response |
| setup_navigation_region | live_setup_navigation_region | coverage #57 response |
| bake_navigation_mesh | live_bake_navigation_mesh | coverage #58 response |
| setup_navigation_agent | live_setup_navigation_agent | coverage #121 response |
| set_navigation_layers | live_set_navigation_layers | coverage #59 response |
| get_navigation_info | live_get_navigation_info | coverage #60 response |
| create_theme | live_create_theme | coverage #127 response |
| set_theme_color | live_set_theme_color | coverage #128 response |
| set_theme_constant | live_set_theme_constant | coverage #130 response |
| set_theme_font_size | live_set_theme_font_size | coverage #129 response |
| set_theme_stylebox | live_set_theme_stylebox | coverage #188 response |
| get_theme_info | live_get_theme_info | coverage #131 response |
| create_particles | live_create_particles | lighting #17 response |
| set_particle_material | live_set_particle_material | lighting #19 response |
| set_particle_color_gradient | live_set_particle_color_gradient | lighting #20 response |
| apply_particle_preset | live_apply_particle_preset | lighting #18 response |
| get_particle_info | live_get_particle_info | lighting #21 response |
| assert_node_property | live_run_scene_assertions | coverage #29 response |
| run_scene_assertions | live_run_scene_assertions | coverage #28 response |
| validate_scene_integrity | live_validate_scene_integrity | coverage #108 response |
| validate_meshes | live_validate_meshes | coverage #109 response |
| run_gut_tests | live_run_gut_tests | coverage #49 started |
| get_gut_status | live_get_gut_status | coverage #50 running, coverage #51 running, coverage #52 running, coverage #53 done |
| generate_2d_asset | live_render_svg_asset | coverage #143 response |
| map_project | live_map_project | coverage #46 response |

## Другие команды Studio

| Studio | Набор и вызов |
|---|---|
| live_pixel_inspect | studio #43 response |
| live_render_debug | studio #45 response |
| live_z_fighting_scan | studio #44 response |
| live_shadow_analyze | studio #52 response |
| live_motion_analyze | studio #51 response |
| live_artifact_bisect | studio #53 response |
| live_scene_search | studio #20 response |
| live_scene_measure | studio #9 response, studio #16 response, studio #18 response |
| live_object_snap | studio #10 response, studio #15 response |
| live_placement_validate | studio #11 response |
| live_scene_scatter | studio #12 response, studio #14 response |
| live_scene_batch_edit | studio #42 response |
| live_performance_breakdown | studio #49 response |
| live_geometry_audit | studio #5 response, studio #6 negative check, studio #8 response |
| live_cascade_profile | studio #7 response |
| live_overdraw_analyze | studio #54 response |
| live_drawcall_analyze | studio #46 response |
| live_lod_analyze | studio #47 response |
| live_memory_analyze | studio #48 response |
| live_quality_optimizer | studio #50 response |
| live_game_checkpoint | studio #36 response |
| live_player_record | studio #37 response |
| live_player_replay | studio #38 response |
| live_interaction_test | studio #39 response |
| live_navigation_test | studio #33 response, studio #34 negative check, studio #35 negative check |
| live_game_regression | studio #26 response, studio #27 negative check, studio #28 response |
| live_animation_inspect | studio #29 response |
| live_animation_scrub | studio #30 response |
| live_foot_sliding_check | studio #31 response |
| live_animation_collision | studio #32 response |
| live_audio_analyze | studio #40 response |
| live_audio_timeline | studio #41 response |
| live_transaction | studio #13 response, studio #17 response, studio #21 response |
| live_capabilities | studio #1 response, studio #4 response |
| live_batch | coverage #54 response, coverage #55 negative check, studio #19 response |
| live_review_plan | studio #22 response, studio #23 response, studio #24 response |
| live_review_report | studio #25 response |
| live_shader_compile_check | shader_lab #4 response, shader_lab #11 response, shader_lab #13 response |
| live_shader_preview | shader_lab #6 response |
| live_shader_variants | shader_lab #8 response |
| live_shader_parameter_sweep | shader_lab #9 response |
| live_shader_debug_view | shader_lab #7 response |
| live_shader_benchmark | shader_lab #10 response |
| live_shader_library | shader_lab #1 response, shader_lab #2 response, shader_lab #3 response |
| live_shader_hot_reload | shader_lab #5 response, shader_lab #12 response, shader_lab #14 response |
| live_fx_editor | lighting #2 response, lighting #3 response, lighting #4 response, lighting #6 response |
| live_flicker | lighting #27 response, lighting #28 response |
| live_light_inventory | lighting #23 response |
| live_fx_inspect | lighting #25 response, lighting #38 response, lighting #44 response, lighting #46 response, lighting #48 response, lighting #49 response, lighting #52 response |
| live_fx_apply | lighting #50 response, lighting #53 response |
| live_light_meter | lighting #32 response, lighting #33 response, lighting #54 response |
| live_gpu_profile | lighting #26 response |
| live_fx_compare | lighting #39 response, lighting #40 response, lighting #41 response, lighting #42 response, lighting #43 response, lighting #45 response, lighting #47 response, lighting #51 response |
| live_light_ray | lighting #35 response, lighting #36 response |
| live_open | coverage #3 response, live #4 response, lighting #1 response, studio #2 response |
| live_status | coverage #275 response, live #5 response, live #14 response, live #42 response |
| live_scenario | coverage #241 response, live #38 response |
| live_camera | live #16 response, live #27 response, live #29 response, live #34 response, lighting #24 response |
| live_performance | live #20 response |
| live_intersections | live #18 response, live #19 response, live #23 response, live #37 response |
| live_wait_for_import | coverage #7 response, coverage #8 running, coverage #9 running, coverage #10 complete |
| live_get_unsaved_state | coverage #12 response |
| live_get_editor_camera | coverage #43 response |
| live_set_editor_camera | coverage #44 response |
| live_focus_node | coverage #45 response |
| live_find_broken_references | coverage #13 response |
| live_repair_references | coverage #14 response, coverage #15 response |
| live_cross_scene_set_property | coverage #47 response, coverage #48 response |
| live_checkpoint_create | coverage #16 response |
| live_checkpoint_list | coverage #19 response |
| live_checkpoint_diff | coverage #20 response |
| live_checkpoint_restore | coverage #21 response, coverage #22 response, coverage #23 response |
| live_lint_gdscript | coverage #34 response |
| live_get_class_reference | coverage #33 response |
| live_setup_ik_modifier | coverage #70 response |
| live_set_blend_tree_node | coverage #66 response |
| live_set_tree_parameter | coverage #64 response |
| live_repro_record | coverage #266 response |
| live_repro_finish | coverage #269 response |
| live_repro_replay | coverage #271 response, coverage #273 response |
| live_repro_list | coverage #270 response |
| live_run_smoke_test | coverage #272 response |
| live_watch | coverage #263 response |
| live_project_audit | coverage #32 response |
| catalog_groups | coverage #1 |
| catalog_find | coverage #2 |
| catalog_call | coverage #24 |
| get_godot_version | standalone #1 |
| list_projects | standalone #2 |
| get_project_info | standalone #3 |
| launch_editor | standalone #4 |
| create_scene | standalone #5 |
| add_node | standalone #6 |
| load_sprite | standalone #7 |
| save_scene | standalone #8 |
| export_mesh_library | standalone #9 |
| get_uid | standalone #10 |
| update_project_uids | standalone #11 |
| run_project | standalone #12 |
| get_debug_output | standalone #13 |
| stop_project | standalone #14 |
