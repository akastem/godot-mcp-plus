extends RefCounted

const Job := preload("res://addons/godot_mcp/runtime/job.gd")

# Per-call state. Never return engine objects through the wire.
var budget := 0
var clipped := false
var skipped: Array = []
var trees := {}
var vertices := {}

func run(tree: SceneTree, method: String, args: Dictionary) -> Dictionary:
	if tree.current_scene == null:
		return {"error":"No running scene"}
	match method:
		"set_game_camera":
			return camera(tree, args)
		"performance_measure":
			return await performance(tree, clampi(int(args.get("frames",60)),2,600))
		"intersection_scan":
			await tree.physics_frame
			if tree.current_scene == null:
				return {"error":"Scene switched"}
			var root := tree.current_scene.get_node_or_null(str(args.get("node_path",".")))
			if root == null:
				return {"error":"Unknown subtree"}
			budget = clampi(int(args.get("max_edge_tests",100000)),1,500000)
			return audit(root)
	return {"error":"Unknown probe"}

func xyz(v: Vector3) -> Array:
	return [v.x,v.y,v.z]

func camera(tree: SceneTree, args: Dictionary) -> Dictionary:
	var cam := tree.root.get_camera_3d()
	if args.has("node_path"):
		cam = tree.current_scene.get_node_or_null(str(args.node_path)) as Camera3D
	if not cam:
		return {"error":"Camera3D not found"}
	for k in ["position","look_at"]:
		if args.has(k):
			if not args[k] is Array or args[k].size()!=3:
				return {"error":"Expected [x,y,z]"}
			for f in args[k]:
				if typeof(f) not in [TYPE_INT,TYPE_FLOAT] or not is_finite(f):
					return {"error":"Invalid coordinate"}
	var p := cam.global_position
	if args.has("position"):
		p = Vector3(args.position[0],args.position[1],args.position[2])
	var target := p - cam.global_basis.z
	if args.has("look_at"):
		target = Vector3(args.look_at[0],args.look_at[1],args.look_at[2])
		if target.is_equal_approx(p):
			return {"error":"Camera cannot look at itself"}
	if args.has("fov") and (typeof(args.fov) not in [TYPE_INT,TYPE_FLOAT] or not (args.fov>=1 and args.fov<=179)):
		return {"error":"fov must be 1..179"}
	if args.has("position"):
		cam.global_position = p
	if args.has("look_at"):
		var up := Vector3.RIGHT if absf(p.direction_to(target).dot(Vector3.UP))>0.999 else Vector3.UP
		cam.look_at(target,up)
	if args.has("fov"):
		cam.fov = args.fov
	if args.get("make_current",false):
		cam.make_current()
	return {"node":str(cam.get_path()),"position":xyz(cam.global_position),"forward":xyz(-cam.global_basis.z),"fov":cam.fov,"current":cam.current}

func nodes(root: Node, kind: String) -> Array:
	var result := root.find_children("*",kind,true,false)
	if root.is_class(kind):
		result.push_front(root)
	return result

func stats(values: Array) -> Dictionary:
	values.sort()
	return {"min":values.front(),"mean":float(values.reduce(func(a,b):return a+b))/values.size(),
		"p95":values[ceili(0.95*values.size())-1],"max":values.back()}

func performance(tree: SceneTree, count: int) -> Dictionary:
	var dt := []
	var calls := []
	var primitives := []
	var scene := tree.current_scene.get_instance_id()
	var job := Job.new()
	await tree.process_frame
	var prev := Time.get_ticks_usec()
	for i in count:
		if job.over(i, count):
			return {"error":Job.CANCELLED}
		await tree.process_frame
		var now := Time.get_ticks_usec()
		dt.append((now-prev)/1000.0)
		prev = now
		calls.append(int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)))
		primitives.append(int(Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)))
		if not tree.current_scene or tree.current_scene.get_instance_id()!=scene:
			return {"error":"Scene changed during sample"}
	var tri := 0
	var meshes := 0
	var cached := {}
	for inst: MeshInstance3D in nodes(tree.current_scene,"MeshInstance3D"):
		if inst.mesh and inst.is_visible_in_tree():
			if not cached.has(inst.mesh):
				cached[inst.mesh] = int(inst.mesh.get_faces().size()/3.0)
			tri += cached[inst.mesh]
			meshes += 1
	var times := stats(dt)
	return {"frames":count,"frame_ms":times,"fps":1000.0/maxf(times.mean,0.001),
		"draw_calls":stats(calls),"render_primitives":stats(primitives),
		"visible_mesh_instances":meshes,"source_triangles":tri,
		"scope":"Visible MeshInstance3D base meshes, including offscreen. Render primitives are separate and may include other passes."}

