// Real gdUnit4 through live_run_gut_tests. Set GDUNIT_DIR to an addons/gdUnit4 folder.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
assert(process.env.GDUNIT_DIR,'Set GDUNIT_DIR');
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','gdunit-'));
fs.cpSync('tests/fixture',root,{recursive:true});
fs.cpSync(process.env.GDUNIT_DIR,join(root,'addons/gdUnit4'),{recursive:true});
console.log('PROJECT',root);
const suite=(dir,name,body)=>{fs.mkdirSync(join(root,dir),{recursive:true});fs.writeFileSync(join(root,dir,name+'.gd'),'extends GdUnitTestSuite\n\n'+body);};
suite('test/mixed','mixed_test',`func test_good() -> void:
	assert_int(2 + 2).is_equal(4)

func test_bad() -> void:
	assert_str("a < b & c").is_equal("other")

func test_later(do_skip := true, skip_reason := "not yet") -> void:
	assert_bool(false).is_true()

func test_rows(value: int, _test_parameters := [[1], [2]]) -> void:
	assert_int(value).is_greater(0)
`);
suite('test/good','good_test','func test_one() -> void:\n\tassert_bool(true).is_true()\n\nfunc test_two() -> void:\n\tawait get_tree().process_frame\n\tassert_int(1).is_equal(1)\n');
suite('test/orphan','orphan_test','func test_orphan() -> void:\n\tvar _node := Node.new()\n\tassert_bool(true).is_true()\n');
suite('test/crash','crash_test','func test_crash() -> void:\n\tvar thing: Variant = null\n\tthing.call("missing")\n\tassert_bool(true).is_true()\n');
suite('broken/suite','broken_test','func test_broken() -> void:\n\tvar x: int = "text"\n');
suite('broken/suite','fine_test','func test_fine() -> void:\n\tassert_bool(true).is_true()\n');
fs.mkdirSync(join(root,'empty'));
const client=new Client({name:'gdunit-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content[0].text};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,2500));return JSON.parse(r.text);};
const show=(name,{total,passed,failed,skipped,all_passed,exit_code,failures,error,script_errors,warning})=>console.log(name,JSON.stringify({total,passed,failed,skipped,all_passed,exit_code,failures,error,script_errors,warning}));
const problems=[];
const check=(name,fn)=>{try{fn();}catch(e){problems.push(name+': '+e.message.split('\n').slice(0,4).join(' '));}};
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  await sleep(2500);
  const run=async dir=>{const r=await raw('run_gut_tests',{test_dir:dir});const d=JSON.parse(r.text.startsWith('{')?r.text:JSON.stringify({error:r.text}));show(dir,d);if(process.env.LOG)console.log(d.log);return d;};
  const mixed=await run('res://test/mixed');
  check('mixed',()=>{
    assert.equal(mixed.failed,1);assert.equal(mixed.skipped,1);assert.equal(mixed.all_passed,false);
    assert.equal(mixed.passed,mixed.total-2);assert(mixed.total>=4);
    assert.equal(mixed.failures[0].test,'test_bad');assert(mixed.failures[0].message.includes('a < b & c'));
    assert(fs.existsSync(join(root,mixed.report.slice(6))));
  });
  const good=await run('res://test/good');
  check('good',()=>assert.deepEqual([good.total,good.passed,good.failed,good.all_passed],[2,2,0,true]));
  const orphan=await run('res://test/orphan');
  check('orphan',()=>assert.deepEqual([orphan.total,orphan.failed,orphan.all_passed],[1,0,true]));
  check('orphan warning',()=>assert.match(orphan.warning??'',/orphan/));
  const crash=await run('res://test/crash');
  check('crash',()=>assert.equal(crash.all_passed??false,false));
  const broken=await run('res://broken/suite');
  check('broken',()=>assert.equal(broken.all_passed??false,false));
  check('broken reason',()=>assert(broken.script_errors.some(e=>/^res:\/\/broken\/suite\/broken_test\.gd:4: Parse Error/.test(e)),JSON.stringify(broken.script_errors)));
  const empty=await run('res://empty');
  check('empty',()=>assert.equal(empty.all_passed??false,false));
  check('empty reason',()=>assert.match(empty.error,/no tests/));
  const {job_id}=await call('run_gut_tests',{test_dir:'res://test',async:true});
  let job;
  for(let i=0;i<300;i++){job=await call('get_gut_status',{job_id});if(job.status==='done')break;await sleep(100);}
  show('async',job);
  check('async',()=>assert(job.status==='done'&&job.total>=7&&job.failed>=1));
  check('reports',()=>assert(!fs.existsSync(join(root,'reports')),'reports folder in the project'));
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
assert.deepEqual(problems,[]);
console.log('GDUNIT PASS');
