class_name GdUnitTestSuite
extends Node

var failures: Array[String] = []


class Check:
	var suite: GdUnitTestSuite
	var got: Variant

	func _init(owner_suite: GdUnitTestSuite, value: Variant) -> void:
		suite = owner_suite
		got = value

	func expect(ok: bool, text: String) -> Check:
		if not ok:
			suite.failures.append(place() + "\n" + text + "\n but was\n '" + str(got) + "'")
		return self

	# The line of the test that called the check.
	func place() -> String:
		for frame in get_stack():
			if frame.source == suite.get_script().resource_path:
				return "%s:%d" % [frame.source, frame.line]
		return suite.get_script().resource_path

	func is_equal(expected: Variant) -> Check:
		return expect(got == expected, "Expecting:\n '" + str(expected) + "'")

	func is_greater(expected: Variant) -> Check:
		return expect(got > expected, "Expecting to be greater than:\n '" + str(expected) + "'")

	func is_true() -> Check:
		return expect(got == true, "Expecting: 'true'")


func assert_int(value: int) -> Check:
	return Check.new(self, value)


func assert_str(value: String) -> Check:
	return Check.new(self, value)


func assert_bool(value: bool) -> Check:
	return Check.new(self, value)
