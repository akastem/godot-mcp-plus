import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
export const VERSION=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
// Names used before the project was renamed keep working.
export const setting=name=>process.env['GODOT_PLUS_'+name]??process.env['GODOT_STUDIO_'+name];
// The addon needs the class Logger, which came with 4.5.
export const tooOld=engine=>{
  const [major,minor]=(engine??'').split('.').map(Number);
  return major>0&&(major<4||major===4&&minor<5);
};
export function engineVersion(exe){
  const r=spawnSync(exe,['--version'],{encoding:'utf8',windowsHide:true,timeout:15000});
  return r.status===0?r.stdout.trim():null;
}
// An editor of another minor version rewrites project.godot as soon as it opens
// the project. Returns both versions if they differ. A project without a version
// has nothing to compare.
export function otherVersion(config,engine){
  const project=config.match(/^config\/features\s*=\s*PackedStringArray\([^)]*?"(\d+\.\d+)"/m)?.[1];
  const own=engine?.match(/^\d+\.\d+/)?.[0];
  return project&&own&&project!==own?{project,engine:own}:null;
}
