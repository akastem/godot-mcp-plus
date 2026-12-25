#!/usr/bin/env -S godot --headless --script
extends SceneTree

# Debug mode flag
var debug_mode = false

# Cleared as the last step of an operation. GDScript goes on in the caller after
# a runtime error, so an operation that broke off must not look like a success.
var _failed := true

# Scripts can use autoloads from here on. In _init the names do not exist yet.
func _initialize():
    _execute()
    # The game does not start, so its autoloads must not act either.
    for child in root.get_children():
        child.free()
    quit(1 if _failed else 0)

func _execute():
    var args = OS.get_cmdline_args()
    debug_mode = "--debug-godot" in args
    
    # The operation and its parameters follow the path of this script
    var script_index = args.find("--script")
    if script_index == -1 or args.size() <= script_index + 3:
        log_error("Usage: godot --headless --script godot_operations.gd <operation> <json_params>")
        return
    var operation = args[script_index + 2]
    var params = JSON.parse_string(args[script_index + 3])
    log_debug("All arguments: " + str(args))
    if not params is Dictionary:
        log_error("Failed to parse JSON parameters: " + args[script_index + 3])
        return
    
    match operation:
        "create_scene":
            create_scene(params)
        "add_node":
            add_node(params)
        "load_sprite":
            load_sprite(params)
        "export_mesh_library":
            export_mesh_library(params)
        "save_scene":
            save_scene(params)
        "get_uid":
            get_uid(params)
        "resave_resources":
            resave_resources(params)
        _:
            log_error("Unknown operation: " + operation)

# Logging functions
func log_debug(message):
    if debug_mode:
        print("[DEBUG] " + message)

func log_error(message):
    printerr("[ERROR] " + message)

func res_path(path: String) -> String:
    return path if path.begins_with("res://") else "res://" + path

# Get a script by registered class name.
# Only looks up names via the project's global class registry. Raw paths
# (e.g. "res://evil.gd") are intentionally not accepted here to prevent
# arbitrary script instantiation from agent-supplied input.
func get_script_by_name(name_of_class: String) -> Script:
    for global_class in ProjectSettings.get_global_class_list():
        if global_class["class"] == name_of_class:
            return load(global_class["path"]) as Script
    return null

# Returns null after printing the reason.
func instantiate_node(name_of_class: String) -> Node:
    var script: Script = null
    var native = name_of_class
    if not ClassDB.class_exists(native):
        script = get_script_by_name(name_of_class)
        if not script is GDScript:
            printerr("There is no class " + name_of_class + ". " + CACHE_HINT)
            return null
        native = script.get_instance_base_type()
    if not ClassDB.is_parent_class(native, "Node"):
        printerr(name_of_class + " is not a node, only nodes can be in the scene tree. Set a resource as a property of a node instead.")
        return null
    if not (script.can_instantiate() if script else ClassDB.can_instantiate(native)):
        printerr(name_of_class + " cannot be instantiated, it is abstract or its script does not compile")
        return null
    return script.new() if script else ClassDB.instantiate(native)

const CACHE_HINT = "In a project that was never opened, Godot does not know its classes and imported files yet: open it once in the editor or run godot --headless --import."

# Path -> why it cannot be used, or an empty string.
var _problems := {}

# A node or a resource loses its script and all values of it when the script does
# not compile. Returns the first such script that the file needs, with the reason.
func broken_script(path: String) -> String:
    if _problems.has(path):
        return _problems[path]
    _problems[path] = ""
    var extension = path.get_extension().to_lower()
    if extension in ["gd", "cs"]:
        _problems[path] = script_problem(path, load(path) if ResourceLoader.exists(path) else null)
    elif extension in ["tscn", "scn", "tres", "res"]:
        for dependency in ResourceLoader.get_dependencies(path):
            var problem = broken_script(dependency_path(dependency))
            if not problem.is_empty():
                _problems[path] = problem
                break
    return _problems[path]

