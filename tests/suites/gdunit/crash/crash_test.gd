extends GdUnitTestSuite

func test_crash() -> void:
	var thing: Variant = null
	thing.call("missing")
	assert_bool(true).is_true()
