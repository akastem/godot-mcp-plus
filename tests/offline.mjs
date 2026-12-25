// Standalone commands: scenes keep their links and UIDs, failures are reported, no process is left behind.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {headless} from '../build/headless.js';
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
const left=root=>process.platform==='win32'
  ?spawnSync('powershell',['-NoProfile','-Command',"(Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*godot*' -and $_.CommandLine -like '*"+root.split(/[\\/]/).at(-1)+"*' }).ProcessId"],{encoding:'utf8',windowsHide:true}).stdout.trim()
  :spawnSync('pgrep',['-f',root],{encoding:'utf8'}).stdout.trim();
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
// The parts below use projects of their own, so they run next to the first one.
const others=parts();
others.catch(()=>{});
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
const stuck=await others;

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
request('tools/call',{name:'cli_save_scene',arguments:{projectPath:stuck,scenePath:'main.tscn'}});
await sleep(1500);
assert.notEqual(left(stuck),'');
server.stdin.end();
const gone=await Promise.race([once(server,'exit').then(()=>true),sleep(8000).then(()=>false)]);
if(!gone)server.kill();
assert(gone,'the server must end with its client');
assert.equal(left(projectPath),'','the game must end with its client');
assert.equal(left(stuck),'','a standalone command must end with its client');
console.log('OFFLINE PASS');

