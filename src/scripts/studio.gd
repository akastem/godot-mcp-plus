extends "res://addons/godot_mcp/runtime/lighting.gd"

const Flicker=preload("res://addons/godot_mcp/runtime/flicker.gd")
const Gameplay=preload("res://addons/godot_mcp/runtime/studio_play.gd")
static var edits=[]
static var scopes=[]
static var baseline: Image
var cam: Camera3D
var vp: Viewport
var meshes=[]
var cache={}
var candidates=[]
var truncated=false

func execute(t:SceneTree,op:String,a:Dictionary):
    tree=t
    root=t.current_scene
    if not root:return {"error":"Missing scene"}
    vp=t.root
    cam=vp.get_camera_3d()
    if op=="capabilities_check":
        return {"protocol":7,"engine":Engine.get_version_info().string,"renderer":RenderingServer.get_current_rendering_method(),"gpu":RenderingServer.get_video_adapter_name(),"adapter":t.get_first_node_in_group("mcp_qa")!=null}
    if op=="transaction":return transaction(a.action)
    if op=="scene_batch_edit":
        var info=apply(a,a.get("dry_run",true))
        if info.has("changed"):
            edits.append_array(undo)
            undo=[]
        return info
    if op in ["game_checkpoint","player_record","player_replay","interaction_test","navigation_test","animation_inspect","animation_scrub","animation_collision","foot_sliding_check","audio_analyze","audio_timeline_record"]:
        return await Gameplay.new().execute(t,op,a)
    if not cam:return {"error":"Active Camera3D required"}
    var size=preload("res://addons/godot_mcp/runtime/picture.gd").size(vp)
    var roi=a.get("roi",[0,0,size.x,size.y])
    var rect=Rect2i(roi[0],roi[1],roi[2],roi[3])
    if not rect.has_area() or not Rect2i(Vector2i.ZERO,size).encloses(rect):return {"error":"Invalid ROI"}
    if op in ["render_debug","overdraw_analyze"]:return await debug_view(a,rect)
    if op in ["artifact_bisect","performance_breakdown","quality_optimizer","shadow_analyze","game_regression"]:
        return await trial(op,a,rect)
    var all=root.find_children("*","",true,false)+[root]
    for n in all:
        if n is MeshInstance3D and n.mesh:meshes.append(n)
    if op=="geometry_audit":return await geometry_audit(all,a)
    if op=="cascade_profile":return await cascade_trial(a)
    if op=="scene_search":return search(all,a)
    if op in ["memory_analyze","lod_analyze","drawcall_analyze"]:return metrics(all,op,a)
    if op in ["scene_measure","placement_validate","scene_scatter","object_snap"]:return layout(op,a)
    if Vector2i(vp.get_visible_rect().size)!=size:return {"error":"Need 1:1 viewport"}
    var sources=meshes
    if a.has("paths"):
        sources=[]
        for path in a.paths:
            var m=lookup(path)
            if not m in meshes:return {"error":"Expected mesh: "+path}
            sources.append(m)
    for m in sources:
        if not m.is_visible_in_tree() or m.cast_shadow==GeometryInstance3D.SHADOW_CASTING_SETTING_SHADOWS_ONLY or is_zero_approx(m.global_basis.determinant()) or not m.layers & cam.cull_mask:continue
        if m.material_override is ShaderMaterial and m.material_override.shader and "POSITION=vec4(VERTEX.xy" in m.material_override.shader.code.replace(" ",""):continue
        candidates.append([m,m.global_transform.affine_inverse(),m.get_aabb()])
    if op=="pixel_inspect":
        var p=Vector2(a.pixel[0],a.pixel[1])
        if not Rect2(Vector2.ZERO,Vector2(size)).has_point(p):return {"error":"Outside viewport"}
        await RenderingServer.frame_post_draw
        var hits=cast_ray(p+Vector2(.5,.5),true)
        return {"pixel":a.pixel,"display":encode(vp.get_texture().get_image().get_pixelv(Vector2i(p))),"hits":hits.slice(0,8),"truncated":truncated,"basis":"source_triangles"}
    var stride=int(a.get("stride",maxi(1,ceili(sqrt(rect.get_area()/576.)))))
    if ceili(float(rect.size.x)/stride)*ceili(float(rect.size.y)/stride)*candidates.size()>1000000:return {"error":"Increase stride or restrict paths"}
    var suspects=[]
    var samples=[]
    var count=0
    for y in range(rect.position.y,rect.end.y,stride):
        for x in range(rect.position.x,rect.end.x,stride):
            var hits=cast_ray(Vector2(x+.5,y+.5),op=="z_fighting_scan")
            samples.append(hits[0].pos if hits else null)
            if hits.size()>1 and hits[1].distance-hits[0].distance<=a.get("tolerance",.002) and absf(hits[0].n.dot(hits[1].n))>.98:
                count+=1
                if suspects.size()<12:suspects.append({"pixel":[x,y],"pair":[hits[0].node,hits[1].node],"gap":hits[1].distance-hits[0].distance})
    if op=="motion_analyze":
        a.stride=stride
        a.roi=roi
        a._samples=samples
        a.yaw_step=a.get("yaw_step",.00076)
        a.inline_heatmap=false
        var report=await Flicker.new().run(t,a)
        report.truncated=truncated
        return report
    return {"near_pairs":suspects,"count":count,"samples":samples.size(),"truncated":truncated,"scope":"front pair of distinct mesh instances"}

