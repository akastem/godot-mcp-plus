extends RefCounted

const Job=preload("res://addons/godot_mcp/runtime/job.gd")
const Picture=preload("res://addons/godot_mcp/runtime/picture.gd")

class Recorder extends Node:
    var events=[]
    var frame=0
    var dropped=0
    func _input(e):
        if events.size()>=256:
            dropped+=1
            return
        if e is InputEventKey and not e.echo:
            events.append({"at_frame":frame,"key":OS.get_keycode_string(e.physical_keycode if e.physical_keycode else e.keycode),"pressed":e.pressed})
        if e is InputEventMouseMotion:
            # Godot has divided it by the stretch of the window, and does so again in a replay.
            var moved=e.relative*get_window().get_final_transform().get_scale()
            events.append({"at_frame":frame,"relative":[moved.x,moved.y]})

static var snapshots={}
static var records={}
static var scene_id=0
var tree
var root
var adapter

func execute(t,op,a):
    tree=t
    root=t.current_scene
    if scene_id!=root.get_instance_id():
        snapshots.clear()
        records.clear()
        scene_id=root.get_instance_id()
    adapter=t.get_first_node_in_group("mcp_qa")
    if adapter and not (adapter==root or root.is_ancestor_of(adapter)):adapter=null
    match op:
        "game_checkpoint":
            if a.action=="list":return {"names":snapshots.keys()}
            if not adapter or not adapter.has_method("mcp_save") or not adapter.has_method("mcp_restore") or not a.has("name"):return {"error":"Requires name and checkpoint adapter"}
            if a.action=="save":
                var state=adapter.mcp_save()
                if not state is Dictionary or state.has("error"):return {"error":"Checkpoint unavailable"}
                snapshots[a.name]=state.duplicate(true)
                return {"saved":a.name}
            return restore(a.name)
        "player_record","player_replay":return await take(op,a)
        "interaction_test":
            if not adapter or not adapter.has_method("mcp_interact"):return {"error":"Requires mcp_interact adapter"}
            var action=adapter.mcp_interact(false)
            var passed=not a.has("expected") or action==a.expected
            var use=a.get("use",false) and passed
            if use:adapter.mcp_interact(true)
            return {"action":action,"passed":passed,"used":use}
        "navigation_test":
            var points=[]
            for p in a.points:points.append(Vector3(p[0],p[1],p[2]))
            if a.get("adapter",false):
                if not adapter or not adapter.has_method("mcp_route"):return {"error":"Requires mcp_route adapter"}
                return adapter.mcp_route(points)
            var map=t.root.world_3d.navigation_map
            if not map.is_valid() or not NavigationServer3D.map_get_iteration_id(map):return {"error":"No synchronized navigation map"}
            var paths=[]
            var segments=[]
            for i in range(1,points.size()):
                var segment=NavigationServer3D.map_get_path(map,points[i-1],points[i],true)
                if segment.is_empty() or segment[0].distance_to(points[i-1])>a.get("tolerance",.25) or segment[-1].distance_to(points[i])>a.get("tolerance",.25):return {"passed":false,"route_found":false,"blocked":i}
                paths.append(segment.size())
                segments.append(segment)
            var report={"passed":true,"route_found":true,"path_sizes":paths,"clearance":[],"agent_reached":null}
            if a.has("radii"):
                var agent=root.get_node_or_null(a.agent_path) if a.has("agent_path") else null
                for radius in a.radii:
                    var query=PhysicsShapeQueryParameters3D.new()
                    query.shape=SphereShape3D.new()
                    query.shape.radius=radius
                    query.collision_mask=int(a.get("mask",4294967295))
                    if agent is CollisionObject3D:query.exclude=[agent.get_rid()]
                    var clear=true
                    var space=t.root.world_3d.direct_space_state
                    for segment in segments:
                        for index in range(1,segment.size()):
                            query.transform=Transform3D(Basis.IDENTITY,segment[index-1]+Vector3.UP*(radius+0.01))
                            query.motion=segment[index]-segment[index-1]
                            if not space.intersect_shape(query,1).is_empty() or space.cast_motion(query)[0]<1.0:
                                clear=false
                                break
                        if not clear:break
                    report.clearance.append({"radius":radius,"clear":clear})
                    report.passed=report.passed and clear
            if a.has("agent_path"):
                var actor=root.get_node_or_null(a.agent_path)
                if not actor is Node3D:return {"error":"Expected a Node3D agent"}
                report.agent_reached=false
                var job=Job.new()
                for f in range(int(a.get("frames",60))):
                    if job.over(f,int(a.get("frames",60))):return {"error":Job.CANCELLED}
                    await t.physics_frame
                    if not is_instance_valid(actor):return {"error":"Agent removed during observation"}
                    report.distance=actor.global_position.distance_to(points[-1])
                    if report.distance<=a.get("tolerance",.25):
                        report.agent_reached=true
                        report.frame=f+1
                        break
                report.passed=report.passed and report.agent_reached
            return report
        "animation_inspect":
            var items=[]
            for n in root.find_children("*","",true,false)+[root]:
                if n is AnimationPlayer:
                    var clips={}
                    for key in n.get_animation_list():clips[key]=n.get_animation(key).length
                    items.append({"node":str(root.get_path_to(n)),"current":n.current_animation,"playing":n.is_playing(),"clips":clips,"position":n.current_animation_position if n.current_animation else 0.})
                if n is AnimationTree:
                    var state=n.get("parameters/playback")
                    items.append({"node":str(root.get_path_to(n)),"state":str(state.get_current_node()) if state is AnimationNodeStateMachinePlayback else ""})
                if n is Skeleton3D:items.append({"node":str(root.get_path_to(n)),"bones":n.get_bone_count()})
            return {"items":items,"markers":markers()}
        "animation_scrub":return await scrub(a)
        "animation_collision","foot_sliding_check":return await track(op,a)
        "audio_analyze":return sound(a)
        "audio_timeline_record":return await timeline(a)
    return {"error":"Unknown gameplay operation"}

