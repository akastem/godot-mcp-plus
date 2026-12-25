extends GutTest

func test_fine():
	assert_true(true)

func test_later():
	pending("later")

func test_nothing():
	pass
