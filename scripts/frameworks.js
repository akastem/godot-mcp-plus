// Downloads the releases of GUT and gdUnit4 that the tests run against to build/frameworks.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// sha256 covers the names and contents of the addon files: GitHub may pack the same commit differently.
const releases=[
  {name:'gdUnit4',version:'6.2.3',repo:'godot-gdunit-labs/gdUnit4',commit:'f2e4f8679ebd28e27ef523a4fb7b09e8337bfce9',sha256:'f3dbfda71aa1425cec29f62c29117d0504bbecdc1ed054e4551cc2122feafd09'},
  {name:'gut',version:'9.7.1',repo:'bitwes/Gut',commit:'aeb5d4f3f7f0a6c9b5e178876d6c99b791fda605',sha256:'3e24b39ef51e84f17531bd678a86a088c40c4ee415b27da9206cbeba9d26c91f'},
];
const base=fileURLToPath(new URL('../build/frameworks',import.meta.url));

function list(dir,prefix=''){
  return fs.readdirSync(join(dir,prefix),{withFileTypes:true}).flatMap(e=>{
    const path=prefix+e.name;
    if(e.isDirectory())return list(dir,path+'/');
    if(!e.isFile())throw Error('Not a plain file: '+path);
    return [path];
  });
}
function digest(dir){
  const all=createHash('sha256');
  for(const path of list(dir).sort())all.update(path+'\0'+createHash('sha256').update(fs.readFileSync(join(dir,path))).digest('hex')+'\n');
  return all.digest('hex');
}

for(const {name,version,repo,commit,sha256} of releases){
  const target=join(base,name);
  if(fs.existsSync(target)&&digest(target)===sha256){console.log(name,version,'is up to date');continue;}
  fs.mkdirSync(base,{recursive:true});
  const temp=fs.mkdtempSync(join(base,'.download-'));
  try{
    const reply=await fetch(`https://github.com/${repo}/archive/${commit}.tar.gz`,{signal:AbortSignal.timeout(120000)});
    if(!reply.ok)throw Error(name+': HTTP '+reply.status);
    fs.writeFileSync(join(temp,'addon.tar.gz'),Buffer.from(await reply.arrayBuffer()));
    // A relative name, GNU tar takes "C:" for a remote computer.
    const tar=spawnSync('tar',['-xzf','addon.tar.gz','--strip-components=2'],{cwd:temp,encoding:'utf8',windowsHide:true});
    if(tar.status!==0)throw Error(name+': '+(tar.error?.message??tar.stderr));
    const found=digest(join(temp,name));
    if(found!==sha256)throw Error(`${name} ${version}: expected sha256 ${sha256}, got ${found}`);
    fs.rmSync(target,{recursive:true,force:true});
    fs.renameSync(join(temp,name),target);
    console.log(name,version,'downloaded');
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
