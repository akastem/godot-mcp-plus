// Deliberately import only the transport and schemas. No HTTP proxy, port
// takeover, global configuration change or competing stdio server.
import { createCatalog,watchFields,batches } from './catalog.js';
import { setting } from './version.js';
import { editorServices } from './services.js';
import { installWorkbench } from './addon.js';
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
    attach:{type:'boolean',description:'Default: join the editor of this project if it is open with the addon, else start one. true only joins, false always starts.'}
  },['projectPath']),
  custom('status','Check this server’s editor and runtime connections, project path and editor process exit status. With projectPath also check Godot, the addon, an open editor and .NET for that project, with a fix for each problem.',{projectPath:str}),
  custom('scenario','On a running game: capture a baseline, replay frame-indexed live_send_input events, wait, capture and compare, then assert optional node properties and pixel thresholds. Returns a failed MCP result if an assertion fails.',{
    watch:{type:'object',properties:watchFields,required:['node_path','frames'],additionalProperties:false},
    ui:{type:'array',maxItems:32,items:{type:'object',properties:{click:str,text:str,frames:{type:'integer',minimum:1,maximum:600}},additionalProperties:false}},
    sequence:{type:'array',minItems:0,maxItems:512,items:{type:'object',properties:{at_frame:{type:'integer',minimum:0},event:{type:'object'}},required:['at_frame','event']}},
    settle_frames:{type:'integer',minimum:2,maximum:600},
    checks:{type:'array',maxItems:32,items:{type:'object',properties:{node_path:str,property:str,equals:{}},required:['node_path','property','equals']}},
    min_changed_pixels:{type:'integer',minimum:0},max_changed_pixels:{type:'integer',minimum:0},
    tolerance:{type:'integer',minimum:0,maximum:255}
  }),
  custom('camera','Move the running game Camera3D by absolute world position, look_at and/or fov in degrees. Defaults to active camera. Returns its resulting pose.',{
    node_path:str,position:vector,look_at:vector,fov:{type:'number',minimum:1,maximum:179},make_current:{type:'boolean'}
  }),
  custom('performance','Sample real game frame times, FPS, draw calls, rendering primitives and static MeshInstance3D source triangle count. Default 60 frames.',{frames:{type:'integer',minimum:2,maximum:600}}),
  custom('intersections','Check a running 3D subtree for actual physics overlaps and triangle surface intersections. Read truncation and skipped lists. Paths relative to current scene.',{node_path:str,max_edge_tests:{type:'integer',minimum:1,maximum:500000}}),
  ...allTools.filter(t=>exposed.has(t.name)).map(t=>({...structuredClone(t),name:'live_'+t.name,description:'After live_open. '+t.description}))
];
export const catalog=createCatalog(liveTools);
const fxNames=runtimeFX.map(t=>t.name.slice(5));
for(const name of ['camera','performance','intersections','shader_lab','studio','watch',...fxNames]) RUNTIME_ONLY_TOOLS.add(name);

const addonPath = 'res://addons/godot_mcp/';
const plugin = addonPath+'plugin.cfg';
const autoload = '*'+addonPath+'runtime/mcp_runtime.gd';
const marker = 'live-probe-1.3.0-v11';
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
    '\tif tool_name == "fx_editor":',
    '\t\tvar fx = preload("res://addons/godot_mcp/runtime/lighting.gd").new()',
    '\t\tresult = fx.editor(self,args)',
    '\telse:',
    '\t\tresult = await _tool_executor.execute_tool(tool_name, args)'].join('\n'));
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
    '\t\t\tif tool_name in ["performance", "camera", "intersections"]:',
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

