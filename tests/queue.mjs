// Calls made during a measurement wait for it. Batch operations accept published names.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','queue-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const client=new Client({name:'queue-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'pipe'}));
const call=async(name,args={})=>{
  const r=await client.callTool({name:'live_'+name,arguments:args});
  assert(!r.isError,name+' '+r.content[0].text.slice(0,400));
  return JSON.parse(r.content[0].text);
};
const scene='res://lab.tscn';
try{
  await call('open',{projectPath:root,scene,install:true});
  const built=await client.callTool({name:'catalog_call',arguments:{name:'live_batch_execute',args:{operations:[
    {tool:'live_add_node',args:{scene_path:scene,node_name:'QueueNode',node_type:'Node3D'}},
    {tool:'set_node_properties',args:{scene_path:scene,node_path:'QueueNode',properties:{visible:false}}}],stop_on_error:true}}});
  assert(!built.isError,built.content[0].text);
  await call('save_scene');
  await call('run_scene',{scene});
  const order=[];
  const [profile,tree,shot]=await Promise.all([
    call('gpu_profile',{frames:60,warmup:10}).then(r=>(order.push('profile'),r)),
    call('serialize_runtime_tree',{}).then(r=>(order.push('tree'),r)),
    call('take_screenshot',{return_base64:false}).then(r=>(order.push('shot'),r))]);
  assert(profile&&tree&&shot);
  assert.equal(order[0],'profile');
  const batch=await call('batch',{steps:[{tool:'read_scene',args:{scene_path:scene}},{tool:'get_errors'},{tool:'serialize_runtime_tree'},{tool:'gpu_profile',args:{frames:20,warmup:5}}]});
  assert.equal(batch.passed,true);
  assert.equal(batch.restored,true);
  assert(JSON.stringify(batch.rows[0]).includes('QueueNode'));
  await call('stop_scene');
  console.log('QUEUE PASS');
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await new Promise(r=>setTimeout(r,250));if(!(await call('status')).editorRunning)break;}
  await client.close();
}
