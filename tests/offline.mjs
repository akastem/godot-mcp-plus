// Standalone commands: scenes keep their links and UIDs, failures are reported, no process is left behind.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const exe=process.env.GODOT_PATH;
assert(exe,'Set GODOT_PATH');
fs.mkdirSync('build/qa',{recursive:true});
const projectPath=fs.mkdtempSync(resolve('build/qa','offline-'));
console.log('PROJECT',projectPath);
const save=(name,s)=>fs.writeFileSync(join(projectPath,name),s),read=name=>fs.readFileSync(join(projectPath,name),'utf8');
const uid={enemy:'uid://cq4gcsinvjel4',level:'uid://b1vjuv3p14jh8'};
const enemy=`[gd_scene format=3 uid="${uid.enemy}"]\n\n[node name="Enemy" type="Node2D"]\nposition = Vector2(5, 6)\n\n[node name="Body" type="Sprite2D" parent="."]\nscale = Vector2(3, 3)\n`;
const link=`[ext_resource type="PackedScene" uid="${uid.enemy}" path="res://enemy.tscn" id="1"]\n\n`;
save('project.godot','config_version=5\n\n[application]\n\nconfig/name="Offline Test"\nrun/main_scene="res://ends.tscn"\n\n[display]\n\n'+
  // The game needs no window, and a CI machine has no screen.
  ['windows','linuxbsd','macos'].map(os=>'display_server/driver.'+os+'="headless"\n').join(''));
