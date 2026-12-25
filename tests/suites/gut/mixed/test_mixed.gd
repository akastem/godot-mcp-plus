extends GutTest

func test_sum():
	assert_eq(2 + 2, 4)

func test_bad():
	assert_eq(1, 2)

func test_wait():
	await get_tree().process_frame
	assert_true(true)
