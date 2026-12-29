// Finds Godot on this machine and connects the server to a client.
import fs from 'node:fs';
import os from 'node:os';
import {join,dirname,delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';
import {VERSION,tooOld} from './version.js';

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

// npx keeps its copy in a cache that is cleaned, so clients get the package with its
// version and not the path. Without a version npx never takes a newer one, with
// "latest" every start would need the network.
const packed=entry=>/[\\/]_npx[\\/]/.test(entry);
const spec='godot-mcp-plus@'+VERSION;

/** The command that starts this copy of the server. */
export function launch(entry,platform=process.platform){
  if(!packed(entry))return ['node',slashes(entry)];
  return [...platform==='win32'?['cmd','/c']:[],'npx','-y',spec];
}
/** The same for a person in a terminal. */
export const typed=entry=>packed(entry)?'npx -y '+spec:'node "'+slashes(entry)+'"';

// Clients with a command of their own, and clients with a JSON file.
const commands={
  'claude-code':{cmd:'claude',option:'-e',scope:['-s','user'],get:['mcp','get','godot'],read(text){
    if(!/^\s*Scope: User/m.test(text))throw Error('The client has a server named godot for one project. Nothing changed. Remove it with `claude mcp remove godot` in that project');
    return Object.fromEntries([...(text.split(/^\s*Environment:\s*$/m)[1]??'').split(/\r?\n\s*\r?\n/)[0].matchAll(/^\s*(\w+)=(.*?)\r?$/gm)].map(m=>[m[1],m[2]]));
  }},
  // Without --json it hides the values of variables.
  codex:{cmd:'codex',option:'--env',scope:[],get:['mcp','get','godot','--json'],read(text){
    const old=JSON.parse(text);
    // `mcp add` cannot write these, a new entry would lose them.
    const own=['enabled_tools','disabled_tools','startup_timeout_sec','tool_timeout_sec'].filter(k=>old[k]!=null);
    if(own.length||old.enabled===false)throw Error('The entry godot in config.toml has settings of its own: '+(own.join(', ')||'enabled')+'. Nothing changed, change its command and GODOT_PATH by hand');
    return old.transport?.env??{};
  }},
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

// npm installs programs on Windows as .cmd files, they need the shell.
function quoted(args){
  if(process.platform!=='win32')return args;
  if(args.some(a=>/["%]/.test(a)))throw Error('A path or a setting contains " or %, connect the client by hand');
  return args.map(a=>/^[\w-]+$/.test(a)?a:'"'+a+'"');
}
const run=(cmd,args,options)=>process.platform==='win32'
  ?spawnSync([cmd,...quoted(args)].join(' '),{shell:true,encoding:'utf8',windowsHide:true,timeout:60000,...options})
  :spawnSync(cmd,args,{encoding:'utf8',timeout:60000,...options});

function throughCommand({cmd,option,scope,get,read},exe,start){
  if(run(cmd,['--version']).status!==0)throw Error('Cannot run `'+cmd+'`, install the client or open a new terminal');
  const known=run(cmd,get);
  let env={};
  if(known.status===0){
    const text=slashes(known.stdout).toLowerCase();
    if(!text.includes('godot-mcp-plus'))throw Error('The client already has another server named godot. Nothing changed. Look at it with `'+cmd+' mcp get godot`, and if you do not need it remove it with `'+cmd+' mcp remove godot`');
    if([exe,start.at(-1)].every(p=>text.includes(p.toLowerCase())))return 'Already connected.';
    env=read(known.stdout);
  }
  const add=['mcp','add','godot',...scope,...Object.entries({...env,GODOT_PATH:exe}).flatMap(([k,v])=>[option,k+'='+v]),'--',...start];
  quoted(add);
  if(known.status===0){
    const removed=run(cmd,['mcp','remove','godot',...scope]);
    if(removed.status!==0)throw Error('`'+cmd+' mcp remove` failed: '+(removed.stderr||removed.stdout).trim());
  }
  const done=run(cmd,add);
  if(done.status!==0)throw Error('`'+cmd+' mcp add` failed: '+(done.stderr||done.stdout||done.error?.message||'no message').trim()+(known.status===0?'. The old entry is removed, run connect again':''));
  return known.status===0?'Updated.':'Connected.';
}

// Another copy of this server may be replaced, for example after the folder moved.
const ours=(server,entry)=>[server?.args].flat().some(arg=>{
  if(typeof arg!=='string')return false;
  if(slashes(arg)===entry||/^godot-mcp-plus(@|$)|[\\/]godot-mcp-plus[\\/]build[\\/]index\.js$/.test(arg))return true;
  try{return JSON.parse(fs.readFileSync(join(dirname(arg),'../package.json'),'utf8')).name==='godot-mcp-plus';}catch{return false;}
});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);

function throughFile(client,exe,entry,start,place){
  const {platform,env}=place,file=files[client](place);
  if(!fs.existsSync(dirname(file)))throw Error('No folder '+dirname(file)+'. Install the client and start it once');
  const text=fs.existsSync(file)?fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''):'';
  let config={};
  if(text.trim())try{config=JSON.parse(text);}catch(error){throw Error('Cannot read '+file+': '+error.message+'. Nothing changed, add the server by hand');}
  if(!object(config)||!object(config.mcpServers??{}))throw Error(file+' has an unknown structure. Nothing changed, add the server by hand');
  const old=config.mcpServers?.godot;
  if(old!==undefined&&!ours(old,entry))throw Error(file+' already has another server named godot. Nothing changed. Rename or remove it first');
  let [command,...args]=start;
  const vars={...old?.env,GODOT_PATH:exe};
  if(platform!=='win32'){
    // Programs with a window do not see the PATH of the shell on macOS, and npx needs it to
    // find node. npx puts folders of its own in front, they do not last.
    const path=(env.PATH??'').split(delimiter).filter(dir=>dir&&!/_npx|node_modules|node-gyp-bin/.test(dir));
    command=path.map(dir=>join(dir,command)).find(p=>fs.existsSync(p))??(command==='node'?process.execPath:command);
    if(packed(entry)&&client==='claude-desktop')vars.PATH=path.join(delimiter);
  }
  // A path to Node.js that the user wrote stays.
  if(start[0]==='node'&&/(^|[\\/])node(\.exe)?$/i.test(old?.command??''))command=old.command;
  const next={...config,mcpServers:{...config.mcpServers,godot:{...old,command,args,env:vars}}};
  if(JSON.stringify(next)===JSON.stringify(config))return 'Already connected in '+file;
  const backup=file+'.before-godot-mcp-plus';
  if(text)fs.copyFileSync(file,backup);
  fs.writeFileSync(file,JSON.stringify(next,null,text.match(/^[ \t]+/m)?.[0]??2)+'\n');
  return (old?'Updated in ':'Connected in ')+file+(text?'. Backup: '+backup:'');
}

/** Connects one client, returns what was done. Never touches a foreign server named godot. */
export function connect(client,exe,entry,{platform=process.platform,env=process.env,home=os.homedir()}={}){
  if(!clients.includes(client))throw Error((client?'Unknown client '+client+'. ':'')+'Use connect <client> with one of: '+clients.join(', '));
  exe=slashes(exe);entry=slashes(entry);
  const start=launch(entry,platform);
  if(packed(entry)){
    // The first start downloads the package. Clients do not wait that long, and a
    // package that cannot start must not get into their settings.
    const tried=run('npx',['-y',spec,'doctor'],{timeout:300000,env:{...process.env,GODOT_PATH:exe}});
    if(tried.status!==0)throw Error('`npx -y '+spec+'` does not start. Nothing changed. '+(tried.stderr||tried.stdout||tried.error?.message||'').trim());
  }
  return client in commands?throughCommand(commands[client],exe,start):throughFile(client,exe,entry,start,{platform,env,home});
}
