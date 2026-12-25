// Slow and silent games: measurements take as long as they need, nothing waits for ever, and the game is as before afterwards.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
async function game(name,settings,run){
  const root=fs.mkdtempSync(resolve('build/qa','patience-'));
  fs.writeFileSync(join(root,'project.godot'),'config_version=5\n\n[application]\n\nconfig/name="Patience '+name+'"\nconfig/features=PackedStringArray("4.8")\n'+settings);
  fs.writeFileSync(join(root,'main.tscn'),'[gd_scene format=3]\n[sub_resource type="Environment" id="1"]\n[node name="Main" type="Node3D"]\n[node name="Camera" type="Camera3D" parent="."]\n[node name="World" type="WorldEnvironment" parent="."]\nenvironment = SubResource("1")\n');
  const client=new Client({name:'patience-test',version:'1'},{capabilities:{}});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
  const raw=async(tool,args={},options={})=>{
    const start=Date.now(),r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+tool,args}},undefined,{timeout:110000,...options});
    return {error:!!r.isError,text:r.content[0].text,ms:Date.now()-start};
  };
  const call=async(tool,args)=>{const r=await raw(tool,args);assert(!r.error,tool+' '+r.text.slice(0,600));return JSON.parse(r.text);};
  const ev=async code=>(await call('game_eval',{code})).result;
  try{
    await call('open',{projectPath:root,install:true,scene:'res://main.tscn'});
    await call('run_scene',{scene:'res://main.tscn'});
    await run({client,raw,call,ev});
    console.log(name,'ok');
  }finally{
    await raw('close_editor',{discard_unsaved:true}).catch(()=>{});
    await client.close();
  }
}
const energy=async call=>(await call('fx_inspect',{node_path:'World',resource:'environment',filter:'ambient_light_energy'})).properties.ambient_light_energy;
const changes=[{node_path:'World',resource:'environment',properties:{ambient_light_energy:3}}];

// Longer than the 30 seconds that Bridge allows.
const slow=()=>game('slow','',async({raw,call,ev})=>{
  await ev('Engine.max_fps = 4\nreturn 1');
  const long=await raw('fx_compare',{changes,frames:60,warmup:5});
  assert(!long.error,long.text);
  assert(long.ms>31000,'took only '+long.ms);
  assert.equal(JSON.parse(long.text).restored,true);
  assert.equal(await energy(call),1);
});

// A game that hangs is given up long before the full limit, and takes the trial back as soon as it goes on.
const stuck=()=>game('stuck','',async({raw,call,ev})=>{
  await ev('Engine.max_fps = 20\ntree.create_timer(3).timeout.connect(func(): OS.delay_msec(38000))\nreturn 1');
  const trial=await raw('fx_compare',{changes,frames:200,warmup:5});
  assert(trial.error&&/does not answer/.test(trial.text)&&trial.ms<50000,trial.ms+' '+trial.text);
  await new Promise(r=>setTimeout(r,Math.max(0,43000-trial.ms)));
  assert.equal(await energy(call),1);
});

// Pictures of a game that draws only when something changes.
const still=()=>game('still','run/low_processor_mode=true\n',async({client,raw,call,ev})=>{
  assert.equal(await ev('return OS.low_processor_usage_mode'),true);
  for(const [tool,args] of [['light_meter',{}],['gpu_profile',{frames:20,warmup:5}],['camera_shots',{views:[{name:'a'}],settle_frames:3}],['take_screenshot',{count:3,every:2}],['flicker_measure',{frames:4,warmup:2}]]){
    const r=await raw(tool,args);
    assert(!r.error&&r.ms<15000,tool+' '+r.ms+' ms '+r.text.slice(0,300));
  }
  assert.equal(await ev('return OS.low_processor_usage_mode'),true);

  // Waiting for game time while it stands still.
  const views=[{name:'a'}],setup='await tree.create_timer(0.2, false).timeout';
  const waited=await raw('camera_shots',{views,setup});
  assert(waited.error&&/did not finish within/.test(waited.text)&&waited.ms<20000,waited.ms+' '+waited.text);
  assert.equal(await ev('return tree.paused'),false);
  const stop=new AbortController();
  const given=client.callTool({name:'catalog_call',arguments:{name:'live_camera_shots',args:{views:[{name:'b',code:setup}]}}},undefined,{signal:stop.signal}).catch(()=>'cancelled');
  await new Promise(r=>setTimeout(r,1500));
  stop.abort();
  assert.equal(await given,'cancelled');
  const next=await raw('light_meter');
  assert(!next.error&&next.ms<3000,next.ms+' '+next.text.slice(0,300));
  assert.equal(await ev('return tree.paused'),false);
  // Stopping the game does not wait for the end of a long measurement.
  await ev('Engine.max_fps = 10\nreturn 1');
  const long=raw('performance_measure',{frames:600});
  await new Promise(r=>setTimeout(r,500));
  const quick=await raw('stop_scene');
  assert(!quick.error&&quick.ms<9000,quick.ms+' '+quick.text);
  assert((await long).error);
});
const results=await Promise.allSettled([slow(),stuck(),still()]);
for(const r of results)if(r.status==='rejected')throw r.reason;
console.log('PATIENCE PASS');