// Upgrade only managed files with known hashes. Preserve all unrelated files.
function migrate(dir,backup,version) {
  // Commits v8 to v10 changed files without a new version, hence the lists.
  if(['live-probe-1.3.0-v8','live-probe-1.3.0-v9','live-probe-1.3.0-v10'].includes(version)){
    if(fs.lstatSync(join(dir,'pro')).isSymbolicLink())throw Error('Invalid managed directory');
    const hashes={'pro/watch.gd':'77b7d5e2f387b86d8d23562fe53ed8679510ebd6a94526146a1f418a0c4b5657',
      'runtime/mcp_runtime.gd':['81a34db8ff176462e1da4b281ed953caaeb8f3af903b47cc497f4288d0f3ab52','dfedc9850640b72ce656cef01cf6f0738331f6ff3ec68ecfe2d627e8d44af96a'],
      'pro/workbench.gd':['4b8bd55cfb299dab5a2557cb7e0454f7db08f1c6bf6cdb2f7f916435e5e3674d','af4482a5eece782c02e1babd3a1c276d583e223286eb8b6636c7d448108bf6e0',
        '7fe8ee8a4639223bb2e2ac47324af716fb586beb5c92e64131fcfbcb2d489ef9','a3a01f28c0738d432842dbc1797b1c9e23f5b776c26d70b36a0c058aa46b15f1',
        '28606a35dc6a741dad8b3b0929215f7f17759b5c1690b9fc89596235e2de31d3']};
    if(!version.endsWith('v10'))hashes['plugin.gd']='eaa52d5fc6f19e3ca200e6250d8ab34d19c0ede982128c93adb858761b33610a';
    const added=['attach.gd','runtime/step.gd'].filter(rel=>!fs.lstatSync(join(dir,rel),{throwIfNoEntry:false}));
    return replaceManaged(dir,backup,added,hashes);
  }
  const v7=version==='live-probe-1.3.0-v7';
  const v2=version==='live-probe-1.3.0-v2';
  const v3=version==='live-probe-1.3.0-v3';
  const currentRuntime='bf97375dca3a576b148f5393d32672f902fc3dabda757f9ab33bf0bbf3ac60e2';
  const v4=version==='live-probe-1.3.0-v4';
  const v5=version==='live-probe-1.3.0-v5';
  const v6=version==='live-probe-1.3.0-v6';
  const hashes=v7 ? {} : v6 ? {
    'runtime/studio.gd':'6e9f201b044a5b06f44ca17b044684eb755e70309c51a25c649e1ce9fa5160a9'
  } : v5 ? {
    'runtime/mcp_runtime.gd':'348615569424d5e7791d62dd8cfa0a3ed4154519524d64c0c4192b0c3c343fdc',
    'runtime/flicker.gd':'45e789a56541accdc1b79166ee1f312e3cc164260bf5834689bda2bf2352597f'
  } : v4 ? {
    'runtime/mcp_runtime.gd':currentRuntime,
    'runtime/flicker.gd':'16431fd8ccf19d9c5cd773d8e705ccd39167057b336dcf2b0bda1dffa3ee7aed'
  } : v3 ? {
    'runtime/mcp_runtime.gd':currentRuntime,
    'runtime/flicker.gd':'7bbd9b1a73bc0929a269f341fb1ea34403ad6580b39d279af52787837f8847d9'
  } : v2 ? {
    'runtime/lighting.gd':'fc994ec603f33710daa54c07dd3f50397d7c51763353b7e7535aac703e755b25',
    'runtime/mcp_runtime.gd':'6ba85bcaf6a76ea5d3cee6c89ebf5aa78b0d0eac6f4eb31bcdb6fe690507cb46'
  } : {
    'plugin.gd':'7da53a5aea32584a9d3f492fdf0ac43970f7fb11834221687d81fbeb8334e422',
    'runtime/mcp_runtime.gd':'7c0beeface2a72e882f4c662a9b8e975aa2fcac2bda64e675d57621b6f918da4'
  };
  const added=v7||v3||v4||v5||v6 ? [] : v2 ? ['runtime/flicker.gd'] : ['runtime/lighting.gd','runtime/flicker.gd'];
  if(!v5&&!v6&&!v7)added.push('runtime/shader_lab.gd');
  if(!v6&&!v7)added.push('runtime/studio.gd','runtime/studio_play.gd');
  if(v6||v7)hashes['runtime/studio_play.gd']='596870933b37ecce395fb839e158398a5ab2372014af5c0a58051d2ef0341791';
  added.push('pro','attach.gd','runtime/step.gd');
  hashes['tools/project_tools.gd']='7be900a287cc4b6eae869cb3ca55f303b40c1071e280431098f9639aef2eb2be';
  hashes['tools/scene_tool_base.gd']='055732deee28a1cc7b8673dee16d924c3f7b152e68f8150036f2b5b9aa75f394';
  hashes['tools/script_tools.gd']='32469d93b6bc11753b730b4cc57b68302f48ce31a01e8b3736fafe6984cd7488';
  hashes['tools/analysis_tools.gd']='d634f79d13acb225b65a56b12a5a9b7b6ab4b09357f0da05e37ef6d20a464b2f';
  hashes['tools/scene_tools.gd']='9babb02f8f92a85c51880d1fd3844f2ba6fd45ac6c41050754b7bf073153bead';
  hashes['tools/navigation_tools.gd']='a64a4201a430a86acd2855a6e6cc512bb7f500da62ff2e66da3ad0a8e9770148';
  hashes['tool_executor.gd']='f906a14c12dfbd7be1988d95fb41d3bf779adcb85124f4e23343dde3d9827f8a';
  hashes['plugin.gd']??='a0963a5fba6623bcba2f70778dbf30af1c0758693c409c3c88f51c0da0aae5c7';
  hashes['runtime/mcp_runtime.gd']??='07232caa9d2c1b55c04e22fc762f8ca9b950d7f9d69beee8416ae5e86db8bdab';
  if(fs.lstatSync(join(dir,'tools')).isSymbolicLink()||fs.lstatSync(join(dir,'runtime')).isSymbolicLink() || added.some(rel=>fs.lstatSync(join(dir,rel),{throwIfNoEntry:false}))) throw Error('Cannot safely upgrade runtime.');
  return replaceManaged(dir,backup,added,hashes);
}

