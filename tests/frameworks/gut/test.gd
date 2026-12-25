class_name GutTest
extends Node

var failures: Array[String] = []


func assert_eq(got: Variant, expected: Variant) -> void:
	if got != expected:
		failures.append("[%s] expected to equal [%s]:  " % [got, expected])


func assert_true(got: Variant) -> void:
	assert_eq(got, true)
