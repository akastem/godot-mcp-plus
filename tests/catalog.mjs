import fs from 'node:fs';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {allTools} from 'godot-mcp-bridge/dist/tools/index.js';
import {catalog} from '../build/live.js';

const read=f=>fs.readFileSync(f,'utf8').replaceAll('\r\n','\n');
const bridge='node_modules/godot-mcp-bridge/';
const addon=bridge+'bundled-addon/godot_mcp/';
const executor=read(addon+'tool_executor.gd');
const code=read('src/index.ts');
const sources=new Map();
function location(file,pattern){
 const source=sources.get(file)??read(file);
 sources.set(file,source);
 const offset=source.search(pattern);
 assert(offset>=0,file+' '+pattern);
 return file+'#L'+source.slice(0,offset).split('\n').length;
}
function handler(key,provider){
 if(provider==='lsp'||provider==='dap')return location(bridge+'dist/'+(provider==='lsp'?'lsp':'debug')+'-session.js',"['\"]"+key+"['\"]");
 if(provider==='scan')return location(bridge+'dist/project-scan.js',key==='find_unused_resources'?'function findUnusedResources':'function projectStatistics');
 if(provider==='runtime')return location(addon+'runtime/mcp_runtime.gd','"'+key+'"');
 if(key==='save_scene')return location('vendor/pro/commands/scene_commands.gd','func _save_scene');
 if(key==='batch_execute')return location(addon+'tool_executor.gd','func _batch_execute');
 const entry=executor.match(new RegExp('"'+key+'": \\[_(\\w+), &"(\\w+)"'));
 assert(entry,key);
 const file=executor.match(new RegExp('_'+entry[1]+' = preload\\("res://addons/godot_mcp/([^"]+)"'))[1];
 return location(addon+file,'func '+entry[2]+'\\(');
}
const client=new Client({name:'catalog-test',version:'1'},{capabilities:{}});
const transport=new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env,GODOT_PLUS_CATALOG:'base'},stderr:'ignore'});
const call=async(name,args={})=>{
 const result=await client.callTool({name,arguments:args});
 assert(!result.isError,result.content[0].text);
 return JSON.parse(result.content[0].text);
};
const list=async()=> (await client.listTools()).tools;
await client.connect(transport);
try{
 const base=await list();
 // A command joins or leaves the default list on purpose, see base in src/catalog.js.
 assert.equal(base.length,53);
 const groups=(await call('catalog_groups')).groups.map(g=>g.group);
 for(const group of groups){
   await call('catalog_groups',{action:'enable',groups:[group]});
   const names=new Set((await list()).map(t=>t.name));
   for(const r of catalog.entries.values())if(r.group===group)assert(names.has(r.tool.name),r.key);
   if(group==='cli')assert.equal([...names].filter(n=>n.startsWith('cli_')).length,14);
   await call('catalog_groups',{action:'disable',groups:[group]});
   for(const t of await list())if(!['live_open','live_status'].includes(t.name))assert.notEqual(catalog.entries.get(t.name)?.group,group);
 }
 await call('catalog_groups',{action:'enable',groups:['all']});
 const full=await list();
 const published=new Map(full.map(t=>[t.name,t]));
 assert.equal(published.size,full.length);
 assert.equal(full.length,329);
 // Hints drive permissions and parallel calls in clients. Texts may only name real tools.
 const known=new Set([...full.map(t=>t.name),...allTools.map(t=>t.name)]);
 for(const t of [...full,...base]){
   assert.equal(typeof t.annotations?.readOnlyHint,'boolean',t.name+' has no annotations');
   assert(!['oneOf','anyOf','allOf'].some(k=>k in t.inputSchema),t.name+' has a combinator at the top level');
   const text=JSON.stringify([t.description,t.inputSchema]);
   for(const [word] of text.matchAll(/\blive_[a-z0-9_]+\b/g))assert(known.has(word)||/_$/.test(word),t.name+' mentions '+word);
   assert(!/get_guide|enable_toolset|find_tools|get_godot_status/.test(text),t.name+' mentions a tool that is not published');
 }
 // A command outside the list is named together with the way to reach it.
 const unreachable=tools=>{
   const listed=new Set(tools.map(t=>t.name));
   return tools.flatMap(t=>[...JSON.stringify([t.description,t.inputSchema]).matchAll(/\b(live_[a-z0-9_]+)\b( \(via catalog_call\))?/g)]
     .filter(([,word,marked])=>published.has(word)&&listed.has(word)===!!marked).map(([,word])=>t.name+' -> '+word));
 };
 assert.deepEqual(unreachable(base),[]);
 assert.deepEqual(unreachable(full),[]);
 assert(JSON.stringify(base).includes('live_fx_edit (via catalog_call)'));
 const cached=new Client({name:'codex',version:'1'},{capabilities:{}});
 await cached.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env,GODOT_PLUS_CATALOG:''},stderr:'ignore'}));
 try{
   assert.deepEqual((await cached.listTools()).tools,full);
   await cached.callTool({name:'catalog_groups',arguments:{action:'disable',groups:['debug']}});
   assert((await cached.listTools()).tools.length<full.length);
   await cached.callTool({name:'catalog_groups',arguments:{action:'reset'}});
   assert.deepEqual((await cached.listTools()).tools,full);
 }finally{await cached.close()}
 const rows=[];
 for(const t of allTools){
   const key=t.name;
   const r=catalog.byKey.get(key);
   assert(r&&published.has(r.tool.name),key);
   assert.equal(typeof r.validate,'function');
   assert.equal(r.tool.name,(await call('catalog_find',{query:'live_'+key})).tools[0].name);
   let target=handler(key,r.provider);
   if(r.provider==='dual')target+=' + '+handler(key,'runtime');
   if(['is_playing','remove_autoload','get_editor_performance'].includes(key))target=handler(r.key,'editor');
   const status=r.key!==key?'merged':r.tool.name!=='live_'+key?'renamed':r.base?'default':'found';
   rows.push([key,r.tool.name,status,r.group,r.provider,target,Object.keys(t.inputSchema.properties??{}).join(', '),r.tool.description.split('. ')[0]]);
 }
 assert.equal(rows.length,231);
 assert.equal(rows.filter(r=>r[2]!=='default').length,196);
 assert.equal(rows.filter(r=>r[2]==='merged').length,9);
 const supplemental=[];
 for(const t of full){
   assert(t.description.length>0&&t.inputSchema.type==='object',t.name);
   if(rows.some(r=>r[1]===t.name))continue;
   const r=catalog.entries.get(t.name);
   let impl;
   if(!r){
     if(t.name.startsWith('catalog_'))impl=location('src/catalog.js',"'"+t.name+"'");
     else{
       const fn=code.match(new RegExp("name: '"+t.name+"',\\s+handler: this\\.(\\w+)"))?.[1];
       assert(fn,t.name);
       impl=location('src/index.ts',"async "+fn+"\\(");
     }
   }else if(r.key==='camera_shots')impl=location('src/scripts/shots.gd','func run');
   else if(r.key==='close_editor')impl=location('src/scripts/workbench.gd','func _close_editor');
   else if(r.key==='script_profile')impl=location('src/scripts/script_profile.gd','func run');
   else if(r.key==='ui_check')impl=location('src/scripts/ui_check.gd','func run');
   else if(r.provider==='job')impl=location('src/services.js',"'cancel_job'");
   else if(r.provider==='workbench'){
     const f=fs.readdirSync('vendor/pro/commands').find(f=>read('vendor/pro/commands/'+f).includes('"'+r.key+'": _'));
     impl=location('vendor/pro/commands/'+f,'"'+r.key+'": _');
   }else if(r.provider==='runtime')impl=location('src/scripts/watch.gd','func run');
   else if(r.provider==='aggregate')impl=location('src/services.js',"case 'aggregate'");
   else{
     const label=r.key.replace(/^shader_/,'');
     const source=['src/studio.js','src/shader_lab.js','src/lighting.js','src/live.js'].find(f=>read(f).includes("'"+r.key+"'")||read(f).includes("'"+t.name+"'")||read(f).includes("'"+label+"'"));
     assert(source,t.name);
     impl=location(source,"'("+r.key+'|'+t.name+'|'+label+")'");
   }
   supplemental.push([t.name,r?.group??(t.name.startsWith('catalog_')?'catalog':'cli'),impl,t.description.split('. ').slice(0,2).join('. ')]);
 }
 const render=(header,data)=>[header,header.map(()=>'---'),...data].map(fields=>'| '+fields.map(v=>v.replaceAll('|','\\|').replaceAll('\n',' ')).join(' | ')+' |').join('\n');
 const report=['# Command catalog','',
  'Generated by `npm run audit`. '+full.length+' commands: '+catalog.entries.size+' `live_` commands for the open editor and the running game, '+(full.length-catalog.entries.size-3)+' `cli_` commands with a Godot process of their own and 3 `catalog_` commands. Clients see '+base.length+' of them by default.',
  '', '## godot-mcp-bridge 1.3.0', '', 'All '+rows.length+' commands of the bridge and where they are handled. Decision: default = in the default list, found = through `catalog_find`, `catalog_call` or a group, renamed = published under a clearer name, merged = joined with a similar command. The old names keep working.',
  '',render(['Bridge command','Command','Decision','Group','Channel','Source','Parameters','Description'],rows),
  '','## Other commands','',render(['Command','Group','Source','Description'],supplemental),''].join('\n');
 if(process.argv.includes('--write'))fs.writeFileSync('docs/CATALOG.md',report);
 else assert.equal(read('docs/CATALOG.md'),report,'Run npm run audit to refresh the catalog');
 await call('catalog_groups',{action:'reset'});
 assert.deepEqual((await list()).map(t=>t.name),base.map(t=>t.name));
 console.log({bridge:rows.length,groups:groups.length,base:base.length,baseTokens:Math.round(JSON.stringify(base).length/4),full:full.length});
}finally{await client.close()}
