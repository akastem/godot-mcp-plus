// Runs a gdUnit4 suite in its own headless Godot and reads the JUnit report.
import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {headless} from './headless.js';

const tool='addons/gdUnit4/bin/GdUnitCmdTool.gd';
export const hasGdUnit=root=>fs.existsSync(join(root,tool));
const entities={lt:'<',gt:'>',quot:'"',apos:"'",amp:'&'};
const decode=s=>s.replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|quot|apos|amp));/gi,(_,d,h,n)=>n?entities[n.toLowerCase()]:String.fromCodePoint(d?+d:parseInt(h,16)));
const attributes=s=>Object.fromEntries([...s.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map(m=>[m[1],decode(m[2])]));
export function parseReport(xml){
  const cases=[...xml.matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([,head,body=''])=>{
    const a=attributes(head),bad=body.match(/<(failure|error)\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/\1>)/);
    const text=bad?.[3]?.replace(/<!\[CDATA\[|\]\]>/g,'').trim();
    return {suite:a.classname??'',test:a.name??'',skipped:/<skipped\b/.test(body),
      ...(bad?{message:[attributes(bad[2]).message,text].filter(Boolean).join('\n').slice(0,2000)}:{}),failed:!!bad};
  });
  const failures=cases.filter(c=>c.failed).map(({suite,test,message})=>({suite,test,message}));
  const skipped=cases.filter(c=>c.skipped&&!c.failed).length;
  return {total:cases.length,passed:cases.length-failures.length-skipped,failed:failures.length,skipped,failures};
}
// gdUnit4 writes no report when a suite does not compile or nothing is found.
export function explainMissing(log,exit_code){
  const errors=[...new Set([...log.matchAll(/SCRIPT ERROR: (.+)\r?\n\s+at: .*?\((res:\/\/[^)]+)\)/g)].map(m=>m[2]+': '+m[1].trim()))].slice(0,20);
  if(errors.length)return {error:'A script does not compile, so gdUnit4 ran no tests. See script_errors.',script_errors:errors};
  if(exit_code===0)return {error:'gdUnit4 found no tests in this folder.'};
  return {error:'gdUnit4 wrote no report. See log.'};
}
export function runGdUnit(root,exe,test_dir='res://test',{seen,...options}={}){
  if(!exe)throw Error('Set GODOT_PATH to run gdUnit4');
  if(!/^res:\/\/[^:\\]*$/.test(test_dir)||test_dir.split('/').includes('..')||!fs.existsSync(join(root,test_dir.slice(6))))throw Error('Test path not found: '+test_dir);
  return run(root,exe,test_dir,seen,options);
}
async function run(root,exe,test_dir,seen,options){
  const report='.godot/mcp-gdunit/'+randomUUID();
  fs.mkdirSync(join(root,report),{recursive:true});
  let tests=0;
  const {log,exit_code,timed_out}=await headless(exe,['--headless','--path',root,'-s','res://'+tool,'--ignoreHeadlessMode','-c','-a',test_dir,'-rd','res://'+report,'-rc','1'],
    {...options,line:l=>{const m=l.match(/> (\S+).* (?:PASSED|FAILED|SKIPPED|ERROR)\b/);if(m)seen?.(++tests,m[1]);}});
  const files=fs.readdirSync(join(root,report),{recursive:true}).filter(f=>/results\.xml$/.test(f)),tail=log.slice(-3000);
  if(!files.length)return {ok:false,framework:'gdunit4',...(timed_out?{error:'Timed out'}:explainMissing(log,exit_code)),exit_code,log:tail};
  const result=parseReport(fs.readFileSync(join(root,report,files.at(-1)),'utf8'));
  return {ok:true,framework:'gdunit4',test_dir,...result,all_passed:result.total>0&&!result.failed&&exit_code!==null&&exit_code<100||exit_code===101&&!result.failed,exit_code,...(exit_code===101?{warning:'gdUnit4 reports warnings, usually orphan nodes. See log.'}:{}),report:'res://'+report+'/'+files.at(-1).replaceAll('\\','/'),log:tail};
}
