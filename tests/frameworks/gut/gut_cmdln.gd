# A small stand-in for GUT: the same command line, output and exit codes.
extends SceneTree


func _initialize() -> void:
	# Nodes are inside the tree from the first frame on.
	await process_frame
	run()


func option(key: String, fallback: String) -> String:
	for arg in OS.get_cmdline_args():
		if arg.begins_with(key + "="):
			return arg.substr(key.length() + 1)
	return fallback


func collect(dir: String, deep: bool) -> PackedStringArray:
	var found := PackedStringArray()
	for name in DirAccess.get_files_at(dir):
		if name.begins_with("test_") and name.ends_with(".gd"):
			found.append(dir.path_join(name))
	if deep:
		for name in DirAccess.get_directories_at(dir):
			found.append_array(collect(dir.path_join(name), deep))
	return found


func run() -> void:
	print("---  GUT  ---")
	var scripts := 0
	var tests := 0
	var passing := 0
	var started := Time.get_ticks_msec()
	for path in collect(option("-gdir", "res://test"), "-ginclude_subdirs" in OS.get_cmdline_args()):
		var script: GDScript = load(path)
		if script == null or not script.can_instantiate():
			continue
		var suite: Node = script.new()
		if not suite is GutTest:
			suite.free()
			continue
		scripts += 1
		root.add_child(suite)
		print("\n" + path)
		for method in script.get_script_method_list():
			if not method.name.begins_with("test"):
				continue
			tests += 1
			suite.failures.clear()
			print("* " + method.name)
			await suite.call(method.name)
			for text in suite.failures:
				print("    \u001b[31m[Failed]\u001b[0m:  " + text)
			if suite.failures.is_empty():
				passing += 1
		suite.free()
	if tests == 0:
		print("\u001b[31m[ERROR]:  \u001b[0mNothing was run.")
		return quit(0)
	print("\n= Run Summary\n\nTotals\n------")
	# Lines that would show 0 are left out.
	for row in [["Scripts", scripts], ["Tests", tests], ["Passing Tests", passing], ["Failing Tests", tests - passing]]:
		if row[1] > 0:
			print("%-20s%3d" % row)
	print("Time              %.3fs\n\n" % ((Time.get_ticks_msec() - started) / 1000.0))
	print("---- All tests passed! ----" if passing == tests else "---- %d failing tests ----" % (tests - passing))
	quit(0 if passing == tests else 1)