async function parts(){
  const {client,call:run,refuse:reject}=await connect({});
  const project=async(name,files,{settings='',imported=true}={})=>{
    // A space and a letter outside ASCII, as in many real folders.
    const root=fs.mkdtempSync(resolve('build/qa',name+' \u0451-'));
    const path=file=>join(root,file);
    for(const [file,text] of Object.entries({'project.godot':'config_version=5\n\n[application]\n\nconfig/name="Offline '+name+'"\n'+settings,...files})){
      fs.mkdirSync(resolve(path(file),'..'),{recursive:true});
      fs.writeFileSync(path(file),text);
    }
    if(imported)assert.equal((await headless(exe,['--headless','--path',root,'--import'],{timeout:60000})).exit_code,0);
    const read=file=>fs.readFileSync(path(file),'utf8');
    return {root,path,read,call:(tool,args)=>run(tool,{projectPath:root,...args}),
      // A refusal must leave all scenes as they are.
      refuse:async(tool,args,why)=>{
        const scenes=()=>Object.keys(files).filter(f=>/\.t(scn|res)$/.test(f)).map(read);
        const before=scenes();
        await reject(tool,{projectPath:root,...args},why);
        assert.deepEqual(scenes(),before,tool+' changed a scene');
      }};
  };
  const scene=(external,nodes)=>'[gd_scene format=3]\n\n'+external.map(([type,path],i)=>`[ext_resource type="${type}" path="res://${path}" id="${i+1}"]\n`).join('')+'\n'+nodes;
  const root2d='[node name="Main" type="Node2D"]\n\n';
  const player=script=>scene([['Script',script]],root2d+'[node name="Player" type="Node2D" parent="."]\nscript = ExtResource("1")\nhp = 555\nlabel = "hero"\n');
  const item=script=>scene([['Script',script]],'[sub_resource type="Resource" id="i"]\nscript = ExtResource("1")\nprice = 777\n\n[node name="Main" type="Node2D"]\nmetadata/item = SubResource("i")\n');
  const hero='extends Node2D\n@export var hp := 1\n@export var label := ""\nfunc _ready():\n\tprint(Global.speed)\n';
  try{
    // Values of scripts survive, also when the scripts use an autoload. The autoload itself must not start.
    const scripts=await project('scripts',{
      'global.gd':'extends Node\nvar speed := 3\nfunc _init():\n\tpush_warning("Failed to reach the server")\n\tif "get_uid" in OS.get_cmdline_args():\n\t\tfor i in 30000: print("a line of the project, %d of many, longer than a megabyte in the end" % i)\n'+
        'func _ready():\n\tif "--script" in OS.get_cmdline_args():\n\t\tFileAccess.open("res://started.txt",FileAccess.WRITE).store_string("x")\n',
      'player.gd':hero,'broken.gd':hero.replace('Global.speed','nothing_here'),'main.tscn':player('player.gd'),
      'item.gd':'extends Resource\n@export var price := 1\nfunc cost():\n\treturn price * Global.speed\n','item.tscn':item('item.gd'),
      'broken_item.gd':'extends Resource\n@export var price := 1\nfunc cost():\n\treturn nothing_here\n','broken_item.tscn':item('broken_item.gd'),
      'broken.tscn':player('broken.gd'),'holder.tscn':scene([['PackedScene','broken.tscn']],root2d+'[node name="E" parent="." instance=ExtResource("1")]\n'),
      'inside.tscn':scene([],'[sub_resource type="GDScript" id="s"]\nscript/source = "extends Node2D\n@export var hp := 1\nvar x = nothing_here\n"\n\n[node name="Main" type="Node2D"]\nscript = SubResource("s")\nhp = 555\n'),
      'setter.gd':'extends Node2D\n@export var hp := 1:\n\tset(value): hp = mini(value,100)\n','setter.tscn':player('setter.gd').replace('label = "hero"\n',''),
      'extension.tscn':scene([],root2d+'[node name="K" type="ClassOfAnExtension" parent="."]\n'),
      'layers.tscn':scene([],'[sub_resource type="Image" id="i"]\ndata = {\n"data": PackedByteArray(255, 0, 0, 255),\n"format": "RGBA8",\n"height": 1,\n"mipmaps": false,\n"width": 1\n}\n\n[sub_resource type="Texture2DArray" id="t"]\n_images = Array[Image]([SubResource("i")])\n\n[node name="Main" type="Node2D"]\nmetadata/layers = SubResource("t")\n'),
      'old/.gdignore':'','old/old.gd':'extends Node\n','old/old.tscn':scene([],root2d),
      'other/project.godot':'config_version=5\n','other/other.gd':'extends Node\n','other/other.tscn':scene([],root2d),
    },{settings:'\n[autoload]\n\nGlobal="*res://global.gd"\n'});
    const kept=file=>{for(const line of ['script = ExtResource(','hp = 555','label = "hero"'])assert(scripts.read(file).includes(line),line+'\n'+scripts.read(file));};
    await scripts.call('cli_add_node',{scenePath:'main.tscn',nodeType:'Node2D',nodeName:'New'});
    kept('main.tscn');
    assert(scripts.read('main.tscn').includes('name="New"'));
    await scripts.call('cli_save_scene',{scenePath:'res://main.tscn',newPath:'res://copy.tscn'});
    kept('copy.tscn');
    assert.match(await scripts.call('cli_get_uid',{filePath:'global.gd'}),/"uid":"uid:/);
    await scripts.refuse('cli_add_node',{scenePath:'broken.tscn',nodeType:'Node2D',nodeName:'New'},/res:\/\/broken\.gd does not compile/);
    await scripts.refuse('cli_save_scene',{scenePath:'holder.tscn'},/res:\/\/broken\.gd does not compile/);
    await scripts.refuse('cli_save_scene',{scenePath:'broken_item.tscn'},/res:\/\/broken_item\.gd does not compile/);
    await scripts.refuse('cli_save_scene',{scenePath:'inside.tscn'},/inside\.tscn::s does not compile/);
    await scripts.refuse('cli_save_scene',{scenePath:'setter.tscn'},/changes hp from 555 to 100/);
    await scripts.refuse('cli_save_scene',{scenePath:'extension.tscn'},/ClassOfAnExtension/);
    await scripts.refuse('cli_save_scene',{scenePath:'layers.tscn'},/Texture2DArray/);
    const same=['broken','holder','broken_item','inside','extension','layers','old/old','other/other'].map(n=>n+'.tscn'),before=same.map(scripts.read);
    const summary=await scripts.call('cli_update_project_uids');
    assert.deepEqual(same.map(scripts.read),before);
    assert.match(summary,/except in 6 skipped/);
    for(const name of same.slice(0,6))assert(summary.includes('Skipped res://'+name+': '),summary.slice(-3000));
    assert(!fs.existsSync(scripts.path('old/old.gd.uid'))&&!fs.existsSync(scripts.path('other/other.gd.uid')));
    kept('main.tscn');
    assert.match(scripts.read('item.tscn'),/^\[gd_scene [^\n]*uid="uid:[\s\S]*script = ExtResource\([\s\S]*price = 777/);
    assert(!fs.existsSync(scripts.path('started.txt')),'the autoload has started');

    // Without the class cache of the editor a base class is unknown.
    const clone=await project('clone',{'enemy.gd':'class_name Enemy\nextends Node2D\n@export var hp := 1\n','orc.gd':'extends Enemy\n','main.tscn':player('orc.gd').replace('label = "hero"\n','')},{imported:false});
    await clone.refuse('cli_add_node',{scenePath:'main.tscn',nodeType:'Node2D',nodeName:'New'},/orc\.gd does not compile[\s\S]*--import/);

    // A success is on the disk, everything else is refused.
    const wall='[node name="Wall" type="MeshInstance3D" parent="."]\nmesh = SubResource("m")\n\n[node name="Body" type="StaticBody3D" parent="Wall"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0)\n\n[node name="Shape" type="CollisionShape3D" parent="Wall/Body"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0)\nshape = SubResource("s")\n\n';
    const edits=await project('edits',{
      'enemy.tscn':scene([],'[node name="Enemy" type="Node2D"]\n\n[node name="Body" type="Sprite2D" parent="."]\n'),
      'main.tscn':scene([['PackedScene','enemy.tscn']],root2d+'[node name="E1" parent="." instance=ExtResource("1")]\n\n[node name="ui_root" type="Node2D" parent="."]\n\n[node name="Panel" type="Node2D" parent="ui_root"]\n'),
      'sprite.tscn':scene([],'[node name="Main" type="Sprite2D"]\n'),
      'theme.tres':'[gd_resource type="Theme" format=3]\n\n[resource]\ndefault_font_size = 33\n',
      'tiles.tscn':scene([],'[sub_resource type="BoxMesh" id="m"]\n\n[sub_resource type="BoxShape3D" id="s"]\n\n[node name="Tiles" type="Node3D"]\n\n'+wall+'[node name="Floor" type="MeshInstance3D" parent="."]\nmesh = SubResource("m")\n'),
      'pixel.svg':'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
    });
    const add=(nodeName,more={})=>({scenePath:'main.tscn',nodeType:'Node2D',nodeName,...more});
    await edits.refuse('cli_create_scene',{scenePath:'mesh.tscn',rootNodeType:'BoxMesh'},/BoxMesh is not a node/);
    assert(!fs.existsSync(edits.path('mesh.tscn')));
    await edits.refuse('cli_create_scene',{scenePath:'C:/x/y.tscn'},/Invalid path/);
    await edits.refuse('cli_add_node',add('Shape',{nodeType:'RectangleShape2D'}),/RectangleShape2D is not a node/);
    await edits.refuse('cli_add_node',add('Hat',{parentNodePath:'root/E1/Body'}),/belongs to the scene res:\/\/enemy\.tscn/);
    await edits.refuse('cli_load_sprite',{scenePath:'main.tscn',nodePath:'root/E1/Body',texturePath:'pixel.svg'},/belongs to the scene res:\/\/enemy\.tscn/);
    await edits.refuse('cli_add_node',add('E1'),/already has a child E1/);
    await edits.refuse('cli_add_node',add('A/B:c'),/A_B_c/);
    await edits.call('cli_add_node',add('Deep',{scenePath:'res://main.tscn',parentNodePath:'root/ui_root/Panel'}));
    assert(edits.read('main.tscn').includes('name="Deep" type="Node2D" parent="ui_root/Panel"'));
    await edits.call('cli_add_node',add('OnInstance',{parentNodePath:'E1'}));
    assert(edits.read('main.tscn').includes('name="OnInstance" type="Node2D" parent="E1"'));
    await edits.call('cli_load_sprite',{scenePath:'sprite.tscn',nodePath:'root',texturePath:'res://pixel.svg'});
    assert(edits.read('sprite.tscn').includes('texture = ExtResource('));
    assert.match(await edits.call('cli_get_uid',{filePath:'res://pixel.svg'}),/uid:\/\//);

    await edits.refuse('cli_export_mesh_library',{scenePath:'tiles.tscn',outputPath:'theme.tres'},/not a MeshLibrary/);
    await edits.refuse('cli_export_mesh_library',{scenePath:'tiles.tscn',outputPath:'tiles.tres',meshItemNames:'Wall'},/list of names/);
    for(let i=0;i<2;i++){
      const exported=await edits.call('cli_export_mesh_library',{scenePath:'tiles.tscn',outputPath:'tiles.tres',meshItemNames:['Wall','Floor','Typo']});
      assert.match(exported,/without collision: Floor\r?\n[\s\S]*without a mesh: Typo\r?\n/);
    }
    assert.match(edits.read('tiles.tres'),/item\/0\/shapes = \[SubResource\("\w+"\), Transform3D\(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 0\)\]/);

    // A script that never returns: the client gives up, or the time is over.
    const stuck=await project('stuck',{'loop.gd':'extends Node2D\nfunc _init():\n\twhile true: OS.delay_msec(50)\n','main.tscn':scene([['Script','loop.gd']],root2d.trimEnd()+'\nscript = ExtResource("1")\n')});
    const stop=new AbortController();
    const waiting=client.callTool({name:'cli_save_scene',arguments:{projectPath:stuck.root,scenePath:'main.tscn'}},undefined,{signal:stop.signal}).then(()=>'answered',()=>'cancelled');
    await sleep(2000);
    assert.notEqual(left(stuck.root),'');
    stop.abort();
    assert.equal(await waiting,'cancelled');
    for(let i=0;i<20&&left(stuck.root);i++)await sleep(250);
    assert.equal(left(stuck.root),'','a cancelled command must stop its Godot');
    assert.match(await run('cli_get_godot_version'),/^4\./);
    return stuck.root;
  }finally{await client.close();}
}