save('enemy.tscn',enemy);
save('level.tscn',`[gd_scene format=3 uid="${uid.level}"]\n\n${link}[node name="Level" type="Node2D"]\n\n[node name="E1" parent="." instance=ExtResource("1")]\n\n[node name="Body" parent="E1" index="0"]\nrotation = 1.5\n\n[editable path="E1"]\n`);
save('boss.tscn',`[gd_scene format=3]\n\n${link}[node name="Boss" instance=ExtResource("1")]\n`);
save('ends.gd','extends Node\n@export var maxSpeed := 1.0\nfunc _ready():\n\tif OS.has_environment("STAY"): return\n\tprint("LAST WORDS")\n\tpush_error("boom")\n\tget_tree().quit(3)\n');
save('ends.tscn','[gd_scene format=3]\n\n[ext_resource type="Script" path="res://ends.gd" id="1"]\n\n[node name="Ends" type="Node"]\nscript = ExtResource("1")\n');
save('pixel.svg','<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
assert.equal(spawnSync(exe,['--headless','--path',projectPath,'--import'],{windowsHide:true}).status,0);
async function connect(env){
  const client=new Client({name:'offline-test',version:'1'},{capabilities:{}});
  const transport=new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env,...env},stderr:'ignore'});
  await client.connect(transport);
  const raw=async(name,args={})=>{const r=await client.callTool({name,arguments:{projectPath,...args}});return {error:!!r.isError,text:r.content.map(c=>c.text).join('\n')};};
  const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text);return r.text;};
  const refuse=async(name,args,why)=>{const r=await raw(name,args);assert(r.error,name+' must fail: '+r.text);assert.match(r.text,why);};
  return {client,call,refuse,pid:transport.pid};
}
const {client,call,refuse}=await connect({});
try{
  assert.equal(JSON.parse(await call('cli_get_project_info')).name,'Offline Test');
  assert((await call('cli_get_uid',{filePath:'level.tscn'})).includes(uid.level));
  assert((await call('cli_get_uid',{filePath:'pixel.svg'})).includes('uid://'));
  assert.match(await call('cli_get_uid',{filePath:'boss.tscn'}),/"exists":false/);

  const linked=text=>{
    assert(text.includes(`uid="${uid.enemy}" path="res://enemy.tscn"`),text);
    assert(!text.includes('Vector2(5, 6)')&&!text.includes('Vector2(3, 3)'),'inherited values were copied\n'+text);
  };
  await call('cli_add_node',{scenePath:'level.tscn',nodeType:'Sprite2D',nodeName:'New',properties:{position:[10,20],scale:{x:2,y:3},modulate:'#ff0000',z_index:4,rotation:0.5,texture:'res://pixel.svg'}});
  const level=read('level.tscn');
  linked(level);
  assert(level.startsWith(`[gd_scene format=3 uid="${uid.level}"]`),level);
  for(const line of ['position = Vector2(10, 20)','scale = Vector2(2, 3)','modulate = Color(1, 0, 0, 1)','z_index = 4','rotation = 0.5','rotation = 1.5','texture = ExtResource(','[editable path="E1"]'])assert(level.includes(line),line+'\n'+level);
  await call('cli_add_node',{scenePath:'boss.tscn',nodeType:'Node2D',nodeName:'New'});
  linked(read('boss.tscn'));
  assert.match(read('boss.tscn'),/name="Boss"[^\n]*instance=ExtResource/);
  await call('cli_load_sprite',{scenePath:'level.tscn',nodePath:'root/New',texturePath:'pixel.svg'});
  await call('cli_save_scene',{scenePath:'level.tscn'});
  linked(read('level.tscn'));
  await call('cli_save_scene',{scenePath:'level.tscn',newPath:'copy.tscn'});
  linked(read('copy.tscn'));
  assert.match(read('copy.tscn'),/^\[gd_scene [^\n]*uid="uid:\/\/\w+"\]/);
  assert(!read('copy.tscn').includes(uid.level),'a copy needs its own UID');

  await refuse('cli_save_scene',{scenePath:'level.tscn',newPath:'enemy.tscn'},/already exists/);
  assert.equal(read('enemy.tscn'),enemy);
  await call('cli_save_scene',{scenePath:'level.tscn',newPath:'level.tscn'});
  const copyUid=read('copy.tscn').match(/uid="(uid:[^"]+)"/)[1];
  await call('cli_save_scene',{scenePath:'boss.tscn',newPath:'copy.tscn',overwrite:true});
  assert(read('copy.tscn').includes('name="Boss"')&&read('copy.tscn').includes(copyUid));

  const before=read('level.tscn');
  for(const [properties,why] of [[{nonexistent:1},/no property nonexistent/],[{position:[1]},/expects Vector2/],[{position:'left'},/expects Vector2/],[{texture:'res://missing.png'},/expects Object/],[{z_index:1.5},/expects int/]])
    await refuse('cli_add_node',{scenePath:'level.tscn',nodeType:'Sprite2D',nodeName:'Bad',properties},why);
  assert.equal(read('level.tscn'),before);
  await refuse('cli_export_mesh_library',{scenePath:'enemy.tscn',outputPath:'lib.tres'},/No valid meshes/);
  await refuse('cli_create_scene',{scenePath:'enemy.tscn'},/already exists/);
  assert.equal(read('enemy.tscn'),enemy);
  await call('cli_create_scene',{scenePath:'fresh.tscn'});
  assert.match(read('fresh.tscn'),/uid="uid:\/\//);
  await call('cli_create_scene',{scenePath:'fresh.tscn',rootNodeType:'Node3D',overwrite:true});
  assert(read('fresh.tscn').includes('Node3D'));

  save('added.gd','extends Node\n');
  await call('cli_update_project_uids');
  assert(read('enemy.tscn').includes(uid.enemy)&&read('level.tscn').includes(uid.level));
  linked(read('level.tscn'));
  linked(read('boss.tscn'));
  assert.match(read('boss.tscn'),/^\[gd_scene [^\n]*uid="uid:/);
  assert(read('ends.tscn').includes(`uid="${read('ends.gd.uid').trim()}" path="res://ends.gd"`));
  assert(!/invalid/.test(read('level.tscn')+read('boss.tscn')+read('ends.tscn')));
  const again=['level','boss','ends','copy'].map(n=>read(n+'.tscn'));
  await call('cli_update_project_uids');
  assert.deepEqual(['level','boss','ends','copy'].map(n=>read(n+'.tscn')),again);

  await refuse('cli_get_debug_output',{},/No Godot process/);
  await call('cli_run_project');
  let out;
  for(let i=0;i<60;i++){out=JSON.parse(await call('cli_get_debug_output'));if(!out.running)break;await sleep(250);}
  assert.equal(out.running,false);
  assert.equal(out.exitCode,3);
  assert(out.output.join('\n').includes('LAST WORDS')&&out.errors.join('\n').includes('boom'));
  assert.match(await call('cli_stop_project'),/already ended/);
}finally{await client.close();}

const missing=await connect({GODOT_PATH:join(projectPath,'typo.exe'),PATH:''});
try{
  // On a computer with Godot in a usual folder the server finds that one instead.
  if((await missing.client.callTool({name:'cli_get_godot_version',arguments:{}})).isError)
    for(const name of ['cli_launch_editor','cli_run_project'])await missing.refuse(name,{},/ENOENT/);
}finally{await missing.client.close();}

// The client closes its end: the game goes too, and the server after it.
const server=spawn(process.execPath,['build/index.js'],{env:{...process.env,STAY:'1'},stdio:['pipe','pipe','ignore']});
let id=0,buffer='';
const replies=new Map();
server.stdout.on('data',d=>{buffer+=d;for(let i;(i=buffer.indexOf('\n'))>=0;buffer=buffer.slice(i+1)){const m=JSON.parse(buffer.slice(0,i));replies.get(m.id)?.(m.result);}});
const request=(method,params)=>new Promise(ok=>{replies.set(++id,ok);server.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
await request('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'offline-test',version:'1'}});
assert(!(await request('tools/call',{name:'cli_run_project',arguments:{projectPath}})).isError);
await sleep(1500);
assert.equal(JSON.parse((await request('tools/call',{name:'cli_get_debug_output',arguments:{}})).content[0].text).running,true);
server.stdin.end();
const gone=await Promise.race([once(server,'exit').then(()=>true),sleep(8000).then(()=>false)]);
if(!gone)server.kill();
assert(gone,'the server must end with its client');
const left=process.platform==='win32'
  ?spawnSync('powershell',['-NoProfile','-Command',"(Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*godot*' -and $_.CommandLine -like '*"+projectPath.split(/[\\/]/).at(-1)+"*' }).ProcessId"],{encoding:'utf8',windowsHide:true}).stdout.trim()
  :spawnSync('pgrep',['-f',projectPath],{encoding:'utf8'}).stdout.trim();
assert.equal(left,'','the game must end with its client');
console.log('OFFLINE PASS');
