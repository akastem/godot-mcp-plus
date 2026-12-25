import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import Ajv from 'ajv';

const string={type:'string',minLength:1,maxLength:96};
const code={type:'string',minLength:1,maxLength:100000};
const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const seq=(items,maxItems=16)=>({type:'array',items,minItems:1,maxItems});
const value={anyOf:[{type:'number'},{type:'boolean'},seq({type:'number'},4)]};
const dict=additionalProperties=>({type:'object',propertyNames:{pattern:'^[a-zA-Z_][a-zA-Z_0-9]*$'},maxProperties:32,additionalProperties});
const params=dict(value);
const target={node_path:{type:'string',maxLength:512,minLength:1,description:'MeshInstance3D in current scene'},resource:{type:'string',pattern:'^(material_override|surface_[0-9]+)$',description:'Default material_override'}};
const source={code,params,replace:seq(obj({find:code,with:{type:'string',maxLength:100000}},['find','with']),8)};
const preview={shape:{enum:['scene','sphere','plane']},warmup:{type:'integer',minimum:1,maximum:180}};
const variants=seq(obj({label:string,...source},['label']));
const tools=[];
function tool(name,description,props,required=['node_path']){
  tools.push({name:'live_shader_'+name,description,inputSchema:obj(props,required)});
}
tool('compile_check','Compile trusted Godot shader source on the live renderer and return errors with lines. Pass code or a mesh target. Check compiled.',{...target,code},[]);
tool('preview','Render spatial material in scene (default) or on a lit sphere/plane. Returns PNG and luma, restores target. Code alone supports primitives.',{...target,...source,...preview},[]);
tool('variants','Compare named ShaderMaterial variants. Each starts from original code, optional unique find/with patches and uniform overrides. Saves PNGs, luma and pixel differences.',{...target,...preview,variants},['node_path','variants']);
tool('parameter_sweep','Cartesian product of uniform arrays (max 16 combinations). Render and compare each, then restore.',{...target,...preview,code,grid:dict(seq(value))},['node_path','grid']);
tool('debug_view','Spatial fragment diagnostics. mask or noise uses expression (default ALPHA or texture of sampler named noise_texture). For included fragments pass flattened code.',{...target,...preview,code,view:{enum:['normal','normal_map','depth','uv','mask','noise','custom']},expression:{type:'string',maxLength:512},depth_range:{type:'number',exclusiveMinimum:0,maximum:100000}},['node_path','view']);
tool('benchmark','Profile variants on the full live viewport, no readback during timing. Alternate order between repeats. Freeze camera and simulation. Max 2400 frames.',{...target,variants,frames:{type:'integer',minimum:5,maximum:300},warmup:{type:'integer',minimum:5,maximum:180},repeats:{type:'integer',minimum:1,maximum:8}},['node_path','variants']);
tool('library','Local versioned library shared across projects. Save trusted code or snippet explicitly, fetch by name and optional SHA-256, or list. Does not execute stored source.',{action:{enum:['list','save','get']},name:{type:'string',pattern:'^[a-zA-Z0-9_-]{1,60}$'},kind:{enum:['shader','snippet']},code,sha256:{type:'string',pattern:'^[0-9a-f]{64}$'}},['action']);
tool('hot_reload','Swap a mesh material in RAM after successful compilation. On failure keep previous. action=restore rebinds original material. Never writes shader files.',{...target,...source,action:{enum:['apply','restore']}});
export const shaderTools=tools;
const validator=new Ajv({strict:false});
const checks=new Map(tools.map(t=>[t.name,validator.compile(t.inputSchema)]));
const hash=s=>createHash('sha256').update(s).digest('hex');
function library(a){
  const dir=join(homedir(),'.godot-mcp-shaders');
  if(!fs.existsSync(dir)) fs.mkdirSync(dir,{mode:0o700});
  if(fs.lstatSync(dir).isSymbolicLink())throw Error('Refusing linked library');
  if(a.action!=='list'&&!a.name)throw Error('name required');
  if(a.action==='save'){
    if(!a.code)throw Error('code required');
    const sha256=hash(a.code),kind=a.kind??'shader';
    const file=join(dir,a.name+'.'+sha256+'.'+kind);
    if(!fs.existsSync(file))fs.writeFileSync(file,a.code,{flag:'wx',mode:0o600});
    if(!fs.lstatSync(file).isFile()||hash(fs.readFileSync(file))!==sha256)throw Error('Library integrity check failed');
    return {name:a.name,sha256,kind};
  }
  const items=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isFile()||!/^[\w-]{1,60}\.[a-f0-9]{64}\.(snippet|shader)$/.test(entry.name))continue;
    const [name,sha256,kind]=entry.name.split('.');
    if((a.name&&name!==a.name)||(a.sha256&&sha256!==a.sha256)||(a.kind&&kind!==a.kind))continue;
    items.push({name,sha256,kind});
  }
  if(a.action==='list')return {items};
  if(items.length!==1)throw Error('Expected one matching entry. List versions and specify sha256 or kind.');
  const item=items[0],file=join(dir,[item.name,item.sha256,item.kind].join('.'));
  if(fs.statSync(file).size>400000)throw Error('Oversized source');
  const code=fs.readFileSync(file,'utf8');
  if(hash(code)!==item.sha256)throw Error('Library integrity check failed');
  return {...item,code};
}

