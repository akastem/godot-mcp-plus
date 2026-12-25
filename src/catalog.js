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
function add(group,key,description,fields,required=[],provider='workbench'){
  extras.push({group,key,provider,tool:{name:'live_'+key,description,inputSchema:schema(fields,required)}});
}
add('editor','wait_for_import','Wait for the current source versions, import outputs and idle editor. Pass paths, optionally async=true, then poll with job_id.',{paths:list(s),scan:b,timeout_sec:n,async:b,job_id:s});
add('editor','get_unsaved_state','List unsaved scenes, scripts and resources.');
add('editor','get_editor_camera','Read the 3D editor viewport, distinct from the running game.');
add('editor','set_editor_camera','Position the editor 3D view and report actual pose.',{position:vec,rotation_degrees:vec,look_at:vec,fov:n});
add('editor','focus_node','Frame a Node3D in the editor. Use a scene-relative path. from_game reports runtime-only paths.',{...node,view:s,from_game:b,position:vec},['node_path']);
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
add('analysis','project_audit','Aggregate dependencies, signal flow, missing files, unused assets and optional scene integrity.',{include_addons:b,scene_path:s},[],'aggregate');

const aliases=new Map([
  ['modify_node_property','set_node_properties'],
  ['validate_script','validate_scripts'],
  ['assert_node_property','run_scene_assertions']
]);
const renamed=new Map([['get_node_properties','node_property_defaults'],['validate_references','validate_script_references'],['batch_scene_edit','editor_batch_edit'],['rename_symbol_project_wide','rename_symbol_text'],['generate_2d_asset','render_svg_asset']]);
const folded=new Map([['is_playing','get_runtime_status'],['remove_autoload','setup_autoload'],['get_editor_performance','get_performance_monitors']]);
export const canonical=key=>'live_'+(renamed.get(key)??aliases.get(key)??folded.get(key)??key);
const adapter=key=>key.startsWith('gd_')?'lsp':key.startsWith('debug_')?'dap':
  ['find_unused_resources','get_project_statistics'].includes(key)?'scan':
  key==='map_project'?'map':RUNTIME_ONLY_TOOLS.has(key)?'runtime':key==='list_signal_connections'?'dual':'editor';
const notes={
  export_project:'Start a shadow workspace export. Use a .pck path for a data pack or the platform executable extension for a full build. Poll live_get_export_status.',
  restart_editor:'Restart the managed Godot editor and disconnect briefly. Poll live_status for reconnection.',
  node_property_defaults:'Instantiate a temporary Node of this type and list editable properties with their default values.',
  validate_script_references:'Check literal group names, input actions and signal names in GDScript. For file paths use live_find_broken_references.',
  save_scene:'Save the active editor scene only after import settles and conflicts are checked. Pass scene_path to pin the target, or first select the scene with live_open_in_godot.',
  editor_batch_edit:'Apply structural edits to one scene in the editor or on disk. For temporary runtime edits use live_scene_batch_edit.',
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
    register({key,tool,base:true,group:sources.has(key)?toolsetOf(key):key.startsWith('shader_')?'shaders':'studio',provider:sources.has(key)?adapter(key):'studio'});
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
    if(!aliases.has(key))register({key,tool,group,provider:adapter(key)});
  }
  for(const [single,multi] of aliases){
    const row=byKey.get(multi),singular=sources.get(single);
    const a=structuredClone(row.tool.inputSchema),c=structuredClone(singular.inputSchema);
    a.additionalProperties=false;c.additionalProperties=false;
    const combined={type:'object',properties:{...a.properties,...c.properties},oneOf:[a,c]};
    // validate_scripts also accepts {}. A path selects the single-file handler.
    // Several client APIs reject oneOf at the top level, so it stays in the validator.
    row.tool=translate(row.key,{...row.tool,inputSchema:{type:'object',properties:combined.properties}});
    row.tool.description+=' Also accepts a single operation using '+Object.keys(c.properties).join(', ')+'.';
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
  ['catalog_find','Search all commands, including hidden groups. Supply an exact name to retrieve its input schema.',{query:s,group:s,limit:{type:'integer',minimum:1,maximum:400}}],
  ['catalog_call','Invoke a registered live tool by name even when the client caches tools/list. Prefix standalone. for CLI operations.',{name:s,args:o},['name']]
].map(([name,description,fields,required])=>annotate(name,{name,description,inputSchema:schema(fields,required)}));
export function publication(catalog,legacy,notify){
  const rows=[...catalog.entries.values()];
  const groups=[...new Set(rows.map(r=>r.group))].sort();
  const enabled=new Set();
  const hidden=new Set();
  const visible=r=>['open','status','capabilities'].includes(r.key)||!hidden.has(r.group)&&(r.base||enabled.has(r.group));
  const handlers=new Map(legacy.map(t=>[t.name,t.handler]));
  for(const [name,handler] of handlers)if(typeof handler!=='function'||catalog.entries.has(name))throw Error('Missing or conflicting handler '+name);
  const offline=legacy.map(({handler,...t})=>annotate(t.name,{...t,description:'Standalone Godot process (outside live editor). '+t.description}));
  const list=()=>[...offline,...controls,...rows.filter(visible).map(r=>r.tool)];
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
    startFull=mode==='all'||(!mode&&/\bcodex(?:\b|_)/i.test(client));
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
      const matches=[...rows.map(r=>({...r.tool,group:r.group,provider:r.provider,visible:visible(r)})),
        ...controls.map(t=>({...t,group:'catalog',provider:'catalog',visible:true})),
        ...offline.map(t=>({...t,group:'standalone',provider:'cli',visible:true}))].filter(t=>
          (!args.group||args.group===t.group)&&(t.name===q||(resolved?t.name===resolved.tool.name:[t.name,t.description].join(' ').toLowerCase().includes(q))));
      return {total:matches.length,tools:matches.slice(0,args.limit??30).map(t=>resolved||t.name===q?t:{...t,inputSchema:undefined,description:t.description.slice(0,155)})};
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