# Broad phase in world space, then test edges both ways against the other
# mesh's triangle BVH in its local coordinates. Strictly interior edge hits
# exclude common end vertices. Not a solid containment or coplanarity test.
func crosses(a: MeshInstance3D,b: MeshInstance3D) -> bool:
	if not vertices.has(a.mesh):
		vertices[a.mesh] = a.mesh.get_faces()
	if not trees.has(b.mesh):
		trees[b.mesh] = b.mesh.generate_triangle_mesh()
	if not trees[b.mesh]:
		skipped.append(str(b.get_path()))
		return false
	var points: PackedVector3Array = vertices[a.mesh]
	var local := b.global_transform.affine_inverse()*a.global_transform
	for i in range(0,points.size(),3):
		for j in 3:
			if budget<=0:
				clipped = true
				return false
			budget -= 1
			var start: Vector3 = local*points[i+j]
			var end: Vector3 = local*points[i+(j+1)%3]
			var hit: Dictionary = trees[b.mesh].intersect_segment(start,end)
			if not hit.is_empty() and not start.is_equal_approx(hit.position) and not end.is_equal_approx(hit.position):
				return true
	return false

func audit(root: Node) -> Dictionary:
	var meshes := []
	var pairs := []
	var bodies := {}
	var initial := budget
	var checked := 0
	for shape: CollisionShape3D in nodes(root,"CollisionShape3D"):
		var owner := shape.get_parent() as CollisionObject3D
		if not owner or shape.disabled or not shape.shape or shape.shape is ConcavePolygonShape3D or shape.shape is WorldBoundaryShape3D:
			skipped.append(str(shape.get_path()))
			continue
		if checked>=512:
			clipped = true
			break
		checked += 1
		var q := PhysicsShapeQueryParameters3D.new()
		q.shape = shape.shape
		q.transform = shape.global_transform
		q.exclude = [owner.get_rid()]
		q.collision_mask = owner.collision_mask
		q.collide_with_areas = true
		var hits := shape.get_world_3d().direct_space_state.intersect_shape(q,128)
		if hits.size()>=128:
			clipped = true
		for hit in hits:
			if not hit.collider is CollisionObject3D:
				continue
			var pair := [str(owner.get_path()),str(hit.collider.get_path())]
			pair.sort()
			bodies[str(pair)] = pair
	for obj: MeshInstance3D in nodes(root,"MeshInstance3D"):
		if not obj.mesh or not obj.is_visible_in_tree() or is_zero_approx(obj.global_basis.determinant()):
			skipped.append(str(obj.get_path()))
			continue
		if meshes.size()>=512:
			clipped = true
			break
		var box: AABB = obj.global_transform*obj.get_aabb()
		for other in meshes:
			if box.intersects(other.box) and (crosses(obj,other.node) or crosses(other.node,obj)):
				pairs.append([str(obj.get_path()),str(other.node.get_path())])
			if budget<=0 or pairs.size()>=256:
				clipped = true
				break
		meshes.append({"node":obj,"box":box})
		if budget<=0 or pairs.size()>=256:
			break
	return {"physics_pairs":bodies.values(),"mesh_surface_pairs":pairs,
		"shapes_checked":checked,"meshes_checked":meshes.size(),"edge_tests":initial-budget,
		"truncated":clipped,"skipped":skipped,
		"scope":"3D shape overlaps by collision mask vs world; mesh edge/triangle surface hits inside subtree, no pure containment, coplanar-only or skin deformation."}
