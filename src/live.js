// Deliberately import only the transport and schemas. No HTTP proxy, port
// takeover, global configuration change or competing stdio server.
import { createCatalog,watchFields,batches } from './catalog.js';
import { setting,engineVersion,otherVersion,tooOld } from './version.js';
import { editorServices } from './services.js';
import { installWorkbench } from './addon.js';
import { shipped } from './shipped.js';
import { Call, calls, cancelled, patiently } from './progress.js';
import { GodotBridge, RUNTIME_ONLY_TOOLS } from 'godot-mcp-bridge/dist/godot-bridge.js';
import { allTools } from 'godot-mcp-bridge/dist/tools/index.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { join, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { studioTools, studioCall } from './studio.js';
import { shaderTools, shaderCall } from './shader_lab.js';
import { editorFX, runtimeFX, editorPanel } from './lighting.js';

const here = dirname(fileURLToPath(import.meta.url));
// npm may place the bridge next to this package instead of inside it.
const bundledAddon = fileURLToPath(new URL('../bundled-addon/godot_mcp',import.meta.resolve('godot-mcp-bridge/dist/godot-bridge.js')));
const exposed = new Set([
  ...editorFX,
  'scene_tree_dump','read_scene','set_node_properties','add_node','save_scene','undo_last',
  'run_scene','stop_scene','get_errors','serialize_runtime_tree','query_runtime_node',
  'set_runtime_property','send_input','replay_input_sequence','step_frames',
  'take_screenshot','compare_screenshots'
]);
const custom = (name,description,properties={},required=[]) => ({
  name:'live_'+name, description, inputSchema:{type:'object',properties,required,additionalProperties:false}
});
const vector = {type:'array',items:{type:'number'},minItems:3,maxItems:3};
const str = {type:'string'};
export const liveTools = [
  ...studioTools,
  ...shaderTools,
  editorPanel,
  ...runtimeFX,
  custom('open','Connect to a trusted Godot 4 project. Joins its editor if it is already open with the addon, otherwise starts one. Set install=true once to add the addon: a closed project gets it with a backup of project.godot, for an open editor pass attach=true as well and enable the plugin there. Never replaces a foreign addon.',{
    projectPath:{type:'string',description:'Absolute project directory'},scene:str,install:{type:'boolean'},
    attach:{type:'boolean',description:'Default: join the editor of this project if it is open with the addon, else start one. true only joins, false always starts.'},
    allow_upgrade:{type:'boolean',description:'Permit an editor of another Godot version than the project was saved with. It rewrites project.godot at once and may convert scenes and resources, so ask the developer first. project.godot is backed up.'}
  },['projectPath']),
  custom('status','Check this server’s editor and runtime connections, project path and editor process exit status. With projectPath also check Godot, the addon, an open editor and .NET for that project, with a fix for each problem.',{projectPath:str}),
  custom('scenario_run','On a running game: capture a baseline, replay frame-indexed live_send_input events, wait, capture and compare, then assert optional node properties and pixel thresholds. Returns a failed MCP result if an assertion fails.',{
    watch:{type:'object',properties:watchFields,required:['node_path','frames'],additionalProperties:false},
    ui:{type:'array',maxItems:32,items:{type:'object',properties:{click:str,text:str,frames:{type:'integer',minimum:1,maximum:600}},additionalProperties:false}},
    sequence:{type:'array',minItems:0,maxItems:512,items:{type:'object',properties:{at_frame:{type:'integer',minimum:0},event:{type:'object'}},required:['at_frame','event']}},
    settle_frames:{type:'integer',minimum:2,maximum:600},
    checks:{type:'array',maxItems:32,items:{type:'object',properties:{node_path:str,property:str,equals:{}},required:['node_path','property','equals']}},
    min_changed_pixels:{type:'integer',minimum:0},max_changed_pixels:{type:'integer',minimum:0},
    tolerance:{type:'integer',minimum:0,maximum:255}
  }),
  custom('set_game_camera','Move the running game Camera3D by absolute world position, look_at and/or fov in degrees. Defaults to active camera. Returns its resulting pose.',{
    node_path:str,position:vector,look_at:vector,fov:{type:'number',minimum:1,maximum:179},make_current:{type:'boolean'}
  }),
  custom('performance_measure','Start here when the RUNNING game is slow. Samples FPS, frame times, draw calls, rendering primitives and the source triangles of visible meshes, 60 frames by default. To tell the graphics card from the processor use live_gpu_profile, for slow scripts live_script_profile.',{frames:{type:'integer',minimum:2,maximum:600}}),
  custom('intersection_scan','Check a running 3D subtree for actual physics overlaps and triangle surface intersections. Read truncation and skipped lists. Paths relative to current scene.',{node_path:str,max_edge_tests:{type:'integer',minimum:1,maximum:500000}}),
  ...allTools.filter(t=>exposed.has(t.name)).map(t=>({...structuredClone(t),name:'live_'+t.name,description:'After live_open. '+t.description}))
];
export const catalog=createCatalog(liveTools);
const fxNames=runtimeFX.map(t=>t.name.slice(5));
for(const name of ['set_game_camera','camera_shots','performance_measure','intersection_scan','shader_lab','studio','watch','ui_check',...fxNames]) RUNTIME_ONLY_TOOLS.add(name);

const addonPath = 'res://addons/godot_mcp/';
const plugin = addonPath+'plugin.cfg';
const autoload = '*'+addonPath+'runtime/mcp_runtime.gd';
const marker = 'live-probe-1.3.0-v17';
// On Windows a scanner may hold freshly copied files for a moment.
export function move(from,to){
  for(let left=40;;left--){
    try{return fs.renameSync(from,to);}
    catch(e){
      if(!left||!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100);
    }
  }
}
// Copy the addon next to its final place, then switch it in with one rename.
function place(addons,id){
  const staging=join(addons,'.live-'+id);
  try{
    prepare(staging);
    move(staging,join(addons,'godot_mcp'));
  }catch(e){
    fs.rmSync(staging,{recursive:true,force:true,maxRetries:5,retryDelay:100});
    throw e;
  }
}
function patch(file,from,to) {
  const src = fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
  if (src.split(from).length!==2) throw Error('Incompatible upstream addon: '+file);
  fs.writeFileSync(file,src.replace(from,()=>to));
}

