// Runs a gdUnit4 suite in its own headless Godot and reads the JUnit report.
import fs from 'node:fs';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';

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
export function runGdUnit(root,exe,test_dir='res://test',timeout=600000){
  if(!exe)throw Error('Set GODOT_PATH to run gdUnit4');
  if(!/^res:\/\/[^:\\]*$/.test(test_dir)||test_dir.split('/').includes('..')||!fs.existsSync(join(root,test_dir.slice(6))))throw Error('Test path not found: '+test_dir);
  const report='.godot/mcp-gdunit/'+randomUUID();
  fs.mkdirSync(join(root,report),{recursive:true});
  return new Promise((ok,fail)=>{
    let log='';
    const child=spawn(exe,['--headless','--path',root,'-s','res://'+tool,'--ignoreHeadlessMode','-c','-a',test_dir,'-rd','res://'+report,'-rc','1'],
      {stdio:['ignore','pipe','pipe'],windowsHide:true,timeout});
    const keep=data=>{log=(log+data).slice(-200000);};
    child.stdout.on('data',keep);
    child.stderr.on('data',keep);
    child.once('error',fail);
    child.once('close',(exit_code,signal)=>{
      const files=fs.readdirSync(join(root,report),{recursive:true}).filter(f=>/results\.xml$/.test(f));
      const tail=log.replace(/\x1b\[[\d;]*m/g,'').slice(-3000);
      if(!files.length)return ok({ok:false,framework:'gdunit4',error:signal?'Timed out after '+timeout/1000+' s':'gdUnit4 wrote no report. See log.',exit_code,log:tail});
      const result=parseReport(fs.readFileSync(join(root,report,files.at(-1)),'utf8'));
      ok({ok:true,framework:'gdunit4',test_dir,...result,all_passed:result.total>0&&!result.failed&&exit_code!==null&&exit_code<100||exit_code===101&&!result.failed,exit_code,report:'res://'+report+'/'+files.at(-1).replaceAll('\\','/'),log:tail});
    });
  });
}
