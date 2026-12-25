@tool
extends Node
## Lets the MCP server join an editor that is already open. The server leaves a
## one-time file with a port and random keys, addressed to this process. The
## keys go to the environment, so every later check is the same as for an
## editor that the server started itself. Without such a file nothing listens.

signal session_found

const SESSION := "res://.godot/mcp-session.json"
const PRESENCE := "res://.godot/mcp-editor.json"
const MAX_AGE := 30.0
const NAMES := ["GODOT_MCP_PORT", "GODOT_MCP_SECRET", "GODOT_LIVE_PROOF"]

var joined := false

func _ready() -> void:
	var file := FileAccess.open(PRESENCE, FileAccess.WRITE)
	if file:
		file.store_string(JSON.stringify({"pid": OS.get_process_id()}))
		file.close()
	var timer := Timer.new()
	timer.wait_time = 0.5
	timer.autostart = true
	timer.ignore_time_scale = true
	timer.timeout.connect(_poll)
	add_child(timer)

func _exit_tree() -> void:
	var data = JSON.parse_string(FileAccess.get_file_as_string(PRESENCE)) if FileAccess.file_exists(PRESENCE) else null
	if data is Dictionary and int(data.get("pid", 0)) == OS.get_process_id():
		DirAccess.remove_absolute(ProjectSettings.globalize_path(PRESENCE))

func _poll() -> void:
	if not FileAccess.file_exists(SESSION):
		return
	var data = JSON.parse_string(FileAccess.get_file_as_string(SESSION))
	if not data is Dictionary or int(data.get("pid", 0)) != OS.get_process_id():
		return
	DirAccess.remove_absolute(ProjectSettings.globalize_path(SESSION))
	if absf(Time.get_unix_time_from_system() - float(data.get("time", 0))) > MAX_AGE:
		return
	var port := int(data.get("port", 0))
	var key := RegEx.create_from_string("^[0-9a-f]{64}$")
	if port < 1024 or port > 65535 or not key.search(str(data.get("secret", ""))) or not key.search(str(data.get("proof", ""))):
		return
	OS.set_environment(NAMES[0], str(port))
	OS.set_environment(NAMES[1], str(data.secret))
	OS.set_environment(NAMES[2], str(data.proof))
	joined = true
	session_found.emit()

## Opening a project imports files, changes settings, opens scenes and selects
## nodes. Until the editor is quiet for two seconds nobody has done that by hand.
## In an editor that was already open only the connection itself needs a moment.
func watch_startup(activity: RefCounted) -> void:
	activity.starting = true
	var files := EditorInterface.get_resource_filesystem()
	var quiet := 0
	var last: int = activity._seq
	# Somebody who works from the first second on is seen after 15 seconds at most.
	var left := 8 if joined else 60
	while left > 0:
		await get_tree().create_timer(0.25, true, false, true).timeout
		if joined:
			left -= 1
			continue
		var busy: bool = files.is_scanning() or files.has_method("is_importing") and files.is_importing()
		quiet = 0 if busy or activity._seq != last else quiet + 1
		last = activity._seq
		left -= 0 if busy else 1
		if quiet >= 8:
			break
	activity.starting = false

## The server is gone: forget its keys and wait for the next session file.
func leave() -> void:
	joined = false
	for key: String in NAMES:
		OS.set_environment(key, "")

## An editor started by an earlier server session has its own ports, and Godot
## hides the arguments that set them from scripts. They are in the environment.
static func ports() -> Dictionary:
	var settings := EditorInterface.get_editor_settings()
	var result := {"ok": true, "executable": OS.get_executable_path()}
	for row: Array in [["lsp", "network/language_server/remote_port"], ["dap", "network/debug_adapter/remote_port"]]:
		var own := OS.get_environment("GODOT_MCP_%s_PORT" % row[0].to_upper())
		result[row[0]] = own.to_int() if own.is_valid_int() else int(settings.get_setting(row[1]))
	return result
