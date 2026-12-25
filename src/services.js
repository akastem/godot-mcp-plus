import {DapClient} from 'godot-mcp-bridge/dist/dap-client.js';
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {WebSocketServer} from 'ws';
import {projectMapAnswer} from 'godot-mcp-bridge/dist/project-map.js';
import {hasGdUnit,runGdUnit} from './gdunit.js';
import {hasGut,runGut} from './gut.js';
import {always,check,progress,signal} from './progress.js';
import {projectStatistics,findUnusedResources} from 'godot-mcp-bridge/dist/project-scan.js';

// Godot 4.7 reads both optional DAP Source fields unconditionally.
const request=DapClient.prototype.request;
DapClient.prototype.request=function(command,args,...rest){
  if(command==='setBreakpoints'&&args?.source?.path){
    const source={name:args.source.path.split('/').at(-1),checksums:[],...args.source};
    args={...args,source};
  }
  return request.call(this,command,args,...rest);
};

function listen(server){
  return new Promise((ok,fail)=>{
    server.once('error',fail);
    server.listen(0,'127.0.0.1',()=>ok(server.address().port));
  });
}
export async function editorServices(existing,exe){
  const sockets=[net.createServer(),net.createServer(),net.createServer()];
  let lsp,dap,remote;
  try{[lsp,dap,remote]=await Promise.all(sockets.map(listen));}
  finally{for(const socket of sockets)socket.close();}
  // An editor that is already open keeps its own language and debug ports, and
  // tests run in its Godot, which may be another version than ours.
  if(existing)({lsp,dap,executable:exe=exe}=existing);
  // Bridge reads the port once at module load. Use a fresh instance per editor.
  const env={GODOT_MCP_LSP_PORT:String(lsp),GODOT_MCP_DAP_PORT:String(dap)};
  const previous={...process.env};
  Object.assign(process.env,env);
  let language,debug;
  try{
    const token=randomUUID();
    language=await import(import.meta.resolve('godot-mcp-bridge/dist/lsp-session.js')+'?'+token);
    debug=await import(import.meta.resolve('godot-mcp-bridge/dist/debug-session.js')+'?'+token);
  }finally{
    for(const k of Object.keys(env))if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];
  }
  // DAP edits the editor's breakpoint tree even while the game is paused.
  // Serialize mutations so each capture is paired with its cleanup.
  let pending=Promise.resolve();
  function debugCall(key,args,root,invoke){
    const execute=()=>debug.handleDebugTool(key,args,root.replaceAll('\\','/'));
    if(!['debug_set_breakpoints','debug_launch','debug_attach','debug_disconnect'].includes(key))return execute();
    const update=async()=>{
      const snapshot=await invoke('workbench._breakpoint_rows',{});
      let result;
      try{return result=await execute();}
      finally{
        const cleanup=await invoke('workbench._breakpoint_rows',{finish:true});
        if(result)result.cleanup={tracked:snapshot.tracked??0,freed:cleanup.freed};
      }
    };
    const next=pending.then(update);
    pending=next.catch(()=>{});
    return next;
  }
  const jobs=new Map(),stops=new Map();
  let importing=false;
  function remember(id,job){
    if(jobs.size>=32)for(const [old,{status}] of jobs)if(status!=='running'){jobs.delete(old);stops.delete(old);break;}
    jobs.set(id,job);
    return job;
  }
  // Tests run in a Godot of their own, so the editor stays free.
  function runTests(run,framework,a){
    // Shows the name of the last finished test as well.
    if(!a.async)return run({signal:signal(),seen:(n,name)=>progress(n,undefined,'test','Test '+n+': '+name)});
    const stop=new AbortController(),job_id=framework+'_'+randomUUID();
    const job={ok:true,job_id,framework,status:'running'};
    // A wrong folder throws here, before there is a job to poll. The job goes on
    // when this call ends, until it is done or live_cancel_job stops it.
    const running=always(()=>run({timeout:3600000,signal:stop.signal,seen:(finished,last_test)=>Object.assign(job,{finished,last_test})}));
    remember(job_id,job);
    running.then(r=>Object.assign(job,r,{status:'done'}),e=>Object.assign(job,stop.signal.aborted?{status:'cancelled'}:{ok:false,error:e.message,status:'done'}))
      .finally(()=>stops.delete(job_id));
    stops.set(job_id,()=>stop.abort());
    return job;
  }
  async function exportStatus(job_id,invoke,cancel){
    const {log_file,...data}=await invoke('get_export_status',{job_id,...(cancel?{cancel}:{})});
    // The editor cannot open this file while the export writes it. It has lines
    // such as "[  42% ] savepack | Storing File: res://main.tscn".
    if(log_file){
      let text='';
      try{text=fs.readFileSync(log_file,'utf8');}catch(e){if(!['ENOENT','EBUSY','EPERM'].includes(e.code))throw e;}
      const last=[...text.matchAll(/\[ *(\d+)% \] *(.*)/g)].at(-1);
      if(last)Object.assign(data,{percent:Number(last[1]),step:last[2].trim()});
    }
    if(data.status!=='cancelled')return data;
    const {error_detail,...rest}=data;
    return {...rest,ok:true,message:data.artifact_written?'Cancelled. The file at artifact may be incomplete.':'Cancelled'};
  }
  async function stopExport(job_id,invoke){
    let data=await exportStatus(job_id,invoke,true);
    for(let i=0;i<50&&data.status==='running';i++){await sleep(100);data=await exportStatus(job_id,invoke);}
    return data;
  }
  let closeMap;
  return {env,argv:['--debug-server','tcp://127.0.0.1:'+remote,'--lsp-port',String(lsp),'--dap-port',String(dap)],
    close(){closeMap?.();},
    async call(row,a,root,invoke){
      const key=row.singular?.validate(a)?row.singular.key:row.key;
      if(key==='cancel_job'){
        if(/^export_/.test(a.job_id))return stopExport(a.job_id,invoke);
        const job=jobs.get(a.job_id);
        if(!job)throw Error('Unknown or expired job '+a.job_id);
        if(job.status==='running'){
          if(!stops.has(a.job_id))throw Error('This job cannot be cancelled');
          stops.get(a.job_id)();
          for(let i=0;i<50&&job.status==='running';i++)await sleep(100);
        }
        return {...job,ok:true};
      }
      switch(row.provider){
        case 'lsp':return language.handleLspTool(key,a,root);
        case 'dap':return debugCall(key,a,root,invoke);
        case 'scan':return key==='get_project_statistics'?projectStatistics(root,a.include_addons===true):
          findUnusedResources(root,{includeAddons:a.include_addons,includeScripts:a.include_scripts,limit:a.limit});
        case 'aggregate':{
          const scope={include_addons:a.include_addons===true};
          const summary={statistics:await projectStatistics(root,scope.include_addons),
            unused:await findUnusedResources(root,{includeAddons:scope.include_addons,limit:100})};
          for(const op of ['detect_circular_dependencies','validate_references','analyze_signal_flow','analyze_scene_complexity','workbench.find_broken_references']){
            const params=op==='analyze_signal_flow'?{...scope,only_problems:true}:scope;
            summary[op.split('.').at(-1)]=await invoke(op,params);
          }
          if(a.scene_path)summary.integrity=await invoke('validate_scene_integrity',{scene_path:a.scene_path});
          return summary;
        }
        case 'map':{
          const {project_map}=await invoke(key,a);
          closeMap?.();
          const map=await serveMap(project_map,invoke);
          closeMap=map.close;
          return projectMapAnswer(project_map,map.url,a.include_map===true);
        }
        case 'workbench':{
          if(key!=='wait_for_import')return invoke('workbench.'+key,a);
          if(a.job_id){
            if(!jobs.has(a.job_id))throw Error('Unknown or expired import job');
            return jobs.get(a.job_id);
          }
          if(!a.paths?.length)throw Error('Specify paths or job_id');
          if(!a.async)return invoke('workbench.'+key,a);
          if(importing)throw Error('Another import job is running');
          importing=true;
          const job_id=randomUUID();
          const job=remember(job_id,{job_id,status:'running'});
          invoke('workbench.'+key,a).then(data=>Object.assign(job,data,{status:data.all_imported?'complete':'failed'}),
            err=>Object.assign(job,{status:'failed',error:err.message,ok:false})).finally(()=>{importing=false;});
          return job;
        }
      }
      if(key==='add_state_machine_state'&&(a.state_type||a.state_machine_path)){
        if(a.dry_run)throw Error('Blend states require an active scene and do not support dry_run');
        return invoke('workbench.'+key,{...a,animation:a.animation_name??'',position_x:a.position?.x??0,position_y:a.position?.y??0});
      }
      if(key==='run_scene'&&a.build_csharp){
        const {build_csharp,...scene}=a;
        const build=await invoke('workbench.build_csharp',{});
        if(!build.success)return {ok:false,error:'The C# build failed, the scene was not started.',build};
        return {...await invoke(key,scene),build};
      }
      if(key==='get_gut_status'&&jobs.has(a.job_id))return jobs.get(a.job_id);
      if(key==='run_gut_tests'&&(a.framework==='gdunit4'||!a.framework&&hasGdUnit(root)&&!hasGut(root))){
        if(!hasGdUnit(root))throw Error('gdUnit4 is not installed in res://addons/gdUnit4');
        return runTests(options=>runGdUnit(root,exe,a.test_dir,options),'gdunit4',a);
      }
      if(key==='run_gut_tests')return runTests(options=>runGut(root,exe,a,options).then(data=>{
        const errors=data.log?.split(/\r?\n/).filter(line=>/^(SCRIPT )?ERROR:/.test(line));
        return errors?.length?{...data,engine_errors:errors,all_passed:false}:data;
      }),'gut',a);
      if(key==='get_gut_status')throw Error('Unknown or expired job '+a.job_id);
      if(key==='get_export_status')return exportStatus(a.job_id,invoke);
      if(key==='export_project'&&a.wait){
        const {wait,...options}=a;
        const {job_id}=await invoke(key,options);
        try{
          for(;;){
            const data=await exportStatus(job_id,invoke);
            if(data.status!=='running')return {...data,ok:data.status==='done'};
            if(data.percent!==undefined)progress(data.percent,100,'percent','Export '+data.percent+'%, '+data.step);
            await sleep(500);
            check();
          }
        }catch(e){
          if(signal()?.aborted)await always(()=>stopExport(job_id,invoke));
          throw e;
        }
      }
      if(key==='get_performance_monitors'){
        const data=await invoke(key,a);
        return {...data,memory_static_mb:data.memory_static/1048576};
      }
      if(key==='get_runtime_status'){
        const data=await invoke(key,a);
        return {...data,scene:data.playing_scene};
      }
      return invoke(key,a);
    }
  };
}

