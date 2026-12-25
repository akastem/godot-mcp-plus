// GUT and gdUnit4 without an editor. The stand-ins must give the same results as the real addons.
// --real fails when the real ones are missing, see scripts/frameworks.js.
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {headless} from '../build/headless.js';
import {runGdUnit} from '../build/gdunit.js';
import {runGut} from '../build/gut.js';
import {real,standIn} from './addons.mjs';
const exe=process.env.GODOT_PATH;
assert(exe,'Set GODOT_PATH');
fs.mkdirSync('build/qa',{recursive:true});
const base=fs.mkdtempSync(resolve('build/qa','frameworks-'));
console.log('PROJECT',base);

async function results(name,kind,addon,dirs,run){
  const root=join(base,name+'-'+kind);
  fs.cpSync(addon,join(root,'addons',name),{recursive:true});
  fs.cpSync(name==='gut'?'tests/suites/gut':'tests/suites/gdunit',join(root,'test'),{recursive:true});
  fs.mkdirSync(join(root,'test/empty'));
  fs.writeFileSync(join(root,'project.godot'),`config_version=5\n\n[application]\n\nconfig/name="Framework ${name} ${kind}"\n`);
  // Registers the classes of the addon.
  const imported=await headless(exe,['--headless','--path',root,'--import'],{timeout:120000});
  assert.equal(imported.exit_code,0,imported.log.slice(-2000));
  const all={};
  for(const dir of dirs){
    const seen=[],{log,report,test_dir,message,...result}=await run(root,'res://test/'+dir,{timeout:120000,seen:(_,test)=>seen.push(test)});
    if(result.ok&&result.framework)assert(fs.existsSync(join(root,report.slice(6))));
    // The wording belongs to the framework, the place of a failure does not.
    if(result.failures)result.failures=result.failures.map(f=>({...f,message:f.message.split('\n')[0]}));
    all[dir]={...result,progress:seen.length,log};
  }
  return all;
}
const quiet=all=>Object.fromEntries(Object.entries(all).map(([dir,{log,...result}])=>[dir,result]));
const numbers=r=>[r.total,r.passed,r.failed,r.skipped??0,r.all_passed,r.exit_code];

function checkGdUnit({mixed,good,orphan,crash,broken,empty}){
  assert.deepEqual(numbers(mixed),[5,3,1,1,false,100]);
  assert.deepEqual(mixed.failures,[{suite:'mixed_test',test:'test_bad',message:'FAILED: res://test/mixed/mixed_test.gd:7'}]);
  assert.deepEqual(numbers(good),[2,2,0,0,true,0]);
  assert.deepEqual(numbers(orphan),[1,1,0,0,true,101]);
  assert.match(orphan.warning,/orphan/);
  assert.deepEqual(numbers(crash),[1,0,1,0,false,100]);
  assert.equal(crash.failures[0].message,'ERROR: res://test/crash/crash_test.gd:5');
  assert(!broken.ok&&broken.exit_code===105);
  assert.match(broken.script_errors[0],/^res:\/\/test\/broken\/broken_test\.gd:4: Parse Error/);
  assert(!empty.ok&&empty.exit_code===0);
  assert.match(empty.error,/no tests/);
}
function checkGut({mixed,good,empty,pending,broken,only_broken}){
  assert.deepEqual(numbers(mixed),[3,2,1,0,false,1]);
  assert.deepEqual([...numbers(good),good.scripts],[2,2,0,0,true,0,2]);
  assert(!empty.ok&&empty.exit_code===0);
  assert.match(empty.error,/test dir/);
  assert.deepEqual([...numbers(pending),pending.pending],[3,1,0,0,true,0,2]);
  assert.deepEqual([mixed.pending,good.pending],[0,0]);
  // The errors come before many other lines, the kept log no longer has them.
  assert.deepEqual(numbers(broken),[1,1,0,0,false,0]);
  assert(!broken.log.includes('Ignoring'));
  assert.equal(broken.script_errors.length,2);
  assert.match(broken.script_errors[0],/^res:\/\/test\/broken\/test_broken\.gd:4: Parse Error: .*nothing_here/);
  assert.match(broken.script_errors[1],/^res:\/\/test\/broken\/test_other\.gd: ignored because/);
  assert(!only_broken.ok&&only_broken.script_errors.length===1);
}
const suites=[
  ['gdUnit4',['mixed','good','orphan','crash','broken','empty'],(root,dir,o)=>runGdUnit(root,exe,dir,o),checkGdUnit],
  ['gut',['mixed','good','empty','pending','broken','only_broken'],(root,dir,o)=>runGut(root,exe,{test_dir:dir},o),checkGut],
];
const failed=(await Promise.allSettled(suites.map(async([name,dirs,run,check])=>{
  const addon=real(name);
  if(!addon&&process.argv.includes('--real'))throw Error(name+' is missing, run node scripts/frameworks.js');
  const [fake,truth]=await Promise.all([results(name,'stand-in',standIn(name),dirs,run),addon&&results(name,'real',addon,dirs,run)]);
  check(fake);
  if(!truth)return console.log(name,'stand-in passes, the real one is not downloaded');
  check(truth);
  assert.deepEqual(quiet(fake),quiet(truth));
  console.log(name,fs.readFileSync(join(addon,'plugin.cfg'),'utf8').match(/^version="(.*)"/m)[1],'passes, the stand-in gives the same results');
}))).filter(r=>r.status==='rejected');
for(const f of failed)console.error(f.reason);
assert.equal(failed.length,0);
console.log('FRAMEWORKS PASS');
