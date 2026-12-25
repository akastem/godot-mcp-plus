extends RefCounted
const Job=preload("res://addons/godot_mcp/runtime/job.gd")
# Per-pixel temporal standard deviation and high-frequency residual in display levels.
# A plane n.dot(world) = d allows a moving perspective camera to track the first ROI.
func number(v):
	return typeof(v) in [TYPE_FLOAT,TYPE_INT] and is_finite(v)

func sample_luma(img:Image,coord:Vector2):
	var x=floori(coord.x)
	var y=floori(coord.y)
	var u=coord.x-x
	var v=coord.y-y
	var x1=mini(x+1,img.get_width()-1)
	var y1=mini(y+1,img.get_height()-1)
	return 255.*lerpf(lerpf(img.get_pixel(x,y).get_luminance(),img.get_pixel(x1,y).get_luminance(),u),lerpf(img.get_pixel(x,y1).get_luminance(),img.get_pixel(x1,y1).get_luminance(),u),v)

func run(tree:SceneTree,a:Dictionary):
	if not a.has("yaw_step"):return await measure(tree,a,null,0.)
	var camera=tree.root.get_camera_3d()
	if (not a.has("plane") and not a.has("_samples")) or not camera or not number(a.yaw_step) or absf(a.yaw_step)>.02:
		return {"error":"Controlled yaw needs a camera, tracking plane and |yaw_step| <= .02"}
	var saved=camera.global_transform
	var result=await measure(tree,a,camera,float(a.yaw_step))
	if is_instance_valid(camera):
		camera.global_transform=saved
		result.pose_restored=camera.global_transform.is_equal_approx(saved)
	else:result.error="Lost camera"
	result.yaw_step=a.yaw_step
	return result