func transaction(action):
    if action=="begin":scopes.append(edits.size())
    if action in ["commit","rollback"]:
        var at=scopes.pop_back() if scopes else 0
        var restored=true
        if action=="rollback":
            while edits.size()>at:
                var e=edits.pop_back()
                var n=instance_from_id(e[0])
                if not n:
                    restored=false
                    continue
                if e[1]=="free_clone":n.free()
                else:
                    n.set(e[1],e[2])
                    if n.get(e[1])!=e[2]:restored=false
        elif not scopes:edits.clear()
        return {"restored":restored if action=="rollback" else null,"pending":edits.size()}
    return {"pending":edits.size(),"depth":scopes.size()}

func path_of(n):return str(root.get_path_to(n))

func mat_desc(m):
    if not m:return {}
    return {"name":m.resource_name,"path":m.resource_path,"class":m.get_class(),"shader":m.shader.resource_path if m is ShaderMaterial and m.shader else ""}

func cast_ray(pixel,detail):
    var origin=cam.project_ray_origin(pixel)
    var end=origin+cam.project_ray_normal(pixel)*cam.far
    var hits=[]
    for info in candidates:
        var n=info[0]
        var p=info[1]*origin
        var q=info[1]*end
        if info[2].intersects_segment(p,q)==null:continue
        if not cache.has(n.mesh):
            if cache.size()>=256:
                truncated=true
                continue
            cache[n.mesh]=n.mesh.generate_triangle_mesh()
        var tri=cache[n.mesh]
        if not tri:continue
        var hit=tri.intersect_segment(p,q)
        if not hit:continue
        var pos=n.global_transform*hit.position
        var row={"distance":origin.distance_to(pos),"pos":pos,"n":(info[1].basis.transposed()*hit.normal).normalized(),"node":path_of(n)}
        if detail:
            var f=hit.face_index
            row.position=encode(pos)
            row.normal=encode(row.n)
            row.face=f
            for i in n.mesh.get_surface_count():
                if n.mesh is ArrayMesh:
                    if n.mesh.surface_get_primitive_type(i)!=Mesh.PRIMITIVE_TRIANGLES:continue
                    var faces=maxi(n.mesh.surface_get_array_index_len(i),0)
                    if faces==0:faces=n.mesh.surface_get_array_len(i)
                    if f>=faces/3:
                        f-=faces/3
                        continue
                row.surface=i
                row.material=mat_desc(n.get_active_material(i))
                break
        hits.append(row)
    hits.sort_custom(func(x,y):return x.distance<y.distance)
    return hits

func box(n):
    if n is VisualInstance3D:return n.global_transform*geometry_bounds(n)
    var result=AABB(n.global_position,Vector3.ZERO)
    var started=false
    for child in n.find_children("*","VisualInstance3D",true,false):
        var b=child.global_transform*geometry_bounds(child)
        result=result.merge(b) if started else b
        started=true
    return result

