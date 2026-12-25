// Pipe the server registration of a client (JSON) into this test. Never log the environment.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const config=JSON.parse(fs.readFileSync(0,'utf8').trim());
assert(config.enabled && config.name==='godot');
const {command,args,env,cwd,type}=config.transport;
assert.equal(type,'stdio');
assert.equal(resolve(args[0]),resolve('build/index.js'));
const expected=new Set();
for(const line of fs.readFileSync('docs/CATALOG.md','utf8').split(/\r?\n/)){
 if(!/^\| [a-z]/.test(line))continue;
 const [,first,second]=line.split('|').map(f=>f.trim());
 expected.add(second.startsWith('live_')?second:first);
}
assert.equal(expected.size,329);
let previous;
for(let session=1;session<=2;session++){
 const client=new Client({name:'reconnect-test',version:'1'},{capabilities:{}});
 const transport=new StdioClientTransport({command,args,env:{...process.env,...env},cwd:cwd??undefined,stderr:'ignore'});
 await client.connect(transport);
 try{
   async function groups(params={}){
     const result=await client.callTool({name:'catalog_groups',arguments:params});
     assert(!result.isError,result.content[0].text);
     return JSON.parse(result.content[0].text);
   }
   const initial=await groups();
   const base=(await client.listTools()).tools;
   assert.equal(base.length,329);
   assert.equal(initial.published,329);
   assert.deepEqual(new Set(base.map(t=>t.name)),expected);
   const compact=await groups({action:'disable',groups:['all']});
   assert(compact.published<329);
   assert.equal((await groups({action:'reset'})).published,329);
   assert.equal(initial.total,329);
   const full=await groups({action:'enable',groups:['all']});
   const tools=(await client.listTools()).tools;
   assert.equal(full.published,329);
   assert.equal(tools.length,329);
   assert.deepEqual(new Set(tools.map(t=>t.name)),expected);
   for(const t of tools){
     assert(t.description && t.inputSchema.type==='object',t.name);
     assert(!config.disabled_tools?.includes(t.name),t.name);
     assert(!config.enabled_tools || config.enabled_tools.includes(t.name),t.name);
   }
   if(previous)assert.deepEqual(tools,previous);
   previous=tools;
   const version=await client.callTool({name:'cli_get_godot_version',arguments:{}});
   assert(!version.isError,version.content[0].text);
   console.log({session,base:base.length,all:tools.length,unique:expected.size,bridge:full.bridge,godot:version.content[0].text});
 }finally{await client.close()}
}