function expand(grid){
  let rows=[{}];
  for(const [name,values] of Object.entries(grid)){
    if(rows.length*values.length>16)throw Error('More than 16 combinations');
    rows=rows.flatMap(row=>values.map(v=>({...row,[name]:v})));
  }
  if(!Object.keys(grid).length)throw Error('Empty grid');
  return rows.map((params,i)=>({params,label:'grid-'+i}));
}
function debug(code,a){
  const clean=code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,s=>s.replace(/[^\n]/g,' '));
  const spatial=/\bshader_type\s+spatial\s*;/.exec(clean);
  const fn=/\bvoid\s+fragment\s*\(\s*\)\s*\{/.exec(clean);
  if(!spatial||!fn)throw Error('Expected spatial shader with inline fragment(). Expand includes first.');
  let end=fn.index+fn[0].length,level=1;
  for(;end<clean.length;end++){
    if(clean[end]==='{')level++;
    if(clean[end]==='}'&&--level===0)break;
  }
  if(level||/\breturn\b/.test(clean.slice(fn.index,end)))throw Error('Need a complete single-exit fragment');
  const range=Number(a.depth_range??30).toExponential(7);
  const expr={normal:'normalize(NORMAL)*0.5+0.5',normal_map:'NORMAL_MAP',depth:'clamp(-VERTEX.z/'+range+',0.0,1.0)',uv:'vec3(fract(UV),0.0)',mask:a.expression??'ALPHA',noise:a.expression??'texture(noise_texture,UV).r',custom:a.expression}[a.view];
  if(!expr||/[;{}#]/.test(expr))throw Error('Supply one scalar or vec3 expression');
  const pos=spatial.index+spatial[0].length;
  return code.slice(0,pos)+(/\bunshaded\b/.test(clean)?'':'\nrender_mode unshaded;\n')+
    code.slice(pos,end)+'\nALBEDO=vec3('+expr+'); EMISSION=vec3(0.0);\n'+code.slice(end);
}

export async function shaderCall(name,a,invoke){
  const validate=checks.get(name);
  if(!validate(a))throw Error(validator.errorsText(validate.errors));
  const op=name.slice('live_shader_'.length);
  if(op==='library')return library(a);
  const target={node_path:a.node_path,resource:a.resource};
  if(op==='hot_reload'&&a.action==='restore')return invoke({...target,op:'restore'});
  let base=a.code;
  if(!base)base=(await invoke({...target,op:'source'})).code;
  if(op==='debug_view')base=debug(base,a);
  const rows=a.variants??(a.grid?expand(a.grid):[{label:op,params:a.params,replace:a.replace}]);
  if(new Set(rows.map(v=>v.label)).size!==rows.length)throw Error('Duplicate labels');
  const repeats=a.repeats??1;
  if(op==='benchmark'&&repeats*rows.length*((a.warmup??24)+(a.frames??60))>2400)throw Error('Frame budget exceeded');
  for(const row of rows){
    let s=row.code??base;
    for(const patch of row.replace??[]){
      if(s.split(patch.find).length!==2)throw Error('Patch must match once in '+row.label);
      s=s.replace(patch.find,()=>patch.with);
    }
    if(!s||s.length>100000||s.includes('\0'))throw Error('Invalid shader size or NUL');
    row.code=s;
  }
  const results=[];
  let base64_png;
  let reference;
  for(let i=0;i<repeats;i++){
    for(const row of i%2?[...rows].reverse():rows){
      const r=await invoke({...target,op,shape:a.shape??'scene',warmup:a.warmup,frames:a.frames,params:row.params??{},code:row.code,reference});
      if(op==='compile_check'||op==='hot_reload')return r;
      if(!r.compiled||!r.restored)throw Error(JSON.stringify({label:row.label,...r}));
      if(r.base64_png){base64_png=r.base64_png; delete r.base64_png;}
      reference??=r.image;
      results.push({label:row.label,repeat:i+1,params:row.params??{},sha256:hash(row.code),...r});
    }
  }
  return {results,restored:true,base64_png};
}
