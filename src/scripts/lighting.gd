@tool
extends RefCounted

const Job = preload("res://addons/godot_mcp/runtime/job.gd")

# Runtime only. No path loading, Object.call or evaluation of user snippets.
const NESTED = ["environment","attributes","camera_attributes","sky","sky_material",
	"material_override","material_overlay","material","process_material","mesh",
	"draw_pass_1","draw_pass_2","draw_pass_3","draw_pass_4","texture","noise"]
const TYPES = [TYPE_BOOL,TYPE_INT,TYPE_FLOAT,TYPE_COLOR,TYPE_VECTOR2,TYPE_VECTOR3,TYPE_VECTOR4,TYPE_AABB]
var tree: SceneTree
var root: Node
var history

func editor(plugin, a: Dictionary) -> Dictionary:
	root=plugin.get_editor_interface().get_edited_scene_root()
	if not root or root.scene_file_path!=a.get("scene_path",""):
		return {"ok":false,"error":"Target must be the current open scene"}
	history=plugin.get_undo_redo()
	var report=inspect_target(a) if a.has("node_path") and not a.has("changes") else apply(a,false)
	report.ok=not report.has("error")
	return report

func run(t: SceneTree, method: String, a: Dictionary) -> Dictionary:
	tree=t
	root=tree.current_scene
	if not root: return {"error":"Missing scene"}
	match method:
		"flicker": return await preload("res://addons/godot_mcp/runtime/flicker.gd").new().run(t,a)
		"light_inventory": return inventory()
		"fx_inspect": return inspect_target(a)
		"fx_apply": return apply(a,false)
		"light_meter": return await meter(a)
		"gpu_profile": return await profile(a)
		"light_ray": return ray(a)
		"fx_compare":
			if a.has("dry_run"): return {"error":"Use fx_apply for previews"}
			var check=apply(a,true)
			if check.has("error"): return check
			var before=await profile(a)
			if before.has("error"): return before
			var shot_a=await meter({})
			if shot_a.has("error"): return shot_a
			var update=apply(a,false)
			if update.has("error"): return update
			var after=await profile(a)
			var shot_b=await meter({}) if not after.has("error") else {}
			var restored=rollback()
			if after.has("error") or shot_b.has("error"):
				return {"error":"Capture interrupted","restored":restored}
			var delta=null
			if before.gpu_ms and after.gpu_ms: delta=after.gpu_ms.mean-before.gpu_ms.mean
			return {"before":before,"after":after,"baseline":shot_a,"variant":shot_b,"gpu_delta_ms":delta,"restored":restored,"changed":update.changed}
	return {"error":"Unknown operation"}

func visual(n: Node) -> bool:
	return n is Light3D or n is WorldEnvironment or n is Camera3D or n is VisualInstance3D or n is GPUParticles2D or n is ReflectionProbe or n is FogVolume or n is Light2D

func lookup(path: String):
	var n=root.get_node_or_null(path)
	if n!=null and (root==n or root.is_ancestor_of(n)) and visual(n): return n
	return null

func encode(v):
	if v is Color:return [v.r,v.g,v.b,v.a]
	if v is Vector2:return [v.x,v.y]
	if v is Vector3:return [v.x,v.y,v.z]
	if v is Vector4:return [v.x,v.y,v.z,v.w]
	if v is AABB:return encode(v.position)+encode(v.size)
	return v