func search(all,a):
    var found=[]
    var total=0
    var origin=decode(a.near,TYPE_VECTOR3) if a.has("near") else cam.global_position
    for n in all:
        if not n.is_class(a.get("class_name","Node")) or not str(n.name).matchn(a.get("pattern","*")):continue
        if a.has("visible") and (not n is Node3D or n.is_visible_in_tree()!=a.visible):continue
        var row={"path":path_of(n),"class":n.get_class()}
        if n is Node3D:
            row.position=encode(n.global_position)
            row.distance=origin.distance_to(n.global_position)
            if row.distance>a.get("radius",INF):continue
            if n is VisualInstance3D or a.has("min_size") or a.has("max_size"):
                var b=box(n)
                row.size=encode(b.size)
                if b.size.length()<a.get("min_size",0.) or b.size.length()>a.get("max_size",INF):continue
        elif a.has("radius") or a.has("min_size") or a.has("max_size"):continue
        if n is MeshInstance3D and n.mesh:
            row.materials=[]
            for j in n.mesh.get_surface_count():row.materials.append(mat_desc(n.get_active_material(j)))
        elif n is GeometryInstance3D:row.materials=[mat_desc(n.material_override)]
        if a.has("material") and not a.material.to_lower() in str(row.get("materials",[])).to_lower():continue
        total+=1
        if found.size()<a.get("limit",60):found.append(row)
    return {"nodes":found,"total":total,"truncated":found.size()<total}

func layout(op,a):
    var items=[]
    for key in a.paths if a.has("paths") else [a.node_path]:
        var m=root.get_node_or_null(key)
        if not m is Node3D or not root.is_ancestor_of(m):return {"error":"Missing 3D node "+key}
        items.append(m)
    var n=items[0]
    var b=box(n)
    if op=="scene_measure":
        var data={"bounds":encode(b)}
        if a.has("other"):
            var other=root.get_node_or_null(a.other)
            if not other is Node3D or not root.is_ancestor_of(other):return {"error":"Unknown second node"}
            var c=box(other)
            data.other=encode(c)
            data.clearance=(c.position-b.end).max(b.position-c.end).max(Vector3.ZERO).length()
            data.distance=other.global_position.distance_to(n.global_position)
            data.angle_deg=rad_to_deg(n.global_basis.z.angle_to(other.global_basis.z))
        return data
    var ground=lookup(a.ground) if a.has("ground") else null
    var tri
    if ground is MeshInstance3D and ground.mesh:tri=ground.mesh.generate_triangle_mesh()
    if not tri and (op!="placement_validate" or a.has("ground")):return {"error":"Expected mesh ground"}
    var overlaps=[]
    var gaps=[]
    if op=="placement_validate":
        for i in items.size():
            var current=box(items[i])
            for j in i:
                if overlaps.size()<96 and current.intersects(box(items[j])):overlaps.append([path_of(items[j]),path_of(items[i])])
            if tri:
                var h=ground_hit(ground,tri,current.get_center(),maxf(10.,current.size.y))
                var gap=current.position.y-h.position.y if h else null
                if gap==null or absf(gap)>a.get("tolerance",.03):gaps.append({"node":path_of(items[i]),"gap":gap})
        return {"overlap_candidates":overlaps,"ground_offsets":gaps,"limit":96}
    if op=="object_snap":
        if not n is MeshInstance3D or n==ground:return {"error":"Choose a separate mesh"}
        var h=ground_hit(ground,tri,b.get_center(),a.get("height",20.))
        if not h:return {"error":"No ground"}
        var p=n.global_position+Vector3.UP*(h.position.y-b.position.y+a.get("offset",0.))
        if not a.get("dry_run",true):
            edits.append([n.get_instance_id(),"transform",n.transform])
            n.global_position=p
        return {"position":encode(p),"dry_run":a.get("dry_run",true)}
    if not n is MeshInstance3D or not n.mesh:return {"error":"Expected mesh template"}
    var rng=RandomNumberGenerator.new()
    rng.seed=int(a.get("seed",1))
    var points=[]
    for i in int(a.count)*24:
        var center=decode(a.center,TYPE_VECTOR3)
        var v=Vector3.RIGHT.rotated(Vector3.UP,rng.randf()*TAU)*sqrt(rng.randf())*a.radius
        var hit=ground_hit(ground,tri,center+v,50.)
        if not hit or hit.normal.y<cos(deg_to_rad(a.get("max_slope",45.))):continue
        var p=hit.position+(n.global_position-Vector3(b.get_center().x,b.position.y,b.get_center().z))
        if points.any(func(q):return p.distance_to(q)<a.get("spacing",.5)):continue
        points.append(p)
        if points.size()>=a.count:break
    if not a.get("dry_run",true):
        for p in points:
            var clone=MeshInstance3D.new()
            clone.mesh=n.mesh
            clone.material_override=n.material_override
            for i in n.mesh.get_surface_count():clone.set_surface_override_material(i,n.get_surface_override_material(i))
            root.add_child(clone)
            clone.global_transform=Transform3D(n.global_basis,p)
            edits.append([clone.get_instance_id(),"free_clone",null])
    return {"positions":points.map(encode),"dry_run":a.get("dry_run",true),"count":points.size()}