func node(path):
    var n=root.get_node_or_null(path)
    return n if n and (n==root or root.is_ancestor_of(n)) else null

func restore(key):
    if not snapshots.has(key) or not adapter:return {"error":"Unknown checkpoint"}
    var ok=adapter.mcp_restore(snapshots[key].duplicate(true))
    return {"restored":true} if ok else {"error":"Adapter declined restore"}

func send(e):
    var event
    if e.has("relative"):
        event=InputEventMouseMotion.new()
        event.relative=Vector2(e.relative[0],e.relative[1])
        event.screen_relative=event.relative
    else:
        event=InputEventKey.new()
        event.keycode=OS.find_keycode_from_string(e.key)
        event.physical_keycode=event.keycode
        event.pressed=e.pressed
    Input.parse_input_event(event)

func take(op,a):
    var replay=op=="player_replay"
    if replay and not records.has(a.name):return {"error":"Unknown input take"}
    if replay and a.has("checkpoint"):
        var result=restore(a.checkpoint)
        if result.has("error"):return result
    var take_data=records[a.name] if replay else a
    var frames=int(take_data.frames)
    var events=take_data.get("events",[])
    for e in events:
        if e.at_frame>=frames or (not e.has("relative") and (not e.has("pressed") or not e.has("key") or not OS.find_keycode_from_string(e.key))):return {"error":"Invalid stimulus"}
    var recorder=Recorder.new()
    tree.root.add_child(recorder)
    var route=[]
    var drift=0.
    var angle=0.
    var held={}
    var failed=false
    var job=Job.new()
    var initial=Time.get_ticks_usec()
    for i in frames:
        if job.over(i,frames):break
        recorder.frame=i
        for e in events:
            if int(e.at_frame)==i:
                send(e)
                if e.has("key"):held[e.key]=e.pressed
        Input.flush_buffered_events()
        await RenderingServer.frame_post_draw
        var cam=tree.root.get_camera_3d()
        if not cam or tree.current_scene!=root:
            failed=true
            break
        route.append(cam.global_transform)
        if replay:
            var expected=take_data.route[i]
            drift=maxf(drift,cam.global_position.distance_to(expected.origin))
            angle=maxf(angle,rad_to_deg(cam.global_basis.get_rotation_quaternion().angle_to(expected.basis.get_rotation_quaternion())))
    recorder.set_process_input(false)
    for key in held:
        if held[key]:send({"key":key,"pressed":false})
    Input.flush_buffered_events()
    var capture=recorder.events
    var dropped=recorder.dropped
    recorder.queue_free()
    if job.over():return {"error":Job.CANCELLED}
    if failed:return {"error":"Scene switched or missing camera"}
    if not replay:records[a.name]={"frames":frames,"events":capture,"route":route}
    var last=route[-1].origin
    return {"events":capture,"frames":frames,"dropped":dropped,"elapsed_ms":(Time.get_ticks_usec()-initial)/1000.,"max_position_error":drift,"max_angle_deg":angle,"end":[last.x,last.y,last.z],"passed":not dropped and drift<=a.get("tolerance",.05) and angle<=.5}

