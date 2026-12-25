@tool
extends RefCounted
## Progress and cancellation of one command. The game and the editor are separate
## processes, each has its own list. Create a job before the first await of a
## command: later another command may have become the current one.

const INTERVAL_MSEC := 400
const CANCELLED := "Cancelled"

static var current := ""
static var send := Callable()
static var stopped := {}
static var shown := 0
## In the editor: the command that waits for a Godot it has started.
static var child: RefCounted

var id := current

## Returns true if the client no longer waits. The command then restores what it
## changed and answers with CANCELLED.
func over(done := -1, total := 0, what := "frame") -> bool:
	var now := Time.get_ticks_msec()
	if done > 0 and send.is_valid() and now - shown >= INTERVAL_MSEC:
		shown = now
		send.call({"type": "progress", "id": id, "done": done, "total": total, "what": what})
	return stopped.has(id)

## A key that is still held would stay down after a cancelled input sequence.
static func release(runtime: Node, items: Array) -> void:
	for item: Dictionary in items:
		if item.event.get("pressed", true) == false:
			runtime._send_input(item)
	# Input waits for the next frame, but the answer must not.
	Input.flush_buffered_events()

## Commands that wait in the lists of the bridge runtime.
static func cancel_waiting(runtime: Node, rid: String) -> void:
	for list: Array in [runtime._monitor_jobs, runtime._replay_jobs, runtime._step_jobs, runtime._condition_jobs, runtime._batch_jobs]:
		for i in range(list.size() - 1, -1, -1):
			var job: Dictionary = list[i]
			if job.rid != rid:
				continue
			list.remove_at(i)
			for item: Dictionary in job.get("events", []):
				if item.frame >= job.frame and "pressed" in item.evt and not item.evt.pressed:
					runtime._dispatch_synthetic_input(item.evt)
			Input.flush_buffered_events()
			runtime._send_async_result(rid, false, {"error": CANCELLED})
	if runtime._awaits.has(rid):
		runtime._awaits.erase(rid)
		runtime._send_async_result(rid, false, {"error": CANCELLED})