func ground_hit(n,tri,p,height):
    var inv=n.global_transform.affine_inverse()
    var h=tri.intersect_segment(inv*(p+Vector3.UP*height),inv*(p-Vector3.UP*height))
    if h:
        h.position=n.global_transform*h.position
        h.normal=(inv.basis.transposed()*h.normal).normalized()
    return h

func metrics(all,op,a):
    var unique={}
    var textures={}
    var materials={}
    var lod=[]
    var groups={}
    var mesh_bytes=0
    var mm_instances=0
    for n in all:
        if n is MultiMeshInstance3D and n.multimesh and n.is_visible_in_tree():
            mm_instances+=n.multimesh.instance_count if n.multimesh.visible_instance_count<0 else n.multimesh.visible_instance_count
        if n is GeometryInstance3D and n.material_override:materials[n.material_override]=true
    for n in meshes:
        var mesh=n.mesh
        if not unique.has(mesh):
            var triangles=0
            var has_lods=false
            for i in mesh.get_surface_count():
                if mesh is ArrayMesh:
                    var vertices=mesh.surface_get_array_len(i)
                    var indices=maxi(0,mesh.surface_get_array_index_len(i))
                    triangles+=(indices if indices else vertices)/3
                    mesh_bytes+=vertices*12+indices*4
                    var data=RenderingServer.mesh_get_surface(mesh.get_rid(),i)
                    if data.get("lods",[]).size():has_lods=true
                else:triangles+=mesh.get_faces().size()/3
            unique[mesh]=[triangles,has_lods]
        for i in mesh.get_surface_count():
            var mat=n.get_active_material(i)
            if mat:materials[mat]=true
            if n.is_visible_in_tree():
                var key=str(mesh.get_instance_id())+":"+str(i)+":"+str(mat.get_instance_id() if mat else 0)
                if not groups.has(key):groups[key]={"first":path_of(n),"count":0,"surface":i,"material":mat_desc(mat)}
                groups[key].count+=1
        if op!="lod_analyze" or not n.is_visible_in_tree():continue
        var bounds=box(n)
        if not cam.is_position_in_frustum(bounds.get_center()):continue
        var radius=bounds.size.length()*.5
        var px=2.*cam.unproject_position(bounds.get_center()+cam.global_basis.x*radius).distance_to(cam.unproject_position(bounds.get_center()))
        if px>a.get("max_pixels",INF) or unique[mesh][0]<a.get("min_triangles",100):continue
        lod.append({"node":path_of(n),"diameter_px":px,"triangles":unique[mesh][0],"has_lods":unique[mesh][1],"bias":n.lod_bias,"ratio":unique[mesh][0]/maxf(1.,px*px)})
    if op=="drawcall_analyze":
        var bins=groups.values()
        bins.sort_custom(func(x,y):return x.count>y.count)
        return {"viewport_draws":vp.get_render_info(Viewport.RENDER_INFO_TYPE_VISIBLE,Viewport.RENDER_INFO_DRAW_CALLS_IN_FRAME),"shadow_draws":vp.get_render_info(Viewport.RENDER_INFO_TYPE_SHADOW,Viewport.RENDER_INFO_DRAW_CALLS_IN_FRAME),"groups":bins.slice(0,24),"unique_groups":bins.size(),"visible_multimesh_instances":mm_instances}
    if op=="lod_analyze":
        lod.sort_custom(func(x,y):return x.ratio>y.ratio)
        return {"candidates":lod.slice(0,int(a.get("limit",20))),"total":lod.size(),"basis":"source_triangles_over_projected_bounds"}
    for m in materials:
        for prop in m.get_property_list():
            if prop.type!=TYPE_OBJECT or not prop.usage & PROPERTY_USAGE_STORAGE:continue
            var tex=m.get(prop.name)
            if tex is Texture2D and not textures.has(tex):
                textures[tex]={"path":tex.resource_path,"width":tex.get_width(),"height":tex.get_height(),"rgba8_base_bytes":tex.get_width()*tex.get_height()*4}
    var ranked=textures.values()
    ranked.sort_custom(func(x,y):return x.rgba8_base_bytes>y.rgba8_base_bytes)
    return {"video_bytes":RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_VIDEO_MEM_USED),"texture_bytes":RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TEXTURE_MEM_USED),"buffer_bytes":RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_BUFFER_MEM_USED),"meshes":unique.size(),"positions_indices_estimate":mesh_bytes,"materials":materials.size(),"textures":ranked.size(),"largest":ranked.slice(0,int(a.get("limit",16)))}

