import {observationPercentile,type ObservationEventView,type ObservationModule} from './operations-observation';

export type ObservationInsights={
 sampleEvents:number;taskCount:number;historyLimited:boolean;
 stages:{module:ObservationModule;stage:string;intervalSamples:number;p95Ms:number|null;openObserved:number;maxOpenMs:number|null}[];
 stageUnknownTransitions:number;
 corrections:{field:string;total:number;candidateCorrected:number;businessChanged:number;masterUpdated:number;unknownReason:number}[];
 recovery:{affectedTasks:number;recoveredTasks:number;unresolvedTasks:number;cancelledTasks:number;retriedTasks:number;unfinishedTasks:number};
 activity:{observedDays:number;operations:Record<string,number>;byDay:{day:string;operations:number;abnormal:number}[]};
};
const waitingStages=new Set(['reserved','transit','unpaid','hold','partial','pending','await_reship','waiting','awaiting_confirmation','pending_confirmation']);
const operationNames=new Set(['receive','purchaseReceive','mount','finish','temporary','abnormal','pause','resume','countStart','countFinish','countEnd','purchaseCreate','purchaseUpdate','purchasePayment','purchasePaymentRecord','payment','supplier.payment','supplier.receipt']);
const shanghaiDay=(timestamp:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(timestamp));

/** Analyses only received, bounded evidence. Never queries live business state, exposes
 * object IDs/text/values, or treats an unobserved ending as a failed transaction. */
export function buildObservationInsights(input:ObservationEventView[],range?:{from:string;to:string;truncated:boolean}):ObservationInsights{
 const unique=new Map<string,ObservationEventView>();for(const event of input.slice(0,2000))if(Number.isFinite(Date.parse(event.timestamp)))unique.set(event.eventId,event);
 const events=[...unique.values()].sort((a,b)=>a.timestamp.localeCompare(b.timestamp)),tasks=new Map<string,ObservationEventView[]>();
 const stages=new Map<string,{module:ObservationModule;stage:string;durations:number[];open:number;maxOpenMs:number|null}>(),lastStages=new Map<string,ObservationEventView>();
 const corrections=new Map<string,ObservationInsights['corrections'][number]>(),operations:Record<string,number>={},daily=new Map<string,{day:string;operations:number;abnormal:number}>(),seenOperations=new Set<string>();
 let stageUnknownTransitions=0;
 const rangeEnd=range&&Number.isFinite(Date.parse(range.to))?Date.parse(range.to):Date.now(),asOf=Math.min(Date.now(),rangeEnd);
 const stageSummary=(event:ObservationEventView,stage:string)=>{const key=event.module+':'+stage;let item=stages.get(key);if(!item){item={module:event.module,stage,durations:[],open:0,maxOpenMs:null};stages.set(key,item);}return item;};
 for(const event of events){
  const group=tasks.get(event.taskId)||[];group.push(event);tasks.set(event.taskId,group);
  const dateKey=shanghaiDay(event.timestamp);if(!daily.has(dateKey))daily.set(dateKey,{day:dateKey,operations:0,abnormal:0});
  if(event.type==='correction'||event.changes?.length)for(const change of event.changes||[]){let row=corrections.get(change.field);if(!row){row={field:change.field,total:0,candidateCorrected:0,businessChanged:0,masterUpdated:0,unknownReason:0};corrections.set(change.field,row);}row.total++;if(change.reason==='candidate_corrected')row.candidateCorrected++;else if(change.reason==='business_changed')row.businessChanged++;else if(change.reason==='master_updated')row.masterUpdated++;else row.unknownReason++;}
  if(event.source!=='server'||!event.trusted)continue;
  if(event.type==='committed'&&event.action&&operationNames.has(event.action)){const key=event.taskId+':'+event.action;if(!seenOperations.has(key)){seenOperations.add(key);operations[event.action]=(operations[event.action]||0)+1;daily.get(dateKey)!.operations++;if(event.action==='abnormal')daily.get(dateKey)!.abnormal++;}}
  if(event.type!=='stage')continue;
  if(!event.entity||!event.stageFrom||!event.stageTo){stageUnknownTransitions++;continue;}
  // Status, payment and logistics are independent tracks; payment is not a
  // compulsory step between receiving and mounting.
  const dimension=event.action?.split('.').at(-1)||'stage',key=event.entity.type+':'+event.entity.id+':'+dimension,previous=lastStages.get(key);
  if(previous&&previous.stageTo===event.stageFrom){const elapsed=Date.parse(event.timestamp)-Date.parse(previous.timestamp);if(elapsed>=0)stageSummary(previous,previous.stageTo!).durations.push(elapsed);else stageUnknownTransitions++;}
  else stageUnknownTransitions++;
  lastStages.set(key,event);
 }
 for(const event of lastStages.values())if(event.stageTo&&waitingStages.has(event.stageTo)){const item=stageSummary(event,event.stageTo),age=asOf-Date.parse(event.timestamp);if(age>=0){item.open++;item.maxOpenMs=Math.max(item.maxOpenMs??0,age);}}
 const recovery:ObservationInsights['recovery']={affectedTasks:0,recoveredTasks:0,unresolvedTasks:0,cancelledTasks:0,retriedTasks:0,unfinishedTasks:0};
 for(const group of tasks.values()){
  const problem=group.findIndex(event=>event.type==='unknown'||event.type==='rejected');
  const lastCommit=group.findLastIndex(event=>event.source==='server'&&event.trusted&&event.type==='committed');
  const lastCancel=group.findLastIndex(event=>event.type==='cancel'),lastProblem=group.findLastIndex(event=>event.type==='unknown'||event.type==='rejected');
  if(group.some(event=>event.type==='retry'||event.type==='restore'))recovery.retriedTasks++;
  if(group.some(event=>event.type==='start')&&lastCommit<0&&lastCancel<0)recovery.unfinishedTasks++;
  if(problem<0)continue;recovery.affectedTasks++;
  // A server commit can be recorded before the browser notices a lost reply.
  // The same attempt is authoritative even when its feedback arrives later.
  const lastFailure=group[lastProblem],sameAttemptCommitted=!!lastFailure.attemptId&&group.some(event=>event.source==='server'&&event.trusted&&event.type==='committed'&&event.attemptId===lastFailure.attemptId);
  if(lastCommit>lastProblem||sameAttemptCommitted)recovery.recoveredTasks++;
  else if(lastCancel>lastProblem)recovery.cancelledTasks++;
  else recovery.unresolvedTasks++;
 }
 return {sampleEvents:events.length,taskCount:tasks.size,historyLimited:!!range?.truncated||input.length>2000,stages:[...stages.values()].map(item=>({module:item.module,stage:item.stage,intervalSamples:item.durations.length,p95Ms:observationPercentile(item.durations),openObserved:item.open,maxOpenMs:item.maxOpenMs})).sort((a,b)=>(b.maxOpenMs??0)-(a.maxOpenMs??0)).slice(0,12),stageUnknownTransitions,corrections:[...corrections.values()].sort((a,b)=>b.candidateCorrected-a.candidateCorrected||b.total-a.total).slice(0,5),recovery,activity:{observedDays:daily.size,operations,byDay:[...daily.values()].sort((a,b)=>a.day.localeCompare(b.day)).slice(-31)}};
}