# A dependency is "uid::type::path" or only the path.
func dependency_path(dependency: String) -> String:
    var path = dependency.get_slice("::", 2) if "::" in dependency else dependency
    var uid = ResourceUID.text_to_id(dependency.get_slice("::", 0)) if "::" in dependency else ResourceUID.INVALID_ID
    return ResourceUID.get_id_path(uid) if not FileAccess.file_exists(path) and ResourceUID.has_id(uid) else path

func script_problem(path: String, script) -> String:
    if not script is Script:
        return "The script " + path + " does not load."
    # An abstract script is fine as a value, no node can have it.
    if script.can_instantiate() or script.has_method("is_abstract") and script.is_abstract():
        return ""
    return "The script " + path + (" is not built." if path.get_extension() == "cs" else " does not compile.")

# Returns [scene], or [null, reason] if saving it would lose something.
func load_whole(path: String) -> Array:
    if not FileAccess.file_exists(path):
        return [null, "Scene file does not exist: " + path]
    var problem = broken_script(path)
    var scene = load(path) if problem.is_empty() else null
    if problem.is_empty() and not scene is PackedScene:
        problem = "It does not load as a scene, a file it needs may be missing."
    if problem.is_empty() and path.get_extension().to_lower() == "tscn":
        var text = FileAccess.get_file_as_string(path)
        var layers = RegEx.create_from_string("(?m)^\\[sub_resource type=\"(Texture2DArray|Cubemap|CubemapArray|ImageTexture3D)\"").search(text)
        if layers:
            problem = "It contains a " + layers.get_string(1) + ", and without a graphics card Godot saves it empty. Save this scene in the editor."
        for found in RegEx.create_from_string("(?m)^\\[sub_resource type=\"\\w*Script\".* id=\"([^\"]+)\"").search_all(text):
            var script_path = path + "::" + found.get_string(1)
            if problem.is_empty():
                problem = script_problem(script_path, load(script_path))
    if problem.is_empty():
        var state = scene.get_state()
        for i in state.get_node_count():
            var type = state.get_node_type(i)
            if type != &"" and not ClassDB.class_exists(type):
                problem = "The class " + type + " of the node " + str(state.get_node_path(i)) + " does not exist here, an extension may be missing."
                break
    if problem.is_empty():
        return [scene]
    if not DirAccess.dir_exists_absolute("res://.godot/editor") and not FileAccess.file_exists("res://.godot/global_script_class_cache.cfg"):
        problem += " " + CACHE_HINT
    return [null, problem]

# A setter that needs the scene tree or limits a value can change what the scene has stored.
func changed_value(scene: PackedScene, scene_root: Node) -> String:
    var state = scene.get_state()
    for i in state.get_node_count():
        var node = scene_root.get_node_or_null(state.get_node_path(i))
        if not node or not node.get_script():
            continue
        var exported = []
        for info in node.get_property_list():
            if info.usage & PROPERTY_USAGE_SCRIPT_VARIABLE and info.usage & PROPERTY_USAGE_STORAGE:
                exported.append(info.name)
        for j in state.get_node_property_count(i):
            var property = str(state.get_node_property_name(i, j))
            if not property in exported:
                continue
            var stored = state.get_node_property_value(i, j)
            var now = node.get(property)
            # Links to nodes are stored as paths.
            if (now is Array or now is Dictionary) and holds_node(now):
                continue
            if stored is Object and now == null or typeof(stored) == typeof(now) and stored != now:
                return "The script of " + str(state.get_node_path(i)) + " changes " + property + " from " + str(stored) + " to " + str(now) + " when the scene loads"
    return ""

func holds_node(value) -> bool:
    for item in value if value is Array else value.keys() + value.values():
        if item is Node:
            return true
    return false