func capture(rect):
    await RenderingServer.frame_post_draw
    var frame=vp.get_texture().get_image()
    if not frame or not Rect2i(Vector2i.ZERO,frame.get_size()).encloses(rect):return null
    return frame.get_region(rect)

func save_img(img):
    var dir="res://.godot/live-frames/"
    DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
    var file=dir+"studio-"+str(Time.get_ticks_usec())+".png"
    return file if img.save_png(file)==OK else ""

func debug_view(a,rect):
    var view=a.get("view","overdraw")
    var modes={"normal":Viewport.DEBUG_DRAW_NORMAL_BUFFER,"lighting":Viewport.DEBUG_DRAW_LIGHTING,"ssao":Viewport.DEBUG_DRAW_SSAO,"reflections":Viewport.DEBUG_DRAW_CLUSTER_REFLECTION_PROBES,"unshaded":Viewport.DEBUG_DRAW_UNSHADED,"overdraw":Viewport.DEBUG_DRAW_OVERDRAW,"cascades":Viewport.DEBUG_DRAW_PSSM_SPLITS,"motion":Viewport.DEBUG_DRAW_MOTION_VECTORS}
    var old=vp.debug_draw
    var quad
    var before
    var env
    var previous
    if view=="depth":
        quad=MeshInstance3D.new()
        quad.mesh=QuadMesh.new()
        quad.mesh.size=Vector2(2,2)
        quad.extra_cull_margin=16384.
        quad.cast_shadow=GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        var mat=ShaderMaterial.new()
        mat.render_priority=127
        mat.shader=Shader.new()
        var z="depth" if RenderingServer.get_current_rendering_method()!="gl_compatibility" else "depth*2.-1."
        mat.shader.code="shader_type spatial;render_mode unshaded, fog_disabled, cull_disabled, depth_draw_never, depth_test_disabled; uniform sampler2D d:hint_depth_texture,filter_nearest; uniform float far_z; void vertex(){POSITION=vec4(VERTEX.xy,1.,1.);} void fragment(){float depth=texture(d,SCREEN_UV).r;vec4 p=INV_PROJECTION_MATRIX*vec4(SCREEN_UV*2.-1.,"+z+",1.);ALBEDO=vec3(clamp(-p.z/p.w/far_z,0.,1.));ALPHA=1.;}"
        mat.set_shader_parameter("far_z",a.get("depth_range",30.))
        quad.material_override=mat
        cam.add_child(quad)
    elif view=="ssr_delta":
        var world=lookup(a.get("node_path","."))
        if not world is WorldEnvironment or not world.environment:return {"error":"Pass WorldEnvironment node_path"}
        env=world.environment
        previous=env.ssr_enabled
        before=await capture(rect)
        env.ssr_enabled=not previous
    else:vp.debug_draw=modes[view]
    for j in 4:await RenderingServer.frame_post_draw
    var img=await capture(rect)
    vp.debug_draw=old
    if env:env.ssr_enabled=previous
    if is_instance_valid(quad):quad.free()
    if not img:return {"error":"Viewport resized"}
    var out={"image":save_img(img),"view":view,"restored":vp.debug_draw==old}
    if before:
        out.original_ssr=previous
        out.before=save_img(before)
        out.mae=difference(img,before)
    if view=="overdraw":
        var count=0
        var hot=0
        var peak=0.
        for y in range(0,img.get_height(),4):
            for x in range(0,img.get_width(),4):
                var c=img.get_pixel(x,y)
                var l=maxf(c.r,maxf(c.g,c.b))
                peak=maxf(peak,l)
                count+=1
                if l>=.5:hot+=1
        out.bright_pct=100.*hot/count
        out.peak=peak
        out.threshold=.5
    return out

