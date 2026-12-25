extends GdUnitTestSuite

func test_good() -> void:
	assert_int(2 + 2).is_equal(4)

func test_bad() -> void:
	assert_str("a < b & c").is_equal("other")

func test_later(do_skip := true, skip_reason := "not yet") -> void:
	assert_bool(false).is_true()

func test_rows(value: int, _test_parameters := [[1], [2]]) -> void:
	assert_int(value).is_greater(0)
