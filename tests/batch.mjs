// live_review_run accepts read-only steps in its default temporary mode and still refuses writes.
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {studioCall} from '../build/studio.js';
import {catalog} from '../build/live.js';
const root=fs.mkdtempSync(join(os.tmpdir(),'batch-'));
const env={root,ready:false,names:[],resolve:k=>catalog.byKey.get(k),run:async()=>({ok:true}),legacy:async()=>({ok:true}),invoke:async()=>({restored:true})};
const run=(tool,args)=>studioCall('review_run',{steps:[{tool,args}]},env);
try{
  for(const [tool,args] of [['read_scene',{scene_path:'res://a.tscn'}],['get_errors',{}],['serialize_runtime_tree',{}],['list_dir',{root:'res://'}]])
    assert.equal((await run(tool,args)).passed,true,tool);
  for(const [tool,args] of [['set_node_properties',{scene_path:'res://a.tscn',node_path:'.',properties:{visible:false}}],['delete_file',{path:'res://a.gd',confirm:true}],['add_node',{scene_path:'res://a.tscn',node_name:'A',node_type:'Node'}]])
    await assert.rejects(run(tool,args),/temporary=false/,tool);
  console.log('BATCH PASS');
}finally{fs.rmSync(root,{recursive:true});}
process.exit(0);