func difference(x,y):
    if not x or not y or x.get_size()!=y.get_size():return INF
    var sum=0.
    var n=0
    var step=maxi(1,ceili(sqrt(x.get_width()*x.get_height()/120000.)))
    for row in range(0,x.get_height(),step):
        for col in range(0,x.get_width(),step):
            var c=x.get_pixel(col,row)-y.get_pixel(col,row)
            sum+=absf(c.r)+absf(c.g)+absf(c.b)
            n+=1
    return 85.*sum/n

func edge_score(img):
    var sum=0.
    var count=0
    var peak=0.
    for y in range(1,img.get_height()-1,2):
        for x in range(1,img.get_width()-1,2):
            var v=img.get_pixel(x,y).get_luminance()
            var r=absf(4.*v-img.get_pixel(x+1,y).get_luminance()-img.get_pixel(x-1,y).get_luminance()-img.get_pixel(x,y+1).get_luminance()-img.get_pixel(x,y-1).get_luminance())*255.
            sum+=r
            peak=maxf(r,peak)
            count+=1
    return {"mean_laplacian":sum/maxi(1,count),"peak":peak}

func trial(op,a,rect):
    var variant=a.get("variant")
    if op=="game_regression":
        var img=await capture(rect)
        if not img:return {"error":"Missing frame"}
        var file="res://.godot/studio/reference-"+a.name+".png"
        if a.action=="save":
            if FileAccess.file_exists(file) or img.save_png(file)!=OK:return {"error":"Baseline already exists or could not save"}
            return {"image":file}
        var ref=Image.load_from_file(file)
        if not ref or ref.get_size()!=img.get_size():return {"error":"Missing or mismatched baseline"}
        var mae=difference(img,ref)
        return {"mae":mae,"passed":mae<=a.get("tolerance",0.),"image":save_img(img)}
    if op=="shadow_analyze":
        var light=lookup(a.node_path)
        if not light is Light3D or not light.shadow_enabled:return {"error":"Select a shadow-casting light"}
        var before=await sample_trial(op,a,rect)
        if before.has("error"):return before
        if not is_instance_valid(light):return {"error":"Lost light"}
        light.shadow_enabled=false
        var after=await sample_trial(op,a,rect)
        if not is_instance_valid(light):return {"error":"Lost light"}
        light.shadow_enabled=true
        if after.has("error"):return after
        return {"shadows":before,"without":after,"restored":light.shadow_enabled,"delta":before.flicker.mean-after.flicker.mean}
    if variant:
        var changes=variant.get("changes",[])
        if variant.has("paths"):
            for p in variant.paths:changes.append({"node_path":p,"properties":{"visible":false}})
        var check=apply({"changes":changes},false)
        if check.has("error"):return check
    var data=await sample_trial(op,a,rect)
    data.restored=rollback()
    return data

func sample_trial(op,a,rect):
    if op=="shadow_analyze" or op=="artifact_bisect":
        a.inline_heatmap=false
        if a.has("yaw_step") and not a.has("plane"):a.plane=[0,1,0,0]
        var f=await Flicker.new().run(tree,a)
        if f.has("error"):return f
        for j in 5:await RenderingServer.frame_post_draw
        var shot=await capture(rect)
        if not shot:return {"error":"Capture interrupted"}
        return {"flicker":f,"edges":edge_score(shot),"image":save_img(shot)}
    var prof=await profile(a)
    if prof.has("error"):return prof
    var data={"profile":prof}
    if op=="quality_optimizer":
        var img=await capture(rect)
        if not img:return {"error":"Missing capture"}
        if not a.get("variant"):baseline=img
        if not baseline or img.get_size()!=baseline.get_size():return {"error":"Resolution changed"}
        data.mae=difference(img,baseline)
        data.image=save_img(img)
    return data


