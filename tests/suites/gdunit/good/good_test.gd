extends GdUnitTestSuite

func test_one() -> void:
	assert_bool(true).is_true()

func test_two() -> void:
	await get_tree().process_frame
	assert_int(1).is_equal(1)
