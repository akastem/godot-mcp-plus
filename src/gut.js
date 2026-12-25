// Runs a GUT suite in its own headless Godot. Inside the editor the same run
// would block the window and could not be stopped.
import fs from 'node:fs';
import {join} from 'node:path';
import {headless} from './headless.js';

export const hasGut=root=>fs.existsSync(join(root,'addons/gut'));
const number=(log,label)=>{const m=log.match(new RegExp('^\\s*'+label+'\\s+(\\d+)\\s*$','m'));return m?+m[1]:null;};
export function parseGut(log){
  const total=number(log,'Tests');
  if(total===null)return null;
  // GUT leaves out the lines that would show 0.
  const passed=number(log,'Passing Tests')??0,failed=Math.max(0,total-passed);
  return {scripts:number(log,'Scripts')??0,total,passed,failed,all_passed:log.includes('All tests passed')||total>0&&!failed};
}
export function runGut(root,exe,{test_dir='res://test',include_subdirs=true}={},{seen,...options}={}){
  if(!exe)throw Error('Set GODOT_PATH to run GUT');
  if(!hasGut(root))throw Error("GUT is not installed (res://addons/gut not found). Install the 'Gut' addon from the AssetLib first.");
  return run(root,exe,test_dir,include_subdirs,seen,options);
}
async function run(root,exe,test_dir,include_subdirs,seen,options){
  let tests=0;
  const {log,exit_code,timed_out}=await headless(exe,['--headless','--path',root,'-s','res://addons/gut/gut_cmdln.gd','-gdir='+test_dir,'-gexit',...(include_subdirs?['-ginclude_subdirs']:[])],
    {...options,line:l=>{if(/^\s*\* test/.test(l))seen?.(++tests,l.trim().slice(2));}});
  const tail=log.slice(-3000),result=parseGut(log);
  if(timed_out)return {ok:false,error:'Timed out',exit_code,log:tail};
  if(!result)return {ok:false,error:"Could not parse GUT output. Is the test dir '"+test_dir+"' correct and does it contain GutTest scripts?",exit_code,log:tail};
  return {ok:true,test_dir,...result,exit_code,log:tail,
    message:'GUT: '+result.passed+'/'+result.total+' test(s) passed across '+result.scripts+' script(s)'+(result.all_passed?'':', see log for failures')};
}
