// Search for Godot and connection of clients, in a made-up home folder and with a made-up client.
import fs from 'node:fs';
import os from 'node:os';
import {join,delimiter,dirname} from 'node:path';
import assert from 'node:assert/strict';
import {godotCandidates,connect,clients} from '../build/setup.js';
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
  assert.throws(()=>connect('cursor',exe,'/home/me/.npm/_npx/1/node_modules/godot-mcp-plus/build/index.js',place),/temporary/);

  // Clients with a command. The stand-in keeps the arguments of `mcp add` and shows them on `mcp get`.
  const state=join(root,'state.json');
  const script=put(join(root,'client.mjs'),`import fs from 'node:fs';
const args=process.argv.slice(2),state=${JSON.stringify(state)};
if(args[1]==='add')fs.writeFileSync(state,JSON.stringify(args));
if(args[1]==='get'){if(!fs.existsSync(state))process.exit(1);const text=fs.readFileSync(state,'utf8');console.log(process.env.HIDES&&!args.includes('--json')?text.replace(/GODOT_PATH=[^"]*/,'GODOT_PATH=*****'):text);}
`);
  for(const name of ['claude','codex'])
    if(process.platform==='win32')put(join(bin,name+'.cmd'),'@"'+process.execPath+'" "'+script+'" %*\r\n');
    else put(join(bin,name),'#!/bin/sh\nexec "'+process.execPath+'" "'+script+'" "$@"\n');
  const path=process.env.PATH;
  process.env.PATH=bin+delimiter+path;
  try{
    const spaced='C:\\Program Files\\Godot & Co\\godot.exe';
    for(const [client,option] of [['claude-code','-e'],['codex','--env']]){
      fs.rmSync(state,{force:true});
      process.env.HIDES=client==='codex'?'1':'';
      assert.equal(connect(client,spaced,entry),'Connected.');
      const args=read(state);
      assert.equal(args[args.indexOf(option)+1],'GODOT_PATH=C:/Program Files/Godot & Co/godot.exe');
      assert.deepEqual(args.slice(-3),['--','node',godot.args[0]]);
      assert.match(connect(client,spaced,entry),/Already/);
      assert.throws(()=>connect(client,exe,entry),/other settings/);
      assert.deepEqual(read(state),args);
    }
  }finally{process.env.PATH=path;delete process.env.HIDES;}
  console.log('SETUP PASS');
}finally{fs.rmSync(root,{recursive:true,force:true});}
