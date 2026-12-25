// Usage: node tests/evidence.mjs coverage.json lab/results.json lighting/trace.json studio/trace.json shader/trace.json cli/results.json [writes.json]
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {catalog} from '../build/live.js';
import {allTools} from 'godot-mcp-bridge/dist/tools/index.js';
const traces=process.argv.slice(2).map(p=>JSON.parse(fs.readFileSync(p,'utf8')));
const writes=traces.length===7?traces.pop():[];
assert.equal(traces.length,6);
const cli=traces.pop();
assert.equal(new Set(cli.filter(t=>!t.error).map(t=>t.name)).size,14);
const used=new Map();
const labels=['coverage','live','lighting','studio','shader_lab'];
for(const [i,trace] of traces.entries()){
  for(const [j,row] of trace.entries()){
    if(row.error||row.expectError||row.failed)continue;
    const args=row.a??row.args??{};
    const name=i===0?(row.t==='catalog_call'?args.name:row.t):i===4?'shader_'+row.tool:row.name??row.tool;
    const key=name.replace(/^live_/,'');
    const entry=catalog.byKey.get(key)??catalog.entries.get('live_'+key);
    if(!entry)continue;
    const input=row.t==='catalog_call'?args.args??{}:args;
    const actual=entry.singular?.validate(input)?entry.singular.key:key===entry.key||catalog.byKey.has(key)?key:entry.key;
    const result=row.d??row.body??row.data;
    const kind=input.dry_run?'dry_run':result?.status??(result?.all_ok===false?'expected refusal':result?.passed===false?'negative check':'response');
    const event=labels[i]+' #'+(j+1)+' '+kind;
    if(!used.has(actual))used.set(actual,[]);
    used.get(actual).push(event);
  }
}
const rows=allTools.map(({name})=>{
 const r=catalog.byKey.get(name);
 return [name,r.tool.name,used.get(name)?.join(', ')??'MISSING'];
});
if(writes.length){
 const targets=rows.filter(r=>r[2].includes(' dry_run')).map(r=>r[0]);
 assert.equal(targets.length,30);
 assert.deepEqual(writes.map(r=>r.key).sort(),targets.sort());
 for(const [i,w] of writes.entries()){
   const row=rows.find(r=>r[0]===w.key);
   assert.equal(row[1],w.tool);
   assert(w.reloaded && w.before && w.before!==w.after && !w.error && w.args.dry_run===false && w.result && !w.result.dry_run);
   row[2]+=', '+w.name+' #'+(i+1)+' write + reload';
 }
}
const missing=rows.filter(r=>r[2]==='MISSING').map(r=>r[0]);
const live=[...catalog.entries.values()].filter(r=>used.has(r.key)||used.has(r.singular?.key));
console.log({commands:rows.length,missing,live:live.length,otherMissing:[...catalog.entries.values()].filter(r=>!live.includes(r)).map(r=>r.key)});
assert.deepEqual(missing,[]);
assert.equal(live.length,catalog.entries.size);
const other=live.filter(r=>!allTools.some(t=>t.name===r.key)).map(r=>[r.tool.name,used.get(r.key).join(', ')]);
for(const name of ['catalog_groups','catalog_find','catalog_call']){
 const pos=traces[0].findIndex(x=>!x.error&&x.t===name);
 assert(pos>=0,name);
 other.push([name,'coverage #'+(pos+1)]);
}
cli.forEach(({name},i)=>other.push([name,'standalone #'+(i+1)]));
const godot=spawnSync(process.env.GODOT_PATH,['--version'],{encoding:'utf8',windowsHide:true}).stdout.trim();
assert(godot,'Set GODOT_PATH');
const lines=['# Проверки команд в Godot '+godot,'',
 'В таблице указаны номер вызова в JSON (с единицы) и сценарий из tests. Учитываются вызовы с ответом MCP без ошибки транспорта. dry_run означает предварительную проверку, expected refusal — проверку отказа, running и started — промежуточный статус. Содержательные утверждения находятся в соответствующих тестах. Один вызов не проверяет все параметры.',
 ...(writes.length?['','В 30 строках write + reload подтверждает дополнительную запись на копии и проверку результата новым процессом Godot. Сценарий: tests/write_projects.mjs.']:[]),
 '', '| Bridge | Команда | Набор и вызов |','|---|---|---|',...rows.map(r=>'| '+r.join(' | ')+' |'),''];
lines.push('## Остальные команды','','| Команда | Набор и вызов |','|---|---|',...other.map(r=>'| '+r.join(' | ')+' |'),'');
fs.writeFileSync('VERIFICATION.md',lines.join('\n'));

