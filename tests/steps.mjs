// Frozen start, exact steps, step until a condition, gdUnit4 reports and C# builds.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {parseReport} from '../build/gdunit.js';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','steps-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const write=(p,s)=>{fs.mkdirSync(resolve(root,p,'..'),{recursive:true});fs.writeFileSync(join(root,p),s);};
write('count.gd',`extends Node2D
var count := 0
var pressed := 0
var heard := 0
func _physics_process(_delta):
	count += 1
	if Input.is_action_just_pressed("ui_accept"): pressed += 1
func _input(event):
	if event.is_action_pressed("ui_accept"): heard += 1
`);
write('count.tscn',`[gd_scene format=3]
[ext_resource type="Script" path="res://count.gd" id="1"]
[sub_resource type="CircleShape2D" id="2"]
[node name="Count" type="Node2D"]
script = ExtResource("1")
[node name="Ball" type="RigidBody2D" parent="."]
[node name="Shape" type="CollisionShape2D" parent="Ball"]
shape = SubResource("2")
`);
const client=new Client({name:'steps-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content[0].text};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const scene='res://count.tscn',node_path='/root/Count';
const read=async(path,...properties)=>(await call('query_runtime_node',{node_path:path,properties})).properties;
const count=async()=>(await read(node_path,'count')).count;
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  const falls=[];
  for(let k=0;k<2;k++){
    await call('run_scene',{scene,frozen:true});
    await sleep(400);
    assert.equal(await count(),0);
    assert.deepEqual(await call('step_frames',{frames:10}).then(({frames,frozen})=>({frames,frozen})),{frames:10,frozen:true});
    await sleep(300);
    assert.equal(await count(),10);
    await call('step_frames',{frames:20});
    falls.push(JSON.stringify(await read(node_path+'/Ball','position','linear_velocity')));
    assert.equal(await count(),30);
    if(!k)await call('stop_scene');
  }
  assert.equal(falls[0],falls[1]);
  assert(!/"y":0[,}]/.test(falls[0]),falls[0]);
  const met=await call('step_frames',{until:'node.count >= 45',node_path});
  assert(met.met&&met.frames===15&&met.frozen,JSON.stringify(met));
  const missed=await call('step_frames',{frames:5,until:'node.count < 0',node_path});
  assert(missed.met===false&&missed.frames===5);
  const key=pressed=>({type:'key',keycode:4194309,pressed});
  await call('step_frames',{frames:6,sequence:[{at_frame:2,event:key(true)},{at_frame:4,event:key(false)}]});
  assert.deepEqual(await read(node_path,'count','pressed','heard'),{count:56,pressed:1,heard:1});
  for(const args of [{until:'node.'},{until:'node.missing_method()',node_path},{until:'true',node_path:'/root/None'},{frames:2,sequence:[{at_frame:9,event:key(true)}]}])
    assert((await raw('step_frames',args)).error,JSON.stringify(args));
  assert.equal(await count(),56);
  await call('take_screenshot',{return_base64:false});
  assert.equal((await call('step_frames',{frames:1,freeze:false})).frozen,false);
  await sleep(500);
  assert(await count()>60,'released');
  await call('step_frames',{frames:1,freeze:true});
  const held=await count();
  await sleep(300);
  assert.equal(await count(),held);
  await call('stop_scene');
  await call('run_scene',{scene});
  await sleep(300);
  assert(await count()>5,'the next run is not frozen');
  await call('stop_scene');

  // The stand-in follows the command line and report format of gdUnit4.
  assert((await raw('run_gut_tests',{framework:'gdunit4'})).error);
  write('test/a.gd','extends Node\n');
  write('addons/gdUnit4/bin/GdUnitCmdTool.gd',`extends SceneTree
func _init():
	var args := OS.get_cmdline_args()
	assert(args.has("--ignoreHeadlessMode") and args[args.find("-a") + 1] == "res://test")
	var dir := args[args.find("-rd") + 1] + "/report_1"
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(dir))
	FileAccess.open(dir + "/results.xml", FileAccess.WRITE).store_string(FileAccess.get_file_as_string("res://report.xml"))
	quit(100)
`);
  const xml='<?xml version="1.0"?><testsuites tests="4" failures="1"><testsuite name="A"><testcase name="ok" classname="A" time="0.1"/><testcase name="a &gt; b" classname="A"><failure message="FAILED: res://test/a.gd:7" type="FAILURE"><![CDATA[Expecting: 1 < 2]]></failure></testcase><testcase name="later" classname="A"><skipped message="no"/></testcase><testcase name="ok2" classname="A"></testcase></testsuite></testsuites>';
  write('report.xml',xml);
  const expected={total:4,passed:2,failed:1,skipped:1,failures:[{suite:'A',test:'a > b',message:'FAILED: res://test/a.gd:7\nExpecting: 1 < 2'}]};
  assert.deepEqual(parseReport(xml),expected);
  const unit=await call('run_gut_tests',{});
  assert.equal(unit.framework,'gdunit4');
  assert.deepEqual(unit.failures,expected.failures);
  assert.equal(unit.all_passed,false);
  const {job_id}=await call('run_gut_tests',{async:true});
  let job;
  for(let i=0;i<100;i++){job=await call('get_gut_status',{job_id});if(job.status==='done')break;await sleep(100);}
  assert.equal(job.failed,1);

  // A plain .NET project checks the build step. Running C# needs the .NET edition of Godot.
  const sdk=spawnSync('dotnet',['--list-sdks'],{encoding:'utf8',windowsHide:true}).stdout?.match(/^(\d+)\./gm)?.map(v=>parseInt(v))??[];
  if(sdk.length){
    write('Live Bridge Test.csproj','<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net'+Math.max(...sdk)+'.0</TargetFramework><EnableDefaultCompileItems>false</EnableDefaultCompileItems></PropertyGroup><ItemGroup><Compile Include="Player.cs"/></ItemGroup></Project>\n');
    write('Player.cs','public class Player { public int Speed() { return "fast"; } }\n');
    const broken=await raw('run_scene',{scene,build_csharp:true});
    assert(broken.error);
    const {build}=JSON.parse(broken.text);
    assert(build.errors.some(e=>e.code==='CS0029'&&e.file==='res://Player.cs'&&e.line===1),broken.text.slice(0,900));
    assert.equal((await call('get_runtime_status')).playing,false);
    write('Player.cs','public class Player { public int Speed() { return 5; } }\n');
    assert.equal((await call('run_scene',{scene,build_csharp:true})).build.success,true);
    await call('stop_scene');
  }else console.log('C# SKIPPED, no .NET SDK');
  console.log('STEPS PASS');
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