func inventory():
	var entries=[]
	var meshes=0
	var shadows=0
	var lights=0
	for n in root.find_children("*","",true,false)+[root]:
		if not visual(n): continue
		if n is MeshInstance3D:
			meshes+=1
			continue
		var d={"node_path":str(root.get_path_to(n)),"type":n.get_class()}
		if n is Node3D:
			d.position=encode(n.global_position)
			d.visible=n.is_visible_in_tree()
		if n is Light3D:
			lights+=1
			if n.shadow_enabled and d.visible: shadows+=1
			d.merge({"color":encode(n.light_color),"energy":n.light_energy,"shadows":n.shadow_enabled,"temperature_K":n.light_temperature,"volumetric":n.light_volumetric_fog_energy})
		if n is WorldEnvironment and n.environment:
			var env=n.environment
			d.merge({"ssr":env.ssr_enabled,"sdfgi":env.sdfgi_enabled,"ssil":env.ssil_enabled,"ssao":env.ssao_enabled,"fog":env.volumetric_fog_enabled,"glow":env.glow_enabled,"exposure":env.tonemap_exposure})
		if n is GPUParticles3D or n is GPUParticles2D:
			d.merge({"amount":n.amount,"emitting":n.emitting,"lifetime":n.lifetime,"fixed_seed":n.use_fixed_seed})
		if entries.size()<512: entries.append(d)
	return {"renderer":RenderingServer.get_current_rendering_method(),"gpu":RenderingServer.get_video_adapter_name(),"lights":lights,"visible_shadow_lights":shadows,"mesh_instances":meshes,"items":entries,"limit":512}

func target(a: Dictionary):
	var n=lookup(str(a.get("node_path",".")))
	if not n: return null
	var path=str(a.get("resource",""))
	if path.is_empty(): return n
	var obj:Object=n
	for name in path.split("."):
		if name.begins_with("surface_") and obj is MeshInstance3D and name.substr(8).is_valid_int():
			var index=name.substr(8).to_int()
			if not obj.mesh or index<0 or index>=obj.mesh.get_surface_count():return null
			obj=obj.get_active_material(index)
		elif name in NESTED and valid_link(obj,name) and name in obj:
			obj=obj.get(name)
		else:return null
		if not obj is Resource:return null
	return obj

func valid_link(obj,k):
	if k.begins_with("draw_pass_"):
		return obj is GPUParticles3D and int(k.right(1))<=obj.draw_passes
	return true

func fields(obj):
	var result={}
	for p in obj.get_property_list():
		if p.type in TYPES and p.usage & PROPERTY_USAGE_EDITOR and not p.usage & (PROPERTY_USAGE_READ_ONLY | PROPERTY_USAGE_SCRIPT_VARIABLE):
			result[str(p.name)]=p.type
	if obj is ShaderMaterial and obj.shader:
		for p in obj.shader.get_shader_uniform_list():
			if p.type in TYPES:result["shader_parameter/"+str(p.name)]=p.type
	return result

func inspect_target(a):
	var obj=target(a)
	if not obj:return {"error":"No visual target or resource"}
	var values={}
	var types={}
	for k in fields(obj):
		if not str(a.get("filter","")).is_empty() and not str(a.filter) in k:continue
		var x=obj.get(k)
		values[k]=encode(x)
		types[k]=type_string(typeof(x))
	var links=[]
	for k in NESTED:
		if valid_link(obj,k) and k in obj and obj.get(k) is Resource: links.append(k)
	if obj is MeshInstance3D and obj.mesh:
		for i in obj.mesh.get_surface_count():links.append("surface_"+str(i))
	return {"class":obj.get_class(),"properties":values,"types":types,"resources":links,"shared_possible":obj is Resource}

func num(x):return typeof(x) in [TYPE_FLOAT,TYPE_INT] and is_finite(x)
func decode(x,t):
	if t==TYPE_BOOL and x is bool:return x
	if t==TYPE_INT and num(x) and x==int(x):return int(x)
	if t==TYPE_FLOAT and num(x):return float(x)
	if not x is Array:return null
	for item in x:
		if not num(item):return null
	if t==TYPE_COLOR and x.size() in [3,4]:return Color(x[0],x[1],x[2],x[3] if x.size()==4 else 1.0)
	if t==TYPE_VECTOR2 and x.size()==2:return Vector2(x[0],x[1])
	if t==TYPE_VECTOR3 and x.size()==3:return Vector3(x[0],x[1],x[2])
	if t==TYPE_VECTOR4 and x.size()==4:return Vector4(x[0],x[1],x[2],x[3])
	if t==TYPE_AABB and x.size()==6:return AABB(Vector3(x[0],x[1],x[2]),Vector3(x[3],x[4],x[5]))
	return null

