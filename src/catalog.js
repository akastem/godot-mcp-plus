import {allTools,toolsetOf} from 'godot-mcp-bridge/dist/tools/index.js';
import {RUNTIME_ONLY_TOOLS} from 'godot-mcp-bridge/dist/godot-bridge.js';
import Ajv from 'ajv';
import {setting} from './version.js';
import {annotate} from './annotations.js';

const s={type:'string'}, n={type:'number'}, b={type:'boolean'}, o={type:'object'};
const list=items=>({type:'array',items});
const choice=(...values)=>({type:'string',enum:values});
const vec={...list(n),minItems:3,maxItems:3};
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const name={name:s}, path={path:s}, node={node_path:s}, id={id:s};
const reproName={name:{...s,pattern:'^[a-zA-Z0-9_-]{1,64}$'}};
const scope={...path,include_addons:b}, checks={checks:list(o),fail_on_errors:b,note:s};
export const watchFields={...node,signals:{...list(s),uniqueItems:true,maxItems:16},properties:{...list(s),maxItems:32},
  frames:{type:'integer',minimum:1,maximum:1200},until:schema({signal:s,property:s,equals:{}}),click:s,
  sequence:{...list(schema({at_frame:{type:'integer',minimum:0},event:o},['at_frame','event'])),maxItems:512}};
const extras=[];
function add(group,key,description,fields,required=[],provider='workbench',published=key){
  extras.push({group,key,provider,tool:{name:'live_'+published,description,inputSchema:schema(fields,required)}});
}
add('editor','wait_for_import','Wait for the current source versions, import outputs and idle editor. Pass paths, optionally async=true, then poll with job_id.',{paths:list(s),scan:b,timeout_sec:n,async:b,job_id:s});
add('editor','get_unsaved_state','List unsaved scenes, scripts and resources.');
add('editor','get_editor_camera','Read the 3D editor viewport, distinct from the running game.');
add('editor','set_editor_camera','Position the editor 3D view and report actual pose.',{position:vec,rotation_degrees:vec,look_at:vec,fov:n});
add('editor','focus_node','Frame a Node3D in the editor. Use a scene-relative path. from_game reports runtime-only paths.',{...node,view:s,from_game:b,position:vec},['node_path']);
add('editor','execute_editor_script','Run a GDScript snippet inside the open EDITOR, for work that has no command of its own: TileSet, VisualShader, MultiMesh, curves, import scripts. The snippet is a function body on a @tool Node and may use await for up to 25 s. EditorInterface.get_edited_scene_root() is the active scene. Use return for a value and _mcp_print(x) for output lines. Direct node changes have no undo: use EditorInterface.get_editor_undo_redo(), or at least EditorInterface.mark_scene_as_unsaved(). Set owner on new nodes, then call live_save_scene. For the running game use live_game_eval.',{
  code:{...s,description:'Function body. Own functions may stand beside it.'},
  scene_path:{...s,description:'Refuse to run unless this scene is active.'},
  allow_unsafe_editor_io:{...b,description:'Permit direct file writes such as ResourceSaver.save. Do not write files that are open in the editor.'}},['code'],'workbench','editor_eval');