func markers():
    if is_instance_valid(adapter) and adapter.has_method("mcp_markers"):return adapter.mcp_markers()
    return {}

func scrub(a):
    var pos=a.time
    if a.get("adapter",false):
        if not adapter or not adapter.has_method("mcp_scrub"):return {"error":"Missing mcp_scrub adapter"}
        return await adapter.mcp_scrub(pos,a.get("restore",true))
    var player=node(a.get("node_path","."))
    var key=a.get("clip","")
    if not player is AnimationPlayer or not key or not player.has_animation(key) or pos>player.get_animation(key).length:return {"error":"Expected clip and valid time"}
    var old=player.assigned_animation
    var was=player.is_playing()
    var time=player.current_animation_position if old else 0.
    var speed=player.get_playing_speed()
    if not old and a.get("restore",true):return {"error":"Assign initial clip first or pass restore=false"}
    var saved=animated(player,player.get_animation(key))
    player.play(key,0.)
    player.seek(pos,true,true)
    player.pause()
    await RenderingServer.frame_post_draw
    var report={"clip":key,"time":pos,"restored":false}
    if not is_instance_valid(player):return {"error":"Player removed"}
    var file="res://.godot/studio/pose-"+str(Time.get_ticks_usec())+".png"
    if Picture.grab(tree.root).save_png(file)==OK:report.image=file
    if a.get("restore",true):
        player.play(old,0.,speed/player.speed_scale if was and player.speed_scale!=0 else 1.)
        player.seek(time,true,true)
        if not was:player.pause()
        # The previous clip may not touch everything that this one has moved.
        for row in saved:
            if is_instance_valid(row[0]):row[0].set_indexed(row[1],row[2])
        report.restored=player.assigned_animation==old and saved.all(func(row):return is_instance_valid(row[0]) and same(row[0].get_indexed(row[1]),row[2]))
    return report

func same(x,y):
    return x.is_equal_approx(y) if x is Vector2 or x is Vector3 or x is Vector4 or x is Quaternion or x is Color else is_equal_approx(x,y) if x is float else x==y

# Object, property and value for everything the tracks of a clip change.
func animated(player,clip):
    var rows=[]
    var base=player.get_node_or_null(player.root_node)
    if not base:return rows
    for i in clip.get_track_count():
        var path=clip.track_get_path(i)
        var found=base.get_node_and_resource(path)
        var n=found[0]
        if not n:continue
        var key=str(path.get_concatenated_subnames())
        var kind=clip.track_get_type(i)
        var property:=""
        match kind:
            Animation.TYPE_VALUE,Animation.TYPE_BEZIER:
                if found[1]:n=found[1]
                property=str(found[2])
            Animation.TYPE_POSITION_3D,Animation.TYPE_ROTATION_3D,Animation.TYPE_SCALE_3D:
                property={Animation.TYPE_POSITION_3D:"position",Animation.TYPE_ROTATION_3D:"rotation",Animation.TYPE_SCALE_3D:"scale"}[kind]
                if n is Skeleton3D and key:
                    if n.find_bone(key)<0:continue
                    property="bones/%d/%s"%[n.find_bone(key),property]
                elif property=="rotation":property="quaternion"
            Animation.TYPE_BLEND_SHAPE:property="blend_shapes/"+key
        if property.is_empty():continue
        var at=NodePath(property) if property.begins_with(":") else NodePath(":"+property)
        rows.append([n,at,n.get_indexed(at)])
    return rows

