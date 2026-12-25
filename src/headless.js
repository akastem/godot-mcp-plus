// A separate Godot without a window, for tests.
import {spawn,spawnSync} from 'node:child_process';
import {cancelled} from './progress.js';

// On Windows the console program starts the real one, which outlives it.
function kill(child){
  if(process.platform!=='win32')return child.kill('SIGKILL');
  spawn('taskkill',['/T','/F','/PID',String(child.pid)],{stdio:'ignore',windowsHide:true}).once('error',()=>child.kill());
}
const running=new Set();
// Without the server nobody could stop them any more.
export function stopAll(){
  for(const child of running){
    if(process.platform==='win32')spawnSync('taskkill',['/T','/F','/PID',String(child.pid)],{stdio:'ignore',windowsHide:true});
    else child.kill('SIGKILL');
  }
}
export const plain=log=>log.replace(/\x1b\[[\d;]*[A-Za-z]/g,'');
// line receives each finished line, as it comes from stdout and stderr. out and err
// are the two streams, log is both.
/** @param {string} exe @param {string[]} args @param {{timeout?:number,signal?:AbortSignal,line?:(text:string)=>void}} [options] */
export function headless(exe,args,{timeout=600000,signal,line}={}){
  if(signal?.aborted)return Promise.reject(cancelled());
  return new Promise((ok,fail)=>{
    const kept={log:'',out:'',err:''};
    let timed_out=false;
    const child=spawn(exe,args,{stdio:['ignore','pipe','pipe'],windowsHide:true});
    const stop=()=>kill(child);
    running.add(child);
    const timer=setTimeout(()=>{timed_out=true;stop();},timeout);
    signal?.addEventListener('abort',stop,{once:true});
    const done=()=>{running.delete(child);clearTimeout(timer);signal?.removeEventListener('abort',stop);};
    for(const [stream,name] of [[child.stdout,'out'],[child.stderr,'err']]){
      let rest='';
      stream.setEncoding('utf8');
      stream.on('data',data=>{
        for(const key of ['log',name])kept[key]=(kept[key]+data).slice(-200000);
        const lines=(rest+data).split(/\r?\n/);
        rest=lines.pop().slice(-10000);
        if(line)for(const l of lines)line(plain(l));
      });
    }
    child.once('error',e=>{done();fail(e);});
    child.once('close',exit_code=>{
      done();
      if(signal?.aborted&&!timed_out)return fail(cancelled());
      ok({log:plain(kept.log),out:plain(kept.out),err:plain(kept.err),exit_code,timed_out});
    });
  });
}