// Only the managed editor and its debug game inherit both random keys.
// A process occupying the old local port after shutdown cannot issue commands.
function prepare(dir) {
  fs.cpSync(bundledAddon,dir,{recursive:true});
  fs.copyFileSync(join(here,'scripts/live_probe.gd'),join(dir,'runtime/live_probe.gd'));
  fs.copyFileSync(join(here,'scripts/lighting.gd'),join(dir,'runtime/lighting.gd'));
  fs.copyFileSync(join(here,'scripts/flicker.gd'),join(dir,'runtime/flicker.gd'));
  fs.copyFileSync(join(here,'BRIDGE-LICENSE.txt'),join(dir,'LICENSE.txt'));
  fs.copyFileSync(join(here,'scripts/shader_lab.gd'),join(dir,'runtime/shader_lab.gd'));
  for(const file of ['studio.gd','studio_play.gd'])fs.copyFileSync(join(here,'scripts',file),join(dir,'runtime',file));
  const runtime = join(dir,'runtime/mcp_runtime.gd');
  // WireText builds a cleaned string character by character. Large base64
  // images already have a safe alphabet and would block the main thread.
  patch(runtime,'_socket.send_text(JSON.stringify(WireText.clean_tree(msg)))',[
    'var payload = msg.get("result")',
    '\t\tif payload is Dictionary and payload.has("base64_png") and payload.base64_png is String:',
    '\t\t\tvar png: String = payload.base64_png',
    '\t\t\tvar valid := RegEx.create_from_string("^[A-Za-z0-9+/=]+$")',
    '\t\t\tif valid.search(png) != null:',
    '\t\t\t\tvar copy := msg.duplicate()',
    '\t\t\t\tcopy.result = payload.duplicate()',
    '\t\t\t\tcopy.result.erase("base64_png")',
    '\t\t\t\tvar clean: Dictionary = WireText.clean_tree(copy)',
    '\t\t\t\tclean.result.base64_png = png',
    '\t\t\t\t_socket.send_text(JSON.stringify(clean))',
    '\t\t\t\treturn',
    '\t\t_socket.send_text(JSON.stringify(WireText.clean_tree(msg)))'].join('\n'));
  patch(join(dir,'plugin.gd'),'var result: Dictionary = await _tool_executor.execute_tool(tool_name, args)',[
    'var result: Dictionary',
    '\tif tool_name == "fx_edit":',
    '\t\tvar fx = preload("res://addons/godot_mcp/runtime/lighting.gd").new()',
    '\t\tresult = fx.editor(self,args)',
    '\telse:',
    '\t\tresult = await _tool_executor.execute_tool(tool_name, args)'].join('\n'));
  patch(runtime,'var img: Image = viewport.get_texture().get_image()','var img: Image = preload("res://addons/godot_mcp/runtime/picture.gd").grab(viewport)');
  // Avoid losing a response when a 4K PNG exceeds the WebSocket send buffer.
  patch(runtime,'if return_base64:\n\t\tout["base64_png"]',
    'if return_base64 and FileAccess.open(abs_path, FileAccess.READ).get_length() > 4000000:\n\t\tout["inline_omitted"] = "Large PNG saved to disk"\n\telif return_base64:\n\t\tout["base64_png"]');
  patch(join(dir,'tools/analysis_tools.gd'),'if return_base64:\n\t\t\t\tout[&"diff_base64_png"]',
    'if return_base64 and FileAccess.open(abs_path, FileAccess.READ).get_length() > 2000000:\n\t\t\t\tout[&"inline_omitted"] = "Large diff saved to disk"\n\t\t\telif return_base64:\n\t\t\t\tout[&"diff_base64_png"]');
  // The upstream named key sets only physical_keycode. Games frequently
  // inspect keycode instead, so populate both unless explicitly specified.
  patch(runtime,'k.physical_keycode = OS.find_keycode_from_string(keystr)',
    'k.physical_keycode = OS.find_keycode_from_string(keystr)\n\t\t\t\tif not desc.has("keycode"):\n\t\t\t\t\tk.keycode = k.physical_keycode');
  const guard = 'OS.get_environment("GODOT_LIVE_PROOF").is_empty()';
  fs.copyFileSync(join(here,'scripts/attach.gd'),join(dir,'attach.gd'));
  patch(join(dir,'plugin.gd'),'func _enter_tree() -> void:',[
    'var _attach: Node',
    'func _enter_tree() -> void:',
    '\t_attach = preload("res://addons/godot_mcp/attach.gd").new()',
    '\t_attach.session_found.connect(_join_session)',
    '\tadd_child(_attach)',
    '\tif '+guard+':',
    '\t\treturn',
    '\t_start_mcp()',
    '',
    'func _join_session() -> void:',
    '\tif _mcp_client:',
    '\t\t_mcp_client.disconnect_from_server()',
    '\t\t_mcp_client.connect_to_server()',
    '\telse:',
    '\t\t_start_mcp()',
    '',
    'func _start_mcp() -> void:'].join('\n'));
  patch(join(dir,'plugin.gd'),'func _on_disconnected() -> void:',[
    'func _on_disconnected() -> void:',
    '\tif _attach.joined:',
    '\t\t_mcp_client.disconnect_from_server()',
    '\t\t_attach.leave()'].join('\n'));
  patch(runtime,'if OS.get_cmdline_user_args().has("--no-mcp"):', 'if not OS.has_feature("editor") or '+guard+' or OS.get_cmdline_user_args().has("--no-mcp"):');
  patch(runtime,'\t\tset_process(false)\n\t\tset_physics_process(false)','\t\tprocess_mode = Node.PROCESS_MODE_DISABLED');
  for(const [file,decl] of [[runtime,'var args = msg.get("args", {})'],[join(dir,'mcp_client.gd'),'var args: Dictionary = message.get(&"args", {})']]) {
    const verify = '\n\t\t\tif not args is Dictionary or args.get("__proof", "") != OS.get_environment("GODOT_LIVE_PROOF"):\n\t\t\t\treturn\n\t\t\targs.erase("__proof")';
    patch(file,decl,decl+verify);
  }
  patch(runtime,'\t\t\t_parse_stringified_args(args)',[
    '\t\t\tif tool_name == "studio":',
    '\t\t\t\tvar studio = preload("res://addons/godot_mcp/runtime/studio.gd").new()',
    '\t\t\t\tvar row: Dictionary = await studio.execute(get_tree(), args.op, args.options)',
    '\t\t\t\t_send_async_result(rid, not row.has("error"), row)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name == "shader_lab":',
    '\t\t\t\tvar lab = preload("res://addons/godot_mcp/runtime/shader_lab.gd").new()',
    '\t\t\t\tvar sample: Dictionary = await lab.lab(get_tree(), args)',
    '\t\t\t\t_send_async_result(rid, not sample.has("error"), sample)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name in '+JSON.stringify(fxNames)+':',
    '\t\t\t\tvar fx = preload("res://addons/godot_mcp/runtime/lighting.gd").new()',
    '\t\t\t\tvar measured: Dictionary = await fx.run(get_tree(), tool_name, args)',
    '\t\t\t\t_send_async_result(rid, not measured.has("error"), measured)',
    '\t\t\t\treturn',
    '\t\t\tif tool_name in ["performance_measure", "set_game_camera", "intersection_scan"]:',
    '\t\t\t\tvar probe = preload("res://addons/godot_mcp/runtime/live_probe.gd").new()',
    '\t\t\t\tvar report: Dictionary = await probe.run(get_tree(), tool_name, args)',
    '\t\t\t\t_send_async_result(rid, not report.has("error"), report)',
    '\t\t\t\treturn',
    '\t\t\t_parse_stringified_args(args)'].join('\n'));
  installWorkbench(dir,patch);
  fs.writeFileSync(join(dir,'.live-version'),marker);
}

