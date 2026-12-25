// Progress and cancellation in the running game: long commands stop at once, restore what they changed and free the queue.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','cancel-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p),read=p=>fs.readFileSync(file(p),'utf8');
fs.writeFileSync(file('project.godot'),read('project.godot').replace('Live Bridge Test','Cancel Test'));
const client=new Client({name:'cancel-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={},options={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000,...options});return {error:r.isError===true,text:r.content[0].text};};
const call=async(name,args,options)=>{const r=await raw(name,args,options);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const evaluate=async code=>String((await call('game_eval',{code})).result);
// Starts a call, cancels it after ms, and measures how long the next command waits.
async function cancel(name,args,ms=700,expected){
  const stop=new AbortController(),seen=[],started=Date.now();
  const running=raw(name,args,{signal:stop.signal,onprogress:p=>seen.push(p)}).then(r=>({r}),e=>({e}));
  await sleep(ms);
  stop.abort();
  const {r,e}=await running;
  assert(e,name+' ended before it was cancelled: '+r?.text.slice(0,300));
  const from=Date.now();
  await call('query_runtime_node',{node_path:'/root'});
  const waited=Date.now()-from;
  console.log(name,'cancelled after',from-started,'ms, next command after',waited,'ms,',seen.length,'messages, last:',seen.at(-1)?.message);
  assert(waited<2500,name+' blocks for '+waited+' ms');
  grows(seen);
  if(expected)assert.match(seen.at(-1)?.message??'',expected);
  return seen;
}
const grows=seen=>{for(let i=1;i<seen.length;i++)assert(seen[i].progress>seen[i-1].progress,JSON.stringify(seen));for(const p of seen)assert(!p.total||p.progress<=p.total+0.01,JSON.stringify(p));};
const key=pressed=>({type:'key',keycode:4194309,pressed});
const held=()=>evaluate('return Input.is_key_pressed(KEY_ENTER)');
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  await call('run_scene',{scene:'res://lab.tscn'});

  // Without a cancellation the messages count up to the end.
  const seen=[];
  await call('performance_measure',{frames:120},{onprogress:p=>seen.push(p)});
  console.log(JSON.stringify(seen));
  assert(seen.length>=2&&seen.every(p=>p.total===120&&/^Frame \d+ of 120$/.test(p.message)));
  grows(seen);

  await cancel('performance_measure',{frames:600},700,/^Frame \d+ of 600/);
  await cancel('gpu_profile',{frames:300,warmup:180});
  await cancel('flicker_measure',{frames:64,frame_step:9,stride:16});
  await cancel('player_record',{name:'take',frames:600,events:[{at_frame:1,key:'Enter',pressed:true},{at_frame:599,key:'Enter',pressed:false}]});
  assert.equal(await held(),'false');
  // What a measurement changed is back before the next command runs.
  const energy=()=>evaluate('return snappedf(tree.current_scene.get_node("Sun").light_energy, 0.01)');
  assert.equal(await energy(),'1.2');
  await cancel('fx_compare',{frames:60,warmup:24,changes:[{node_path:'Sun',properties:{light_energy:5}}]},2100);
  assert.equal(await energy(),'1.2');
  await cancel('performance_breakdown',{frames:90,groups:[{label:'cube',paths:['Amber/Mesh']}]},2600);
  assert.equal(await evaluate('return tree.current_scene.get_node("Amber/Mesh").visible'),'true');
  // Without stretching each screen is checked on its own.
  const mode=n=>evaluate('var w: Window = tree.root\nw.content_scale_mode = '+n+' as Window.ContentScaleMode\nreturn 1');
  const old=await evaluate('return tree.root.content_scale_mode');
  const screen=()=>evaluate('var w: Window = tree.root\nreturn str([w.content_scale_mode, w.content_scale_size, TranslationServer.pseudolocalization_enabled])');
  await mode(0);
  const before=await screen();
  await cancel('ui_check',{sizes:Array.from({length:20},(_,i)=>1000+i+'x700'),locales:['pseudo'],settle_frames:20},900,/^Screen \d+ of 20/);
  assert.equal(await screen(),before);
  await mode(old);

  // Held keys are released, frozen time stays as it was.
  const sequence=[{at_frame:1,event:key(true)},{at_frame:560,event:key(false)}];
  await cancel('replay_input_sequence',{sequence});
  assert.equal(await held(),'false');
  await cancel('watch',{node_path:'/root/Lab',properties:['moves'],frames:600,sequence});
  assert.equal(await held(),'false');
  await cancel('take_screenshot',{count:20,every:30,sequence},1500,/^Picture/);
  assert.equal(await held(),'false');
  assert.equal(await evaluate('return tree.paused'),'false');
  await call('step_frames',{frames:1,freeze:true});
  await cancel('step_frames',{frames:3000,sequence},700,/^Frame/);
  assert.equal(await held(),'false');
  assert.equal(await evaluate('return tree.paused'),'true');
  await call('step_frames',{frames:1,freeze:false});
  await cancel('await_condition',{condition:'false',timeout_ms:20000});
  await cancel('monitor_properties',{node_path:'/root/Lab',properties:['moves'],frames:1000});
  await cancel('await_signal_runtime',{node_path:'/root/Lab',signal:'renamed',timeout_ms:20000});
  await cancel('script_profile',{seconds:20},1500,/^Second 1 of 20/);
  // A plan names its step, and its rollback still runs.
  await cancel('review_run',{steps:[{tool:'performance_measure',args:{frames:30}},{tool:'performance_measure',args:{frames:600}},{tool:'performance_measure',args:{frames:600}}]},1800,/^Step 2 of 3: performance_measure, frame \d+ of 600/);

  // Only the cancelled call ends, whether it runs or waits for its turn.
  const long=call('performance_measure',{frames:180});
  await sleep(100);
  const stop=new AbortController(),waiting=call('performance_measure',{frames:600},{signal:stop.signal}).then(()=>'done',()=>'cancelled');
  await sleep(200);
  stop.abort();
  assert.equal(await waiting,'cancelled');
  assert.equal((await long).frames,180);
  const both=[call('step_frames',{frames:90}),cancel('watch',{node_path:'/root/Lab',frames:600},400)];
  assert.equal((await both[0]).frames,90);
  await both[1];

  // A command without news of its own still shows that it is alive.
  const quiet=[];
  await call('await_condition',{condition:'false',timeout_ms:7000},{onprogress:p=>quiet.push(p)});
  assert.match(quiet[0]?.message??'',/^Running, \d s$/);
  console.log('CANCEL PASS');
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