# Returns the root of a scene for changing, or null after printing the reason.
func open_scene(path: String) -> Node:
    var loaded = load_whole(path)
    if not loaded[0]:
        printerr("Scene not changed: " + path + ". " + loaded[1])
        return null
    var scene_root = loaded[0].instantiate(PackedScene.GEN_EDIT_STATE_MAIN)
    var changed = changed_value(loaded[0], scene_root)
    if changed.is_empty():
        return scene_root
    printerr("Scene not changed: " + path + ". " + changed + ", the stored value would be lost. Change this scene in the editor.")
    scene_root.free()
    return null

# "root", "root/Player" or "Player". Returns null after printing the reason.
func find_target(scene_root: Node, path: String) -> Node:
    var inside = path.trim_prefix("root/")
    var node = scene_root if inside in ["root", "", "."] else scene_root.get_node_or_null(inside)
    if not node:
        printerr("Node not found: " + path)
        return null
    # Godot leaves out changes inside an instance, unless its children are editable.
    var at = node
    while at and at != scene_root:
        if at.owner and at.owner != scene_root and not scene_root.is_editable_instance(at.owner):
            printerr("Scene not changed: " + path + " belongs to the scene " + at.owner.scene_file_path + ". Change that scene, or turn on Editable Children for " + str(scene_root.get_path_to(at.owner)) + " in the editor.")
            return null
        at = at.get_parent()
    return node

# Returns true if the scene is on the disk.
func write_scene(scene_root: Node, path: String) -> bool:
    var packed_scene = PackedScene.new()
    var error = packed_scene.pack(scene_root)
    if error == OK:
        error = save_keeping_uids(packed_scene, path)
    if error != OK:
        printerr("Failed to save scene " + path + ": " + error_string(error))
    return error == OK

# UIDs chosen for scenes that this run has not saved yet.
var _new_uids := {}

# The UID that a file carries itself. The project cache is not used, because it
# is missing in a fresh clone.
func file_uid(path: String) -> String:
    if _new_uids.has(path):
        return _new_uids[path]
    if FileAccess.file_exists(path + ".uid"):
        return FileAccess.get_file_as_string(path + ".uid").strip_edges()
    if FileAccess.file_exists(path + ".import"):
        var config = ConfigFile.new()
        if config.load(path + ".import") == OK:
            return str(config.get_value("remap", "uid", ""))
        return ""
    if path.get_extension().to_lower() in ["tscn", "tres"]:
        var file = FileAccess.open(path, FileAccess.READ)
        var found = RegEx.create_from_string("^\\[gd_(?:scene|resource)\\b.*?\\suid=\"(uid://[^\"<>]+)\"").search(file.get_line()) if file else null
        return found.get_string(1) if found else ""
    var uid = ResourceLoader.get_resource_uid(path)
    return "" if uid == ResourceUID.INVALID_ID else ResourceUID.id_to_text(uid)

# Outside the editor ResourceSaver drops the UID of the file and of everything
# it refers to. Put them back, a new file gets its own UID. The old file stays
# until the new one is complete, this process can be stopped at any time.
func save_keeping_uids(resource: Resource, path: String) -> int:
    var own = file_uid(path) if FileAccess.file_exists(path) else ResourceUID.id_to_text(ResourceUID.create_id())
    for folder in ["res://.godot", path.get_base_dir()]:
        var made = DirAccess.make_dir_recursive_absolute(folder)
        if made != OK:
            return made
    var draft = "res://.godot/godot_mcp_" + str(OS.get_process_id()) + "." + path.get_extension()
    var error = write_draft(resource, path, draft, own)
    if error == OK:
        var size = FileAccess.get_file_as_bytes(draft).size()
        error = DirAccess.rename_absolute(draft, path)
        if error == OK and (size == 0 or FileAccess.get_file_as_bytes(path).size() != size):
            error = ERR_FILE_CANT_WRITE
    if error != OK and FileAccess.file_exists(draft) and FileAccess.file_exists(path):
        DirAccess.remove_absolute(draft)
    if error == OK:
        _new_uids.erase(path)
    return error