func measure(tree:SceneTree,a:Dictionary,controlled,yaw:float):
	var job=Job.new()
	var count=a.get("frames",16)
	var warm=a.get("warmup",8)
	var threshold=a.get("threshold",3.)
	for v in [count,warm]:
		if not number(v) or v!=floor(v):return {"error":"Expected integer frames and warmup"}
	if count<4 or count>64 or warm<0 or warm>180:return {"error":"frames 4..64, warmup 0..180"}
	if not number(threshold) or threshold<=0 or threshold>255:return {"error":"threshold in (0,255]"}
	var moving=a.has("plane") or a.has("_samples")
	var timeline=a.get("timeline",false)
	var interval=a.get("frame_step",1)
	if typeof(timeline)!=TYPE_BOOL or typeof(a.get("inline_heatmap",true))!=TYPE_BOOL:return {"error":"Expected boolean timeline and inline_heatmap"}
	if timeline and moving:return {"error":"Timeline requires a fixed screen ROI; omit plane"}
	if not number(interval) or interval!=floor(interval) or interval<1 or interval>16:return {"error":"frame_step must be an integer from 1 to 16"}
	interval=int(interval)
	if warm+1+(count-1)*interval>600:return {"error":"Frame budget exceeded. Reduce frames or frame_step."}
	var series=[]
	var blackout=[]
	var max_step=0.
	var max_at=null
	var plane=Plane()
	if a.has("plane"):
		var p=a.plane
		if not p is Array or p.size()!=4:return {"error":"plane = [nx,ny,nz,d]"}
		for v in p:
			if not number(v) or abs(v)>1.e7:return {"error":"Invalid plane"}
		plane=Plane(Vector3(p[0],p[1],p[2]),p[3])
		if plane.normal.length()<.0001:return {"error":"Degenerate plane"}
		plane=plane.normalized()
	var vp=tree.root
	var size=preload("res://addons/godot_mcp/runtime/picture.gd").size(vp)
	var roi=a.get("roi",[0,0,size.x,size.y])
	if not roi is Array or roi.size()!=4:return {"error":"roi = [x,y,width,height]"}
	for v in roi:
		if not number(v) or v<0 or v>65536 or v!=floor(v):return {"error":"Bad pixel coordinates"}
	var rect=Rect2i(roi[0],roi[1],roi[2],roi[3])
	if not rect.has_area() or not Rect2i(Vector2i.ZERO,size).encloses(rect):return {"error":"Region outside image"}
	var stride=a.get("stride",maxi(1,ceili(sqrt(rect.get_area()*count/1600000.))))
	if not number(stride) or stride<1 or stride>1024 or stride!=floor(stride):return {"error":"Invalid stride"}
	stride=int(stride)
	var grid=Vector2i(ceili(float(rect.size.x)/stride),ceili(float(rect.size.y)/stride))
	var n=grid.x*grid.y
	if n*count>2200000:return {"error":"Sample budget exceeded. Increase stride or reduce ROI"}
	var points=PackedVector3Array()
	var valid=PackedByteArray()
	var mean=PackedFloat64Array()
	var m2=PackedFloat64Array()
	var hf=PackedFloat64Array()
	var prev=PackedFloat64Array()
	var older=PackedFloat64Array()
	points.resize(n)
	valid.resize(n)
	valid.fill(1)
	mean.resize(n)
	m2.resize(n)
	hf.resize(n)
	prev.resize(n)
	older.resize(n)
	for i in int(warm):
		if job.over():return {"error":Job.CANCELLED}
		await RenderingServer.frame_post_draw
	var camera=vp.get_camera_3d()
	var initial=Transform3D()
	var changed=false
	var shift=Vector3.ZERO
	if a.has("translation_step") and a.has("_samples"):
		var s=a.translation_step
		shift=Vector3(s[0],s[1],s[2])
	var started=Time.get_ticks_usec()
	for frame in int(count):
		if job.over(frame,int(count)):return {"error":Job.CANCELLED}
		if frame>0 and is_instance_valid(controlled):
			controlled.global_transform=Transform3D(Basis(Vector3.UP,yaw*frame)*initial.basis,initial.origin+shift*frame)
		for _step in (1 if frame==0 else interval):await RenderingServer.frame_post_draw
		var frame_sum=0.
		var dark=0
		var bright=0
		var img=preload("res://addons/godot_mcp/runtime/picture.gd").grab(vp)
		if not img or img.get_size()!=size or img.is_empty():return {"error":"Viewport unavailable or resized"}
		if camera!=vp.get_camera_3d():return {"error":"Active camera changed"}
		if moving and (not is_instance_valid(camera) or Vector2i(vp.get_visible_rect().size)!=size):
			return {"error":"Plane mode needs a Camera3D and 1:1 viewport coordinates"}
		if is_instance_valid(camera):
			if frame==0:initial=camera.global_transform
			elif not initial.is_equal_approx(camera.global_transform):changed=true
		for i in n:
			if not valid[i]:continue
			var pixel=rect.position+Vector2i(i%grid.x,i/grid.x)*stride
			var coord=Vector2(pixel)
			if moving:
				if frame==0:
					var uv=coord+Vector2(.5,.5)
					var hit=a._samples[i] if a.has("_samples") else plane.intersects_ray(camera.project_ray_origin(uv),camera.project_ray_normal(uv))
					if hit==null:
						valid[i]=0
						continue
					points[i]=hit
				elif camera.is_position_behind(points[i]):
					valid[i]=0
					continue
				else:
					coord=camera.unproject_position(points[i])-Vector2(.5,.5)
					if not coord.is_finite() or coord.x<0 or coord.y<0 or coord.x>size.x-1 or coord.y>size.y-1:
						valid[i]=0
						continue
			var l=sample_luma(img,coord) if moving else 255.*img.get_pixelv(pixel).get_luminance()
			var delta=l-mean[i]
			if timeline:
				frame_sum+=l
				if l<7.65:dark+=1
				if l>=249.9:bright+=1
			mean[i]+=delta/(frame+1)
			m2[i]+=delta*(l-mean[i])
			if frame>=2:hf[i]+=pow(l-2.*prev[i]+older[i],2.)
			older[i]=prev[i]
			prev[i]=l
		if timeline:
			var offset=frame*interval
			var average=frame_sum/n
			if frame>0:
				var step=absf(average-series[-1].mean)
				if step>max_step:
					max_step=step
					max_at=offset
			if dark>=n*.99:blackout.append(offset)
			series.append({"frame":offset,"mean":average,"dark_pct":100.*dark/n,"bright_pct":100.*bright/n})
	var heat=Image.create(grid.x,grid.y,false,Image.FORMAT_RGB8)
	var values=PackedFloat64Array()
	var total=0.
	var above=0
	var max_score=-1.
	var peak=[]
	var sigma_sum=0.
	var hf_sum=0.
	for i in n:
		if not valid[i]:continue
		var sigma=sqrt(maxf(0,m2[i]/count))
		var jitter=sqrt(hf[i]/(6.*(count-2)))
		var score=jitter if moving else sigma
		var pos=Vector2i(i%grid.x,i/grid.x)
		if score>max_score:
			max_score=score
			var pixel=rect.position+pos*stride
			peak=[pixel.x,pixel.y]
		if score>=threshold:above+=1
		total+=score
		sigma_sum+=sigma
		hf_sum+=jitter
		values.append(score)
		var t=clampf(score/threshold,0.,4.)
		var color=Color(.035,.06,.105).lerp(Color(.12,.73,.85),minf(t,1.))
		if t>1.:color=Color(1.,.72,.14).lerp(Color(1.,.12,.04),(t-1.)/3.)
		heat.set_pixelv(pos,color)
	var used=values.size()
	if not used:return {"error":"No visible sample tracks"}
	values.sort()
	var report={"mode":"plane" if moving else "screen","plane":a.get("plane"),"camera_moved":changed,"roi":roi,"frames":count,"stride":stride,"valid":used,"excluded":n-used,"metric":"second_difference_rms_div_sqrt6" if moving else "sigma","scale":255,"mean":total/used,"sigma_mean":sigma_sum/used,"hf_mean":hf_sum/used,"p95":values[ceili(.95*used)-1],"peak":max_score,"peak_pixel":peak,"threshold":threshold,"above_pct":100.*above/used,"elapsed_ms":(Time.get_ticks_usec()-started)/1000.}
	if a.has("_samples"):report.mode="mesh_depth"
	report.frame_step=interval
	if timeline:
		report.timeline=series
		report.black_frames=blackout
		report.largest_step={"delta":max_step,"frame":max_at}
	if changed and not moving:report.warning="Screen variance includes camera motion. Supply a plane for planar regions."
	if a.get("heatmap",true):
		var dir="res://.godot/live-frames/"
		DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
		var path=dir+"flicker-"+str(Time.get_ticks_usec())+".png"
		if heat.save_png(path)!=OK:return {"error":"Cannot save heatmap"}
		report.image=path
		if a.get("inline_heatmap",true):report.base64_png=Marshalls.raw_to_base64(heat.save_png_to_buffer())
	return report