// Keep comments, line endings and all unrelated project settings intact.
function enable(text,section,key,transform) {
  const nl = text.includes('\r\n')?'\r\n':'\n';
  const lines = text.split(/\r?\n/);
  let start = lines.findIndex(l=>l.trim()==='['+section+']');
  if(start<0) { lines.push('['+section+']',''); start=lines.length-2; }
  for(let i=start+1;i<lines.length&&!lines[i].trim().startsWith('[');i++){
    if(new RegExp('^\\s*'+key+'\\s*=').test(lines[i])){
      lines[i]=key+'='+transform(lines[i].slice(lines[i].indexOf('=')+1).trim());
      return lines.join(nl);
    }
  }
  lines.splice(start+1,0,key+'='+transform(''));
  return lines.join(nl);
}

// The reverse of enable(): drop one setting, and its section if nothing is left.
function drop(text,section,key,transform) {
  const nl=text.includes('\r\n')?'\r\n':'\n',lines=text.split(/\r?\n/);
  const start=lines.findIndex(l=>l.trim()==='['+section+']');
  if(start<0)return text;
  let end=lines.findIndex((l,i)=>i>start&&l.trim().startsWith('['));
  if(end<0)end=lines.length;
  const at=lines.findIndex((l,i)=>i>start&&i<end&&new RegExp('^\\s*'+key+'\\s*=').test(l));
  if(at<0)return text;
  const old=lines[at].slice(lines[at].indexOf('=')+1).trim(),value=transform(old);
  if(value===old)return text;
  if(value)lines[at]=key+'='+value;
  else if(lines.slice(start+1,end).every((l,i)=>i+start+1===at||!l.trim()))lines.splice(start,end-start);
  else lines.splice(at,1);
  return lines.join(nl);
}
// An autoload of the same name that points elsewhere is not ours. Godot may write
// the path as uid://.
function ownAutoloads(dir) {
  const id=[dir,bundledAddon].map(d=>join(d,'runtime/mcp_runtime.gd.uid')).find(f=>fs.existsSync(f));
  return [autoload,...(id?['*'+fs.readFileSync(id,'utf8').trim()]:[])].flatMap(v=>[v,v.slice(1)]).map(v=>JSON.stringify(v));
}
function disable(text,dir) {
  const ours=ownAutoloads(dir);
  text=drop(text,'autoload','MCPRuntime',v=>ours.includes(v)?'':v);
  return drop(text,'editor_plugins','enabled',v=>{
    if(!v.includes(JSON.stringify(plugin))||!/^PackedStringArray\(.*\)$/.test(v))return v;
    const rest=v.match(/"(?:[^"\\]|\\.)*"/g).filter(p=>p!==JSON.stringify(plugin));
    return rest.length?'PackedStringArray('+rest.join(', ')+')':'';
  });
}

// Git may check the addon out with CRLF, that is not an edit.
export function unchanged(file,known){
  const raw=fs.readFileSync(file),sum=data=>createHash('sha256').update(data).digest('hex');
  return [known].flat().some(hash=>hash===sum(raw)||hash===sum(raw.toString('utf8').replaceAll('\r\n','\n')));
}
// Replaces only files that an earlier version has shipped, see shipped.js. All
// other files in the folder stay.
function migrate(dir,backup) {
  const staged=backup+'.new',original=backup+'.original';
  prepare(staged);
  const list=[];
  for(const entry of fs.readdirSync(staged,{recursive:true})){
    const rel=entry.replaceAll('\\','/'),file=join(dir,rel);
    const old=fs.lstatSync(file,{throwIfNoEntry:false});
    if(old?.isSymbolicLink())throw Error('Refusing symlink '+file);
    if(fs.statSync(join(staged,rel)).isDirectory()||rel==='.live-version')continue;
    if(old&&unchanged(file,createHash('sha256').update(fs.readFileSync(join(staged,rel))).digest('hex')))continue;
    if(old&&!unchanged(file,shipped[rel]??[]))throw Error('Locally modified file, upgrade cancelled: '+rel);
    list.push([rel,!!old]);
  }
  // The version comes last: an interrupted upgrade starts again.
  list.push(['.live-version',true]);
  const done=[];
  try {
    for(const [rel,old] of list){
      const current=join(dir,rel),prev=join(original,rel);
      fs.mkdirSync(dirname(prev),{recursive:true});
      fs.mkdirSync(dirname(current),{recursive:true});
      if(old) move(current,prev);
      done.push(rel);
      move(join(staged,rel),current);
    }
  } catch(e) {
    for(const rel of done.reverse()){
      const current=join(dir,rel),prev=join(original,rel);
      if(fs.existsSync(current))move(current,join(staged,rel));
      if(fs.existsSync(prev))move(prev,current);
    }
    throw e;
  }
}

