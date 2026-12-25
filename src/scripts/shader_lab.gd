extends "res://addons/godot_mcp/runtime/lighting.gd"

class Diagnostics extends Logger:
    var errors = []
    func _log_error(_fn:String, file:String, line:int, code:String, why:String, _notify:bool, kind:int, _bt:Array[ScriptBacktrace]):
        if kind == Logger.ERROR_TYPE_SHADER or "shader" in why.to_lower() or "shader" in file.to_lower():
            if kind != Logger.ERROR_TYPE_WARNING and errors.size() < 12:
                errors.append({"file":file, "line":line, "message":why if why else code})

static var original = {}
static var reference_image: Image
static var reference_path = ""
var mesh_node: MeshInstance3D
var slot = -1
var target_material: Material
var previous: Material

func select_mesh(a):
    var n = lookup(a.node_path)
    if not n is MeshInstance3D or not n.mesh:
        return "Expected MeshInstance3D with mesh"
    mesh_node = n
    var path = a.get("resource","material_override")
    if path.begins_with("surface_"):
        slot = int(path.substr(8))
        if slot < 0 or slot >= n.mesh.get_surface_count() or n.material_override:
            return "Invalid surface or masked by material_override"
        previous = n.get_surface_override_material(slot)
        target_material = n.get_active_material(slot)
    else:
        previous = n.material_override
        target_material = previous
    return ""

func bind_material(mat):
    if not is_instance_valid(mesh_node): return false
    if slot < 0:
        mesh_node.material_override = mat
        return mesh_node.material_override == mat
    if not mesh_node.mesh or slot >= mesh_node.mesh.get_surface_count(): return false
    mesh_node.set_surface_override_material(slot,mat)
    return mesh_node.get_surface_override_material(slot) == mat

func primitive(mat,shape):
    var vp = SubViewport.new()
    vp.size = Vector2i(640,640)
    vp.own_world_3d = true
    vp.render_target_update_mode = SubViewport.UPDATE_ALWAYS
    tree.root.add_child(vp)
    var model = MeshInstance3D.new()
    model.mesh = SphereMesh.new() if shape == "sphere" else PlaneMesh.new()
    model.material_override = mat
    vp.add_child(model)
    var light = DirectionalLight3D.new()
    vp.add_child(light)
    light.rotation = Vector3(-.9,-.6,0)
    light.light_energy = 1.65
    var camera = Camera3D.new()
    vp.add_child(camera)
    camera.position = Vector3(0,.35,1.56) if shape=="sphere" else Vector3(0,2.4,1.3)
    camera.look_at(Vector3.ZERO)
    camera.fov = 48.
    camera.environment = Environment.new()
    camera.environment.background_mode = Environment.BG_COLOR
    camera.environment.background_color = Color(.14,.155,.19)
    camera.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
    camera.environment.ambient_light_color = Color(.4,.42,.48)
    return vp

func capture(vp,reference):
    var img = vp.get_texture().get_image()
    if not img or img.is_empty(): return {"error":"Missing image"}
    var dir = "res://.godot/live-frames/"
    DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
    var path = dir+"shader-"+str(Time.get_ticks_usec())+".png"
    if img.save_png(path)!=OK: return {"error":"PNG write failed"}
    var report = {"image":path,"size":[img.get_width(),img.get_height()]}
    if reference and (reference!=reference_path or not reference_image or reference_image.get_size()!=img.get_size()):
        return {"error":"Baseline or resolution changed"}
    var stride = maxi(1,ceili(sqrt(float(img.get_width()*img.get_height())/90000.)))
    var total=0.
    var diff=0.
    var n=0
    for y in range(0,img.get_height(),stride):
        for x in range(0,img.get_width(),stride):
            var l=img.get_pixel(x,y).get_luminance()
            total+=l
            if reference:diff+=absf(l-reference_image.get_pixel(x,y).get_luminance())
            n+=1
    if not reference:
        reference_image=img
        reference_path=path
    report.mean_luma=total*255./n
    report.mae_luma_vs_first=diff*255./n
    report.stride=stride
    return report