// Serve Bridge's interactive map only on loopback. The editor proof stays in Node.
async function serveMap(data,invoke){
  const token='/'+randomUUID();
  const file=import.meta.resolve('godot-mcp-bridge/dist/visualizer.html');
  const html=fs.readFileSync(new URL(file),'utf8')
    .replace('"%%PROJECT_DATA%%"',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
    .replace('${window.location.host}`','${window.location.host}${window.location.pathname}`');
  const server=http.createServer((req,res)=>{
    if(req.url!==token||req.headers.host!==host)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}).end(html);
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:2097152});
  const host='127.0.0.1:'+await listen(server);
  const origin='http://'+host;
  server.on('upgrade',(req,socket,head)=>{
    if(req.headers.origin!==origin||req.url!==token||req.headers.host!==host)return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>{
      ws.on('error',()=>ws.terminate());
      ws.on('message',async raw=>{
        let id;
        try{
          const msg=JSON.parse(raw.toString());id=msg.id;
          if(!/^[a-z_]+$/.test(msg.command))throw Error('Invalid map command');
          const result=await invoke('visualizer._internal_'+msg.command,msg.args??{});
          ws.send(JSON.stringify({id,ok:true,...result}));
        }catch(e){ws.send(JSON.stringify({id,ok:false,error:String(e)}));}
      });
    });
  });
  return {url:origin+token,close(){for(const ws of wss.clients)ws.terminate();wss.close();server.close();}};
}