func track(op,a):
    if a.get("adapter",false):
        if not adapter or not adapter.has_method("mcp_collision"):return {"error":"Missing mcp_collision adapter"}
        return adapter.mcp_collision()
    var n=node(a.get("node_path","."))
    if not n is Node3D:return {"error":"Node3D required"}
    var bone=-1
    if a.has("bone"):
        if not n is Skeleton3D:return {"error":"Expected skeleton"}
        bone=n.find_bone(a.bone)
        if bone<0:return {"error":"Bone not found"}
    var obstacles=[]
    for p in a.get("paths",[]):
        var m=node(p)
        if not m is VisualInstance3D:return {"error":"Missing visual obstacle"}
        obstacles.append(m)
    var frames=int(a.get("frames",30))
    var hits=[]
    var anchor=null
    var slip=0.
    var contacts=0
    var query=PhysicsShapeQueryParameters3D.new()
    query.shape=SphereShape3D.new()
    query.shape.radius=maxf(.001,a.get("radius",.03))
    var job=Job.new()
    for i in frames:
        if job.over(i,frames):return {"error":Job.CANCELLED}
        await tree.physics_frame
        if not is_instance_valid(n):return {"error":"Tracked node removed"}
        var p=n.global_position if bone<0 else n.global_transform*n.get_bone_global_pose(bone).origin
        if op=="foot_sliding_check":
            if absf(p.y-a.floor_y)<=a.get("tolerance",.04):
                var xz=Vector2(p.x,p.z)
                if anchor==null:anchor=xz
                contacts+=1
                slip=maxf(slip,xz.distance_to(anchor))
            else:anchor=null
        elif obstacles:
            for m in obstacles:
                if not is_instance_valid(m):return {"error":"Obstacle removed"}
                if (m.global_transform*m.get_aabb()).grow(query.shape.radius).has_point(p) and hits.size()<128:hits.append({"frame":i,"obstacle":str(root.get_path_to(m))})
        else:
            query.transform=Transform3D(Basis.IDENTITY,p)
            for hit in tree.root.world_3d.direct_space_state.intersect_shape(query,8):
                if hits.size()<128:hits.append({"frame":i,"obstacle":str(hit.collider.get_path())})
    if op=="foot_sliding_check":return {"contacts":contacts,"max_drift_m":slip if contacts else null}
    return {"hits":hits,"limit":128,"method":"bounds" if obstacles else "physics"}

func audio_player(n):return n is AudioStreamPlayer or n is AudioStreamPlayer3D or n is AudioStreamPlayer2D

func sound(a):
    var stream
    if a.has("stream"):
        if not ResourceLoader.exists(a.stream):return {"error":"Missing audio"}
        stream=load(a.stream)
    else:
        var n=node(a.get("node_path","."))
        if audio_player(n):stream=n.stream
    if not stream is AudioStream or stream.get_length()<=0:return {"error":"Expected finite audio stream"}
    var play=stream.instantiate_playback()
    var rate=AudioServer.get_mix_rate()
    var total=mini(roundi(stream.get_length()*rate),int(a.get("seconds",20)*rate))
    play.start()
    var count=0
    var peak=0.
    var clipped=0
    var sum=0.
    var last=-1
    var first=-1
    while count<total:
        var chunk=play.mix_audio(1.,mini(4096,total-count))
        if not chunk.size():break
        for s in chunk:
            var h=maxf(absf(s.x),absf(s.y))
            peak=maxf(peak,h)
            sum+=s.length_squared()*.5
            if h>=.999:clipped+=1
            if h>.01:
                if first<0:first=count
                last=count
            count+=1
    play.stop()
    if not count:return {"error":"Decoder returned no samples"}
    # Stream resampling can return a block a few samples shorter than metadata.
    var complete=total==roundi(stream.get_length()*rate) and count>=total-32
    var tail=(count-1-last)/rate
    return {"length_s":stream.get_length(),"duration_s":count/rate,"peak_db":linear_to_db(maxf(peak,.0000001)),"rms_db":linear_to_db(maxf(sqrt(sum/count),.0000001)),"clipped_frames":clipped,"leading_s":first/rate if first>=0 else null,"trailing_s":tail if complete else null,"cut_risk":tail<.015 if complete else null,"complete":complete}

func timeline(a):
    var players=[]
    if a.has("paths"):
        for p in a.paths:
            var n=node(p)
            if not audio_player(n):return {"error":"Missing audio player "+p}
            players.append(n)
    else:
        for n in root.find_children("*","",true,false):
            if audio_player(n):players.append(n)
    var rows=[]
    var prev={}
    var start=Time.get_ticks_usec()
    var job=Job.new()
    for frame in int(a.get("frames",90)):
        if job.over(frame,int(a.get("frames",90))):return {"error":Job.CANCELLED}
        await RenderingServer.frame_post_draw
        if not is_instance_valid(root):return {"error":"Scene switched"}
        for n in players:
            if not is_instance_valid(n):continue
            var file=n.stream.resource_path if n.stream else ""
            var position=n.get_playback_position() if n.playing else 0.
            var old=prev.get(n)
            var kind=""
            if n.playing:
                if not old or not old.playing:kind="start" if frame else "already_playing"
                elif file!=old.file or position<old.position-.05:kind="switch_or_loop"
            elif old and old.playing:kind="stop"
            if kind and rows.size()<256:
                rows.append({"frame":frame,"seconds":(Time.get_ticks_usec()-start)*.000001,"player":str(root.get_path_to(n)),"event":kind,"stream":file,"position":position,"previous":old,"markers":markers()})
            prev[n]={"playing":n.playing,"file":file,"position":position,"length":n.stream.get_length() if n.stream else 0.}
    return {"events":rows,"players":players.size(),"limit":256,"markers":markers()}