func write_draft(resource: Resource, path: String, draft: String, own: String) -> int:
    # Otherwise every save would give new ids to all [ext_resource] lines.
    if FileAccess.file_exists(path):
        for dependency in ResourceLoader.get_dependencies(path):
            var linked = dependency_path(dependency)
            var external = load(linked) if ResourceLoader.exists(linked) else null
            if external and external.has_method("set_id_for_path"):
                external.set_id_for_path(draft, external.get_id_for_path(path))
    var error = ResourceSaver.save(resource, draft)
    if error != OK:
        return error
    if not path.get_extension().to_lower() in ["tscn", "tres"]:
        return OK if own.is_empty() else ResourceSaver.set_uid(draft, ResourceUID.text_to_id(own))
    var lines = FileAccess.get_file_as_string(draft).split("\n")
    if not own.is_empty() and not " uid=" in lines[0]:
        lines[0] = lines[0].trim_suffix("]") + " uid=\"" + own + "\"]"
    var reference = RegEx.create_from_string("^\\[ext_resource .*?(?= path=\"([^\"]+)\")")
    for i in range(1, lines.size()):
        if lines[i].begins_with("[") and not lines[i].begins_with("[ext_resource "):
            break
        var found = reference.search(lines[i])
        if not found or " uid=" in found.get_string():
            continue
        var uid = file_uid(found.get_string(1))
        if not uid.is_empty():
            lines[i] = lines[i].insert(found.get_end(), " uid=\"" + uid + "\"")
    var file = FileAccess.open(draft, FileAccess.WRITE)
    if not file:
        return FileAccess.get_open_error()
    file.store_string("\n".join(lines))
    file.close()
    return OK if FileAccess.get_file_as_string(draft) == "\n".join(lines) else ERR_FILE_CANT_WRITE

const COMPONENTS = {
    TYPE_VECTOR2: ["x", "y"], TYPE_VECTOR2I: ["x", "y"],
    TYPE_VECTOR3: ["x", "y", "z"], TYPE_VECTOR3I: ["x", "y", "z"],
    TYPE_VECTOR4: ["x", "y", "z", "w"], TYPE_VECTOR4I: ["x", "y", "z", "w"],
    TYPE_QUATERNION: ["x", "y", "z", "w"], TYPE_COLOR: ["r", "g", "b", "a"]
}

func is_number(value) -> bool:
    return typeof(value) in [TYPE_INT, TYPE_FLOAT]

# JSON has no vectors, colors or resources. Returns [value], or [] if the value does not fit.
func from_json(value, type: int) -> Array:
    if type == TYPE_NIL:
        return [load(value) if value is String and value.begins_with("res://") and ResourceLoader.exists(value) else value]
    if typeof(value) == type and type != TYPE_OBJECT:
        return [value]
    if type == TYPE_OBJECT:
        if value == null:
            return [null]
        var resource = load(value) if value is String and value.begins_with("res://") and ResourceLoader.exists(value) else null
        return [resource] if resource else []
    if type == TYPE_FLOAT and is_number(value):
        return [float(value)]
    if type == TYPE_INT and is_number(value) and value == floor(value):
        return [int(value)]
    if type in [TYPE_STRING_NAME, TYPE_NODE_PATH] and value is String:
        return [type_convert(value, type)]
    if COMPONENTS.has(type) and (value is Array or value is Dictionary):
        var keys = COMPONENTS[type]
        var required = 3 if type == TYPE_COLOR else keys.size()
        if value.size() < required or value.size() > keys.size():
            return []
        var result = type_convert(null, type)
        if type == TYPE_COLOR:
            result.a = 1.0
        for i in value.size():
            var key = keys[i] if value is Array else str(value.keys()[i])
            var part = value[i] if value is Array else value[key]
            if not key in keys or not is_number(part):
                return []
            result[key] = part
        return [result]
    if type == TYPE_COLOR and value is String and Color.html_is_valid(value):
        return [Color.html(value)]
    # Everything else can be written the way a scene file does, "Rect2(0, 0, 8, 8)".
    if value is String and not "Object(" in value and not "Resource(" in value:
        var parsed = str_to_var(value)
        return [parsed] if typeof(parsed) == type else []
    if value is Array and type >= TYPE_PACKED_BYTE_ARRAY and value.all(func(item): return is_number(item) or item is String):
        return [type_convert(value, type)]
    return []