# Active viewport totals are measured. Bounds and source counts below are
# screening hints only, never per-cascade or post-LOD telemetry.
func geometry_bounds(n):
    if n is GeometryInstance3D and n.custom_aabb!=AABB():return n.custom_aabb
    return n.get_aabb()

func directional_info(light):
    var count=[1,2,4][light.directional_shadow_mode]
    var splits=[]
    if count>=2:splits.append(light.directional_shadow_split_1)
    if count==4:splits.append_array([light.directional_shadow_split_2,light.directional_shadow_split_3])
    return {"node_path":path_of(light),"shadow_enabled":light.shadow_enabled,"cascades":count,"max_distance":light.directional_shadow_max_distance,"split_fractions":splits,"blend":light.directional_shadow_blend_splits,"fade_start":light.directional_shadow_fade_start,"energy":light.light_energy,"cull_mask":light.light_cull_mask,"caster_mask":light.shadow_caster_mask}

func sample_counters(buffers):
    if not is_instance_valid(vp):return
    for category in ["visible","shadow"]:
        var kind=Viewport.RENDER_INFO_TYPE_VISIBLE if category=="visible" else Viewport.RENDER_INFO_TYPE_SHADOW
        buffers[category+"_primitives"].append(vp.get_render_info(kind,Viewport.RENDER_INFO_PRIMITIVES_IN_FRAME))
        buffers[category+"_draws"].append(vp.get_render_info(kind,Viewport.RENDER_INFO_DRAW_CALLS_IN_FRAME))

func geometry_sample(a):
    var buffers={"visible_primitives":[],"shadow_primitives":[],"visible_draws":[],"shadow_draws":[]}
    var frames=int(a.get("frames",60))
    var sample=sample_counters.bind(buffers)
    var pose=cam.global_transform
    var projection=cam.get_camera_projection()
    RenderingServer.frame_post_draw.connect(sample)
    var times=await profile(a)
    RenderingServer.frame_post_draw.disconnect(sample)
    if times.has("error"):return times
    if buffers.visible_draws.size()<frames:return {"error":"Missing render counters"}
    var counters={}
    for key in buffers:counters[key]=summary(buffers[key].slice(-frames))
    var stable=is_instance_valid(cam) and vp.get_camera_3d()==cam and cam.global_transform.is_equal_approx(pose) and cam.get_camera_projection()==projection
    return {"profile":times,"counters":counters,"camera_endpoints_match":stable}

func source_count(mesh):
    if not mesh is ArrayMesh:
        if mesh is PrimitiveMesh:return mesh.get_faces().size()/3
        return -1
    var total=0
    for i in mesh.get_surface_count():
        var size=mesh.surface_get_array_index_len(i)
        if size<=0:size=mesh.surface_get_array_len(i)
        match mesh.surface_get_primitive_type(i):
            Mesh.PRIMITIVE_TRIANGLES:total+=size/3
            Mesh.PRIMITIVE_TRIANGLE_STRIP:total+=maxi(size-2,0)
    return total

