import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {resolve,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const base=resolve('build/qa');
fs.mkdirSync(base,{recursive:true});
const projectPath=fs.mkdtempSync(join(base,'cli-'));
console.log('PROJECT',projectPath);
fs.cpSync('tests/fixture',projectPath,{recursive:true});
const file=name=>join(projectPath,name);
const save=(name,s)=>fs.writeFileSync(file(name),s);
fs.mkdirSync(file('addons/probe'),{recursive:true});
save('addons/probe/plugin.cfg','[plugin]\nname="Probe"\ndescription="Test"\nauthor="QA"\nversion="1"\nscript="probe.gd"\n');
save('addons/probe/probe.gd','@tool\nextends EditorPlugin\nfunc _enter_tree():\n\tawait get_tree().create_timer(1.0).timeout\n\tFileAccess.open("res://.godot/launched",FileAccess.WRITE).store_line("ok")\n\tget_tree().quit()\n');
fs.appendFileSync(file('project.godot'),'\n[editor_plugins]\nenabled=PackedStringArray("res://addons/probe/plugin.cfg")\n');
save('pixel.svg','<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
const client=new Client({name:'studio-cli',version:'1'},{capabilities:{}});
const history=[];
await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('build/index.js')],env:{...process.env},stderr:'ignore'}));
async function call(name,args={}){
 const r=await client.callTool({name,arguments:args});
 const output=r.content.map(x=>x.text).join(' ');
 console.log(name,output.slice(0,120));
 history.push({name,output,error:!!r.isError});
 assert(!r.isError,output.slice(0,420));
 return output;
}
try{
 const path={projectPath},scene={projectPath,scenePath:'sprite.tscn'};
 await call('cli_get_godot_version');
 await call('cli_list_projects',{directory:projectPath});
 await call('cli_get_project_info',path);
 await call('cli_launch_editor',path);
 for(let i=0;i<80&&!fs.existsSync(file('.godot/launched'));i++)await sleep(500);
 assert(fs.existsSync(file('.godot/launched')));
 await sleep(1800);
 await call('cli_create_scene',scene);
 await call('cli_add_node',{...scene,nodeName:'Dot',nodeType:'Sprite2D'});
 await call('cli_load_sprite',{...scene,nodePath:'Dot',texturePath:'pixel.svg'});
 await call('cli_save_scene',{...scene,newPath:'copy.tscn'});
 assert(fs.readFileSync(file('copy.tscn'),'utf8').includes('pixel.svg'));
 await call('cli_export_mesh_library',{...path,scenePath:'lab.tscn',outputPath:'mesh.tres'});
 assert(fs.readFileSync(file('mesh.tres'),'utf8').includes('MeshLibrary'));
 assert((await call('cli_get_uid',{...path,filePath:'lab.gd'})).includes('uid://'));
 save('added.gd','extends Node\n');
 const summary=await call('cli_update_project_uids',path);
 assert(summary.includes('Scenes successfully saved: 3'));
 assert(fs.readFileSync(file('added.gd.uid'),'utf8').startsWith('uid://'));
 await call('cli_run_project',path);
 await sleep(1800);
 try{await call('cli_get_debug_output')}finally{await call('cli_stop_project')}
 assert.equal(history.length,14);
 console.log('CLI PASS');
}finally{
 fs.writeFileSync(file('results.json'),JSON.stringify(history,null,2));
 await client.close();
}

