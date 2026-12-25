import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

const tests=dirname(fileURLToPath(import.meta.url));
const dir=resolve(process.argv[2]||'live-results');
fs.mkdirSync(dir,{recursive:true});
const root=fs.mkdtempSync(join(dir,'shaders-'));
console.log('PROJECT',root);
fs.cpSync(join(tests,'fixture'),root,{recursive:true});
const scene='res://lab.tscn';
const client=new Client({name:'shader-lab-test',version:'1'},{capabilities:{}});
const history=[];
await client.connect(new StdioClientTransport({command:process.execPath,args:[join(tests,'../build/index.js')],env:{...process.env,HOME:root,USERPROFILE:root},stderr:'ignore'}));
async function call(tool,args={},fail=false) {
  const r=await client.callTool({name:'live_shader_'+tool,arguments:args});
  const raw=r.content[0].text;
  console.log(tool,raw.slice(0,175));
  assert.equal(!!r.isError,fail,raw.slice(0,400));
  if(fail)return;
  const data=JSON.parse(raw);
  history.push({tool,data});
  if(tool==='preview'||tool==='debug_view')assert.equal(r.content[1]?.type,'image');
  return data;
}
const code='shader_type spatial;\nuniform float gain=0.5;\nvoid fragment(){ ALBEDO=vec3(gain); }';
const bad='shader_type spatial;\nvoid fragment(){\n ALBEDO=unknown_symbol;\n}';
const target={node_path:'Mint/Mesh',resource:'surface_0'};
const name='test_snow';
try {
  assert.equal((await client.listTools()).tools.filter(t=>t.name.startsWith('live_shader_')).length,8);
  const saved=await call('library',{action:'save',code,name});
  assert.equal((await call('library',{action:'get',...saved})).code,code);
  assert((await call('library',{action:'list',name})).items.length);
  await call('library',{action:'get',name:'../bad'},true);
  const run=async (tool,args)=>{const r=await client.callTool({name:'live_'+tool,arguments:args});assert(!r.isError,r.content[0].text)};
  await run('open',{projectPath:root,scene,install:true});
  await sleep(2200);
  await run('run_scene',{scene,wait_for_runtime:true});
  await sleep(1200);
  assert((await call('compile_check',{code})).compiled);
  assert((await call('hot_reload',{...target,code})).applied);
  await call('preview',{...target,shape:'sphere'});
  await call('debug_view',{...target,view:'normal'});
  const variants=[{label:'base'},{label:'dark',params:{gain:.1}}];
  assert((await call('variants',{...target,variants})).results[1].mae_luma_vs_first>0);
  assert.equal((await call('parameter_sweep',{...target,grid:{gain:[0,.5,1]}})).results.length,3);
  await call('parameter_sweep',{...target,grid:{a:[1,2,3,4,5],b:[1,2,3,4]}},true);
  await call('preview',{...target,params:{missing:1}},true);
  assert((await call('benchmark',{...target,frames:18,variants})).results.every(x=>x.profile.frame_ms.n===18));
  const broken=await call('compile_check',{code:bad});
  assert(!broken.compiled&&broken.diagnostics.some(x=>x.line===3));
  assert(!(await call('hot_reload',{...target,code:bad})).compiled);
  assert((await call('compile_check',target)).compiled);
  assert((await call('hot_reload',{...target,action:'restore'})).restored);
  await call('compile_check',target,true);
  console.log('SHADER LAB PASS');
} finally {
  await client.callTool({name:'live_stop_scene',arguments:{}}).catch(()=>{});
  await sleep(650);
  if(fs.existsSync(join(root,'.godot')))fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  fs.writeFileSync(join(root,'trace.json'),JSON.stringify(history,null,2));
  await sleep(1300);
  await client.close();
}
