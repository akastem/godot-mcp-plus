import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import { join,resolve,dirname } from 'node:path';
import {fileURLToPath} from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

const tests=dirname(fileURLToPath(import.meta.url));
const dir=resolve(process.argv[2]||'build/qa');
const exe=process.env.GODOT_PATH;
assert(exe && fs.existsSync(exe),'Set GODOT_PATH first');
fs.mkdirSync(dir,{recursive:true});
const root=fs.mkdtempSync(join(dir,'lab-'));
console.log('PROJECT',root);
fs.cpSync(join(tests,'fixture'),root,{recursive:true});
if(process.env.TEST_V1_ADDON){
  fs.cpSync(process.env.TEST_V1_ADDON,join(root,'addons/godot_mcp'),{recursive:true});
}
const entry=resolve(process.argv[3]||join(tests,'../build/index.js'));
const transport=new StdioClientTransport({command:process.execPath,args:[entry],env:{...process.env},stderr:'ignore'});
const client=new Client({name:'godot-live-test',version:'1'},{capabilities:{}});
const history=[];
await client.connect(transport);
const call=async(name,args={},expectError=false)=>{
  const result=await client.callTool({name,arguments:args});
  const raw=result.content[0].text;
  console.log(name,raw.slice(0,440));
  assert.equal(!!result.isError,expectError,raw);
  let body;
  try {body=JSON.parse(raw);} catch {body=raw;}
  const img=result.content.find(c=>c.type==='image');
  if(img) {
    const bytes=Buffer.from(img.data,'base64');
    assert.equal(bytes.subarray(1,4).toString(),'PNG');
    assert(bytes.equals(fs.readFileSync(join(root,(body.resource_path||body.diff_output).slice(6)))));
  }
  history.push({name,args,body,image:!!img,expectError});
  if(!expectError && (name==='live_take_screenshot'||args.diff_output)) assert(img);
  return body;
};
const scene='res://lab.tscn';
const editor={scene_path:scene,node_path:'View'};
const screenshot=id=>call('live_take_screenshot',{save_to:'res://.godot/'+id+'.png'});
try {
  const {tools}=await client.listTools();
  assert.equal(tools.filter(t=>t.name.startsWith('live_')).length,46);
  console.log('TOOLS',tools.length);
  assert((await call('cli_get_godot_version')).includes('4.'));
  await call('live_set_game_camera',{},true);
  await call('live_open',{projectPath:root,scene},true);
  const state=await call('live_open',{projectPath:root,scene,install:true});
  if(process.env.TEST_V1_ADDON){
    assert(['runtime/mcp_runtime.gd','runtime/studio.gd','pro/workbench.gd','pro/watch.gd'].some(f=>fs.existsSync(state.backup+'.original/'+f)));
    assert.equal(fs.readFileSync(join(root,'addons/godot_mcp/.live-version'),'utf8'),'live-probe-1.3.0-v11');
  }
  assert.equal(fs.readFileSync(state.backup,'utf8'),fs.readFileSync(join(tests,'fixture/project.godot'),'utf8'));
  await sleep(2200);
  assert((await call('live_status')).connected);
  assert(JSON.stringify(await call('live_scene_tree_dump')).includes('Amber'));
  const added=await call('live_add_node',{scene_path:scene,node_type:'Marker3D',node_name:'FromMCP',parent_path:'.'});
  assert(added.live_editor_scene);
  await call('live_undo_last',{steps:1});
  assert(!JSON.stringify(await call('live_scene_tree_dump')).includes('FromMCP'));
  const edit=await call('live_set_node_properties',{...editor,properties:{fov:36}});
  assert(edit.live_editor_scene);
  assert(JSON.stringify(await call('live_read_scene',{...editor,properties:['fov']})).includes('36'));
  await call('live_save_scene',{scene_path:scene});
  assert(fs.readFileSync(join(root,'lab.tscn'),'utf8').includes('fov = 36'));
  await call('live_run_scene',{scene,wait_for_runtime:true,startup_timeout_ms:15000});
  await sleep(1200);
  assert((await call('live_status')).runtimeConnected);
  assert(JSON.stringify(await call('live_serialize_runtime_tree',{max_depth:3})).includes('Mint'));
  const camera=await call('live_set_game_camera');
  assert.equal(camera.fov,36);
  const before=await screenshot('before');
  const overlap=await call('live_intersection_scan');
  assert(!overlap.truncated && overlap.physics_pairs.length===1 && overlap.mesh_surface_pairs.length===1);
  assert((await call('live_intersection_scan',{max_edge_tests:1})).truncated);
  const perf=await call('live_performance_measure',{frames:90});
  assert(perf.fps>0 && perf.frame_ms.mean>0 && perf.source_triangles===36 && perf.draw_calls.mean>0 && perf.render_primitives.mean>0);
  const replay=await call('live_replay_input_sequence',{sequence:[true,false].map((pressed,at_frame)=>({at_frame,event:{type:'key',key:'Right',pressed}})),settle_frames:10});
  assert.equal(replay.events_played,2);
  const moves=await call('live_query_runtime_node',{node_path:'/root/Lab',properties:['moves']});
  assert.equal(moves.properties.moves,1);
  const cleared=await call('live_intersection_scan');
  assert(!cleared.truncated && !cleared.physics_pairs.length && !cleared.mesh_surface_pairs.length);
  const after=await screenshot('after');
  const diff=await call('live_compare_screenshots',{baseline:before.resource_path,current:after.resource_path,diff_output:'res://.godot/diff.png'});
  assert(diff.changed_pixels>1000);
  const same=await call('live_compare_screenshots',{baseline:after.resource_path,current:after.resource_path});
  assert.equal(same.changed_pixels,0);
  await call('live_set_game_camera',{position:[1,6,8],look_at:[0,0.5,0],fov:39});
  await call('live_step_frames',{frames:5,mode:'process'});
  assert.equal((await call('live_set_game_camera')).fov,39);
  const changed=await screenshot('camera');
  assert((await call('live_compare_screenshots',{baseline:after.resource_path,current:changed.resource_path})).changed_pixels>1000);
  await call('live_set_game_camera',{position:[0,0,0],look_at:[0,0,0]},true);
  await call('live_set_runtime_property',{node_path:'View',property:'fov',value:42});
  assert.equal((await call('live_set_game_camera')).fov,42);
  for (const pressed of [true,false]) await call('live_send_input',{event:{type:'key',key:'R',pressed}});
  await sleep(250);
  assert.equal((await call('live_intersection_scan')).physics_pairs.length,1);
  const scenario={sequence:[true,false].map((pressed,at_frame)=>({at_frame,event:{type:'key',key:'Right',pressed}})),
    checks:[{node_path:'/root/Lab',property:'moves',equals:1}],min_changed_pixels:1000};
  assert((await call('live_scenario_run',scenario)).passed);
  const negative=await call('live_scenario_run',{...scenario,sequence:[true,false].map((pressed,at_frame)=>({at_frame,event:{type:'key',key:'R',pressed}}))},true);
  assert.equal(negative.passed,false);
  assert.equal(negative.assertions[0].actual,0);
  assert.equal((await call('live_get_errors')).error_count,0);
  await call('live_stop_scene');
  await sleep(900);
  assert(!(await call('live_status')).runtimeConnected);
  assert.equal(new Set(history.filter(v=>!v.expectError&&v.name.startsWith('live_')).map(v=>v.name)).size,23);
  console.log('LIVE PASS');
} finally {
  if(fs.existsSync(join(root,'.godot'))) fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  await sleep(1200);
  fs.writeFileSync(join(root,'results.json'),JSON.stringify(history,null,2));
  await client.close();
}
fs.unlinkSync(join(root,'.godot/finish-test'));
const head=spawnSync(exe,['--headless','--path',root,'--editor','--quit'],{encoding:'utf8',timeout:45000});
const log=head.stdout+head.stderr;
fs.writeFileSync(join(root,'headless.log'),log);
assert(head.status===0 && !/SCRIPT ERROR|ERROR:/.test(log),log);
console.log('HEADLESS PASS', root);
