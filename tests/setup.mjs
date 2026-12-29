// Search for Godot and connection of clients, in a made-up home folder and with a made-up client.
import fs from 'node:fs';
import os from 'node:os';
import {join,delimiter,dirname} from 'node:path';
import assert from 'node:assert/strict';
import {godotCandidates,connect,clients,launch,typed} from '../build/setup.js';
import {VERSION} from '../build/version.js';
const root=fs.mkdtempSync(join(os.tmpdir(),'setup-')),home=join(root,'home'),bin=join(root,'bin');
const put=(file,text='',mode=0o755)=>{fs.mkdirSync(dirname(file),{recursive:true});fs.writeFileSync(file,text,{mode});return file;};
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
try{
  // Windows: supported before old, stable before beta, console before window, .NET last.
  const drive=join(root,'c'),win={platform:'win32',home,env:{SystemDrive:drive,PATH:''}};
  const names=['Godot_v3.6-stable_win64.exe','Godot_v4.7.2-stable_win64_console.exe','Godot_v4.8-stable_win64.exe','Godot_v4.8-stable_win64_console.exe','Godot_v4.9-beta1_win64_console.exe'];
  for(const name of names)put(join(drive,'Godot',name));
  put(join(drive,'Godot/Godot_v4.8-stable_mono_win64/Godot_v4.8-stable_mono_win64_console.exe'));
  for(const other of ['Godot/godot-mcp-helper.exe','Godot/Godot_v4.8-stable_win64.exe.zip','Tools/Godot_v4.8-stable_win64.exe'])put(join(drive,other));
  put(join(home,'Downloads/Godot_v9.9-stable_win64.exe'));
  assert.deepEqual(godotCandidates(win).map(p=>p.split(/[\\/]/).at(-1)),[names[3],names[2],'Godot_v4.8-stable_mono_win64_console.exe',names[1],names[4],names[0]]);
  // PATH is a choice of the user and wins.
  const chosen=put(join(bin,'godot.exe'));
  assert.equal(godotCandidates({...win,env:{...win.env,PATH:bin}})[0],chosen);
  const app=put(join(home,'Applications/Godot_mono.app/Contents/MacOS/Godot'));
  assert(godotCandidates({platform:'darwin',home,env:{PATH:''}}).includes(app));
  if(process.platform!=='win32'){
    const linux=put(join(home,'Godot/Godot_v4.8-stable_linux.x86_64'));
    put(join(home,'Godot/Godot_v4.9-stable_linux.x86_64'),'',0o644);
    const found=godotCandidates({platform:'linux',home,env:{PATH:''}}).filter(p=>p.startsWith(home));
    assert.deepEqual(found,[linux]);
  }

  // Clients with a file: other servers and settings stay, the old file is kept.
  const place={platform:'win32',home,env:{APPDATA:join(home,'AppData/Roaming')}};
  const exe='C:\\Godot\\godot.exe',entry='C:\\Tools\\godot-mcp-plus\\build\\index.js';
  assert.throws(()=>connect('cursor',exe,entry,place),/start it once/);
  const file=join(home,'.cursor/mcp.json'),before='{\n\t"theme": "dark",\n\t"mcpServers": {\n\t\t"other": { "command": "x" }\n\t}\n}\n';
  put(file,'\uFEFF'+before);
  assert.match(connect('cursor',exe,entry,place),/Connected in .*Backup/);
  const godot={command:'node',args:['C:/Tools/godot-mcp-plus/build/index.js'],env:{GODOT_PATH:'C:/Godot/godot.exe'}};
  assert.deepEqual(read(file),{theme:'dark',mcpServers:{other:{command:'x'},godot}});
  assert.match(fs.readFileSync(file,'utf8'),/^\{\n\t"theme"/);
  assert.equal(fs.readFileSync(file+'.before-godot-mcp-plus','utf8'),'\uFEFF'+before);
  const saved=fs.readFileSync(file,'utf8');
  assert.match(connect('cursor',exe,entry,place),/Already/);
  assert.equal(fs.readFileSync(file,'utf8'),saved);
  // A moved copy of this server is updated and keeps its settings.
  put(join(root,'old/package.json'),'{"name":"godot-mcp-plus"}');
  const config=read(file);
  config.mcpServers.godot={command:'node',args:[join(root,'old/build/index.js')],env:{GODOT_PATH:'x',GODOT_PLUS_CATALOG:'compact'},disabled:true};
  put(file,JSON.stringify(config));
  connect('cursor',exe,entry,place);
  assert.deepEqual(read(file).mcpServers.godot,{...godot,env:{...godot.env,GODOT_PLUS_CATALOG:'compact'},disabled:true});
  // Everything else is refused and stays as it was.
  for(const [text,reason] of [['{"mcpServers":{"godot":{"command":"npx","args":["another"]}}}',/another server/],['{ // comment\n}',/Cannot read/],['[]',/unknown structure/],['{"mcpServers":[]}',/unknown structure/]]){
    put(file,text);
    assert.throws(()=>connect('cursor',exe,entry,place),reason);
    assert.equal(fs.readFileSync(file,'utf8'),text);
  }
  for(const [client,path] of [['claude-desktop','AppData/Roaming/Claude/claude_desktop_config.json'],['windsurf','.codeium/windsurf/mcp_config.json'],['gemini','.gemini/settings.json']]){
    fs.mkdirSync(dirname(join(home,path)),{recursive:true});
    connect(client,exe,entry,place);
    assert.deepEqual(read(join(home,path)),{mcpServers:{godot}},client);
  }
  const packaged=put(join(home,'AppData/Local/Packages/Claude_x/LocalCache/Roaming/Claude/claude_desktop_config.json'),'{}');
  connect('claude-desktop',exe,entry,place);
  assert.deepEqual(read(packaged),{mcpServers:{godot}});
  assert.throws(()=>connect(undefined,exe,entry,place),new RegExp(clients.join(', ')));

  // Clients with a command. The stand-ins answer like the real ones: Codex hides values
  // without --json. npx fails on demand and notes what it was asked for.
  const state=join(root,'state.json'),asked=join(root,'npx.json');
  const script=put(join(root,'client.mjs'),`import fs from 'node:fs';
const [name,...args]=process.argv.slice(2),state=${JSON.stringify(state)};
if(name==='npx'){fs.writeFileSync(${JSON.stringify(asked)},JSON.stringify([...args,process.env.GODOT_PATH]));process.exit(process.env.NPX_FAILS?1:0);}
if(args[1]==='add')fs.writeFileSync(state,JSON.stringify(args));
if(args[1]==='remove')fs.rmSync(state);
if(args[1]==='get'){
  if(!fs.existsSync(state))process.exit(1);
  const saved=JSON.parse(fs.readFileSync(state,'utf8')),end=saved.indexOf('--');
  const env=saved.slice(0,end).filter(a=>/^\\w+=/.test(a)),[command,...rest]=saved.slice(end+1);
  if(name==='claude')console.log('godot:\\n  Scope: '+(process.env.SCOPE||'User config')+'\\n  Command: '+command+'\\n  Args: '+rest.join(' ')+'\\n  Environment:\\n'+env.map(e=>'    '+e).join('\\n')+'\\n\\nTo remove this server, run: x=1');
  else if(args.includes('--json'))console.log(JSON.stringify({name:'godot',enabled:true,startup_timeout_sec:process.env.TIMEOUT?30:null,transport:{command,args:rest,env:Object.fromEntries(env.map(e=>e.split('=')))}}));
  else console.log(rest.join(' ')+' GODOT_PATH=*****');
}
`);
  for(const name of ['claude','codex','npx'])
    if(process.platform==='win32')put(join(bin,name+'.cmd'),'@"'+process.execPath+'" "'+script+'" '+name+' %*\r\n');
    else put(join(bin,name),'#!/bin/sh\nexec "'+process.execPath+'" "'+script+'" '+name+' "$@"\n');
  const path=process.env.PATH,cached='/home/me/.npm/_npx/1/node_modules/godot-mcp-plus/build/index.js',spec='godot-mcp-plus@'+VERSION;
  process.env.PATH=bin+delimiter+path;
  try{
    const spaced='C:\\Program Files\\Godot & Co\\godot.exe';
    for(const [client,option] of [['claude-code','-e'],['codex','--env']]){
      fs.rmSync(state,{force:true});
      assert.equal(connect(client,spaced,entry),'Connected.');
      const args=read(state);
      assert.equal(args[args.indexOf(option)+1],'GODOT_PATH=C:/Program Files/Godot & Co/godot.exe');
      assert.deepEqual(args.slice(-3),['--','node',godot.args[0]]);
      assert.match(connect(client,spaced,entry),/Already/);
      // From npx the client gets the package and not the path in the cache. The rest stays.
      put(state,JSON.stringify([...args.slice(0,-3),option,'GODOT_PLUS_CATALOG=compact',...args.slice(-3)]));
      assert.equal(connect(client,exe,cached),'Updated.');
      const next=read(state),start=launch(cached);
      assert.deepEqual(next.slice(next.indexOf('--')+1),start);
      assert.deepEqual(next.filter(a=>/^GODOT_/.test(a)),['GODOT_PATH=C:/Godot/godot.exe','GODOT_PLUS_CATALOG=compact']);
      assert.deepEqual(read(asked),['-y',spec,'doctor','C:/Godot/godot.exe']);
      assert.match(connect(client,exe,cached),/Already/);
      // What a new entry would lose is refused, like a server of somebody else.
      process.env.SCOPE='Project config';process.env.TIMEOUT='1';
      assert.throws(()=>connect(client,exe,entry),/for one project|startup_timeout_sec/);
      delete process.env.SCOPE;delete process.env.TIMEOUT;
      assert.deepEqual(read(state),next);
      const foreign=['mcp','add','godot','--','npx','another'];
      put(state,JSON.stringify(foreign));
      assert.throws(()=>connect(client,exe,entry),/another server/);
      assert.deepEqual(read(state),foreign);
    }
    assert.deepEqual(launch(cached,'win32'),['cmd','/c','npx','-y',spec]);
    assert.deepEqual(launch(cached,'linux'),['npx','-y',spec]);
    assert.equal(typed(cached),'npx -y '+spec);
    put(file,JSON.stringify({mcpServers:{godot}}));
    connect('cursor',exe,cached,place);
    assert.deepEqual(read(file).mcpServers.godot,{...godot,command:'cmd',args:['/c','npx','-y',spec]});
    connect('cursor',exe,entry,place);
    assert.deepEqual(read(file).mcpServers.godot,godot);
    // A program with a window on macOS needs PATH for npx, without the folders npx adds itself.
    const mac=join(home,'Library/Application Support/Claude/claude_desktop_config.json');
    // On Windows the stand-in is npx.cmd, here only the name of the file counts.
    if(process.platform==='win32')put(join(bin,'npx'));
    fs.mkdirSync(dirname(mac),{recursive:true});
    connect('claude-desktop',exe,cached,{platform:'darwin',home,env:{PATH:[join(root,'_npx/1/node_modules/.bin'),bin].join(delimiter)}});
    assert.deepEqual(read(mac).mcpServers.godot,{command:join(bin,'npx'),args:['-y',spec],env:{GODOT_PATH:'C:/Godot/godot.exe',PATH:bin}});
    // A package that does not start changes nothing.
    process.env.NPX_FAILS='1';
    const before=fs.readFileSync(file,'utf8');
    if(process.platform==='win32')fs.rmSync(join(bin,'npx'));
    else put(join(bin,'npx'),'#!/bin/sh\nexit 1\n');
    assert.throws(()=>connect('cursor',exe,cached,place),/does not start/);
    assert.equal(fs.readFileSync(file,'utf8'),before);
  }finally{process.env.PATH=path;}
  console.log('SETUP PASS');
}finally{fs.rmSync(root,{recursive:true,force:true});}