# GDScript stops with an error when it compares a vector with a string.
func matches(a, b) -> bool:
    if a is float and b is float:
        return is_equal_approx(a, b)
    return typeof(a) == typeof(b) and a == b

# Returns an empty string, or the reason why the property was not set.
func set_property(node: Node, property: String, value) -> String:
    if property.begins_with("metadata/"):
        node.set(property, value)
        return ""
    var type = -1
    for info in node.get_property_list():
        if info.name == property and not info.usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP):
            type = info.type
    if type < 0:
        return node.get_class() + " has no property " + property
    var converted = from_json(value, type)
    if converted.is_empty():
        return property + " expects " + type_string(type) + ", got " + JSON.stringify(value)
    var before = node.get(property)
    node.set(property, converted[0])
    var after = node.get(property)
    if not matches(after, converted[0]) and matches(after, before):
        return property + " did not accept " + JSON.stringify(value)
    return ""

# Create a new scene with a specified root node type
func create_scene(params):
    var path = res_path(params.scene_path)
    if FileAccess.file_exists(path) and not params.get("overwrite", false):
        printerr("Scene already exists: " + path + ". Pass overwrite=true to replace it.")
        return
    var scene_root = instantiate_node(params.get("root_node_type", "Node2D"))
    if not scene_root:
        return
    scene_root.name = "root"
    if write_scene(scene_root, path):
        print("Scene created successfully at: " + path)
        _failed = false
    scene_root.free()

# Add a node to an existing scene
func add_node(params):
    var path = res_path(params.scene_path)
    var scene_root = open_scene(path)
    if not scene_root:
        return
    var parent = find_target(scene_root, params.get("parent_node_path", "root"))
    var new_node = make_node(params, parent) if parent else null
    if new_node:
        parent.add_child(new_node)
        new_node.owner = scene_root
        if write_scene(scene_root, path):
            print("Node '" + params.node_name + "' of type '" + params.node_type + "' added successfully")
            _failed = false
    scene_root.free()

# Returns null after printing the reason.
func make_node(params, parent: Node) -> Node:
    var node_name = str(params.node_name)
    # Godot would quietly choose another name.
    if node_name.validate_node_name() != node_name:
        printerr("Scene not changed: a node name cannot contain any of . : @ / \" %, for example use " + node_name.validate_node_name())
        return null
    if parent.has_node(node_name):
        printerr("Scene not changed: " + parent.name + " already has a child " + node_name)
        return null
    var new_node = instantiate_node(params.node_type)
    if not new_node:
        return null
    new_node.name = node_name
    for property in params.get("properties", {}):
        var problem = set_property(new_node, str(property), params.properties[property])
        if not problem.is_empty():
            printerr("Property not set, scene unchanged: " + problem)
            new_node.free()
            return null
    return new_node

# Load a sprite into a Sprite2D node
func load_sprite(params):
    var path = res_path(params.scene_path)
    var texture_path = res_path(params.texture_path)
    var scene_root = open_scene(path)
    if not scene_root:
        return
    var sprite = find_target(scene_root, params.node_path)
    if sprite and set_texture(sprite, texture_path) and write_scene(scene_root, path):
        print("Sprite loaded successfully with texture: " + texture_path)
        _failed = false
    scene_root.free()

