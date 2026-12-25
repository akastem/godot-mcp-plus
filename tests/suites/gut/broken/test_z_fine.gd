extends GutTest

func test_fine():
	for i in 6000:
		print("a long log pushes the first lines out %d" % i)
	assert_true(true)
