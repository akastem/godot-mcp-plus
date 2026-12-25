// Addon installation and removal without Godot: a briefly locked folder is retried, a failure leaves nothing behind.
import fs from 'node:fs';
import os from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {shipped} from '../build/shipped.js';
import {ensureAddon,removeAddon,addonState,move,alive,unchanged} from '../build/live.js';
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
  assert.deepEqual(addonState(root),{state:'current',version:addonState(root).version,enabled:true,traces:true});
  assert(fs.readFileSync(config,'utf8').startsWith('; mine\n'));
  assert.equal(ensureAddon(root,false),undefined);
  // Users get a changed file only if the version changes with it.
  const dir=join(root,'addons/godot_mcp'),sum=createHash('sha256');
  const files=fs.readdirSync(dir,{recursive:true}).map(f=>f.replaceAll('\\','/')).filter(f=>fs.statSync(join(dir,f)).isFile()).sort();
  for(const f of files)sum.update(f+'\n'+fs.readFileSync(join(dir,f),'utf8').replaceAll('\r\n','\n'));
  assert.equal(sum.digest('hex'),'44f4a7b78eb3c60fbe6d9fe0be34e6d8ddd2e8c12348776ed0df2d4a631626a8','The addon changed. Raise marker in src/live.js, add the hashes of the old files to src/shipped.js and update this digest');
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
  // Files of an earlier version are replaced, also with other line endings. Missing
  // ones are added, files of the user stay, and a failure in between undoes all.
  const wanted=new Map(files.map(f=>[f,fs.readFileSync(join(dir,f==='pro/watch.gd'||f==='.live-version'?'plugin.cfg':f),'utf8')]));
  const old='# old\n# version\n',hashes=shipped['pro/watch.gd'];
  hashes.push(createHash('sha256').update(old).digest('hex'));
  fs.writeFileSync(join(dir,'pro/watch.gd'),old.replaceAll('\n','\r\n'));
  fs.rmSync(join(dir,'runtime/job.gd'));
  fs.writeFileSync(join(dir,'pro/mine.gd'),'# mine');
  let count=0;
  fs.renameSync=(a,b)=>{if(/godot_mcp.\.live-version$/.test(b)&&!count++)throw Object.assign(Error('disk'),{code:'EIO'});return rename(a,b);};
  assert.throws(()=>ensureAddon(root,true),/disk/);
  assert.equal(fs.readFileSync(join(dir,'pro/watch.gd'),'utf8'),old.replaceAll('\n','\r\n'));
  assert(!fs.existsSync(join(dir,'runtime/job.gd')));
  assert.equal(addonState(root).version,'live-probe-1.3.0-v10');
  fs.renameSync=rename;
  ensureAddon(root,true);
  hashes.pop();
  assert.equal(addonState(root).state,'current');
  assert.equal(fs.readFileSync(join(dir,'pro/mine.gd'),'utf8'),'# mine');
  assert.match(fs.readFileSync(join(dir,'pro/watch.gd'),'utf8'),/^extends RefCounted/);
  for(const [f,data] of wanted)if(f!=='pro/watch.gd'&&f!=='.live-version')assert.equal(fs.readFileSync(join(dir,f),'utf8'),data,f);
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
  // Removal gives back the original project.godot and keeps what belongs to the user.
  const addon=join(game,'addons/godot_mcp'),settings=join(game,'project.godot');
  const text=()=>fs.readFileSync(settings,'utf8');
  fs.writeFileSync(join(addon,'mine.gd'),'# mine');
  const removed=removeAddon(game);
  assert.equal(text(),original);
  assert.notEqual(fs.readFileSync(removed.backup,'utf8'),original);
  assert.equal(fs.readFileSync(join(removed.moved,'mine.gd'),'utf8'),'# mine');
  assert(!fs.existsSync(join(game,'addons')));
  assert.equal(removeAddon(game),undefined);
  const others=original.replaceAll('\n','\r\n')+'\r\n[autoload]\r\n\r\nMusic="*res://music.gd"\r\n\r\n[editor_plugins]\r\n\r\nenabled=PackedStringArray("res://addons/a/plugin.cfg", "res://addons/b (1)/plugin.cfg")\r\n\r\n[input]\r\n\r\njump={}\r\n';
  fs.writeFileSync(settings,others);
  fs.mkdirSync(join(game,'addons/a'),{recursive:true});
  ensureAddon(game,true);
  assert.notEqual(text(),others);
  // A failed write puts the addon back.
  const installed=text(),write=fs.writeFileSync;
  fs.writeFileSync=(p,...rest)=>{if(String(p).endsWith('.tmp'))throw Object.assign(Error('disk'),{code:'EIO'});return write(p,...rest);};
  try{assert.throws(()=>removeAddon(game),/disk/);}finally{fs.writeFileSync=write;}
  assert.equal(text(),installed);
  assert.equal(addonState(game).state,'current');
  // The addon notes its editor, and an open editor would write the settings back.
  const presence=join(game,'.godot/mcp-editor.json');
  fs.writeFileSync(presence,JSON.stringify({pid:process.pid}));
  assert.throws(()=>removeAddon(game),/Close the editor/);
  fs.rmSync(presence);
  // A folder deleted by hand leaves its settings, also when Godot wrote the autoload as a UID.
  const uid=fs.readFileSync(join(addon,'runtime/mcp_runtime.gd.uid'),'utf8').trim();
  removeAddon(game);
  assert.equal(text(),others);
  assert(fs.existsSync(join(game,'addons/a')));
  fs.writeFileSync(settings,installed);
  assert(addonState(game).traces);
  assert.equal(removeAddon(game).moved,undefined);
  assert.equal(text(),others);
  ensureAddon(game,true);
  fs.writeFileSync(settings,text().replace('*res://addons/godot_mcp/runtime/mcp_runtime.gd','*'+uid));
  // Such a project opens as it is, it only has to point at our file.
  assert.equal(ensureAddon(game,false),undefined);
  assert(text().includes('*'+uid));
  removeAddon(game);
  assert.equal(text(),others);
  // Another addon in the folder and another autoload of the same name are not ours.
  const foreign=original+'\n[autoload]\n\nMCPRuntime="*res://mine.gd"\n';
  fs.writeFileSync(settings,foreign);
  assert.equal(removeAddon(game),undefined);
  fs.mkdirSync(addon);
  assert.throws(()=>removeAddon(game),/another server/);
  assert.equal(text(),foreign);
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
