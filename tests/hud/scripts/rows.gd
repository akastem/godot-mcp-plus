extends RefCounted


static func enemy_row(enemy: Enemy) -> String:
	return "ENEMY  %d" % enemy.health
