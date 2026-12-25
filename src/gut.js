// Runs a GUT suite in its own headless Godot. Inside the editor the same run
// would block the window and could not be stopped.
import fs from 'node:fs';
import {join} from 'node:path';
import {headless} from './headless.js';

export const hasGut=root=>fs.existsSync(join(root,'addons/gut'));
const number=(log,label)=>{const m=log.match(new RegExp('^\\s*'+label+'\\s+(\\d+)\\s*$','m'));return m?+m[1]:null;};
// Collects the test files that GUT leaves out. It only warns about them and then
// says that all tests passed. A long run pushes these lines out of the kept log.
export function lostScripts(test_dir){
  const errors=[],ignored=[],dirs=test_dir.split(',').map(d=>d.trim().replace(/\/*$/,'/'));
  let reason=null;
  return {
    line(l){
      const error=l.match(/^SCRIPT ERROR: ((?:Parse|Compile) Error: .+)/),place=reason&&l.match(/^\s+at: .*?\((res:\/\/[^)]+)\)/);
      if(error)reason=error[1].trim();
      if(place){errors.push(place[1]+': '+reason);reason=null;}
      const left=l.match(/Ignoring script (res:\/\/.+?) (because .+)/);
      if(left)ignored.push({file:left[1],why:left[2]});
    },
    // The error can be in a script that the test needs, so all of them are listed.
    list(){
      const of=file=>errors.some(e=>e.startsWith(file+':'));
      if(!ignored.length&&!errors.some(e=>dirs.some(d=>e.startsWith(d))))return [];
      return [...new Set([...errors,...ignored.filter(i=>!of(i.file)).map(i=>i.file+': ignored '+i.why)])].slice(0,20);
    }
  };
}
export function parseGut(log){
  const total=number(log,'Tests');
  if(total===null)return null;
  // GUT leaves out the lines that would show 0.
  const passed=number(log,'Passing Tests')??0,failed=number(log,'Failing Tests')??0;
  // Neither passed nor failed: pending, or risky because nothing was asserted.
  const pending=Math.max(0,total-passed-failed);
  return {scripts:number(log,'Scripts')??0,total,passed,failed,pending,all_passed:passed>0&&!failed};
}
export function runGut(root,exe,{test_dir='res://test',include_subdirs=true}={},{seen,...options}={}){
  if(!exe)throw Error('Set GODOT_PATH to run GUT');
  if(!hasGut(root))throw Error("GUT is not installed (res://addons/gut not found). Install the 'Gut' addon from the AssetLib first.");
  return run(root,exe,test_dir,include_subdirs,seen,options);
}
async function run(root,exe,test_dir,include_subdirs,seen,options){
  let tests=0;
  const lost=lostScripts(test_dir);
  const {log,exit_code,timed_out}=await headless(exe,['--headless','--path',root,'-s','res://addons/gut/gut_cmdln.gd','-gdir='+test_dir,'-gexit',...(include_subdirs?['-ginclude_subdirs']:[])],
    {...options,line:l=>{lost.line(l);if(/^\s*\* test/.test(l))seen?.(++tests,l.trim().slice(2));}});
  const tail=log.slice(-3000),result=parseGut(log),script_errors=lost.list(),errors=script_errors.length?{script_errors}:{};
  if(timed_out)return {ok:false,error:'Timed out',...errors,exit_code,log:tail};
  if(!result&&script_errors.length)return {ok:false,error:'GUT ran no tests, because it could not use the test scripts. See script_errors.',script_errors,exit_code,log:tail};
  if(!result)return {ok:false,error:"Could not parse GUT output. Is the test dir '"+test_dir+"' correct and does it contain GutTest scripts?",exit_code,log:tail};
  return {ok:true,test_dir,...result,...errors,all_passed:result.all_passed&&!script_errors.length,exit_code,log:tail,
    message:'GUT: '+result.passed+'/'+result.total+' test(s) passed across '+result.scripts+' script(s)'+(result.pending?', '+result.pending+' pending or risky':'')
      +(script_errors.length?', but some test scripts did not run, see script_errors':'')+(result.failed?', see log for failures':'')};
}
