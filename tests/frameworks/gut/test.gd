class_name GutTest
extends Node

var failures: Array[String] = []
var waits := ""
var asserts := 0


func pending(text := "") -> void:
	waits = text


func assert_eq(got: Variant, expected: Variant) -> void:
	asserts += 1
	if got != expected:
		failures.append("[%s] expected to equal [%s]:  " % [got, expected])


func assert_true(got: Variant) -> void:
	assert_eq(got, true)