add('analysis','find_broken_references','Locate missing external files and UID targets in scenes, resources, code and settings.',{...scope,max_results:n});
add('refactor','repair_references','Preview file reference repairs. Use fixes [{from,to,file?}] to resolve ambiguity, apply=true to write, undo for a backup.',{...scope,fixes:list(o),apply:b,undo:s});
add('refactor','cross_scene_set_property','Preview a property change across saved scenes. To write set force=true and dry_run=false.',{type:s,property:s,value:{},path_filter:s,exclude_addons:b,force:b,dry_run:b},['type','property','value']);
add('history','checkpoint_create','Snapshot project files for selective rollback. Separate from game checkpoints.',name);
add('history','checkpoint_list','List file history and current checkpoint.');
add('history','checkpoint_diff','Diff against a file checkpoint. Optional path and line limit.',{...id,...path,max_lines:n});
add('history','checkpoint_restore','Preview or apply selective restore of MCP changes. Protect subsequent user edits.',{...id,paths:list(s),apply:b});
add('code_intel','lint_gdscript','Analyze source in memory or a file via editor language server. Optional style fixes on disk.',{...path,code:s,apply_fixes:b,indent:s,timeout_sec:n});
add('code_intel','get_class_reference','Query version-specific Godot documentation, signatures and script classes.',{class_name:s,search:s,member:s,kind:s,detail:s,language:s});
add('animation','setup_ik_modifier','Add a Godot 4.6+ IK modifier to Skeleton3D in the active scene. Settings use root_bone, middle_bone, end_bone, target_path, pole_path.',{skeleton_path:s,ik_type:s,...name,settings:list(o),active:b,influence:n,max_iterations:n,min_distance:n,mutable_bone_axes:b,deterministic:b,angular_delta_limit:n},['skeleton_path','settings']);
add('animation','set_blend_tree_node','Create or connect a blend node in an active AnimationTree state.',{...node,blend_tree_state:s,bt_node_name:s,bt_node_type:s,state_machine_path:s,connect_to:s,connect_port:n,position_x:n,position_y:n,animation:s,blend_points:list(o),abort_on_reset:b,sync:b,sync_mode:s,cyclic_length:n},['node_path','blend_tree_state','bt_node_name','bt_node_type']);
add('animation','set_tree_parameter','Set an AnimationTree parameter in the active scene.',{...node,parameter:s,value:{}},['node_path','parameter','value']);
add('testing','repro_record','Start a persistent named bug recording on a trusted test copy. Checks use node_path, property, op, value, when (always/end/eventually).',{...reproName,...checks,watch:list(o),scene:s,overwrite:b},['name']);
add('testing','repro_finish','Finish recording and optionally confirm a baseline by replay.',{...reproName,...checks,confirm:b,headless:b,timeout_sec:n});
add('testing','repro_replay','Replay a saved bug in an isolated child process and compare checks and frames.',{...reproName,...checks,headless:b,timeout_sec:n,new_baseline:b,speed:n},['name']);
add('testing','repro_list','List persistent bug recordings in this project.');
add('testing','run_smoke_test','Explore UI, scenes and gameplay with seeded input and isolated saves. Only on disposable offline projects. actions limits InputMap actions. save_routes keeps each walk for repro_replay.',{scene:s,max_sec:{...n,minimum:10,maximum:600},seed:n,actions:{...list(s),uniqueItems:true},save_routes:b,all_scenes:b,headless:b});
add('testing','watch','Sample properties and capture signal arguments together by frame. Subscribes before click or sequence. Optional until {signal} or {property,equals}.',watchFields,['node_path','frames'],'runtime');
add('testing','ui_check','Check the interface of the RUNNING game on several screens and in several languages: cut texts, controls over the edge of the screen, overlaps. Returns the problems and a picture with red frames around them. The window keeps its size and everything is restored. Checks what is visible now, so open the menu first.',{
  sizes:{...list({type:'string',pattern:'^[1-9]\\d{1,4}x[1-9]\\d{1,4}$'}),minItems:1,maxItems:20,uniqueItems:true,description:'Screens such as "1920x1080". Default: common screens in the orientation of the project.'},
  locales:{...list({type:'string',minLength:2,maxLength:20}),minItems:1,maxItems:40,uniqueItems:true,description:'Default: all translations of the project, and the language of the texts without one. "pseudo" makes every text about a third longer, to test without a translation.'},
  node_path:{...s,description:'Only this part of the tree.'},settle_frames:{type:'integer',minimum:2,maximum:120,description:'Frames to wait after each change, 3 by default. Raise it if the interface moves into place with an animation.'},
  limit:{type:'integer',minimum:1,maximum:200},return_base64:{...b,description:'Return the picture too, not only its path. Default true.'}},[],'runtime');