// Git may check the addon out with CRLF, that is not an edit.
export function unchanged(file,known){
  const raw=fs.readFileSync(file),sum=data=>createHash('sha256').update(data).digest('hex');
  return [known].flat().some(hash=>hash===sum(raw)||hash===sum(raw.toString('utf8').replaceAll('\r\n','\n')));
}
function replaceManaged(dir,backup,added,hashes){
  for(const [rel,known] of Object.entries(hashes)){
    const file=join(dir,rel);
    if(fs.lstatSync(file).isSymbolicLink()||!unchanged(file,known))
      throw Error('Locally modified file, upgrade cancelled: '+rel);
  }
  const staged=backup+'.new',original=backup+'.original';
  prepare(staged);
  fs.mkdirSync(join(original,'pro'),{recursive:true});
  fs.mkdirSync(join(original,'tools'),{recursive:true});
  fs.mkdirSync(join(original,'runtime'),{recursive:true});
  const done=[];
  try {
    for(const rel of [...added,...Object.keys(hashes),'.live-version']){
      const current=join(dir,rel),prev=join(original,rel);
      if(!added.includes(rel)) move(current,prev);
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

const older=[1,2,3,4,5,6,7,8,9,10].map(v=>'live-probe-1.3.0-v'+v);
export function addonState(root){
  const dir=join(root,'addons/godot_mcp'),file=join(dir,'.live-version');
  const version=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
  const state=!fs.existsSync(dir)?'missing':version===marker?'current':older.includes(version)?'outdated':'foreign';
  const config=fs.readFileSync(join(root,'project.godot'),'utf8');
  return {state,version,enabled:/^enabled\s*=.*addons\/godot_mcp\/plugin\.cfg/m.test(config)};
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
    if(v && v!==JSON.stringify(autoload)) throw Error('MCPRuntime autoload conflict');
    return JSON.stringify(autoload);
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
  if(upgrade) migrate(dir,backup,version);
  if(!exists) {
    fs.mkdirSync(addons,{recursive:true});
    place(addons,id);
  }
  if(fs.readFileSync(config,'utf8')!==old) throw Error('project.godot changed during installation; refusing overwrite');
  fs.writeFileSync(tmp,next,{flag:'wx'});
  move(tmp,config);
  return backup;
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
async function open(args,exe) {
  if(opening || alive(editor) || bridge?.isConnected()) throw Error('Live editor already open. Close it before switching projects.');
  if(!exe || !isAbsolute(args.projectPath)) throw Error('Need a Godot executable and absolute projectPath.');
  const root=fs.realpathSync(args.projectPath);
  const scene=args.scene;
  if(scene && (!/^res:\/\/[^:\\]+\.tscn$/i.test(scene) || scene.split('/').includes('..') || !fs.existsSync(join(root,scene.slice(6))))) throw Error('Expected existing res:// scene');
  const pid=args.attach===false?null:openEditor(root);
  if(args.attach&&!pid){
    if(!args.install||addonState(root).state!=='missing')throw Error('No open editor with an enabled Godot MCP addon. Open the project and enable it in Project Settings > Plugins, or omit attach to start an editor.');
    // The open editor owns project.godot, so only new files are added here.
    const addons=join(root,'addons');
    if(fs.lstatSync(addons,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Refusing symlink '+addons);
    place(addons,randomUUID());
    return {connected:false,installed:true,next:'Switch to the open editor so that it scans the new files. Then enable Godot MCP in Project Settings > Plugins and call live_open again.'};
  }
  if(pid&&addonState(root).state!=='current')throw Error('The open editor runs an older addon. Save and close it, then call live_open with install=true.');
  const backup=pid?undefined:ensureAddon(root,args.install===true);
  studioRoot=root;
  bridge?.stop();
  const secret=randomBytes(32).toString('hex');
  proof=randomBytes(32).toString('hex');
  services?.close();
  bridge=new GodotBridge(0,30000,root,secret);
  // Nested Bridge validation (game_eval/monitor_properties) must authenticate too.
  const send=bridge.invokeTool.bind(bridge);
  const sessionProof=proof;
  bridge.invokeTool=(key,args)=>send(key,{...args,__proof:sessionProof});
  opening=true;
  try {
    if(pid)return await joinEditor(root,pid,secret,scene,exe);
    services=await editorServices(undefined,exe);
    await startBridge();
    const env={...process.env,...services.env,GODOT_MCP_PORT:String(bridge.getStatus().port),GODOT_MCP_SECRET:secret,GODOT_LIVE_PROOF:proof};
    const log=join(root,'.godot','live-editor.log');
    fs.mkdirSync(dirname(log),{recursive:true});
    const fd=fs.openSync(log,'a');
    let failure;
    attached=undefined;
    try {
      editor=spawn(exe,['--editor','--path',root,...(setting('VERBOSE')==='1'?['--verbose']:[]),...services.argv,...(scene?[scene]:[])],{stdio:['ignore',fd,fd],windowsHide:true,env});
      editor.once('error',e=>{failure=e;});
      editor.unref();
    } finally { fs.closeSync(fd); }
    for(let i=0;i<220;i++){
      if(failure) throw failure;
      if(bridge.isConnected()) return {...bridge.getStatus(),backup,log};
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
  services=await editorServices(await bridge.invokeTool('workbench._editor_ports',{}),exe);
  editor=undefined;
  attached=pid;
  if(scene)await bridge.invokeTool('open_in_godot',{path:scene});
  return {...bridge.getStatus(),attached:true,pid,log:null};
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
  if(tool.startsWith('workbench.')||tool==='watch'||tool==='step_frames'||tool==='run_gut_tests')bridge.timeout=660000;
  try{return bridge.invokeTool(tool,params);}finally{bridge.timeout=normal;}
}
// Measurements own the game while they run. Clients call read-only tools in
// parallel, so later calls wait here instead of failing.
let scenarioRunning=0;
let release,idle=Promise.resolve();
async function measure(run,nested){
  if(nested)return run();
  while(scenarioRunning)await idle;
  scenarioRunning++;
  idle=new Promise(ok=>{release=ok;});
  const done=release;
  try{return await run();}finally{scenarioRunning--;done();}
}
// A game that stopped on a breakpoint or an error answers nothing.
async function answers(){
  const normal=bridge.timeout;
  let ping;
  bridge.timeout=8000;
  try{ping=bridge.invokeTool('query_runtime_node',{node_path:'/root'});}finally{bridge.timeout=normal;}
  try{await ping;return true;}catch(e){return !/timed out|disconnect|not connected/i.test(String(e.message??e));}
}
// The debugger has to work while a measurement waits for a stopped game.
// Stopping the scene waits too, but only as long as the game still runs.
async function turn({key,provider}){
  if(key==='status'||provider==='dap'&&!['debug_launch','debug_attach'].includes(key))return;
  while(scenarioRunning){
    if(key==='stop_scene'&&!await answers())return;
    await (key==='stop_scene'?Promise.race([idle,sleep(1000)]):idle);
  }
}
function operations(key,list){
  const short=(name,args)=>{
    const row=catalog.entries.get(name)??catalog.entries.get('live_'+name)??catalog.byKey.get(String(name).replace(/^live_/,''));
    if(key!=='batch_scene_edit'&&row?.singular?.validate(args))return row.singular.key;
    return !row||catalog.byKey.has(String(name).replace(/^live_/,''))?String(name).replace(/^live_/,''):row.key;
  };
  const field=key==='batch_scene_edit'?'op':'tool';
  return list.map(o=>typeof o?.[field]==='string'?{...o,[field]:short(o[field],o.args??{})}:o);
}
export function callLive(name,args,exe) {return executeLive(name,args,exe,false);}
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
    if(!nested)await turn(row);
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
            if(tool==='take_screenshot')return bridge.invokeTool(tool,{save_to:'res://.godot/live-frames/'+randomUUID()+'.png',return_base64:false,__proof:proof});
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
    else if(name==='live_scenario') {
      if(!bridge?.isRuntimeConnected()) throw Error('Start live_run_scene first.');
      await measure(async()=>{ result=await scenario(args); },nested);
    }
    else {
      if(!bridge?.isConnected()) throw Error('Call live_open first.');
      const tool=row.key;
      const params={...args,__proof:proof};
      if(tool==='run_scene') params.wait_for_runtime??=true;
      if(tool==='take_screenshot') {
        params.save_to??='res://.godot/live-frames/'+randomUUID()+'.png';
        params.return_base64??=true;
      }
      if(tool==='compare_screenshots') params.return_base64??=!!params.diff_output;
      if(['take_screenshot','compare_screenshots','render_scene_preview'].includes(tool))for(const field of ['save_to','diff_output']) if(params[field] && (!/^res:\/\/[^:\\]+\.png$/i.test(params[field]) || params[field].split('/').includes('..'))) throw Error('Expected res:// PNG destination');
      if(['flicker','gpu_profile','performance'].includes(tool)){
        if('_samples' in args)throw Error('Use live_motion_analyze for mesh tracking');
        await measure(async()=>{ result=await bridge.invokeTool(tool,params); },nested);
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
    return {content,isError:result?.ok===false || (name==='live_scenario' && !result.passed)};
  } catch(e) {
    return {isError:true,content:[{type:'text',text:e.details?JSON.stringify(e.details):String(e.message??e)}]};
  }
}
