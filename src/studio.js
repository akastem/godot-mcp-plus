import Ajv from 'ajv';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {always,calls,check} from './progress.js';

const text={type:'string',minLength:1,maxLength:320}, bool={type:'boolean'}, num={type:'number'};
const name={...text,pattern:'^[a-zA-Z0-9_-]{1,60}$'};
const count=(maximum,minimum=1)=>({type:'integer',minimum,maximum});
const list=(items,maxItems=48,minItems=1)=>({type:'array',minItems,maxItems,items});
const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const choice=(...values)=>({enum:values});
const v=list(num,3,3),point=list(count(32768,0),2,2);
const region={roi:list(count(32768,0),4,4)};
const node={node_path:text},nodes={paths:list(text,128)},test={expected:text};
const range={frames:count(240,5),warmup:count(180,5)};
const track={...region,frames:count(64,4),warmup:count(180,0),threshold:{type:'number',exclusiveMinimum:0,maximum:255},stride:count(128),yaw_step:{type:'number',minimum:-.02,maximum:.02}};
const focus={focus_index:count(79,0)};
const changes=list(obj({...node,resource:text,properties:{type:'object',minProperties:1,maxProperties:30}},['node_path','properties']));
const variants=list(obj({label:text,changes},['label','changes']),12);
const dry={dry_run:bool}, target={...node,...dry}, id={name};
const vecpair={from:v,to:v};
const tools=[];
function add(n,description,props={},required=[]){
  tools.push({name:'live_'+n,description,inputSchema:obj(props,required)});
}
add('pixel_inspect','Read display color and intersect mesh triangles behind a screen pixel. Ignores alpha, vertex deformation, UI and particles.',{pixel:point,...nodes,...focus},['pixel']);
add('render_debug','Capture a diagnostic viewport. Reflections is a probe cluster view, ssr_delta isolates screen reflections by comparison.',{view:choice('depth','normal','lighting','ssao','reflections','ssr_delta','unshaded','overdraw','cascades','motion'),depth_range:{type:'number',exclusiveMinimum:0},...node},['view']);
add('z_fighting_scan','Sample coincident, nearly parallel triangle hits in screen region. Use paths to restrict mesh geometry.',{...region,stride:count(512),tolerance:num,...nodes,...focus});
add('shadow_analyze','Compare temporal residuals and edge roughness with and without a light’s shadows. Freeze scene.',{...node,...track},['node_path']);
add('motion_analyze','Track initial mesh depth per sampled ray during camera yaw or translation in a static scene. Ignores deformation and subsequent occlusion.',{...track,translation_step:v,...nodes});
add('artifact_bisect','Temporarily isolate named changes one at a time and rank by temporal artifact reduction.',{...track,plane:list(num,4,4),variants},['variants']);
add('scene_search','Filter runtime nodes by name glob, type, material substring, size, distance and current visibility.',{pattern:text,class_name:text,material:text,near:v,radius:num,min_size:num,max_size:num,visible:bool,limit:count(500)});
add('scene_measure','Measure a node of the RUNNING game: its box in world space. With other also the distance of the origins, the gap between the boxes and the angle between the two.',{...node,other:text},['node_path']);
add('object_snap','Drop the bottom of a visual AABB onto static mesh ground along -Y. Defaults to dry run.',{...target,ground:text,height:num,offset:num},['node_path','ground']);
add('placement_validate','Check whether objects float above the ground, sink into it or overlap each other. Compares boxes in world space, so the results are candidates.',{...nodes,ground:text,tolerance:num},['paths']);
add('scene_scatter','Seeded mesh placements on ground, respecting spacing and slope. Clones mesh/material only. Defaults to dry run.',{...target,ground:text,center:v,radius:{type:'number',exclusiveMinimum:0},seed:count(2147483647,0),spacing:num,count:count(200),max_slope:num},['node_path','ground','center','radius','count']);
add('scene_batch_edit','Validate or apply temporary visual property edits. Use transaction to undo. Dry run by default.',{changes,...dry},['changes']);
add('performance_breakdown','Find out which part of the scene costs frame time: hides each given group of nodes in turn and compares with the baseline. Whole viewport timing, groups are not additive.',{groups:list(obj({label:text,...nodes},['label','paths']),10),...range},['groups']);
const ceilings=Object.fromEntries(['visible_primitives','shadow_primitives','visible_draws','shadow_draws'].map(k=>[k,{type:'integer',minimum:0}]));
add('geometry_audit','Find geometry that is too heavy: primitives and draws of the main view and of the shadow passes, the largest shadow casters, directional light splits. Optional p95 budgets. Frame times are included, but for speed alone use live_performance_measure.',{...range,...focus,limit:count(80),min_triangles:count(1000000000,0),budgets:obj(ceilings)});
add('cascade_profile','Compare the shadow cascade modes (1, 2 or 4 splits, 0 = no shadows) of ONE DirectionalLight3D by frame time and shadow geometry. Frozen QA scene only. The light stays on, every trial is restored and the baseline rechecked. Viewport totals, not individual split timings.',{...range,...node,modes:{...list(choice(0,1,2,4),4),uniqueItems:true}},['node_path']);
add('overdraw_analyze','Capture Godot overdraw and estimate bright regions. Relative heat, not exact fragment counts.',region);
add('drawcall_analyze','Find out what causes many draw calls: counters of the viewport, visible surfaces grouped by material, and meshes that could be drawn as instances.');
add('lod_analyze','Find meshes with high source triangle count for projected size and report surface LOD availability.',{min_triangles:count(10000000),max_pixels:num,limit:count(100)});
add('memory_analyze','RenderingServer memory counters and top unique referenced meshes and textures with approximate source bytes.',{limit:count(100)});
add('quality_optimizer','Choose among SEVERAL variants of visual settings: the one closest to the original picture within budget_ms of frame time. For one change use live_fx_compare. Restores every trial. Static camera required.',{variants,...range,budget_ms:{type:'number',exclusiveMinimum:0},max_mae:num},['variants','budget_ms']);
add('game_checkpoint','Save/restore a named checkpoint using the project’s mcp_qa adapter. In-memory only.',{...id,action:choice('save','restore','list')},['action']);
const events=list(obj({at_frame:count(599,0),key:text,pressed:bool,relative:list(num,2,2)},['at_frame']),256);
add('player_record','Record gameplay key transitions, relative mouse motion and camera route. Optional frame-indexed stimulus for tests.',{...id,frames:count(600),events},['name','frames']);
add('player_replay','Replay a recorded input take from the same start, compare camera drift. Optional checkpoint restore.',{...id,checkpoint:name,tolerance:num},['name']);
add('interaction_test','Query actual action at current pose via mcp_qa adapter and compare with expected. Optional use.',{expected:{type:'string'},use:bool});
add('navigation_test','Check world waypoints using the mcp_qa adapter or active NavigationServer map. radii checks spherical clearance. observe an agent with agent_path and frames.',{points:list(v,128,2),tolerance:{...num,minimum:0},adapter:bool,radii:list({...num,exclusiveMinimum:0},8),mask:count(4294967295),agent_path:text,frames:count(600)},['points']);
add('game_regression','Compare runtime properties, image or measurement summaries against named project baselines.',{...id,action:choice('save','compare'),data:{type:'object'},tolerance:num,...region},['name','action']);
add('animation_inspect','Inventory AnimationPlayer clips, skeletons and current transitions, including procedural adapter state.');
add('animation_scrub','Preview clip at seconds and optionally restore playback. Supports mcp_qa procedural animation.',{...node,clip:text,time:{type:'number',minimum:0},restore:bool,adapter:bool},['time']);
const samples={...node,bone:text,frames:count(240,2),floor_y:num,tolerance:num};
add('foot_sliding_check','Track world XZ drift during floor contact. Supply a foot node or Skeleton3D and bone.',samples,['node_path','floor_y']);
add('animation_collision','Sample moving point/bone in specified mesh AABBs, or physics sphere overlaps. Optional mcp_qa path.',{...samples,...nodes,radius:num,adapter:bool});
add('audio_analyze','Decode a local res:// audio stream or player to measure sample peak, RMS, clipping and edge/cut risk.',{...node,stream:{...text,pattern:'^res://[^:]+\\.(ogg|wav|mp3)$'},seconds:count(60)});
add('audio_timeline_record','Record when audio players start, stop, loop or switch the sound, frame by frame, together with animation and gameplay markers.',{frames:count(600),...nodes});
add('transaction','Undo or accept temporary edits in the RUNNING game made by live_scene_batch_edit, live_object_snap and live_scene_scatter, and by nothing else. begin marks a point, rollback returns to it, or undoes all without one. commit accepts, status counts. For the editor use live_undo_last.',{action:choice('begin','rollback','commit','status')},['action']);
add('capabilities_check','Check that client, server and game fit together: which of the expected commands are missing, whether the addon in the running game matches, its Godot version, renderer and graphics card. For problems with the setup use live_status.',{expected:list(text,150)});
const steps=list(obj({tool:name,args:{type:'object'}},['tool']),48);
add('review_run','Execute studio/read-only steps sequentially with optional rollback. Saves results and HTML.',{steps,temporary:bool},['steps']);
add('review_plan','Save, read or run a named JSON plan on this project. Stores versioned plans under .godot.',{...id,action:choice('save','get','run'),steps,temporary:bool},['name','action']);
add('review_report','Generate a local HTML and JSON report from most recent batch or supplied rows.',{rows:list({type:'object'},100),title:text});
export const studioTools=tools;
const ajv=new Ajv({strict:false});
const specs=new Map(tools.map(t=>[t.name.slice(5),ajv.compile(t.inputSchema)]));
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function storage(root){
  if(!root)throw Error('Open a trusted project first');
  const dir=join(root,'.godot','studio');
  for(const d of [join(root,'.godot'),dir]){
    if(!fs.existsSync(d))fs.mkdirSync(d);
    if(!fs.lstatSync(d).isDirectory())throw Error('Refusing linked or invalid review directory');
  }
  return dir;
}
function read(file){
  if(!fs.lstatSync(file).isFile()||fs.statSync(file).size>8000000)throw Error('Invalid review file');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function save(file,data){
  fs.writeFileSync(file,JSON.stringify(data,null,2),{flag:'wx'});
}
let last;
function report(dir,rows,title='Godot · Studio'){
  if(!rows)throw Error('Run live_review_run first');
  const file=join(dir,randomUUID());
  save(file+'.json',rows);
  const items=rows.map((r,i)=>{
    const data=JSON.stringify(r,null,2);
    const images=[...new Set(data.match(/res:\/\/\.godot\/live-frames\/[\w-]+\.png/g)??[])];
    return '<section><h2>'+esc((i+1)+' · '+(r.tool??'Sample'))+'</h2>'+images.map(p=>'<a href="../'+p.slice(13)+'"><img loading="lazy" src="../'+p.slice(13)+'"></a>').join('')+'<details><summary>JSON</summary><pre>'+esc(data)+'</pre></details></section>';
  }).join('');
  fs.writeFileSync(file+'.html','<!doctype html><meta charset=utf-8><title>'+esc(title)+'</title><style>body{background:#122130;color:#dbecff;max-width:1100px;margin:auto;font:16px system-ui}section{border-top:1px solid #536576;padding:12px}img{width:46%;margin:1%}summary{color:#7de3ca;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>'+esc(title)+'</h1>'+items,{flag:'wx'});
  return {html:file+'.html',json:file+'.json'};
}
const readonly=new Set(['take_screenshot','fx_inspect','light_meter','flicker_measure','gpu_profile','light_inventory','performance_measure']);
export async function studioCall(op,a,env){
  const valid=specs.get(op);
  if(!valid(a))throw Error(ajv.errorsText(valid.errors));
  const {invoke,root,names,ready,legacy}=env;
  if(op==='capabilities_check'){
    const missing=(a.expected??[]).filter(n=>!names.includes(n));
    const runtime=ready?await invoke(op,{}):null;
    return {version:7,live_tools:names.length,signature:createHash('sha256').update(names.slice().sort().join()).digest('hex'),missing,runtime,compatible:!missing.length&&(!ready||runtime?.protocol===7)};
  }
  if(!root)throw Error('Call live_open first');
  if(!ready&&!['review_run','review_plan','review_report'].includes(op))throw Error('Start live_run_scene first');
  const dir=storage(root);
  if(op==='review_report')return report(dir,a.rows??(last?.dir===dir?last.rows:null),a.title);
  if(op==='review_plan'||op==='review_run'){
    let steps=a.steps;
    if(op==='review_plan'){
      const file=join(dir,'plan-'+a.name+'.json');
      if(a.action!=='save'){
        const plan=read(file);
        if(a.action==='get')return plan;
        steps=plan.steps;
        a.temporary??=plan.temporary;
      }
    }
    if(!specs.get('review_run')({steps,temporary:a.temporary}))throw Error('Invalid plan');
    const temporary=a.temporary!==false;
    for(const s of steps){
      const validate=specs.get(s.tool);
      const external=env.resolve(s.tool);
      if(!validate&&!readonly.has(s.tool)){
        if(!external||external.provider==='dap'||(external.provider==='studio'&&!external.key.startsWith('shader_')&&external.key!=='scenario_run'))throw Error('Unsupported step '+s.tool);
        if(!external.validate(s.args??{}))throw Error(s.tool+' '+JSON.stringify(external.validate.errors));
        // Only its input changes the game.
        const reads=external.tool.annotations?.readOnlyHint||external.key==='script_profile'&&!s.args?.sequence;
        if(temporary&&(!reads||['await_condition','monitor_properties'].includes(external.key)&&s.args?.setup_code||s.args?.apply||s.args?.save_to))throw Error('Use temporary=false for '+s.tool);
      }
      if(['review_run','review_plan','review_report','transaction'].includes(s.tool))throw Error('Unsupported step '+s.tool);
      if(validate&&!validate(s.args??{}))throw Error(s.tool+' '+ajv.errorsText(validate.errors));
      if(temporary&&(['player_record','player_replay','game_checkpoint','game_regression'].includes(s.tool)||s.args?.use||s.tool==='animation_scrub'&&s.args?.restore===false))throw Error('Use temporary=false for stateful step '+s.tool);
    }
    if(a.action==='save'){
      const file=join(dir,'plan-'+a.name+'.json');
      save(file,{steps,temporary});return {file,count:steps.length};
    }
    const rows=[];
    let restored=null;
    if(temporary&&ready)await invoke('transaction',{action:'begin'});
    try{
      for(const [i,s] of steps.entries()){
        check();
        calls.getStore()?.step(i,steps.length,s.tool);
        const args=s.args??{};
        const data=readonly.has(s.tool)?await legacy(s.tool,args):specs.has(s.tool)?await studioCall(s.tool,args,env):await env.run(s.tool,args);
        rows.push({tool:s.tool,args,data});
      }
    }finally{
      if(temporary&&ready)restored=(await always(()=>invoke('transaction',{action:'rollback'}))).restored;
      last={dir,rows};
    }
    if(restored===false)throw Error('Incomplete rollback');
    return {rows,passed:rows.every(({data:d})=>d.ok!==false&&d.all_ok!==false&&(!d.verdict||d.verdict==='passes')&&d.passed!==false&&d.pass!==false&&d.all_passed!==false&&d.valid!==false&&d.status!=='running'&&d.status!=='started'),restored,...report(dir,rows)};
  }
  if(op==='game_regression'){
    const file=join(dir,'reference-'+a.name+'.json');
    if(a.data){
      if(a.action==='save'){save(file,a.data);return {file};}
      const differences=[];
      const diff=(x,y,k)=>{
        if(typeof x==='number'&&typeof y==='number'&&Math.abs(x-y)<=(a.tolerance??0))return;
        if(x&&y&&typeof x==='object'&&typeof y==='object'&&Array.isArray(x)===Array.isArray(y)){
          for(const key of new Set([...Object.keys(x),...Object.keys(y)]))diff(x[key],y[key],k+'.'+key);
        }else if(x!==y)differences.push({path:k,before:x,after:y});
      };
      diff(read(file),a.data,'root');
      return {passed:!differences.length,differences:differences.slice(0,100)};
    }
  }
  if(op==='cascade_profile'){
    const {modes=[0,1,2,4],...opts}=a;
    const run=async mode=>{
      const r=await invoke(op,{...opts,mode});
      if(!r.restored)throw Error('Incomplete directional shadow rollback');
      return r;
    };
    const baseline=await run(-1);
    const before=await legacy('take_screenshot',{});
    const rows=[{...baseline,label:'baseline'}];
    for(const mode of modes){
      if(mode!==baseline.original.cascades)rows.push({...await run(mode),label:mode?'splits_'+mode:'shadows_off'});
    }
    rows.push({...await run(-1),label:'control'});
    const after=await legacy('take_screenshot',{});
    const control_image=await legacy('compare_screenshots',{baseline:before.resource_path,current:after.resource_path,tolerance:0,return_base64:false});
    if(!Number.isInteger(control_image.changed_pixels))throw Error('Missing control image comparison');
    for(const r of rows){
      if(JSON.stringify(r.camera)!==JSON.stringify(baseline.camera))throw Error('Camera changed between trials');
      if(JSON.stringify(r.original)!==JSON.stringify(baseline.original))throw Error('Light changed between trials');
      r.delta_ms=r.profile.frame_ms.mean-baseline.profile.frame_ms.mean;
      r.delta_shadow_primitives=r.counters.shadow_primitives.mean-baseline.counters.shadow_primitives.mean;
    }
    return {rows,restored:true,control_image,control_drift_ms:rows.at(-1).delta_ms,basis:'Whole viewport, conditional on frozen camera and simulation. Compare control drift before attributing deltas.'};
  }
  if(op==='audio_analyze'&&a.stream&&/\\|\.\./.test(a.stream))throw Error('Invalid audio path');
  if(op==='artifact_bisect'||op==='quality_optimizer'||op==='performance_breakdown'){
    const profiles=a.groups??a.variants;
    const rows=[];
    for(const v of [null,...profiles]){
      const r=await invoke(op,{...a,groups:undefined,variants:undefined,variant:v});
      if(!r.restored)throw Error('Incomplete trial rollback');
      rows.push({...r,label:v?.label??'baseline'});
    }
    const metric=r=>op==='artifact_bisect'?r.flicker.mean:r.profile.frame_ms.mean;
    for(const r of rows)r.delta=metric(r)-metric(rows[0]);
    const ranked=rows.filter(r=>op!=='quality_optimizer'||metric(r)<=a.budget_ms&&r.mae<=(a.max_mae??255)).sort((x,y)=>op==='quality_optimizer'?x.mae-y.mae||metric(x)-metric(y):metric(x)-metric(y));
    return {rows,best:ranked[0]?.label??null,restored:true};
  }
  const data=await invoke(op,a);
  if(a.focus_index!==undefined){
    const hits=data.hits??data.source?.top??data.near_pairs?.flatMap(pair=>pair.pair.map(node=>({node})))??[];
    const hit=hits[a.focus_index];
    if(!hit)data.focus={matched:false,reason:'No hit at this index'};
    else{
      const path=hit.node_path??hit.node;
      data.focus=await env.run('focus_node',{node_path:path,from_game:true,...(hit.position?{position:hit.position}:{})});
    }
  }
  return data;
}
