// Progress and cancellation of a tool call. The call travels with the async
// context, so the commands in between do not have to pass it on.
import {AsyncLocalStorage} from 'node:async_hooks';

export const calls=new AsyncLocalStorage();
const QUIET=5000,GAP=300;
export const cancelled=()=>Error('Cancelled');
// Restoring the project must go on after a cancellation.
export const always=run=>calls.run(undefined,run);
export const signal=()=>calls.getStore()?.signal;
export function check(){if(signal()?.aborted)throw cancelled();}
export const progress=(...args)=>calls.getStore()?.report(...args);
// Waits for a promise of another call, but not longer than the client does.
export async function patiently(promise){
  const stop=signal();
  if(!stop)return promise;
  check();
  let leave;
  const gone=new Promise((_,no)=>{leave=()=>no(cancelled());stop.addEventListener('abort',leave,{once:true});});
  try{return await Promise.race([promise,gone]);}finally{stop.removeEventListener('abort',leave);}
}

export class Call{
  last=0;base=0;done=0;total=undefined;text='';started=Date.now();sent=Date.now();
  constructor(extra={}){
    this.signal=extra.signal;
    this.token=extra._meta?.progressToken;
    this.notify=extra.sendNotification;
    if(this.token===undefined||!this.notify)return;
    // Many clients give up on a call that stays silent.
    this.timer=setInterval(()=>{
      if(Date.now()-this.sent<QUIET)return;
      const seconds=Math.round((Date.now()-this.started)/1000);
      this.send(this.text?this.last+0.001:seconds,this.text?this.shown:undefined,(this.text||'Running')+', '+seconds+' s');
    },1000);
    this.timer.unref();
  }
  // A plan of several commands counts its steps, a command inside adds a part of one.
  step(at,total,name){
    this.plan={at,total,name};
    this.text='Step '+(at+1)+' of '+total+': '+name;
    this.send(at,total,this.text);
  }
  report(done,total,what='frame',text=what[0].toUpperCase()+what.slice(1)+' '+done+(total?' of '+total:'')){
    if(Date.now()-this.sent<GAP)return;
    if(this.plan){
      this.send(this.plan.at+(total?Math.min(done/total,0.99):0),this.plan.total,this.text+', '+text.toLowerCase());
      return;
    }
    // The next phase counts from the start again, but progress may only grow.
    if(done<this.done||total!==this.total)this.base=Math.ceil(this.last);
    this.done=done;this.total=total||undefined;
    this.text=text;
    this.send(this.base+done,total?this.base+total:undefined,text);
  }
  send(value,total,message){
    if(!this.timer)return;
    if(value<=this.last&&this.last)value=this.last+0.001;
    this.last=value;this.shown=total;this.sent=Date.now();
    Promise.resolve(this.notify({method:'notifications/progress',params:{progressToken:this.token,progress:value,...(total?{total}:{}),message}})).catch(()=>{});
  }
  end(){clearInterval(this.timer);this.timer=undefined;}
}