const older=Array.from({length:16},(_,i)=>i+1).map(v=>'live-probe-1.3.0-v'+v);
export function addonState(root){
  const dir=join(root,'addons/godot_mcp'),file=join(dir,'.live-version');
  const version=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
  const state=!fs.existsSync(dir)?'missing':version===marker?'current':older.includes(version)?'outdated':'foreign';
  const config=fs.readFileSync(join(root,'project.godot'),'utf8');
  return {state,version,enabled:/^enabled\s*=.*addons\/godot_mcp\/plugin\.cfg/m.test(config),traces:disable(config,dir)!==config};
}
// The addon notes the process of every editor it runs in.
export function openEditor(root){
  try{
    const {pid}=JSON.parse(fs.readFileSync(join(root,'.godot/mcp-editor.json'),'utf8'));
    process.kill(pid,0);
    return pid;
  }catch(e){return e.code==='EPERM'?-1:null;}
}
export function ensureAddon(root,install) {
  const config=join(root,'project.godot'), addons=join(root,'addons'), dir=join(addons,'godot_mcp');
  for(const p of [config,addons,dir,join(root,'.godot'),join(root,'.godot','live-editor.log')]) if(fs.lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Refusing symlink '+p);
  const old=fs.readFileSync(config,'utf8');
  if(!/^config_version\s*=\s*5\s*$/m.test(old)) throw Error('Expected Godot 4 project.godot (config_version=5)');
  const exists=fs.existsSync(dir);
  const version=fs.existsSync(join(dir,'.live-version'))?fs.readFileSync(join(dir,'.live-version'),'utf8'):'';
  const upgrade=older.includes(version);
  if(exists && !upgrade && version!==marker)
    throw Error('Existing addons/godot_mcp differs. No files replaced.');
  let next=enable(old,'autoload','MCPRuntime',v=>{
    if(v && !ownAutoloads(dir).includes(v)) throw Error('MCPRuntime autoload conflict: project.godot points it at '+v);
    return v && exists?v:JSON.stringify(autoload);
  });
  next=enable(next,'editor_plugins','enabled',v=>{
    if(!v) v='PackedStringArray()';
    if(!/^PackedStringArray\(.*\)$/.test(v)) throw Error('Unsupported editor_plugins format');
    return v.includes(JSON.stringify(plugin))?v:v.slice(0,-1)+(v.endsWith('()')?'':', ')+JSON.stringify(plugin)+')';
  });
  if(exists && !upgrade && old===next) return;
  if(!install) throw Error('Managed addon not enabled. Use live_open with install=true on a closed project.');
  const id=randomUUID(), backup=join(root,'.godot','live-backup-'+id+'.txt'), tmp=config+'.'+id+'.tmp';
  fs.mkdirSync(dirname(backup),{recursive:true});
  fs.writeFileSync(backup,old,{flag:'wx'});
  if(upgrade) migrate(dir,backup);
  if(!exists) {
    fs.mkdirSync(addons,{recursive:true});
    place(addons,id);
  }
  if(fs.readFileSync(config,'utf8')!==old) throw Error('project.godot changed during installation; refusing overwrite');
  fs.writeFileSync(tmp,next,{flag:'wx'});
  move(tmp,config);
  return backup;
}

// Leaves the project as it was before the installation. The folder is moved,
// not deleted, because it may hold edits of the user.
export function removeAddon(root) {
  const config=join(root,'project.godot'),addons=join(root,'addons'),dir=join(addons,'godot_mcp');
  if(openEditor(root))throw Error('Close the editor of this project first');
  for(const p of [config,addons,dir,join(root,'.godot')])if(fs.lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Refusing symlink '+p);
  const {state}=addonState(root);
  if(state==='foreign')throw Error('addons/godot_mcp belongs to another server. Nothing was changed.');
  const old=fs.readFileSync(config,'utf8'),next=disable(old,dir);
  if(/^enabled\s*=.*addons\/godot_mcp\/plugin\.cfg/m.test(next))throw Error('Unsupported editor_plugins format');
  if(state==='missing'&&next===old)return;
  const id=randomUUID(),backup=join(root,'.godot','live-backup-'+id+'.txt'),tmp=config+'.'+id+'.tmp';
  const moved=state==='missing'?undefined:join(root,'.godot','live-removed-'+id);
  fs.mkdirSync(dirname(backup),{recursive:true});
  fs.writeFileSync(backup,old,{flag:'wx'});
  if(moved)move(dir,moved);
  try{
    fs.writeFileSync(tmp,next,{flag:'wx'});
    move(tmp,config);
  }catch(e){
    fs.rmSync(tmp,{force:true});
    if(moved)move(moved,dir);
    throw e;
  }
  // Fails on purpose if other addons are left.
  if(moved)try{fs.rmdirSync(addons);}catch{}
  return {backup,moved};
}

// A process that a signal ended has no exit code.
export const alive=child=>!!child&&child.exitCode===null&&child.signalCode===null;
let services,bridge,proof,editor,attached,opening=false,studioRoot;
process.stdin.once('end',()=>{services?.close();bridge?.stop();});
// The bridge puts the project path into the reason when it refuses another
// project, such as the copy made for an export. ws throws above 123 bytes,
// and that would end the server.
async function startBridge(){
  await bridge.start();
  bridge.wss.on('connection',ws=>{
    const close=ws.close.bind(ws);
    ws.close=(code,reason)=>close(code,reason&&Buffer.from(reason).subarray(0,120).toString());
  });
}
const current=()=>bridge;
// Ties each request to the call it belongs to.
function follow(bridge){
  const waiting=bridge.pendingRequests,add=waiting.set.bind(waiting),handle=bridge.handleMessage.bind(bridge);
  waiting.set=(id,row)=>{
    row.call=calls.getStore();
    if(enduring.has(row.toolName))endure(bridge,id,row);
    // Cancelled while the snippet was still being checked.
    if(row.call?.signal?.aborted)setImmediate(()=>withdraw(row.call));
    return add(id,row);
  };
  bridge.handleMessage=(message,role)=>{
    if(message.type!=='progress')return handle(message,role);
    const {done,total,what}=message;
    if(Number.isFinite(done)&&typeof what==='string')waiting.get(message.id)?.call?.report(done,total,what);
  };
}
// Their length depends on the frame rate, so a slow game needs more than the
// fixed limit of Bridge. They go on while the game answers.
const enduring=new Set(['studio','shader_lab','fx_compare','gpu_profile','flicker_measure','performance_measure','light_meter','replay_input_sequence','monitor_properties']);
function endure(bridge,id,row,look=15000,limit=660000){
  const end=Date.now()+limit,reject=row.reject;
  let silent=0;
  const give=why=>{
    row.reject=()=>reject(Error(why));
    bridge.sendTo(bridge.runtime?.ws,{type:'tool_cancel',id});
    // The game restores what the command changed before it answers.
    row.timeout=setTimeout(()=>{if(bridge.pendingRequests.delete(id))row.reject();},5000);
  };
  const check=async()=>{
    // Not as a part of the call: it may be cancelled already.
    silent=await calls.run(undefined,()=>answers(bridge))?0:silent+1;
    if(!bridge.pendingRequests.has(id))return;
    if(silent>1)give('The game does not answer. It may have stopped at an error or a breakpoint: see live_get_errors and live_debug_status.');
    else if(Date.now()>=end)give('The command took more than '+limit/60000+' minutes and was stopped. Use fewer frames.');
    else row.timeout=setTimeout(check,silent?1000:look);
  };
  clearTimeout(row.timeout);
  row.timeout=setTimeout(check,look);
}
// The addon restores what the command changed and then answers, so the queue
// goes on only when the game is ready for the next command.
function withdraw(call){
  for(const [id,row] of bridge?.pendingRequests??[])
    if(row.call===call)bridge.sendTo(bridge[row.target]?.ws,{type:'tool_cancel',id});
}
async function open(args,exe) {
  if(opening) throw Error('live_open is still running.');
  if(!exe || !isAbsolute(args.projectPath)) throw Error('Need a Godot executable and absolute projectPath.');
  const root=fs.realpathSync(args.projectPath);
  const busy=alive(editor)||bridge?.isConnected();
  if(busy && root!==studioRoot) throw Error('The editor of another project is open: '+studioRoot+'. Close it with live_close_editor before switching projects.');
  if(bridge?.isConnected()) throw Error('This project is already open. Go on with the other commands, or call live_close_editor first.');
  const scene=args.scene;
  if(scene && (!/^res:\/\/[^:\\]+\.tscn$/i.test(scene) || scene.split('/').includes('..') || !fs.existsSync(join(root,scene.slice(6))))) throw Error('Expected existing res:// scene');
  // Our own editor may have lost this connection, for example to another client.
  const pid=args.attach===false&&!busy?null:openEditor(root);
  if(busy&&!pid) throw Error('The editor of this project is running, but not connected. It may still be starting or closing: check live_status and try again.');
  if(args.attach&&!pid){
    if(!args.install||addonState(root).state!=='missing')throw Error('No open editor with an enabled Godot MCP addon. Open the project and enable it in Project Settings > Plugins, or omit attach to start an editor.');
    // The open editor owns project.godot, so only new files are added here.
    const addons=join(root,'addons');
    if(fs.lstatSync(addons,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Refusing symlink '+addons);
    place(addons,randomUUID());
    return {connected:false,installed:true,next:'Switch to the open editor so that it scans the new files. Then enable Godot MCP in Project Settings > Plugins and call live_open again.'};
  }
  if(pid&&addonState(root).state!=='current')throw Error('The open editor runs an older addon. Save and close it, then call live_open with install=true.');
  const engine=pid?null:engineVersion(exe);
  if(tooOld(engine)) throw Error('The addon needs Godot 4.5 or newer, GODOT_PATH is '+engine+'. Nothing was changed.');
  const other=pid?null:otherVersion(fs.readFileSync(join(root,'project.godot'),'utf8'),engine);
  if(other&&!args.allow_upgrade)throw Error('This project was saved with Godot '+other.project+', but the server uses Godot '+other.engine+'. The editor would rewrite project.godot and may convert scenes and resources. Nothing was changed. Set GODOT_PATH to Godot '+other.project+', or pass allow_upgrade=true if the developer agrees.');
  let backup=pid?undefined:ensureAddon(root,args.install===true);
  if(other&&!backup){
    backup=join(root,'.godot','live-backup-'+randomUUID()+'.txt');
    fs.mkdirSync(dirname(backup),{recursive:true});
    fs.copyFileSync(join(root,'project.godot'),backup,fs.constants.COPYFILE_EXCL);
  }
  studioRoot=root;
  bridge?.stop();
  const secret=randomBytes(32).toString('hex');
  proof=randomBytes(32).toString('hex');
  services?.close();
  bridge=new GodotBridge(0,30000,root,secret);
  // Nested Bridge validation (game_eval/monitor_properties) must authenticate too.
  const send=bridge.invokeTool.bind(bridge);
  const sessionProof=proof;
  bridge.invokeTool=(key,args)=>calls.getStore()?.signal?.aborted?Promise.reject(cancelled()):send(key,{...args,__proof:sessionProof});
  follow(bridge);
  opening=true;
  try {
    if(pid)return await joinEditor(root,pid,secret,scene,exe);
    services=await editorServices(undefined,exe);
    await startBridge();
    const env={...process.env,...services.env,GODOT_MCP_PORT:String(bridge.getStatus().port),GODOT_MCP_SECRET:secret,GODOT_LIVE_PROOF:proof,GODOT_LIVE_MANAGED:'1'};
    const log=join(root,'.godot','live-editor.log');
    fs.mkdirSync(dirname(log),{recursive:true});
    const fd=fs.openSync(log,'a');
    let failure;
    attached=undefined;
    try {
      // Without detached Windows ends the editor together with this server, unsaved work included.
      editor=spawn(exe,['--editor','--path',root,...(setting('VERBOSE')==='1'?['--verbose']:[]),...services.argv,...(scene?[scene]:[])],{stdio:['ignore',fd,fd],windowsHide:true,detached:true,env});
      editor.once('error',e=>{failure=e;});
      editor.unref();
    } finally { fs.closeSync(fd); }
    for(let i=0;i<220;i++){
      if(failure) throw failure;
      if(bridge.isConnected()) return {...bridge.getStatus(),backup,...(other?{upgraded_from:other.project}:{}),log};
      await sleep(100);
    }
    throw Error('Editor connection timeout; check live_status and '+log);
  } finally { opening=false; }
}

// Hands a one-time session to an editor that is already open.
async function joinEditor(root,pid,secret,scene,exe){
  await startBridge();
  const file=join(root,'.godot/mcp-session.json'),tmp=file+'.'+randomUUID();
  fs.writeFileSync(tmp,JSON.stringify({pid,time:Date.now()/1000,port:bridge.getStatus().port,secret,proof}),{flag:'wx',mode:0o600});
  move(tmp,file);
  try{
    for(let i=0;i<100&&!bridge.isConnected();i++)await sleep(100);
  }finally{fs.rmSync(file,{force:true});}
  if(!bridge.isConnected()){
    bridge.stop();
    throw Error('The open editor (process '+pid+') did not answer. If it shows a dialog, close it. If it no longer runs, call live_open with attach=false.');
  }
  try{services=await editorServices(await bridge.invokeTool('workbench._editor_ports',{}),exe);}
  catch(e){
    // Half open, neither the commands nor another live_open would work.
    bridge.stop();
    throw e;
  }
  editor=undefined;
  attached=pid;
  if(scene)await bridge.invokeTool('open_in_godot',{path:scene});
  // A running game keeps the connection it was started with.
  const game=await bridge.invokeTool('get_runtime_status',{}).catch(()=>null);
  return {...bridge.getStatus(),attached:true,pid,log:null,
    ...(game?.playing?{hint:'A game is running that does not belong to this connection. Call live_stop_scene, then live_run_scene.'}:{})};
}

// The editor answers first and then quits.
async function closeEditor(row,args){
  const child=editor,pid=attached;
  const result=await services.call(row,args,studioRoot,dispatch);
  const runs=()=>{
    if(child)return alive(child);
    try{process.kill(pid,0);return true;}catch(e){return e.code==='EPERM';}
  };
  for(let i=0;i<200&&runs();i++)await sleep(100);
  if(runs())return {...result,closed:false,hint:'The editor still runs. It may be finishing an import or an export, check live_status.'};
  services.close();
  bridge.stop();
  attached=undefined;
  return {...result,closed:true};
}

async function scenario(args) {
  const {sequence=[],settle_frames=10,checks=[],min_changed_pixels=0,max_changed_pixels=Number.MAX_SAFE_INTEGER,tolerance=8}=args;
  if(!Array.isArray(sequence)||(!sequence.length&&!args.ui?.length&&!args.watch)||sequence.length>512||
     sequence.some(s=>!Number.isInteger(s.at_frame)||s.at_frame<0||s.at_frame>1200||!s.event?.type)||
     !Number.isInteger(settle_frames)||settle_frames<2||settle_frames>600||
     !Array.isArray(checks)||checks.length>32||checks.some(c=>!c.node_path||!c.property||!Object.hasOwn(c,'equals'))||
     min_changed_pixels>max_changed_pixels) throw Error('Invalid scenario steps, checks or bounds');
  const invoke=(tool,params)=>bridge.invokeTool(tool,{...params,__proof:proof});
  const prefix='res://.godot/live-frames/'+randomUUID();
  const before=await invoke('take_screenshot',{save_to:prefix+'-before.png'});
  const ui=[];
  if(args.watch?.sequence&&sequence.length)throw Error('Use a single sequence with watch');
  const observed=args.watch?await dispatch('watch',{...args.watch,sequence:args.watch.sequence??sequence,__proof:proof}):null;
  for(const action of args.ui??[]){
    if(action.click)ui.push(await invoke('click_control_runtime',{text:action.click,exact:true}));
    if(action.frames||action.click)await invoke('step_frames',{frames:action.frames??3});
    if(action.text)ui.push(await invoke('assert_screen_text',{text:action.text,exact:true}));
  }
  const replay=sequence.length&&!observed?await invoke('replay_input_sequence',{sequence,settle_frames}):{ui};
  const after=await invoke('take_screenshot',{save_to:prefix+'-after.png'});
  const assertions=[];
  for(const check of checks) {
    const node=await invoke('query_runtime_node',{node_path:check.node_path,properties:[check.property]});
    const actual=node.properties?.[check.property];
    assertions.push({...check,actual,passed:isDeepStrictEqual(actual,check.equals)});
  }
  const diff=await invoke('compare_screenshots',{baseline:before.resource_path,current:after.resource_path,
    tolerance,diff_output:prefix+'-diff.png'});
  const passed=observed?.passed!==false&&ui.every(r=>r.pass!==false&&r.passed!==false)&&assertions.every(a=>a.passed)&&diff.changed_pixels>=min_changed_pixels&&diff.changed_pixels<=max_changed_pixels;
  return {passed,assertions,replay,observed,ui,diff,min_changed_pixels,max_changed_pixels};
}

function dispatch(tool,params){
  // invokeTool captures its timeout synchronously for these long operations.
  const normal=bridge.timeout;
  if(tool.startsWith('workbench.')||tool==='watch'||tool==='step_frames'||tool==='ui_check'||tool==='camera_shots'||tool==='take_screenshot'&&params.count)bridge.timeout=660000;
  try{return bridge.invokeTool(tool,params);}finally{bridge.timeout=normal;}
}
// Input beside a measurement, which decides how long it goes on. The limit of
// Bridge is shorter than a measurement may be.
function play(sequence){
  const {pendingRequests}=bridge,done=bridge.invokeTool('replay_input_sequence',{sequence,settle_frames:0});
  // Without a connection there is no request.
  const [id,row]=[...pendingRequests].findLast(([,r])=>r.toolName==='replay_input_sequence')??[];
  clearTimeout(row?.timeout);
  const input={done,cut:false,stop(){
    if(!pendingRequests.has(id))return;
    input.cut=true;
    row.timeout=setTimeout(()=>{pendingRequests.delete(id);row.reject(Error('The game did not stop the input'));},5000);
    bridge.sendTo(bridge.runtime?.ws,{type:'tool_cancel',id});
  }};
  return input;
}
// Measurements own the game while they run. Clients call read-only tools in
// parallel, so later calls wait here instead of failing.
let scenarioRunning=0;
let release,idle=Promise.resolve();
async function measure(run,nested){
  if(nested)return run();
  while(scenarioRunning)await patiently(idle);
  scenarioRunning++;
  idle=new Promise(ok=>{release=ok;});
  const done=release;
  try{return await run();}finally{scenarioRunning--;done();}
}
// A game that stopped on a breakpoint or an error answers nothing.
async function answers(bridge=current()){
  const normal=bridge.timeout;
  let ping;
  bridge.timeout=8000;
  try{ping=bridge.invokeTool('query_runtime_node',{node_path:'/root'});}finally{bridge.timeout=normal;}
  try{await ping;return true;}catch(e){return !/timed out|disconnect|not connected/i.test(String(e.message??e));}
}
// The debugger has to work while a measurement waits for a stopped game.
// Stopping the scene waits too, but only a few seconds and while the game runs.
const waits=({key,provider})=>scenarioRunning&&key!=='status'&&(provider!=='dap'||['debug_launch','debug_attach'].includes(key));
function operations(key,list){
  const short=(name,args)=>{
    const row=catalog.entries.get(name)??catalog.entries.get('live_'+name)??catalog.byKey.get(String(name).replace(/^live_/,''));
    if(key!=='batch_scene_edit'&&row?.singular?.validate(args))return row.singular.key;
    return !row||catalog.byKey.has(String(name).replace(/^live_/,''))?String(name).replace(/^live_/,''):row.key;
  };
  const field=key==='batch_scene_edit'?'op':'tool';
  return list.map(o=>typeof o?.[field]==='string'?{...o,[field]:short(o[field],o.args??{})}:o);
}
export function callLive(name,args,exe,extra) {
  const call=new Call(extra),stop=()=>withdraw(call);
  call.signal?.addEventListener('abort',stop,{once:true});
  return calls.run(call,()=>executeLive(name,args,exe,false)).finally(()=>{
    call.end();
    call.signal?.removeEventListener('abort',stop);
  });
}
async function executeLive(name,args,exe,nested) {
  try {
    const row=typeof name==='string'&&(catalog.entries.get(name)??catalog.entries.get('live_'+name)??catalog.byKey.get(name.replace(/^live_/,'')));
    if(!row)throw Error('Unknown live tool '+name);
    if(name.replace(/^live_/,'')==='remove_autoload'){
      if(!row.removeAlias(args))throw Error('remove_autoload requires only name');
      args={operation:'remove',name:args.name};
    }
    name=row.tool.name;
    if(!row.validate(args))throw Error(name+' '+JSON.stringify(row.validate.errors));
    let result;
    // Waiting calls wake in the order they came. There must be no other await
    // between this check and measure(), or a later call overtakes a measurement.
    const came=Date.now();
    while(!nested&&waits(row)){
      const stops=['stop_scene','close_editor'].includes(row.key);
      if(stops&&!await answers())break;
      // Nobody needs the rest of a long measurement when the game has to go.
      if(stops&&Date.now()-came>5000)for(const [id,r] of bridge.pendingRequests)
        if(r.target==='runtime')bridge.sendTo(bridge.runtime?.ws,{type:'tool_cancel',id});
      await patiently(stops?Promise.race([idle,sleep(1000)]):idle);
    }
    if(batches.has(row.key)&&Array.isArray(args.operations))args={...args,operations:operations(row.key,args.operations)};
    if(name==='live_open') result=await open(args,exe);
    else if(name==='live_status') result={
      ...(bridge?.getStatus()??{connected:false,runtimeConnected:false}),
      editorRunning:attached?!!bridge?.isConnected():alive(editor),attached:!!attached,
      editorExitCode:editor?.exitCode??null,editorSignal:editor?.signalCode??null,
      ...(args.projectPath?{doctor:(await import('./doctor.js')).inspect(exe,args.projectPath)}:{})
    };
    else if(studioTools.some(t=>t.name===name)){
      await measure(async()=>{
        result=await studioCall(name.slice(5),args,{
          root:studioRoot,names:[...catalog.entries.keys()],ready:bridge?.isRuntimeConnected(),
          invoke:(op,options)=>bridge.invokeTool('studio',{op,options,__proof:proof}),
          resolve:tool=>catalog.byKey.get(tool)??catalog.entries.get('live_'+tool),
          run:async(tool,params)=>{
            const res=await executeLive(tool,params,exe,true);
            if(res.isError)throw Error(res.content[0].text);
            return JSON.parse(res.content[0].text);
          },
          legacy:(tool,params)=>{
            if(Object.keys(params).some(k=>k.startsWith('_')))throw Error('Reserved review arguments');
            if(tool==='take_screenshot'){
              const {count,every,roi,sequence}=params;
              if(sequence)throw Error('Input is not possible here, call live_take_screenshot directly');
              return dispatch(tool,{...(count?{count,every:every??6,roi:roi??[]}:{}),save_to:'res://.godot/live-frames/'+randomUUID()+'.png',return_base64:false,__proof:proof});
            }
            return bridge.invokeTool(tool,{...params,inline_heatmap:false,__proof:proof});
          }
        });
      },nested);
    }
    else if(shaderTools.some(t=>t.name===name)){
      await measure(async()=>{
        result=await shaderCall(name,args,payload=>{
          if(!bridge?.isRuntimeConnected())throw Error('Start live_run_scene first.');
          return bridge.invokeTool('shader_lab',{...payload,__proof:proof});
        });
      },nested);
    }
    else if(name==='live_scenario_run') {
      if(!bridge?.isRuntimeConnected()) throw Error('Start live_run_scene first.');
      await measure(async()=>{ result=await scenario(args); },nested);
    }
    else {
      if(!bridge?.isConnected()) throw Error(alive(editor)||attached&&openEditor(studioRoot)?
        'The connection to the editor is gone, another MCP client may have taken it over. Call live_open with the same projectPath to take it back.':'Call live_open first.');
      const tool=row.key;
      const params={...args,__proof:proof};
      if(tool==='run_scene') params.wait_for_runtime??=true;
      if(tool==='take_screenshot') {
        if(!args.count&&(args.every||args.roi||args.sequence))throw Error('every, roi and sequence need count');
        params.save_to??='res://.godot/live-frames/'+randomUUID()+'.png';
        params.return_base64??=true;
      }
      if(tool==='compare_screenshots') params.return_base64??=!!params.diff_output;
      if(['take_screenshot','compare_screenshots','render_scene_preview'].includes(tool))for(const field of ['save_to','diff_output']) if(params[field] && (!/^res:\/\/[^:\\]+\.png$/i.test(params[field]) || params[field].split('/').includes('..'))) throw Error('Expected res:// PNG destination');
      if(['flicker_measure','gpu_profile','performance_measure'].includes(tool)){
        if('_samples' in args)throw Error('Use live_motion_analyze for mesh tracking');
        await measure(async()=>{ result=await bridge.invokeTool(tool,params); },nested);
      } else if(tool==='take_screenshot'&&params.count){
        await measure(async()=>{ result=await dispatch(tool,params); },nested);
      } else if(tool==='ui_check'){
        params.save_to='res://.godot/live-frames/'+randomUUID()+'.png';
        await measure(async()=>{ result=await dispatch(tool,params); },nested);
      } else if(tool==='camera_shots'){
        params.folder??='res://.godot/live-frames/'+randomUUID();
        if(!/^res:\/\/[^:\\]+$/i.test(params.folder)||params.folder.split('/').includes('..'))throw Error('Expected a res:// folder');
        if(!bridge.isRuntimeConnected())throw Error('Start live_run_scene first.');
        await measure(async()=>{
          // A snippet that does not compile would stop the game in the debugger.
          for(const code of [args.setup,...args.views.map(v=>v.code)])await bridge.precheckEvalSnippet({code});
          result=await dispatch(tool,params);
        },nested);
      } else if(tool==='close_editor'){
        result=await closeEditor(row,args);
      } else if(tool==='script_profile'){
        if(!bridge.isRuntimeConnected())throw Error('Start live_run_scene first.');
        const {sequence,...options}=args;
        await measure(async()=>{
          const input=sequence&&play(sequence);
          const [profile,played]=await Promise.allSettled([dispatch('workbench.script_profile',options).finally(()=>input?.stop()),input?.done]);
          if(profile.status==='rejected')throw profile.reason;
          if(input?.cut)result={...profile.value,input_cut:'The input was longer than the measurement. The rest was not played, held keys were released.'};
          else if(played.status==='rejected')throw played.reason;
          else result={...profile.value,...(sequence?{events_played:played.value.events_played}:{})};
        },nested);
      } else if(tool==='fx_compare'){
        await measure(async()=>{
          result=await bridge.invokeTool(tool,params);
          if(!result.restored) throw Error('Could not restore all settings. Restart the game.');
          result.diff=await bridge.invokeTool('compare_screenshots',{__proof:proof,baseline:result.baseline.image,current:result.variant.image,diff_output:'res://.godot/live-frames/'+randomUUID()+'.png'});
        },nested);
      } else if(tool==='repro_record'){
        // The recording starts before the game connects. Without this wait the
        // first input is refused. A recording also replaces a running game.
        const old=bridge.runtime?.ws;
        result=await services.call(row,args,studioRoot,dispatch);
        const connected=()=>bridge.isRuntimeConnected()&&bridge.runtime.ws!==old;
        if(result?.ok!==false){
          for(let i=0;i<200&&!connected();i++)await sleep(100);
          result.runtime_connected=connected();
          if(!result.runtime_connected)result.hint='The game records, but does not answer yet. Poll live_status until runtimeConnected before sending input.';
        }
      } else result=await services.call(row,['take_screenshot','compare_screenshots','run_scene'].includes(tool)?params:args,studioRoot,dispatch);
      // The game closes its connection a moment later. Without this wait the
      // next run_scene takes the old connection for the new game.
      if(tool==='stop_scene')for(let i=0;i<60&&bridge.isRuntimeConnected();i++)await sleep(50);
    }
    if(/inactive tab/.test(result?.error??''))result.error+=' Use live_open_in_godot with its path.';
    const image=result?.base64_png??result?.diff_base64_png;
    if(image){ delete result.base64_png; delete result.diff_base64_png; }
    const content=[{type:'text',text:JSON.stringify(result??{})}];
    if(image) content.push({type:'image',mimeType:'image/png',data:image});
    return {content,isError:result?.ok===false || (name==='live_scenario_run' && !result.passed)};
  } catch(e) {
    return {isError:true,content:[{type:'text',text:e.details?JSON.stringify(e.details):String(e.message??e)}]};
  }
}
