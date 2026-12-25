// Compact mode: a short first list from which every command can still be found and called.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import assert from 'node:assert/strict';
async function connect(mode){
  const client=new Client({name:'compact-test',version:'1'},{capabilities:{}});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env,GODOT_PLUS_CATALOG:mode},stderr:'ignore'}));
  const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args});return {error:r.isError===true,text:r.content[0].text};};
  return {client,call,json:async(n,a)=>JSON.parse((await call(n,a)).text),list:async()=>(await client.listTools()).tools};
}
const size=t=>Math.round(JSON.stringify(t).length/4);
const [compact,all]=await Promise.all(['compact','all'].map(connect));
try{
  const small=await compact.list(),full=await all.list();
  assert(small.length>=10&&small.length<=12,String(small.length));
  assert(size(small)<4000,String(size(small)));
  assert(JSON.stringify(small).includes('live_step_frames (via catalog_call)'));
  assert(compact.client.getInstructions().includes('catalog_find'));
  for(const t of full){
    const found=await compact.json('catalog_find',{query:t.name});
    assert(found.tools[0].name===t.name&&found.tools[0].inputSchema,t.name);
  }
  for(const [query,name] of [['collision layer name','live_get_collision_info'],['breakpoint','live_debug_set_breakpoints'],['overdraw','live_overdraw_analyze'],['record bug','live_repro_record'],
    ['picture flickers when the camera turns','live_flicker_measure'],['walking feet slide','live_foot_sliding_check'],['why is the game slow','live_performance_measure'],
    ['objects floating above the ground','live_placement_validate'],['brightness of the picture','live_light_meter'],['too many draw calls','live_drawcall_analyze']]){
    const names=(await compact.json('catalog_find',{query})).tools.map(t=>t.name);
    assert(names.slice(0,3).includes(name),query+' -> '+names.slice(0,8));
  }
  // The first answer must be the right one where the wrong one does damage.
  for(const [query,name] of [['delete node','live_remove_node'],['delete a node from the scene','live_remove_node'],['remove node','live_remove_node'],['delete file','live_delete_file'],['rename node','live_rename_node'],
    ['read script','live_read_file'],['edit script','live_edit_script'],['create script','live_create_script']]){
    const names=(await compact.json('catalog_find',{query})).tools.map(t=>t.name);
    assert.equal(names[0],name,query+' -> '+names.slice(0,4));
  }
  // Its description names every topic, so it would match almost any question.
  assert(!(await compact.json('catalog_find',{query:'overlap'})).tools.some(t=>t.name.startsWith('catalog_')));
  // An unpublished command is reached and fails on its own terms, not as unknown.
  const reply=await compact.call('catalog_call',{name:'live_get_collision_info',args:{}});
  assert(reply.error&&/live_open/.test(reply.text),reply.text);
  const cli=await compact.call('catalog_call',{name:'cli_get_project_info',args:{projectPath:'C:/missing-project'}});
  assert(cli.error&&!/Unknown/.test(cli.text),cli.text);
  await compact.json('catalog_groups',{action:'enable',groups:['physics']});
  assert((await compact.list()).length>small.length);
  await compact.json('catalog_groups',{action:'reset'});
  assert.equal((await compact.list()).length,small.length);
  console.log('COMPACT PASS',{compact:small.length,tokens:size(small),full:full.length,fullTokens:size(full)});
}finally{await Promise.all([compact.client.close(),all.client.close()]);}
