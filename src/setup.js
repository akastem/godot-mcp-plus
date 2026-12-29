// Finds Godot on this machine and connects the server to a client.
import fs from 'node:fs';
import os from 'node:os';
import {join,dirname,delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';
import {tooOld} from './version.js';

const slashes=p=>p.replace(/\\+/g,'/');
const list=dir=>{try{return fs.readdirSync(dir,{withFileTypes:true});}catch{return [];}};
const program=/^godot(4|[_-]?v\d.*|\.(windows|linuxbsd|x11)\..*)?(_console)?$/i;

// Files are only listed here, the caller runs them. Folders for downloads are left
// out on purpose: a file must not be started only because of its name.
function search(dir,platform,depth=2){
  const found=[];
  for(const entry of list(dir)){
    const path=join(dir,entry.name);
    if(platform==='darwin'&&/^godot.*\.app$/i.test(entry.name)){
      const exe=join(path,'Contents/MacOS/Godot');
      if(fs.existsSync(exe))found.push(exe);
      continue;
    }
    let stat;
    try{stat=fs.statSync(path);}catch{continue;}
    if(stat.isDirectory()){
      if(depth&&/^godot/i.test(entry.name))found.push(...search(path,platform,depth-1));
    }else if(platform==='win32'){
      if(/\.exe$/i.test(entry.name)&&program.test(entry.name.slice(0,-4)))found.push(path);
    }else if(stat.mode&0o111&&program.test(entry.name)&&!/\.(zip|tpz|txt|sh)$/i.test(entry.name))found.push(path);
  }
  return found;
}

// The version in the name decides: supported before old, stable before beta, new before old.
// On Windows the console program comes first, only it prints to the caller.
function rank(path){
  const name=slashes(path).split('/').filter(p=>/^godot/i.test(p)).reverse().join(' ');
  const [,major,minor,patch]=name.match(/v(\d+)\.(\d+)(?:\.(\d+))?/i)??[];
  const known=major!==undefined;
  return [known&&tooOld(major+'.'+minor)?0:1,known?1:0,/-(dev|alpha|beta|rc)/i.test(name)?0:1,+(major??0),+(minor??0),+(patch??0),/mono/i.test(name)?0:1,/_console/i.test(name)?1:0];
}
const better=(a,b)=>{
  const x=rank(a),y=rank(b),i=x.findIndex((v,n)=>v!==y[n]);
  return i<0?0:y[i]-x[i];
};

/** Possible Godot programs, the best first. What is in PATH was chosen by the user. */
export function godotCandidates({platform=process.platform,env=process.env,home=os.homedir()}={}){
  const path=(env.PATH??env.Path??'').split(delimiter).filter(Boolean);
  const roots=platform==='win32'?[
    (env.SystemDrive??'C:')+'/',env.ProgramFiles,env['ProgramFiles(x86)'],home,
    env.LOCALAPPDATA&&join(env.LOCALAPPDATA,'Programs'),
    env.LOCALAPPDATA&&join(env.LOCALAPPDATA,'Microsoft/WinGet/Packages'),
    join(home,'scoop/apps/godot/current'),join(home,'scoop/apps/godot-mono/current'),
    env['ProgramFiles(x86)']&&join(env['ProgramFiles(x86)'],'Steam/steamapps/common'),
  ]:platform==='darwin'?[
    '/Applications',join(home,'Applications'),join(home,'Library/Application Support/Steam/steamapps/common'),
  ]:[
    home,join(home,'Applications'),join(home,'bin'),join(home,'.local/bin'),'/opt','/usr/local/bin','/usr/bin','/snap/bin',
    join(home,'.local/share/Steam/steamapps/common'),
  ];
  return [...new Set([
    ...path.flatMap(dir=>search(dir,platform,0).sort(better)),
    ...roots.filter(Boolean).flatMap(dir=>search(dir,platform)).sort(better),
  ])];
}

// Clients with a command of their own, and clients with a JSON file.
const commands={
  'claude-code':{cmd:'claude',get:['mcp','get','godot'],add:(exe,entry)=>['mcp','add','godot','-s','user','-e','GODOT_PATH='+exe,'--','node',entry]},
  // Without --json it hides the values of variables.
  codex:{cmd:'codex',get:['mcp','get','godot','--json'],add:(exe,entry)=>['mcp','add','godot','--env','GODOT_PATH='+exe,'--','node',entry]},
};
// The Windows package of Claude Desktop has its own copy of AppData, which hides the usual one.
function desktop({home,env,platform}){
  const name='Claude/claude_desktop_config.json';
  if(platform==='darwin')return join(home,'Library/Application Support',name);
  if(platform!=='win32')return join(home,'.config',name);
  const packages=join(env.LOCALAPPDATA??join(home,'AppData/Local'),'Packages');
  const places=[...list(packages).filter(d=>/^Claude_/.test(d.name)).map(d=>join(packages,d.name,'LocalCache/Roaming',name)),join(env.APPDATA??join(home,'AppData/Roaming'),name)];
  return places.find(p=>fs.existsSync(p))??places.find(p=>fs.existsSync(dirname(p)))??places.at(-1);
}
const files={
  cursor:({home})=>join(home,'.cursor/mcp.json'),
  'claude-desktop':desktop,
  windsurf:({home})=>join(home,'.codeium/windsurf/mcp_config.json'),
  gemini:({home})=>join(home,'.gemini/settings.json'),
};
export const clients=[...Object.keys(commands),...Object.keys(files)];

function run(cmd,args){
  // npm installs clients on Windows as .cmd files, they need the shell.
  if(process.platform!=='win32')return spawnSync(cmd,args,{encoding:'utf8',timeout:60000});
  if(args.some(a=>/["%]/.test(a)))throw Error('A path contains " or %, connect the client by hand');
  return spawnSync([cmd,...args.map(a=>/^[\w-]+$/.test(a)?a:'"'+a+'"')].join(' '),{shell:true,encoding:'utf8',windowsHide:true,timeout:60000});
}

function throughCommand({cmd,get,add},exe,entry){
  if(run(cmd,['--version']).status!==0)throw Error('Cannot run `'+cmd+'`, install the client or open a new terminal');
  const known=run(cmd,get);
  if(known.status===0){
    const text=slashes(known.stdout).toLowerCase();
    if([exe,entry].every(p=>text.includes(p.toLowerCase())))return 'Already connected.';
    throw Error('The client already has a server named godot with other settings. Nothing changed. Look at it with `'+cmd+' mcp get godot`, and if you do not need it remove it with `'+cmd+' mcp remove godot`');
  }
  const done=run(cmd,add(exe,entry));
  if(done.status!==0)throw Error('`'+cmd+' mcp add` failed: '+(done.stderr||done.stdout||done.error?.message||'no message').trim());
  return 'Connected.';
}

// Another copy of this server may be replaced, for example after the folder moved.
const ours=(server,entry)=>[server?.args].flat().some(arg=>{
  if(typeof arg!=='string')return false;
  if(slashes(arg)===entry)return true;
  try{return JSON.parse(fs.readFileSync(join(dirname(arg),'../package.json'),'utf8')).name==='godot-mcp-plus';}catch{return false;}
});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);

function throughFile(file,exe,entry,{platform,env}){
  if(!fs.existsSync(dirname(file)))throw Error('No folder '+dirname(file)+'. Install the client and start it once');
  const text=fs.existsSync(file)?fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''):'';
  let config={};
  if(text.trim())try{config=JSON.parse(text);}catch(error){throw Error('Cannot read '+file+': '+error.message+'. Nothing changed, add the server by hand');}
  if(!object(config)||!object(config.mcpServers??{}))throw Error(file+' has an unknown structure. Nothing changed, add the server by hand');
  const old=config.mcpServers?.godot;
  if(old!==undefined&&!ours(old,entry))throw Error(file+' already has another server named godot. Nothing changed. Rename or remove it first');
  // Programs with a window do not see the PATH of the shell on macOS.
  const node=platform==='win32'?'node':(env.PATH??'').split(delimiter).map(dir=>join(dir,'node')).find(p=>fs.existsSync(p))??process.execPath;
  const next={...config,mcpServers:{...config.mcpServers,godot:{...old,command:old?.command??node,args:[entry],env:{...old?.env,GODOT_PATH:exe}}}};
  if(JSON.stringify(next)===JSON.stringify(config))return 'Already connected in '+file;
  const backup=file+'.before-godot-mcp-plus';
  if(text)fs.copyFileSync(file,backup);
  fs.writeFileSync(file,JSON.stringify(next,null,text.match(/^[ \t]+/m)?.[0]??2)+'\n');
  return 'Connected in '+file+(text?'. Backup: '+backup:'');
}

/** Connects one client, returns what was done. Never touches a foreign server named godot. */
export function connect(client,exe,entry,{platform=process.platform,env=process.env,home=os.homedir()}={}){
  if(!clients.includes(client))throw Error((client?'Unknown client '+client+'. ':'')+'Use connect <client> with one of: '+clients.join(', '));
  if(/[\\/]_npx[\\/]/.test(entry))throw Error('This copy is in the temporary cache of npx. Clone the repository and run connect there');
  const place={platform,env,home};
  exe=slashes(exe);entry=slashes(entry);
  return client in commands?throughCommand(commands[client],exe,entry):throughFile(files[client](place),exe,entry,place);
}