add('testing','script_profile','Find out which GDScript functions take the time of the RUNNING game: calls, own and total time per function, and the functions of the slowest frame. Uses the profiler of Godot, which slows the game down, so compare functions with each other and use live_performance for the frame rate.',{
  seconds:{type:'number',minimum:0.2,maximum:60,description:'3 by default.'},
  sort:{...choice('self','total'),description:'self: time in the function itself (default). total: with all functions it calls.'},
  path:{...s,description:'Only scripts whose path starts with this, for example res://enemies/.'},limit:{type:'integer',minimum:1,maximum:200,description:'Number of functions, 20 by default.'},
  native:{...b,description:'Also list calls of engine methods.'},
  sequence:{...list(schema({at_frame:{type:'integer',minimum:0},event:o},['at_frame','event'])),minItems:1,maxItems:512,description:'Input during the measurement, by frame. It ends with the measurement. Same events as live_send_input.'}});
add('testing','cancel_job','Stop a background job by its job_id: an export or a test run started with async=true. A call the client still waits for is cancelled by the client itself.',{job_id:s},['job_id'],'job');
add('analysis','project_audit','Aggregate dependencies, signal flow, missing files, unused assets and optional scene integrity.',{include_addons:b,scene_path:s},[],'aggregate');

const aliases=new Map([
  ['modify_node_property','set_node_properties'],
  ['validate_script','validate_scripts'],
  ['assert_node_property','run_scene_assertions'],
  ['set_material_3d','set_material'],
  ['find_nodes_in_group','find_nodes_by_type'],
  ['get_collision_layers','get_collision_info']
]);
const renamed=new Map([['find_nodes_by_type','find_nodes'],['get_node_properties','node_property_defaults'],['validate_references','validate_script_references'],['batch_scene_edit','editor_batch_edit'],['rename_symbol_project_wide','rename_symbol_text'],['generate_2d_asset','render_svg_asset']]);
const folded=new Map([['is_playing','get_runtime_status'],['remove_autoload','setup_autoload'],['get_editor_performance','get_performance_monitors']]);
export const canonical=key=>{
  key=aliases.get(key)??folded.get(key)??key;
  return 'live_'+(renamed.get(key)??key);
};
const adapter=key=>key.startsWith('gd_')?'lsp':key.startsWith('debug_')?'dap':
  ['find_unused_resources','get_project_statistics'].includes(key)?'scan':
  key==='map_project'?'map':RUNTIME_ONLY_TOOLS.has(key)?'runtime':key==='list_signal_connections'?'dual':'editor';