var undo=[]
func rollback():
	var complete=true
	while not undo.is_empty():
		var entry=undo.pop_back()
		var obj=instance_from_id(entry[0])
		if not obj:
			complete=false
			continue
		obj.set(entry[1],entry[2])
		if obj.get(entry[1])!=entry[2]:complete=false
	return complete

func apply(a,preview):
	var changes=a.get("changes",[])
	if not changes is Array or changes.is_empty() or changes.size()>64:return {"error":"Expected 1..64 targets"}
	var plan=[]
	for change in changes:
		if not change is Dictionary or not change.get("properties") is Dictionary or change.properties.is_empty():
			return {"error":"Expected properties object"}
		var obj=target(change)
		if not obj:return {"error":"Unknown target","target":change}
		if history and obj is Resource and not obj.resource_path.is_empty() and not obj.resource_path.begins_with(root.scene_file_path+"::"):
			return {"error":"External resource. Make it local to this scene before editing."}
		var available=fields(obj)
		for k in change.properties:
			if not available.has(k):return {"error":"Inspect first. Unknown or disabled field: "+k}
			var value=decode(change.properties[k],available[k])
			if value==null:return {"error":"Incorrect value for "+k,"expected":type_string(available[k])}
			if k=="amount" and (value<1 or value>1000000):return {"error":"Unsafe particle count"}
			if k=="lifetime" and value<=0:return {"error":"Positive lifetime required"}
			plan.append([obj,k,value])
	if preview or a.get("dry_run",false):return {"validated":plan.size()}
	var actual=[]
	for step in plan:
		var obj=step[0]
		var k=step[1]
		var old=obj.get(k)
		undo.append([obj.get_instance_id(),k,old])
		obj.set(k,step[2])
		var readback=obj.get(k)
		if not is_same(readback,step[2]) and not (num(readback) and num(step[2]) and is_equal_approx(readback,step[2])) and readback!=step[2]:
			return {"error":"Property rejected or clamped: "+k,"actual":encode(readback),"restored":rollback()}
		actual.append({"property":k,"from":encode(old),"to":encode(readback)})
	if history:
		history.create_action("MCP: lighting",UndoRedo.MERGE_DISABLE,root)
		for i in range(plan.size()):
			history.add_do_property(plan[i][0],plan[i][1],plan[i][2])
		for i in range(plan.size()-1,-1,-1):
			history.add_undo_property(plan[i][0],plan[i][1],undo[i][2])
		history.commit_action(false)
	return {"changed":actual}

func summary(arr):
	if not arr:return null
	arr.sort()
	return {"mean":arr.reduce(func(a,b):return a+b,0.0)/arr.size(),"p95":arr[ceili(.95*arr.size())-1],"median":arr[arr.size()/2],"n":arr.size()}

func profile(a):
	var vp=tree.root.get_viewport_rid()
	var frames=clampi(int(a.get("frames",60)),5,300)
	var warm=clampi(int(a.get("warmup",24)),5,180)
	RenderingServer.viewport_set_measure_render_time(vp,true)
	var cpu=[]
	var gpu=[]
	var dt=[]
	var last=Time.get_ticks_usec()
	var job=Job.new()
	for i in range(warm+frames):
		if job.over(i,warm+frames):break
		await RenderingServer.frame_post_draw
		var now=Time.get_ticks_usec()
		if i>=warm:
			var c=RenderingServer.viewport_get_measured_render_time_cpu(vp)
			var g=RenderingServer.viewport_get_measured_render_time_gpu(vp)
			if c>0:cpu.append(c)
			if g>0:gpu.append(g)
			dt.append((now-last)*.001)
		last=now
	RenderingServer.viewport_set_measure_render_time(vp,false)
	if job.over():return {"error":Job.CANCELLED}
	if not is_instance_valid(root) or tree.current_scene!=root:return {"error":"Scene switched"}
	return {"cpu_ms":summary(cpu),"gpu_ms":summary(gpu),"frame_ms":summary(dt),"warmup":warm,"resolution":encode(Vector2(tree.root.get_texture().get_size())),"renderer":RenderingServer.get_current_rendering_method()}

