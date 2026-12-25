@tool
extends Node3D
var moves := 0

func _process(_delta: float) -> void:
	# The harness creates this file only in its own disposable project.
	if Engine.is_editor_hint() and FileAccess.file_exists("res://.godot/finish-test"):
		get_tree().quit()

func _input(event: InputEvent) -> void:
	if Engine.is_editor_hint():
		return
	if event is InputEventKey and event.pressed and not event.echo:
		if event.keycode == KEY_RIGHT:
			$Amber.position.x += 1.3
			moves += 1
		elif event.keycode == KEY_R:
			$Amber.position.x = 0.3
			moves = 0
		$HUD/Counter.text = "MOVES   /   %02d" % moves
