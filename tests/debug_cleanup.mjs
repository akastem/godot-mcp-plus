import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {resolve,join} from 'node:path';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const base=resolve('build/qa');
fs.mkdirSync(base,{recursive:true});
// Only 4.7.2 leaves two rows behind on removal. Other versions must need no cleanup.
const version=spawnSync(process.env.GODOT_PATH,['--version'],{encoding:'utf8',windowsHide:true}).stdout.trim();
const leaked=version.startsWith('4.7.2.')?2:0;
console.log('GODOT',version);
for(const cycles of process.argv.slice(2).map(Number)){
 const root=fs.mkdtempSync(join(base,'breakpoint-'+cycles+'-'));
 console.log('PROJECT',root);
 const scene='res://lab.tscn',path='res://lab.gd';
 const file=p=>join(root,p);
 fs.cpSync('tests/fixture',root,{recursive:true});
 fs.mkdirSync(file('.godot/editor'),{recursive:true});
 fs.writeFileSync(file('.godot/editor/script_editor_cache.cfg'),'[res://lab.gd]\nstate={}\n');
 fs.appendFileSync(file('lab.gd'),'\nfunc _ready():\n\tif not Engine.is_editor_hint():\n\t\tmoves += 1\n\t\tmoves += 1\n');
 const line=fs.readFileSync(file('lab.gd'),'utf8').split('\n').findLastIndex(s=>s.includes('moves +=')); // preceding line, 1-based
 const client=new Client({name:'studio-leak-probe',version:'1'},{capabilities:{}});
 await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('build/index.js')],env:{...process.env,GODOT_PLUS_VERBOSE:'1'},stderr:'ignore'}));
 async function call(key,args={}){
    const r=await client.callTool({name:'live_'+key,arguments:args});
    assert(!r.isError,r.content[0].text);
    return JSON.parse(r.content[0].text);
 }
 try{
    await call('open',{projectPath:root,scene,install:true});
    await sleep(1600);
    if(cycles)await call('debug_set_breakpoints',{path,lines:[line]});
    const result=await call('debug_launch',{scene,wait_ms:3000});
    console.log('launch',result.state);
    if(cycles){
      assert.equal(result.state,'stopped');
      await sleep(350);
      await call('debug_stack_trace');
      await call('debug_scopes');
      await call('debug_step',{mode:'over'});
      await sleep(350);
      for(let i=0;i<cycles;i++){
        if(i)await call('debug_set_breakpoints',{path,lines:[line]});
        const r=await call('debug_set_breakpoints',{path,lines:[]});
        console.log('clear',i,r.cleanup??'baseline');
        if(!process.env.EXPECT_BASELINE)assert.equal(r.cleanup.freed,leaked);
      }
      await call('debug_continue');
    }
    await call('debug_disconnect');
    await sleep(650);
    await call('stop_scene');
    await sleep(700);
 }catch(e){
    console.log('FAILED',e.message);
    throw e;
 }finally{
    fs.writeFileSync(file('.godot/finish-test'),'quit');
    try{
      let status;
      for(let i=0;i<100;i++){
        await sleep(200);
        status=await call('status');
        if(!status.editorRunning && !status.connected)break;
      }
      console.log('editor exit',status.editorExitCode);
      assert.equal(status.editorExitCode,0);
    }finally{await client.close();}
 }
 const log=fs.readFileSync(file('.godot/live-editor.log'),'utf8');
 const problems=log.split(/\r?\n/).filter(s=>/^(ERROR:|WARNING:|SCRIPT ERROR:|Leaked instance:)/.test(s));
 console.log({cycles,problems});
 assert(log.includes('Plugin unloaded'));
 if(!process.env.EXPECT_BASELINE)assert.deepEqual(problems,[]);
}
