# A small stand-in for gdUnit4: the same options, console lines, JUnit report and exit codes.
extends SceneTree

const SUCCESS := 0
const FAILURES := 100
const WARNINGS := 101
const SCRIPT_ERRORS := 105


# Script errors inside a test fail it.
class ErrorCatcher extends Logger:
	var errors: Array[String] = []

	func _log_error(_function: String, file: String, line: int, code: String, rationale: String,
			_editor_notify: bool, error_type: int, _backtraces: Array[ScriptBacktrace]) -> void:
		if error_type == ERROR_TYPE_SCRIPT:
			errors.append("%s:%d\nGodot Runtime Error !\n  '%s'" % [file, line, rationale if rationale else code])


var catcher := ErrorCatcher.new()


func _initialize() -> void:
	OS.add_logger(catcher)
	# Nodes are inside the tree from the first frame on.
	await process_frame
	run()


func option(key: String) -> String:
	var args := OS.get_cmdline_args()
	var at := args.find(key)
	return args[at + 1] if at >= 0 and at + 1 < args.size() else ""


func collect(dir: String) -> PackedStringArray:
	var found := PackedStringArray()
	for name in DirAccess.get_files_at(dir):
		if name.ends_with(".gd"):
			found.append(dir.path_join(name))
	for name in DirAccess.get_directories_at(dir):
		found.append_array(collect(dir.path_join(name)))
	return found


# The value of a default argument, read from the source.
func default_of(source: String, method: String, argument: String) -> Variant:
	var regex := RegEx.create_from_string("func " + method + "\\(.*\\b" + argument + "\\s*:=\\s*(true|\"[^\"]*\"|\\[.*\\])")
	var found := regex.search(source)
	return str_to_var(found.get_string(1)) if found else null


func run() -> void:
	if not "--ignoreHeadlessMode" in OS.get_cmdline_args():
		printerr("Headless mode is not supported!")
		return quit(103)
	var suites: Array[GDScript] = []
	for path in collect(option("-a")):
		var script: GDScript = load(path)
		# One suite that does not compile stops the whole run, without a report.
		if script == null or not script.can_instantiate():
			return quit(SCRIPT_ERRORS)
		if script.get_base_script() == GdUnitTestSuite:
			suites.append(script)
	if suites.is_empty():
		print("No test suites found, abort test run!")
		return quit(SUCCESS)
	var failed := false
	var orphans := false
	var report := ""
	for script in suites:
		var name := script.resource_path.get_file().get_basename()
		var suite: GdUnitTestSuite = script.new()
		root.add_child(suite)
		report += "\t<testsuite name=\"%s\">\n" % name
		for method in script.get_script_method_list():
			if not method.name.begins_with("test_"):
				continue
			if default_of(script.source_code, method.name, "do_skip") == true:
				var reason: Variant = default_of(script.source_code, method.name, "skip_reason")
				print("  %s > %s \u001b[33mSKIPPED\u001b[0m 0ms" % [name, method.name])
				report += entry(name, method.name, note("skipped", "SKIPPED: " + script.resource_path, "This test is skipped!\n  Reason: '%s'" % reason))
				continue
			var rows: Variant = default_of(script.source_code, method.name, "_test_parameters")
			var sets: Array = rows if rows is Array else [[]]
			for i in sets.size():
				var row: Array = sets[i]
				var title: String = method.name + (":%d (%s)" % [i, str(row).trim_prefix("[").trim_suffix("]")] if rows is Array else "")
				print("  %s > %s STARTED" % [name, title])
				suite.failures.clear()
				catcher.errors.clear()
				var before := Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT)
				await suite.callv(method.name, row)
				if Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT) > before:
					orphans = true
					print("  WARNING: Detected orphan nodes during test execution")
				# The first line of each text is its place.
				var body := ""
				for text in suite.failures:
					body += note("failure", "FAILED: " + text.get_slice("\n", 0), text.substr(text.find("\n") + 1))
				for text in catcher.errors:
					body += note("error", "ERROR: " + text.get_slice("\n", 0), text.substr(text.find("\n") + 1))
				failed = failed or not body.is_empty()
				print("  %s > %s \u001b[1m%s\u001b[0m 1ms" % [name, title, "PASSED" if body.is_empty() else "FAILED"])
				report += entry(name, title, body)
		report += "\t</testsuite>\n"
		suite.free()
	var folder := option("-rd").path_join("report_1")
	DirAccess.make_dir_recursive_absolute(folder)
	var file := FileAccess.open(folder.path_join("results.xml"), FileAccess.WRITE)
	file.store_string("<?xml version=\"1.0\" encoding=\"UTF-8\" ?>\n<testsuites>\n" + report + "</testsuites>\n")
	file.close()
	quit(FAILURES if failed else WARNINGS if orphans else SUCCESS)


func entry(suite: String, test: String, body: String) -> String:
	return "\t\t<testcase name=\"%s\" classname=\"%s\" time=\"0.001\">\n%s\t\t</testcase>\n" % [test.xml_escape(true), suite, body]


func note(tag: String, message: String, text: String) -> String:
	return "\t\t\t<%s message=\"%s\">\n<![CDATA[\n%s\n]]>\n\t\t\t</%s>\n" % [tag, message.xml_escape(true), text, tag]
