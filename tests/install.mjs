// Addon installation without Godot: a briefly locked folder is retried, a failure leaves nothing behind.
import fs from 'node:fs';
import os from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {ensureAddon,addonState,move,alive,unchanged} from '../build/live.js';
const root=fs.mkdtempSync(join(os.tmpdir(),'install-'));
const config=join(root,'project.godot'),original='; mine\nconfig_version=5\n\n[application]\n\nconfig/name="Test"\n';
const rename=fs.renameSync;
const blocked=times=>{fs.renameSync=(a,b)=>{if(times-->0)throw Object.assign(Error('locked'),{code:'EPERM'});return rename(a,b);};};
try{
  fs.writeFileSync(config,original);
  assert.throws(()=>ensureAddon(root,false),/install=true/);
  fs.renameSync=()=>{throw Object.assign(Error('disk'),{code:'EIO'});};
  assert.throws(()=>ensureAddon(root,true),/disk/);
  assert.deepEqual(fs.readdirSync(join(root,'addons')),[]);
  assert.equal(fs.readFileSync(config,'utf8'),original);
  blocked(3);
  const backup=ensureAddon(root,true);
  assert.equal(fs.readFileSync(backup,'utf8'),original);
  assert.deepEqual(addonState(root),{state:'current',version:addonState(root).version,enabled:true});
  assert(fs.readFileSync(config,'utf8').startsWith('; mine\n'));
  assert.equal(ensureAddon(root,false),undefined);
  // Users get a changed file only if the version changes with it.
  const dir=join(root,'addons/godot_mcp'),sum=createHash('sha256');
  const files=fs.readdirSync(dir,{recursive:true}).map(f=>f.replaceAll('\\','/')).filter(f=>fs.statSync(join(dir,f)).isFile()).sort();
  for(const f of files)sum.update(f+'\n'+fs.readFileSync(join(dir,f),'utf8').replaceAll('\r\n','\n'));
  assert.equal(sum.digest('hex'),'9a692f7bd6f11cfca4165408c8e1fb64b1154407040d246587db6b03f18057fb','The addon changed. Raise marker in src/live.js, add the old hashes to migrate() and update this digest');
  blocked(1);
  fs.writeFileSync(join(root,'a'),'1');
  move(join(root,'a'),join(root,'b'));
  assert(fs.existsSync(join(root,'b')));
  fs.writeFileSync(join(root,'addons/godot_mcp/.live-version'),'someone else');
  assert.throws(()=>ensureAddon(root,true),/differs/);
  // An upgrade never replaces a file that the user changed.
  fs.writeFileSync(join(root,'addons/godot_mcp/.live-version'),'live-probe-1.3.0-v10');
  fs.writeFileSync(join(root,'addons/godot_mcp/pro/watch.gd'),'# mine');
  assert.throws(()=>ensureAddon(root,true),/Locally modified file.*watch/);
  assert.equal(fs.readFileSync(join(root,'addons/godot_mcp/pro/watch.gd'),'utf8'),'# mine');
  // Git with autocrlf changes only the line endings, an edit is still an edit.
  const script=join(root,'script.gd'),hash=createHash('sha256').update('extends Node\nvar a := 1\n').digest('hex');
  for(const [text,same] of [['extends Node\nvar a := 1\n',true],['extends Node\r\nvar a := 1\r\n',true],['extends Node\r\nvar a := 2\r\n',false]]){
    fs.writeFileSync(script,text);
    assert.equal(unchanged(script,['0',hash]),same,JSON.stringify(text));
  }
  // As a dependency of another package the bridge is a neighbour, not a child.
  const modules=join(root,'app/node_modules'),self=join(modules,'godot-mcp-plus'),game=join(root,'game');
  fs.mkdirSync(self,{recursive:true});
  for(const name of fs.readdirSync('node_modules'))if(!name.startsWith('.'))fs.symlinkSync(resolve('node_modules',name),join(modules,name),'junction');
  fs.cpSync('build',join(self,'build'),{recursive:true,filter:f=>!/[\\/]qa$/.test(f)});
  fs.cpSync('vendor',join(self,'vendor'),{recursive:true});
  fs.copyFileSync('package.json',join(self,'package.json'));
  fs.mkdirSync(game);
  fs.writeFileSync(join(game,'project.godot'),original);
  const setup=spawnSync(process.execPath,['--input-type=module','-e','const m=await import(process.argv[1]);m.ensureAddon(process.argv[2],true);process.exit(0)',pathToFileURL(join(self,'build/live.js')).href,game],{encoding:'utf8'});
  assert.equal(setup.status,0,setup.stderr);
  assert.equal(addonState(game).state,'current');
  // A crash on Linux and macOS ends with a signal and without an exit code.
  const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
  await once(child,'spawn');
  assert.equal(alive(child),true);
  child.kill('SIGKILL');
  await once(child,'exit');
  assert.equal(child.exitCode,null);
  assert.equal(alive(child),false);
  assert.equal(alive(undefined),false);
  console.log('INSTALL PASS');
}finally{fs.renameSync=rename;fs.rmSync(root,{recursive:true});}
process.exit(0);