func set_texture(sprite: Node, texture_path: String) -> bool:
    if not (sprite is Sprite2D or sprite is Sprite3D or sprite is TextureRect):
        printerr("Node is not a sprite-compatible type: " + sprite.get_class())
        return false
    var texture = load(texture_path)
    if not texture is Texture2D:
        printerr("Failed to load texture: " + texture_path + ". " + CACHE_HINT)
        return false
    sprite.texture = texture
    return true

# Export a scene as a MeshLibrary resource
func export_mesh_library(params):
    var output_path = res_path(params.output_path)
    if FileAccess.file_exists(output_path) and not load(output_path) is MeshLibrary:
        printerr(output_path + " already exists and is not a MeshLibrary. Choose another output path.")
        return
    var loaded = load_whole(res_path(params.scene_path))
    if not loaded[0]:
        printerr("Nothing was exported. " + loaded[1])
        return
    var scene_root = loaded[0].instantiate()
    var library = MeshLibrary.new()
    var missing = Array(params.get("mesh_item_names", []))
    var all = missing.is_empty()
    var bare = []
    
    for child in scene_root.get_children():
        var item_name = str(child.name)
        if not all and not item_name in missing:
            continue
        var mesh_instance = child if child is MeshInstance3D else null
        for descendant in child.get_children():
            if not mesh_instance and descendant is MeshInstance3D:
                mesh_instance = descendant
        if not mesh_instance or not mesh_instance.mesh:
            continue
        missing.erase(item_name)
        var id = library.get_item_list().size()
        library.create_item(id)
        library.set_item_name(id, item_name)
        library.set_item_mesh(id, mesh_instance.mesh)
        if mesh_instance != child:
            library.set_item_mesh_transform(id, mesh_instance.transform)
        var shapes = item_shapes(child, Transform3D.IDENTITY)
        library.set_item_shapes(id, shapes)
        if shapes.is_empty():
            bare.append(item_name)
    scene_root.free()
    
    var count = library.get_item_list().size()
    if count == 0:
        printerr("No valid meshes found in the scene, nothing was exported")
        return
    var error = save_keeping_uids(library, output_path)
    if error != OK:
        printerr("Failed to save MeshLibrary: " + error_string(error))
        return
    print("MeshLibrary exported successfully with " + str(count) + " items to: " + output_path)
    if not bare.is_empty():
        print("Items without collision: " + ", ".join(bare))
    if not missing.is_empty():
        print("Requested items not found or without a mesh: " + ", ".join(missing))
    _failed = false

# Shapes of an item, each followed by its place relative to the item. The editor
# puts them into a StaticBody3D below the mesh.
func item_shapes(node: Node, place: Transform3D) -> Array:
    var shapes = []
    for child in node.get_children():
        if child is CollisionShape3D and child.shape and not child.disabled:
            shapes.append_array([child.shape, place * child.transform])
        elif child is StaticBody3D or child is MeshInstance3D:
            shapes.append_array(item_shapes(child, place * child.transform))
    return shapes

# Find files with a specific extension recursively
func find_files(path, extension):
    var files = []
    var dir = DirAccess.open(path)
    
    if dir:
        dir.list_dir_begin()
        var file_name = dir.get_next()
        
        while file_name != "":
            if dir.is_link(file_name):
                file_name = dir.get_next()
                continue
            if dir.current_is_dir() and not file_name.begins_with("."):
                # Godot does not look into these folders either.
                if not dir.file_exists(file_name + "/.gdignore") and not dir.file_exists(file_name + "/project.godot"):
                    files.append_array(find_files(path + file_name + "/", extension))
            elif file_name.ends_with(extension):
                files.append(path + file_name)
            
            file_name = dir.get_next()
    
    return files