func meter(a):
	await RenderingServer.frame_post_draw
	var img=tree.root.get_texture().get_image()
	if not img or img.is_empty():return {"error":"No frame"}
	var w=img.get_width()
	var h=img.get_height()
	var roi=a.get("roi",[0,0,w,h])
	if not roi is Array or roi.size()!=4:return {"error":"roi = [x,y,width,height]"}
	for n in roi:
		if not num(n) or n!=int(n):return {"error":"Expected pixel coordinates"}
	var rect=Rect2i(roi[0],roi[1],roi[2],roi[3])
	if not rect.has_area() or not Rect2i(0,0,w,h).encloses(rect):return {"error":"Region outside image"}
	var stride=maxi(1,ceili(sqrt(rect.get_area()/90000.0)))
	var hist=[]
	hist.resize(16);hist.fill(0)
	var total=0
	var dark=0
	var hot=0
	var sum=0.0
	var heat=Image.create(ceili(float(rect.size.x)/stride),ceili(float(rect.size.y)/stride),false,Image.FORMAT_RGB8)
	for y in range(rect.position.y,rect.end.y,stride):
		for x in range(rect.position.x,rect.end.x,stride):
			var c=img.get_pixel(x,y)
			var l=c.get_luminance()
			total+=1
			sum+=l
			hist[clampi(int(l*16),0,15)]+=1
			var swatch=Color(l,l,l)
			if l<.03:
				dark+=1
				swatch=Color(.06,.3,1)
			if maxf(c.r,maxf(c.g,c.b))>=.98:
				hot+=1
				swatch=Color(1,.17,.03)
			heat.set_pixel((x-rect.position.x)/stride,(y-rect.position.y)/stride,swatch)
	var dir="res://.godot/live-frames/"
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
	var path=dir+str(Time.get_ticks_usec())+".png"
	if img.save_png(path)!=OK:return {"error":"Cannot save frame"}
	var report={"image":path,"display_luma":sum/total,"dark_pct":100.0*dark/total,"highlight_pct":100.0*hot/total,"histogram":hist,"samples":total,"stride":stride,"roi":roi}
	if a.get("heatmap",false):report.base64_png=Marshalls.raw_to_base64(heat.save_png_to_buffer())
	return report

func ray(a):
	var from=decode(a.get("from"),TYPE_VECTOR3)
	var to=decode(a.get("to"),TYPE_VECTOR3)
	if from==null or to==null or from==to:return {"error":"Provide different from and to world points"}
	var closest=from.distance_to(to)
	var result={"hit":false}
	var tests=0
	var candidates=root.find_children("*","MeshInstance3D",true,false)
	if root is MeshInstance3D:candidates.append(root)
	for obj: MeshInstance3D in candidates:
		if not obj.mesh or not obj.is_visible_in_tree() or is_zero_approx(obj.global_basis.determinant()):continue
		if obj.cast_shadow==GeometryInstance3D.SHADOW_CASTING_SETTING_OFF:continue
		var inv=obj.global_transform.affine_inverse()
		var p=inv*from
		var q=inv*to
		if obj.get_aabb().intersects_segment(p,q)==null:continue
		if tests>=512:return {"error":"Too many candidate meshes"}
		tests+=1
		var mesh=obj.mesh.generate_triangle_mesh()
		if not mesh:continue
		var h=mesh.intersect_segment(p,q)
		if h.is_empty():continue
		var point=obj.global_transform*h.position
		var d=from.distance_to(point)
		if d<closest:
			closest=d
			result={"hit":true,"node_path":str(root.get_path_to(obj)),"world_position":encode(point),"distance":d}
	result.mesh_tests=tests
	return result
