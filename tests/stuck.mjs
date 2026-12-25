// Nothing stays blocked: a failed test job, a vector in live_watch, a breakpoint during a measurement.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','stuck-'));
fs.cpSync('tests/fixture',root,{recursive:true});
fs.mkdirSync(join(root,'addons/gdUnit4/bin'),{recursive:true});
fs.writeFileSync(join(root,'addons/gdUnit4/bin/GdUnitCmdTool.gd'),'extends SceneTree\n');
console.log('PROJECT',root);
const client=new Client({name:'stuck-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:70000});return {error:!!r.isError,text:r.content[0].text};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,500));return JSON.parse(r.text);};
const timed=async(what,limit,run)=>{const start=Date.now(),r=await run(),ms=Date.now()-start;console.log(what,ms+' ms');assert(ms<limit,what+' took '+ms+' ms');return r;};
const scene='res://lab.tscn',path='res://lab.gd';
const line=fs.readFileSync(join(root,'lab.gd'),'utf8').split('\n').findIndex(l=>l.includes('position.x += 1.3'))+1;
const press={sequence:[{at_frame:0,event:{type:'key',key:'Right',pressed:true}},{at_frame:1,event:{type:'key',key:'Right',pressed:false}}],settle_frames:5};
try{
  await call('open',{projectPath:root,scene,install:true});
  assert((await raw('run_gut_tests',{framework:'gdunit4',async:true,test_dir:'res://nope'})).error);
  const {job_id}=await call('wait_for_import',{paths:[path],async:true});
  assert(job_id);
  for(let i=0;(await call('wait_for_import',{job_id})).status==='running';i++){assert(i<60);await sleep(250);}
  await call('wait_for_import',{paths:[path],async:true});

  await call('run_scene',{scene});
  const watch=equals=>timed('watch',10000,()=>call('watch',{node_path:'/root/Lab/Amber',frames:3,properties:['position'],until:{property:'position',equals}}));
  const {position:p}=(await call('query_runtime_node',{node_path:'/root/Lab/Amber',properties:['position']})).properties;
  assert.equal((await watch([p.x,p.y,p.z])).passed,true);
  assert.equal((await watch(p)).passed,true);
  for(const other of [[0,0,0],[1],'text',null,5])assert.equal((await watch(other)).passed,false);
  await call('stop_scene');

  await call('debug_set_breakpoints',{path,lines:[line]});
  await call('debug_launch',{scene,wait_ms:4000});
  let scenario=raw('scenario_run',press);
  await sleep(1500);
  const stack=await timed('stack trace on a breakpoint',5000,()=>call('debug_stack_trace'));
  assert.equal(stack.frames[0].line,line);
  await timed('continue',15000,()=>call('debug_continue'));
  await scenario;
  await call('send_input',{type:'key',key:'Right',pressed:false}).catch(()=>{});
  scenario=raw('scenario_run',press);
  await sleep(1500);
  await timed('stop on a breakpoint',20000,()=>call('stop_scene'));
  assert.equal((await timed('scenario ends',5000,()=>scenario)).error,true);
  await call('debug_set_breakpoints',{path,lines:[]});

  // A game that runs normally is still not stopped in the middle of a measurement.
  await call('run_scene',{scene});
  const order=[];
  await Promise.all([call('gpu_profile',{frames:100,warmup:20}).then(()=>order.push('profile')),call('stop_scene').then(()=>order.push('stop'))]);
  assert.deepEqual(order,['profile','stop']);
  console.log('STUCK PASS');
}finally{
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;i<60&&(await call('status')).editorRunning;i++)await sleep(250);
  await client.close();
}