func geometry_audit(all,a):
    var lights=[]
    var candidates_by_size=[]
    var triangles={}
    var planes=cam.get_frustum()
    var total=0
    var unknown=0
    var eligible=0
    var active=0
    var widest=0.
    for n in all:
        if n is DirectionalLight3D and n.is_visible_in_tree() and n.get_world_3d()==cam.get_world_3d():
            var info=directional_info(n)
            lights.append(info)
            if info.shadow_enabled and info.energy>0:
                active+=1
                widest=maxf(widest,info.max_distance)
    for n in all:
        if not (n is MeshInstance3D or n is MultiMeshInstance3D):continue
        if not n.is_visible_in_tree() or n.get_world_3d()!=cam.get_world_3d():continue
        var mesh
        var copies=1
        if n is MultiMeshInstance3D:
            var mm=n.multimesh
            if not mm:continue
            copies=mm.instance_count if mm.visible_instance_count<0 else mm.visible_instance_count
            mesh=mm.mesh
        else:mesh=n.mesh
        if not mesh or copies==0:continue
        if not triangles.has(mesh):triangles[mesh]=source_count(mesh)
        if triangles[mesh]<0:
            unknown+=1
            continue
        var faces=triangles[mesh]*copies
        total+=faces
        if n.cast_shadow==GeometryInstance3D.SHADOW_CASTING_SETTING_OFF:continue
        if active and not lights.any(func(s):return s.shadow_enabled and s.energy>0 and (s.caster_mask & n.layers)!=0):continue
        eligible+=1
        if faces<a.get("min_triangles",10000):continue
        var b=n.global_transform*geometry_bounds(n)
        b=b.grow(n.extra_cull_margin)
        var in_view=true
        for plane in planes:
            if plane.is_point_over(b.get_support(-plane.normal)):
                in_view=false
                break
        var span=b.size[b.size.max_axis_index()]
        var row={"node_path":path_of(n),"source_triangles":faces,"instances":copies,"world_size":encode(b.size),"custom_bounds":n.custom_aabb!=AABB(),"frustum_overlap":in_view,"layers":n.layers,"lod_bias":n.lod_bias,"large_extent":widest>0 and span>=widest*.5}
        candidates_by_size.append(row)
    candidates_by_size.sort_custom(func(x,y):return x.source_triangles>y.source_triangles)
    var limit=int(a.get("limit",12))
    var data=await geometry_sample(a)
    if data.has("error"):return data
    var counts=data.counters
    data.camera={"node_path":path_of(cam),"position":encode(cam.global_position),"rotation":encode(cam.global_rotation),"near":cam.near,"far":cam.far,"fov":cam.fov,"projection":cam.projection,"size":cam.size,"mask":cam.cull_mask}
    data.directional_lights=lights
    data.active_shadow_lights=active
    var extensive=candidates_by_size.filter(func(r):return r.large_extent)
    data.source={"triangles":total,"unknown_mesh_nodes":unknown,"caster_candidates":eligible,"above_threshold":candidates_by_size.size(),"large_extent_count":extensive.size(),"large_extent_top":extensive.slice(0,limit),"top":candidates_by_size.slice(0,limit),"truncated":candidates_by_size.size()>limit}
    data.shadow_to_visible=counts.shadow_primitives.mean/counts.visible_primitives.mean if counts.visible_primitives.mean>0 else null
    data.basis="All viewport shadow passes. Source estimates ignore actual LOD, culling and deformation."
    data.exceeded=[]
    for key in a.get("budgets",{}):
        var value=counts[key].p95
        if value>a.budgets[key]:data.exceeded.append({"metric":key,"p95":value,"budget":a.budgets[key]})
    data.passed=data.exceeded.is_empty()
    return data

func cascade_trial(a):
    var light=lookup(a.node_path)
    if not light is DirectionalLight3D or not light.is_visible_in_tree() or light.get_world_3d()!=cam.get_world_3d() or not light.shadow_enabled or light.light_energy<=0:
        return {"error":"Choose a visible shadowed DirectionalLight3D in the camera world"}
    var original=directional_info(light)
    var old_mode=light.directional_shadow_mode
    var mode=int(a.get("mode",-1))
    if mode==0:light.shadow_enabled=false
    elif mode>0:light.directional_shadow_mode=[1,2,4].find(mode)
    var chosen=directional_info(light)
    var result=await geometry_sample(a)
    if not is_instance_valid(light):return {"error":"Directional light removed during trial"}
    var held=directional_info(light)==chosen
    if mode>0:light.directional_shadow_mode=old_mode
    if mode==0:light.shadow_enabled=original.shadow_enabled
    await RenderingServer.frame_post_draw
    if not is_instance_valid(light) or not is_instance_valid(root) or tree.current_scene!=root or directional_info(light)!=original:
        return {"error":"Could not verify light restoration"}
    if result.has("error"):return result
    if not held or not result.camera_endpoints_match:return {"error":"Light or camera changed during trial. Freeze the scene."}
    result.original=original
    result.camera={"path":path_of(cam),"position":encode(cam.global_position),"rotation":encode(cam.global_rotation),"projection":str(cam.get_camera_projection())}
    result.tested=chosen
    result.restored=true
    return result