const notes={
  export_project:'Export a copy of the project in the background. Saves all open scenes first, which stops the running game. Use a .pck path for a data pack or the platform executable extension for a full build. Poll live_get_export_status and stop it with live_cancel_job, or pass wait=true to get the result in one call.',
  restart_editor:'Restart the managed Godot editor and disconnect briefly. Poll live_status for reconnection.',
  node_property_defaults:'Instantiate a temporary Node of this type and list editable properties with their default values.',
  validate_script_references:'Check literal group names, input actions and signal names in GDScript. For file paths use live_find_broken_references.',
  run_gut_tests:'Run the GUT or gdUnit4 tests of the project in a separate headless Godot. Returns total, passed, failed, all_passed and a log tail, for gdUnit4 also each failure. For long suites pass async=true, poll live_get_gut_status and stop it with live_cancel_job.',
  take_screenshot:'After live_open. Take a picture of the running game, save it as a PNG and return it. With count take a series over time and get one picture of all moments, to judge movement, animation, effects or a camera. change tells how much each picture differs from the one before (0 = nothing moved). Needs live_run_scene.',
  save_scene:'Save the active editor scene only after import settles and conflicts are checked. Pass scene_path to pin the target, or first select the scene with live_open_in_godot.',
  batch:'Run a check plan of read-only steps and measurements, then save JSON and HTML. Temporary changes are rolled back. To edit scenes use live_batch_execute, to drive the game use live_batch_runtime.',
  batch_execute:'Run up to 100 EDITOR commands {tool,args} in one request, in order. Not a transaction, each command saves on its own. For many edits of one scene use live_editor_batch_edit. Commands of the running game are refused here, use live_batch_runtime. Cannot be nested.',
  batch_runtime:'Run up to 50 commands {tool,args} inside the RUNNING game in one request, for example press, let it move, look. Commands that answer later are refused: step_frames, wait, await_condition, await_signal_runtime, monitor_properties, replay_input_sequence. For the editor use live_batch_execute.',
  editor_batch_edit:'Apply many edits to ONE saved or open scene with a single load and save. Stops and saves nothing on the first failure unless stop_on_error=false. Ops: add_node {node_name,node_type,parent_path,properties?,script?,groups?,children?}, set_properties {node_path,properties}, remove_node {node_path}, rename_node {node_path,new_name}, move_node {node_path,new_parent_path,sibling_index?}. For temporary edits in the running game use live_scene_batch_edit.',
  scene_batch_edit:'Validate or apply temporary property edits on several nodes of the RUNNING game. Nothing is saved, live_transaction can undo them. Dry run by default. To edit the scene file use live_editor_batch_edit.',
  scene_search:'Search nodes of the RUNNING game by name glob, type, material substring, size, distance and visibility. For a scene file use live_find_nodes.',
  find_nodes:'Find nodes in a scene file or open scene. Pass node_type for a class and its subclasses (exact_match for the class only), or group for members of a group. For the running game use live_scene_search.',
  set_material:'Give a node a material in a scene. Pass material_type to create a StandardMaterial3D or load a file, optionally on one surface. Pass only albedo_color, metallic, roughness, emission_color or emission_energy to change those values in material_override and keep the rest.',
  get_collision_info:'Read layers, mask and collision shapes of a physics node. Without arguments list the 2D and 3D layer names of the project.',
  setup_collision:'Add a new CollisionShape2D/3D child with a basic shape to a physics body or area. To change the shape of an existing CollisionShape use live_set_collision_shape.',
  set_collision_shape:'Create and assign a shape to an EXISTING CollisionShape2D/3D: CircleShape2D, RectangleShape2D, CapsuleShape2D, SphereShape3D, BoxShape3D and others. To add the CollisionShape node itself use live_setup_collision.',
  batch_set_property:'Set one property to the same value on MANY nodes of ONE scene. For several properties of one node use live_set_node_properties, for all nodes of a type across scene files use live_cross_scene_set_property.',
  cross_scene_set_property:'Set one property on all nodes of a type across ALL saved scenes. Previews by default, to write set force=true and dry_run=false. For one scene use live_batch_set_property.',
  player_record:'Record a take of fixed length with keys, relative mouse and camera route, for live_player_replay. Use it to compare the picture and camera. To keep a bug with checks use live_repro_record.',
  start_input_recording:'Start capturing raw input events of the running game. live_stop_input_recording returns a sequence for live_replay_input_sequence. Mouse motion only with include_mouse_motion. To keep a bug with checks use live_repro_record.',
  validate_scripts:'Check that many scripts parse. Pass paths, or omit them to sweep the project without addons (include_addons adds them). Returns only the invalid ones. A sweep blocks the editor, so prefer paths. For types and warnings of one file use live_gd_diagnostics, for style use live_lint_gdscript.',
  lint_gdscript:'Style and analysis of one file or of code in memory, with optional fixes on disk. For errors only use live_gd_diagnostics.',
  rename_symbol_text:'Textual word-boundary replacement across files. Prefer live_gd_rename for scope-aware renames.',
  render_svg_asset:'Render supplied SVG markup to a project PNG with Godot.',
  get_performance_monitors:'Editor performance snapshot. Includes FPS, memory_static bytes and memory_static_mb (MiB). For a game frame series use live_performance.',
  get_runtime_status:'Report playing, scene, uptime, detached process and runtime connection.',
  map_project:'Build an interactive project map with a session-local URL. Use include_map to return the full data.',
  get_class_reference:'Read offline docs and signatures for this editor version.'
};
// Upstream texts use upstream names and point at a guide this server does not have.
const guides=[
  [/get_guide\("scene-editing"\) lists them all/g,'also Vector2i, Vector3i, Rect2, Quaternion, Basis, Transform3D, AABB'],
  [/ Full loop: get_guide\("testing-loop"\)\./g,' Full loop: run_scene, drive the game, take_screenshot, get_errors, stop_scene.']
];
// Operations inside these batches are named without the live_ prefix.
export const batches=new Set(['batch_execute','batch_runtime','batch_scene_edit']);
function localize(value,key,known){
  if(Array.isArray(value))return value.map(v=>localize(v,key,known));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,k==='enum'||k==='default'||k==='pattern'?v:localize(v,key,known)]));
  if(typeof value!=='string')return value;
  for(const [from,to] of guides)value=value.replace(from,to);
  if(batches.has(key))return value;
  return value.replace(/(?<![\w.])[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g,x=>known.has(x)&&x!==key?canonical(x):x);
}
// Their notes already describe both forms.
const complete=new Set(['set_material','find_nodes_by_type','get_collision_info']);
const ajv=new Ajv({strict:false});
export function createCatalog(original){
  const entries=new Map(), byKey=new Map();
  const sources=new Map(allTools.map(t=>[t.name,t]));
  function translate(key,tool){
    const {description,inputSchema}=tool,own=new Set(Object.keys(inputSchema.properties??{}));
    const known=new Set([...sources.keys()].filter(k=>!own.has(k)));
    return {...tool,description:localize(description,key,known),
      inputSchema:{...inputSchema,properties:Object.fromEntries(Object.entries(inputSchema.properties??{}).map(([k,v])=>[k,localize(v,key,known)]))}};
  }
  // Parameters this server adds to upstream commands.
  function extend(key,tool){
    const p=tool.inputSchema.properties;
    if(key==='run_scene'){
      p.frozen={...b,description:'Start with game time stopped before the first frame. Advance with live_step_frames, release with freeze=false there.'};
      p.build_csharp={...b,description:'Build the C# project first. On errors the scene does not start and the compiler messages are returned.'};
    }
    if(key==='take_screenshot'){
      p.save_to={...s,description:'Optional res:// path of the PNG. Default: a new file in res://.godot/live-frames.'};
      p.return_base64={...b,description:'Return the picture too, not only its path. Default true.'};
      p.count={type:'integer',minimum:2,maximum:24,description:'Take a series of this many pictures and join them into one, numbered by frame.'};
      p.every={type:'integer',minimum:1,maximum:600,description:'Physics frames between two pictures of a series, 6 by default (0.1 s at 60 ticks).'};
      p.roi={...list({type:'integer'}),minItems:4,maxItems:4,description:'x,y,width,height: only this part of the picture, for details in a series.'};
      p.sequence={...list(schema({at_frame:{type:'integer',minimum:0},event:o},['event'])),maxItems:512,description:'Input during a series, by frame. Same events as live_send_input.'};
    }
    if(key==='step_frames'){
      p.until={...s,description:'Stop early when this expression is true, for example "node.is_on_floor()". tree and node are in scope. frames is then the limit, 600 by default.'};
      p.node_path={...s,description:'Node available as node in until.'};
      p.freeze={...b,description:'true stops game time after the step, false lets it run on. Default keeps the current state. Nodes with PROCESS_MODE_ALWAYS are not stopped.'};
      p.sequence={...list(schema({at_frame:{type:'integer',minimum:0},event:o},['event'])),maxItems:512,description:'Input events by frame of this step, same events as live_send_input. Use it while time is frozen, a separate live_send_input would be missed.'};
    }
    if(key==='export_project')p.wait={...b,description:'Answer when the export is finished. Shows its progress, cancelling the call stops the export.'};
    if(key==='run_gut_tests')p.framework={...choice('gut','gdunit4'),description:'Default: the one installed in addons, GUT if both.'};
    return tool;
  }
  function register(row){
    const {name,inputSchema}=row.tool;
    if(entries.has(name)||byKey.has(row.key))throw Error('Duplicate tool '+name);
    const help=notes[name.slice(5)];
    if(help)row.tool={...row.tool,description:help};
    if(sources.has(row.key)){
      row.tool=translate(row.key,row.tool);
    }
    row.tool=annotate(row.key,row.tool);
    row.validate=ajv.compile(inputSchema);
    entries.set(name,row);
    byKey.set(row.key,row);
  }
  for(const tool of original){
    const key=tool.name.slice(5);
    if(aliases.has(key))continue;
    register({key,tool:sources.has(key)?extend(key,tool):tool,base:true,group:sources.has(key)?toolsetOf(key):key.startsWith('shader_')?'shaders':'studio',provider:sources.has(key)?adapter(key):'studio'});
  }
  for(const t of allTools){
    const key=t.name;
    if(byKey.has(key)||key==='is_playing'||key==='remove_autoload'||key==='get_editor_performance')continue;
    const tool=structuredClone(t);
    const group=toolsetOf(key);
    tool.name=canonical(key);
    if(key==='add_state_machine_state'){
      Object.assign(tool.inputSchema.properties,{state_type:choice('animation','blend_tree','blend_space_1d','blend_space_2d','state_machine'),blend_points:list(o),sync:b,sync_mode:s,cyclic_length:n,state_machine_path:s});
      tool.inputSchema.required=tool.inputSchema.required.filter(x=>x!=='animation_name');
      tool.description+=' For blend states use state_type and blend_points in the active scene.';
    }
    if(!aliases.has(key))register({key,tool:extend(key,tool),group,provider:adapter(key)});
  }
  for(const [single,multi] of aliases){
    const row=byKey.get(multi),singular=sources.get(single);
    const a=structuredClone(row.tool.inputSchema),c=structuredClone(singular.inputSchema);
    a.additionalProperties=false;c.additionalProperties=false;
    const combined={type:'object',properties:{...a.properties,...c.properties},oneOf:[a,c]};
    // validate_scripts also accepts {}. A path selects the single-file handler.
    // Several client APIs reject oneOf at the top level, so it stays in the validator.
    row.tool=translate(row.key,{...row.tool,inputSchema:{type:'object',properties:combined.properties}});
    if(!complete.has(multi))row.tool.description+=' Also accepts a single operation using '+Object.keys(c.properties).join(', ')+'.';
    row.validate=ajv.compile(combined);
    row.singular={key:single,validate:ajv.compile(c)};
    byKey.set(single,row);
  }
  const autoload=byKey.get('setup_autoload');
  autoload.removeAlias=ajv.compile({...sources.get('remove_autoload').inputSchema,additionalProperties:false});
  byKey.set('remove_autoload',autoload);
  byKey.set('get_editor_performance',byKey.get('get_performance_monitors'));
  byKey.set('is_playing',byKey.get('get_runtime_status'));
  for(const entry of extras)register(entry);
  return {entries,byKey};
}

