

# A new name on every walk. Never replace a developer's saved repro.
func _save_route(route: Dictionary, scene: String) -> void:
	var label := "smoke_" + Crypto.new().generate_random_bytes(8).hex_encode()
	var folder := ROOT.path_join(label)
	var events := folder.path_join("events.jsonl")
	var rec := _read_events(route.file)
	if rec.start.is_empty() or DirAccess.make_dir_recursive_absolute(folder) != OK or DirAccess.copy_absolute(route.file,events) != OK:
		route.error = "Unable to preserve smoke recording"
		return
	var meta := {
		"name":label,"format":1,"scene":scene,"seed":route.seed,"created":Time.get_datetime_string_from_system(true)+"Z",
		"state":"recorded","checks":[],"watch":[],"fail_on_errors":true,"note":"Smoke test","files":_project_files(),
		"end_frame":rec.last_frame,"godot":rec.start.get("godot",""),"window":rec.start.get("window",[]),
		"physics_tps":rec.start.get("physics_tps",60),"user_files":{},"input_events":rec.inputs.size(),"events_digest":_digest(events)
	}
	if _save_meta(folder,meta) == OK:
		route.repro = label
		route.inputs = rec.inputs.size()
	else:
		route.error = "Unable to write smoke recording metadata"

