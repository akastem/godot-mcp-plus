// Checks of the machine and of one project, without starting an editor.
import fs from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {VERSION,engineVersion,otherVersion,tooOld} from './version.js';
import {connect,clients,launch,typed} from './setup.js';
import {addonState,openEditor,ensureAddon,removeAddon} from './live.js';

const entry=join(dirname(fileURLToPath(import.meta.url)),'index.js').replaceAll('\\','/');
const run=(cmd,args)=>{
  const r=spawnSync(cmd,args,{encoding:'utf8',windowsHide:true,timeout:15000});
  return r.status===0?r.stdout.trim():null;
};
export function inspect(exe,projectPath){
  const checks=[];
  const add=(name,ok,detail,fix)=>checks.push({name,ok,detail,...(ok?{}:{fix})});
  const godot=exe?engineVersion(exe):null;
  const [major,minor]=(godot??'').split('.').map(Number);
  add('server',true,'godot-mcp-plus '+VERSION+', Node '+process.versions.node);
  add('godot',!!godot&&major===4&&!tooOld(godot),godot?godot+' at '+exe:'Cannot run '+(exe||'Godot'),'Set GODOT_PATH to Godot 4.5 or newer');
  if(godot&&major===4&&!tooOld(godot)&&minor<7)add('godot_version',false,'Tested on 4.7.2 and 4.8','Some commands report that they need a newer Godot');
  if(!projectPath)return {ok:checks.every(c=>c.ok),checks};
  const config=join(projectPath,'project.godot');
  const text=fs.existsSync(config)?fs.readFileSync(config,'utf8'):'';
  add('project',/^config_version\s*=\s*5\s*$/m.test(text),text?config:'No project.godot in '+projectPath,'Pass the folder of a Godot 4 project');
  if(!text)return {ok:false,checks};
  const other=otherVersion(text,godot);
  if(other)add('project_version',false,'Saved with Godot '+other.project+', the server uses Godot '+other.engine+'. The editor would rewrite project.godot and may convert scenes and resources',
    'Set GODOT_PATH to Godot '+other.project+', or call live_open with allow_upgrade=true to convert the project');
  const addon=addonState(projectPath),pid=openEditor(projectPath);
  const install=pid?'Close the editor, then call live_open with install=true':'Call live_open with install=true';
  add('addon',addon.state==='current',{current:'Installed',outdated:'Older version '+addon.version,missing:'Not installed',foreign:'addons/godot_mcp belongs to another server'}[addon.state],
    addon.state==='foreign'?'Move addons/godot_mcp away first, nothing is overwritten':install);
  const remove=typed(entry)+' remove "'+projectPath.replaceAll('\\','/')+'"';
  if(addon.state==='missing'&&addon.traces)add('addon_traces',false,'project.godot still loads the deleted addon, the game reports errors at start','Run '+remove+', or install the addon again');
  if(addon.state!=='missing'&&addon.traces&&fs.existsSync(join(projectPath,'export_presets.cfg')))
    add('export',true,'Before you export a release run '+remove);
  const enabled=addon.enabled||!!pid;
  if(addon.state==='current')add('addon_enabled',enabled,enabled?'Enabled':'Disabled in project.godot','Enable Godot MCP in Project Settings > Plugins, or '+install.toLowerCase());
  add('editor',true,pid?'Open, process '+pid+', live_open joins it':'No open editor with the addon, live_open starts one');
  const csharp=fs.readdirSync(projectPath).filter(f=>f.endsWith('.csproj'));
  if(csharp.length){
    add('dotnet_godot',/mono/.test(godot??''),csharp[0],'This project uses C#, set GODOT_PATH to the .NET edition of Godot');
    const sdk=run('dotnet',['--list-sdks']),need=minor>=8?10:8;
    const versions=(sdk??'').split('\n').map(l=>parseInt(l)).filter(Boolean);
    add('dotnet_sdk',versions.some(v=>v>=need),sdk?.replaceAll(/\r?\n/g,', ')||'Not found','Install .NET SDK '+need+' or newer');
  }
  return {ok:checks.every(c=>c.ok),checks};
}

export function cli(command,exe,project){
  if(command==='doctor'){
    const report=inspect(exe,project);
    for(const c of report.checks)console.log((c.ok?'ok    ':'FAIL  ')+c.name+': '+c.detail+(c.fix?'\n      '+c.fix:''));
    return report.ok?0:1;
  }
  if(command==='remove'){
    if(!project)throw Error('Pass the project folder: remove <project>');
    const root=fs.realpathSync(project),done=removeAddon(root);
    if(!done)console.log('The addon is not installed, nothing to remove.');
    else{
      console.log('Addon removed. Backup of project.godot: '+done.backup);
      if(done.moved)console.log('The files of the addon are now in '+done.moved);
    }
    if(fs.existsSync(join(root,'.godot_mcp')))console.log('Your recordings and checkpoints stay in '+join(root,'.godot_mcp'));
    return 0;
  }
  const usable=()=>{
    const version=exe?engineVersion(exe):null;
    if(!version||tooOld(version))throw Error((version?'Godot '+version+' is too old':'Cannot find Godot')+'. Set GODOT_PATH to Godot 4.5 or newer');
  };
  if(command==='connect'){
    if(clients.includes(project))usable();
    console.log(connect(project,exe,entry));
    console.log('Godot: '+exe);
    console.log('Restart the client, then ask it to open your project in Godot.');
    return 0;
  }
  if(project){
    if(openEditor(project))throw Error('Close the editor of this project first');
    const backup=ensureAddon(fs.realpathSync(project),true);
    console.log(backup?'Addon installed. Backup of project.godot: '+backup:'Addon is already installed.');
  }
  usable();
  const path=(exe??'').replaceAll('\\','/'),[start,...args]=launch(entry);
  const line=[start,...args.map(a=>/[\\/]/.test(a)&&a!=='/c'?'"'+a+'"':a)].join(' ');
  console.log(['','Connect a client with one command:',typed(entry)+' connect <'+clients.join('|')+'>',
    '','Or by hand.','','Claude Code:','claude mcp add godot -s user -e "GODOT_PATH='+path+'" -- '+line,
    '','Codex:','codex mcp add godot --env "GODOT_PATH='+path+'" -- '+line,
    '','Other clients:',JSON.stringify({mcpServers:{godot:{command:start,args,env:{GODOT_PATH:path}}}},null,2)].join('\n'));
  return 0;
}