# Get UID for a specific file
func get_uid(params):
    var file_path = res_path(params.file_path)
    if not FileAccess.file_exists(file_path):
        printerr("File does not exist at: " + file_path)
        return
    var uid = file_uid(file_path)
    var result = {
        "file": file_path,
        "absolutePath": ProjectSettings.globalize_path(file_path),
        "exists": not uid.is_empty()
    }
    if uid.is_empty():
        result.message = "This file has no UID yet. update_project_uids adds them to scenes, scripts and shaders, for other files open the project in the editor."
    else:
        result.uid = uid
    print(JSON.stringify(result))
    _failed = false

# Resave all resources to update UID references
func resave_resources(_params):
    # --path already selected this project.
    var project_path = "res://"
    var scripts = find_files(project_path, ".gd") + find_files(project_path, ".shader") + find_files(project_path, ".gdshader")
    var missing_uids = 0
    var generated_uids = 0
    
    for script_path in scripts:
        var uid_path = script_path + ".uid"
        if FileAccess.file_exists(uid_path):
            continue
        missing_uids += 1
        # Headless ResourceSaver does not generate script sidecars. Keep the
        # script bytes intact and reserve each missing identity exactly once.
        var uid = ResourceLoader.get_resource_uid(script_path)
        if uid == ResourceUID.INVALID_ID:
            uid = ResourceUID.create_id()
        if ResourceUID.has_id(uid) and ResourceUID.get_id_path(uid) != script_path:
            printerr("UID already belongs to another resource: " + script_path)
            continue
        if FileAccess.file_exists(uid_path) or DirAccess.open("res://").is_link(uid_path):
            printerr("UID destination changed: " + uid_path)
            continue
        var sidecar = FileAccess.open(uid_path, FileAccess.WRITE)
        if sidecar == null:
            printerr("Cannot create UID: " + uid_path)
            continue
        var uid_text = ResourceUID.id_to_text(uid)
        sidecar.store_line(uid_text)
        sidecar.close()
        if FileAccess.get_file_as_string(uid_path).strip_edges() == uid_text:
            if not ResourceUID.has_id(uid):
                ResourceUID.add_id(uid, script_path)
            generated_uids += 1

    # Scenes refer to each other, so every UID is chosen before the first save.
    var scenes = find_files(project_path, ".tscn")
    var skipped = []
    var whole = []
    for scene_path in scenes:
        var problem = load_whole(scene_path).back()
        if problem is String:
            skipped.append(scene_path + ": " + problem)
            continue
        whole.append(scene_path)
        if file_uid(scene_path).is_empty():
            _new_uids[scene_path] = ResourceUID.id_to_text(ResourceUID.create_id())

    var error_count = 0
    for scene_path in whole:
        var error = save_keeping_uids(load(scene_path), scene_path)
        if error != OK:
            error_count += 1
            printerr("Failed to save: " + scene_path + ", error: " + error_string(error))

    print("Summary:")
    print("- Scenes processed: " + str(scenes.size()))
    print("- Scenes successfully saved: " + str(whole.size() - error_count))
    print("- Scenes with errors: " + str(error_count))
    print("- Scenes skipped, their files are unchanged: " + str(skipped.size()))
    print("- Scripts/shaders missing UIDs: " + str(missing_uids))
    print("- UIDs successfully generated: " + str(generated_uids))
    for line in skipped.slice(0, 50):
        print("Skipped " + line)
    if skipped.size() > 50:
        print("and " + str(skipped.size() - 50) + " more")
    _failed = error_count > 0 or generated_uids != missing_uids

# Save changes to a scene file
func save_scene(params):
    var path = res_path(params.scene_path)
    var save_path = res_path(params.get("new_path", path))
    if save_path.simplify_path() != path.simplify_path() and FileAccess.file_exists(save_path) and not params.get("overwrite", false):
        printerr("Scene already exists: " + save_path + ". Pass overwrite=true to replace it.")
        return
    var scene_root = open_scene(path)
    if not scene_root:
        return
    if write_scene(scene_root, save_path):
        print("Scene saved successfully to: " + save_path)
        _failed = false
    scene_root.free()