func lab(t:SceneTree,a:Dictionary):
    tree=t
    root=t.current_scene
    if not root:return {"error":"Missing scene"}
    var op=a.op
    var key=""
    if a.has("node_path"):
        var issue=select_mesh(a)
        if issue:return {"error":issue}
        key=str(mesh_node.get_instance_id())+":"+str(slot)
    var old=target_material.shader if target_material is ShaderMaterial else null
    if op=="source":
        if not old:return {"error":"Supply code or an existing ShaderMaterial on the mesh"}
        return {"code":old.code}
    if op=="restore":
        if not original.has(key) or previous!=original[key].active:return {"error":"No matching active swap"}
        var restored=bind_material(original[key].material)
        if restored:original.erase(key)
        return {"restored":restored}
    var log_sink=Diagnostics.new()
    var shader=Shader.new()
    OS.add_logger(log_sink)
    shader.code=a.code
    var uniforms=shader.get_shader_uniform_list()
    await RenderingServer.frame_post_draw
    OS.remove_logger(log_sink)
    var result={"compiled":log_sink.errors.is_empty(),"diagnostics":log_sink.errors,"restored":true}
    if not result.compiled or op=="compile_check":return result
    if shader.get_mode()!=Shader.MODE_SPATIAL:return {"error":"Rendering requires a spatial shader"}
    var candidate=ShaderMaterial.new()
    if target_material:
        candidate.render_priority=target_material.render_priority
        candidate.next_pass=target_material.next_pass
    candidate.shader=shader
    var allowed={}
    var prior={}
    if old:
        for u in old.get_shader_uniform_list():prior[u.name]=u.type
    for u in uniforms:
        allowed[u.name]=u.type
        if prior.get(u.name)==u.type:
            var x=target_material.get_shader_parameter(u.name)
            if x!=null:candidate.set_shader_parameter(u.name,x)
    for k in a.params:
        if not allowed.has(k):return {"error":"Unknown uniform "+k}
        var decoded=decode(a.params[k],allowed[k])
        if decoded==null:return {"error":"Invalid or unsupported uniform "+k}
        candidate.set_shader_parameter(k,decoded)
    if not is_instance_valid(root) or tree.current_scene!=root:return {"error":"Scene switched"}
    var vp=tree.root
    var local=a.shape!="scene"
    if local:vp=primitive(candidate,a.shape)
    else:
        if not mesh_node or not bind_material(candidate):return {"error":"Cannot bind mesh"}
    OS.add_logger(log_sink)
    if op=="benchmark":
        result.profile=await profile(a)
    else:
        for i in int(a.get("warmup",8)):await RenderingServer.frame_post_draw
    OS.remove_logger(log_sink)
    result.compiled=log_sink.errors.is_empty()
    var intact=is_instance_valid(root) and tree.current_scene==root
    if not local:
        intact=intact and is_instance_valid(mesh_node) and (mesh_node.material_override==candidate if slot<0 else mesh_node.get_surface_override_material(slot)==candidate)
    if op=="hot_reload" and result.compiled and intact:
        if not original.has(key) or original[key].active!=previous:original[key]={"material":previous}
        original[key].active=candidate
        result.restored=false
        result.applied=true
        return result
    if not intact:result.error="Scene or binding changed during measurement"
    elif result.compiled and op!="benchmark":
        result.merge(capture(vp,a.get("reference","")))
        if result.has("image") and op in ["preview","debug_view"]:
            var png=FileAccess.get_file_as_bytes(result.image)
            if png.size()<=4000000:result.base64_png=Marshalls.raw_to_base64(png)
    elif op=="benchmark" and result.profile.has("error"):result.error=result.profile.error
    if local:vp.queue_free()
    else:
        result.restored=bind_material(previous) if intact else false
        if not result.restored:result.error="Could not restore material"
    return result
