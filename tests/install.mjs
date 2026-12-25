// Addon installation without Godot: a briefly locked folder is retried, a failure leaves nothing behind.
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {ensureAddon,addonState,move} from '../build/live.js';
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
  blocked(1);
  fs.writeFileSync(join(root,'a'),'1');
  move(join(root,'a'),join(root,'b'));
  assert(fs.existsSync(join(root,'b')));
  fs.writeFileSync(join(root,'addons/godot_mcp/.live-version'),'someone else');
  assert.throws(()=>ensureAddon(root,true),/differs/);
  console.log('INSTALL PASS');
}finally{fs.renameSync=rename;fs.rmSync(root,{recursive:true});}
process.exit(0);
