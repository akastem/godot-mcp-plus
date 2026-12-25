extends Control

const Rows := preload("res://scripts/rows.gd")

var focus: Enemy


func _ready() -> void:
	focus = Enemy.new()
	add_child(focus)
	var enemy_row := Rows.enemy_row(focus)
	$Vitals/Rows.text = enemy_row
	$Result.text = "FIGHT" if focus.health > 0 else "WON"