const controls=[
  ['catalog_groups','List groups, enable or disable groups for this session. Use all to select every group or reset for the original surface.',{action:choice('list','enable','disable','reset'),groups:list(s)}],
  ['catalog_find','Search all commands, including hidden ones, by words from the name, purpose or group. An exact name or up to three matches come with the input schema.',{query:s,group:s,limit:{type:'integer',minimum:1,maximum:400}}],
  ['catalog_call','Run any command found by catalog_find, published or not. args follow its input schema. Prefix standalone. for CLI operations.',{name:s,args:o},['name']]
].map(([name,description,fields,required])=>annotate(name,{name,description,inputSchema:schema(fields,required)}));
const core=['open','status','run_scene','stop_scene','take_screenshot','send_input','get_errors','read_scene'];
// Commands that match every word come first, matches in the name weigh more.
function search(tools,query){
  const words=query.split(/[^\p{L}\p{N}_]+/u).filter(Boolean);
  if(!words.length)return tools;
  const scored=tools.map(t=>{
    const name=t.name.toLowerCase(),text=(t.description+' '+t.group).toLowerCase();
    const hits=words.map(w=>name.includes(w)?3:text.includes(w)?1:0);
    return {t,found:hits.filter(Boolean).length,score:hits.reduce((a,b)=>a+b,0)};
  });
  const best=Math.max(...scored.map(r=>r.found));
  return best?scored.filter(r=>r.found===best).sort((a,b)=>b.score-a.score).map(r=>r.t):[];
}
export function publication(catalog,legacy,notify){
  const rows=[...catalog.entries.values()];
  const groups=[...new Set(rows.map(r=>r.group))].sort();
  const enabled=new Set();
  const hidden=new Set();
  // Compact mode starts with one working loop. Everything else is found through
  // catalog_find and run through catalog_call, so a client that caches its first list loses nothing.
  let compact=false;
  const visible=r=>(compact?core:['open','status','capabilities']).includes(r.key)||!hidden.has(r.group)&&(r.base&&!compact||enabled.has(r.group));
  const handlers=new Map(legacy.map(t=>[t.name,t.handler]));
  for(const [name,handler] of handlers)if(typeof handler!=='function'||catalog.entries.has(name))throw Error('Missing or conflicting handler '+name);
  const offline=legacy.map(({handler,...t})=>annotate(t.name,{...t,description:'Standalone Godot process (outside live editor). '+t.description}));
  const list=()=>[...(compact?[]:offline),...controls,...rows.filter(visible).map(r=>r.tool)];
  const describe=()=>({total:legacy.length+controls.length+rows.length,published:list().length,bridge:allTools.length,groups:groups.map(group=>({group,enabled:enabled.has(group),available:rows.filter(r=>r.group===group).length,published:rows.filter(r=>r.group===group&&visible(r)).length}))});
  const validators=new Map(controls.map(t=>[t.name,ajv.compile(t.inputSchema)]));
  // Codex caches its first inventory even after tools/list_changed.
  let startFull=false;
  function reset(){
    enabled.clear();
    hidden.clear();
    if(startFull)for(const group of groups)enabled.add(group);
  }
  function initialize(client,mode=setting('CATALOG')){
    if(mode&&!['base','all','compact'].includes(mode))console.error('Unknown GODOT_PLUS_CATALOG '+mode+', using base');
    startFull=mode==='all'||(!mode&&/\bcodex(?:\b|_)/i.test(client));
    compact=mode==='compact';
    reset();
  }
  return {list,initialize,async route(name,args,call){
    name=name.replace(/^studio_(groups|find|call)$/,'catalog_$1');
    const validate=validators.get(name);
    if(validate&&!validate(args))throw Error(ajv.errorsText(validate.errors));
    if(name==='catalog_groups'){
      const requested=args.groups??[];
      for(const g of requested)if(g!=='all'&&!groups.includes(g))throw Error('Unknown group '+g);
      if(args.action==='reset')reset();
      if(['enable','disable'].includes(args.action))for(const g of requested.includes('all')?groups:requested)
        if(args.action==='enable'){enabled.add(g);hidden.delete(g);}else{enabled.delete(g);hidden.add(g);}
      if(args.action&&args.action!=='list')await notify();
      return describe();
    }
    if(name==='catalog_find'){
      const q=(args.query??'').toLowerCase();
      const resolved=catalog.entries.get('live_'+q.replace(/^live_/,''))??catalog.byKey.get(q.replace(/^live_/,''));
      const all=[...rows.map(r=>({...r.tool,group:r.group,provider:r.provider,visible:visible(r)})),
        ...controls.map(t=>({...t,group:'catalog',provider:'catalog',visible:true})),
        ...offline.map(t=>({...t,group:'standalone',provider:'cli',visible:!compact}))].filter(t=>!args.group||args.group===t.group);
      const exact=all.filter(t=>t.name===q||t.name===resolved?.tool.name).sort((x,y)=>(y.name===q)-(x.name===q));
      const matches=exact.length||resolved?exact:search(all,q);
      return {total:matches.length,tools:matches.slice(0,args.limit??30).map(t=>matches.length<=3?t:{...t,inputSchema:undefined,description:t.description.slice(0,155)})};
    }
    if(handlers.has(name))return handlers.get(name)(args);
    if(name==='catalog_call'){
      if(args.name.startsWith('standalone.')){
        const handler=handlers.get(args.name.slice(11));
        if(!handler)throw Error('Unknown standalone tool');
        return handler(args.args??{});
      }
      return call(args.name,args.args??{});
    }
    return call(name,args);
  }};
}
