'use client';
import {OBSERVATION_FIELDS,observationText,observationCode,observationId as validObservationId,type ObservationInput,type ObservationModule as SharedObservationModule} from '@/lib/operations-observation';

/** Best-effort observations. This module never stores business bodies or changes fetch results. */
export type ObservationModule=SharedObservationModule;
export type ClientObservationType='start'|'suggestion'|'correction'|'confirm'|'cancel'|'request'|'unknown'|'retry'|'restore'|'stage'|'search_empty'|'validation'|'draft_saved'|'exit'|'background'|'resume'|'feedback_received';
export type ClientObservation=Omit<ObservationInput,'type'|'taskId'|'provider'|'model'|'usage'|'businessKey'|'occurredAt'>&{taskId:string;type:ClientObservationType};
export type ObservationStatus={enabled:boolean;textDetails:boolean;identityKey:string;modules:Partial<Record<ObservationModule,boolean>>};
type Queued={event:ClientObservation;attempts:number;created:number;bytes:number};
type Dependencies={send:(events:ClientObservation[],signal:AbortSignal,identityKey:string)=>Promise<number>;now?:()=>number;schedule?:(work:()=>void,delay:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void;online?:()=>boolean};
const endpoint='/api/operations-observation';
const limits={events:128,bytes:256*1024,batch:20,eventBytes:6000,age:120000,retries:2};
export const observationId=()=>{try{return crypto.randomUUID();}catch{return 'obs-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,15);}};
const fixed=(value:string|undefined)=>typeof value==='string'?value.slice(0,64):undefined;
const scrub=(value:string)=>observationText(value,500);
const byteLength=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
const priority=(type:ClientObservationType)=>['unknown','confirm','correction','restore'].includes(type)?2:['request','suggestion','feedback_received','validation','draft_saved'].includes(type)?1:0;

/** Injectable transport/timers make queue limits, identity races and failures testable. */
export class ObservationQueue {
 private queue:Queued[]=[];private bytes=0;private timer:ReturnType<typeof setTimeout>|undefined;private controller:AbortController|undefined;private generation=0;private status:ObservationStatus|null=null;private reportedDrops=0;
 readonly metrics={dropped:0,failedBatches:0,sent:0};
 constructor(private dependencies:Dependencies){}
 private now(){return this.dependencies.now?.()??Date.now();}
 private clearTimer(){if(this.timer!==undefined)(this.dependencies.cancel??clearTimeout)(this.timer);this.timer=undefined;}
 reset(){this.generation++;this.clearTimer();this.controller?.abort();this.controller=undefined;this.queue=[];this.bytes=0;this.status=null;this.reportedDrops=0;this.metrics.dropped=0;this.metrics.failedBatches=0;this.metrics.sent=0;}
 configure(status:ObservationStatus|null){
  if(!status?.enabled||!status.identityKey){this.reset();return;}
  if(this.status?.identityKey!==status.identityKey)this.reset();
  this.status=status;
  this.queue=this.queue.filter(item=>status.modules[item.event.module]===true).map(item=>{if(!status.textDetails){delete item.event.text;item.event.changes=item.event.changes?.map(({field,reason})=>({field,...(reason?{reason}:{})}));}return {...item,bytes:byteLength(item.event)};});this.bytes=this.queue.reduce((sum,item)=>sum+item.bytes,0);
  if(this.queue.length)this.schedule();
 }
 enabled(module:ObservationModule){return this.status?.enabled===true&&this.status.modules[module]===true;}
 get pending(){return this.queue.length;}
 enqueue(input:ClientObservation){try{
  if(!this.enabled(input.module))return;
  if(!validObservationId(input.taskId)||input.eventId!==undefined&&!validObservationId(input.eventId)||input.attemptId!==undefined&&!validObservationId(input.attemptId)){this.metrics.dropped++;return;}
  // Copy a fixed schema, never retain arbitrary objects, errors, headers or request bodies.
  const event:ClientObservation={eventId:input.eventId??observationId(),taskId:input.taskId,module:input.module,type:input.type,clientAt:new Date(this.now()).toISOString(),...(input.attemptId?{attemptId:input.attemptId}:{}),...(input.action?{action:fixed(input.action)}:{}),...(input.entity?{entity:{type:input.entity.type,id:fixed(input.entity.id)!}}:{}),...(Number.isFinite(input.durationMs)?{durationMs:Math.max(0,Math.min(86400000,Math.round(input.durationMs!)))}:{}),...(input.errorCode?{errorCode:fixed(input.errorCode)}:{}),...(input.stageFrom?{stageFrom:fixed(input.stageFrom)}:{}),...(input.stageTo?{stageTo:fixed(input.stageTo)}:{}),...(input.device?{device:input.device}:{}),...(input.browser?{browser:input.browser}:{})};
  if(input.entity){if(validObservationId(input.entity.id))event.entity={...input.entity};else delete event.entity;}
  for(const key of ['action','stageFrom','stageTo'] as const)if(event[key]&&!observationCode(event[key]))delete event[key];
  if(input.changes?.length)event.changes=input.changes.filter(change=>(OBSERVATION_FIELDS as readonly string[]).includes(change.field)).slice(0,12).map(({field,before,after,reason})=>({field,...(this.status?.textDetails&&before!==undefined?{before:scrub(before).slice(0,160)}:{}),...(this.status?.textDetails&&after!==undefined?{after:scrub(after).slice(0,160)}:{}),...(reason?{reason}:{})}));
  if(this.status?.textDetails&&input.text)event.text=Object.fromEntries(['original','corrected','suggestion'].flatMap(key=>typeof input.text?.[key as keyof typeof input.text]==='string'?[[key,scrub(input.text[key as keyof typeof input.text]!)]]:[]));
  if(Number.isSafeInteger(input.lostEvents)&&input.lostEvents!>0)event.lostEvents=Math.min(10000,input.lostEvents!);
  const bytes=byteLength(event);
  if(bytes>limits.eventBytes){this.metrics.dropped++;return;}
  while(this.queue.length>=limits.events||this.bytes+bytes>limits.bytes){const index=this.queue.findIndex(item=>priority(item.event.type)<priority(event.type));if(index<0){this.metrics.dropped++;return;}const [removed]=this.queue.splice(index,1);this.bytes-=removed.bytes;this.metrics.dropped++;}
  this.queue.push({event,bytes,attempts:0,created:this.now()});this.bytes+=bytes;this.schedule();
 }catch{this.metrics.dropped++;}}
 private schedule(delay=1000){if(this.timer!==undefined||this.controller||!this.queue.length)return;this.timer=(this.dependencies.schedule??setTimeout)(()=>{this.timer=undefined;void this.flush();},delay);}
 async flush():Promise<void>{
  if(this.controller||!this.status?.enabled)return;this.clearTimer();
  const fresh=this.queue.filter(item=>this.now()-item.created<=limits.age);this.metrics.dropped+=this.queue.length-fresh.length;this.queue=fresh;this.bytes=fresh.reduce((sum,item)=>sum+item.bytes,0);
  if(!fresh.length)return;
  if(this.dependencies.online?.()===false){this.schedule(5000);return;}
  const batch:Queued[]=[];let batchBytes=0;
  if(this.metrics.dropped>this.reportedDrops&&this.enabled('navigation')){const lost=Math.min(10000,this.metrics.dropped-this.reportedDrops);this.reportedDrops+=lost;const event:ClientObservation={eventId:observationId(),taskId:observationId(),module:'navigation',type:'unknown',errorCode:'queue_dropped',lostEvents:lost,clientAt:new Date(this.now()).toISOString()};batch.push({event,bytes:0,attempts:0,created:this.now()});}
  while(this.queue.length&&batch.length<limits.batch&&batchBytes+this.queue[0].bytes<48000){const item=this.queue.shift()!;batch.push(item);batchBytes+=item.bytes;}
  const generation=this.generation,controller=new AbortController();this.controller=controller;this.bytes-=batchBytes;
  let retry=false;
  try{const status=await this.dependencies.send(batch.map(item=>item.event),controller.signal,this.status.identityKey);if(generation!==this.generation)return;if(status===401||status===403||status===409){this.reset();return;}if(status>=200&&status<300)this.metrics.sent+=batch.length;else{this.metrics.failedBatches++;retry=status===429||status>=500;if(!retry)this.metrics.dropped+=batch.length;}}
  catch{if(generation!==this.generation)return;this.metrics.failedBatches++;retry=true;}
  finally{
   if(generation===this.generation){this.controller=undefined;
    if(retry)for(const item of batch){if(item.attempts<limits.retries&&this.now()-item.created<=limits.age&&this.queue.length<limits.events&&this.bytes+item.bytes<=limits.bytes){item.attempts++;this.queue.push(item);this.bytes+=item.bytes;}else this.metrics.dropped++;}
    this.schedule(retry?5000:1000);
   }
  }
 }
}

export const observationQueue=new ObservationQueue({online:()=>typeof navigator==='undefined'||navigator.onLine!==false,send:async(events,signal,identityKey)=>{
 const controller=new AbortController(),abort=()=>controller.abort();signal.addEventListener('abort',abort,{once:true});const timer=setTimeout(abort,3000);
 try{return (await fetch(endpoint,{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Observation-Identity-Key':identityKey},body:JSON.stringify({events}),signal:controller.signal})).status;}finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
}});
export const observe=(input:ClientObservation)=>{try{const ua=typeof navigator==='undefined'?'':navigator.userAgent;observationQueue.enqueue({...input,device:/Mobi|iPhone|Android.*Mobile/i.test(ua)?'mobile':/iPad|Tablet|Android/i.test(ua)?'tablet':ua?'desktop':'unknown',browser:/Edg\//.test(ua)?'edge':/Firefox\//.test(ua)?'firefox':/Chrome\//.test(ua)?'chrome':/Safari\//.test(ua)?'safari':ua?'other':'unknown'});}catch{}};
export function observationHeaders(taskId:string,attemptId:string){return {'X-Observation-Task-Id':taskId,'X-Observation-Attempt-Id':attemptId};}
export type ObservationRequest={taskId:string;attemptId?:string;module:ObservationModule;action:string;entity?:ClientObservation['entity'];retry?:boolean};
/** Observe only status and duration. Callers own validation and all business semantics. */
export async function observationFetch(input:RequestInfo|URL,init:RequestInit|undefined,context:ObservationRequest):Promise<Response>{
 if(typeof input==='string'&&input.split('?')[0]===endpoint)return fetch(input,init);
 const attemptId=context.attemptId??observationId(),base={taskId:context.taskId,attemptId,module:context.module,action:context.action,...(context.entity?{entity:context.entity}:{})},started=typeof performance!=='undefined'?performance.now():Date.now();
 const headers=new Headers(init?.headers);for(const [key,value] of Object.entries(observationHeaders(context.taskId,attemptId)))headers.set(key,value);
 observe({...base,type:context.retry?'retry':'request'});
 try{const response=await fetch(input,{...init,headers});observe({...base,type:response.ok?'feedback_received':'validation',durationMs:(typeof performance!=='undefined'?performance.now():Date.now())-started,...(!response.ok?{errorCode:'HTTP_'+response.status}:{})});return response;}
 catch(error){observe({...base,type:init?.method&&init.method!=='GET'?'unknown':'validation',durationMs:(typeof performance!=='undefined'?performance.now():Date.now())-started,errorCode:init?.signal?.aborted?'cancelled':'network'});throw error;}
}
