import {observationRequestContext as requests} from './operations-observation-context';
import type {AuthorizedActor} from './authorization';
import type {ObservationChange,ObservationInput,ObservationModule} from './operations-observation';
import {observeServerEvent} from './operations-observation-db';

// Context contains only a request reference, never a copy of its body or credentials.
export function observationModule(action:string):ObservationModule {
 if(/payment|settlement|refund/i.test(action))return 'payment';
 if(/lifecycle|prepar|pricing/i.test(action))return 'preparation';
 if(/poster/i.test(action))return 'poster';
 if(/catalog|beer|research|image/i.test(action))return 'catalog';
 if(/supplier|submission|intake|logistic/i.test(action))return 'supplier';
 if(/purchase|receiv|order/i.test(action))return 'procurement';
 if(/mount|unmount|tap|pause|resume|empty|finish|temporary|abnormal|replace/i.test(action))return 'taps';
 return 'inventory';
}
export function emitObservation(user:AuthorizedActor,input:ObservationInput,request?:Request):void {
 try{observeServerEvent(user,input,request??requests.getStore()?.request);}catch{/* Optional evidence must never alter business behavior. */}
}

/** Used only after an existing transaction has committed; its mandatory audit remains inside. */
export function observeAuthorizedCommit(user:AuthorizedActor,action:string,target:string,changes:unknown):void {
 if(action.startsWith('operations-observation.')||/^(?:account|auth|employee|permission|template)[.:]/.test(action))return;
 try{
  const record=changes&&typeof changes==='object'?changes as Record<string,any>:{};
  const request=requests.getStore()?.request,module=observationModule(action);
  const type:ObservationInput['type']=/^model\.|recognition|recognize|feedback-request/.test(action)?'request':/search-preview/.test(action)?'suggestion':/^(?:catalog|feedback)\./.test(action)?'feedback_received':'committed';
  const input:ObservationInput={module,type,action,
   businessKey:request?.headers.get('Idempotency-Key')?`${user.id}:${action}:${request.headers.get('Idempotency-Key')}`:undefined};
  // Audit targets may be draft IDs, media IDs or compound keys. Never guess their business type.
  if(action==='supplier.save'&&target!=='new'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(target))input.entity={type:'supplier',id:target};
  const after=record.after&&typeof record.after==='object'?record.after:record;
  const before=record.before&&typeof record.before==='object'?record.before:{};
  const fields=[['name','beerName'],['count','quantity'],['liters','liters'],['status','status'],['paymentStatus','paymentStatus'],['logistics','logistics']] as const;
  input.changes=fields.filter(([field])=>Object.hasOwn(after,field)&&Object.hasOwn(before,field)&&after[field]!==before[field]).map(([field,label])=>({field:label,before:String(before[field]).slice(0,200),after:String(after[field]).slice(0,200),reason:'business_changed'}));
  emitObservation(user,input,request);
 }catch{/* Independent observation only. */}
}

/** Request feedback is distinct from a committed business event. No request/response body is read. */
export function observeRequestHandler<T extends Request>(module:ObservationModule,action:string,handler:(request:T,...args:any[])=>Promise<Response>){
 return async function(request:T,...args:any[]):Promise<Response>{
  if(process.env.APP_OPERATIONS_OBSERVATION_ENABLED!=='true')return handler(request,...args);
  const started=performance.now();
  return requests.run({request},async()=>{
   try{
    const result=await handler(request,...args);
    const user=requests.getStore()?.user;
    if(user)emitObservation(user,{module,type:result.status>=500?'unknown':result.status>=400?'rejected':'feedback_received',action,durationMs:Math.max(0,performance.now()-started),...(result.status>=400?{errorCode:`HTTP_${result.status}`}:{})},request);
    return result;
   }catch(error){
    const user=requests.getStore()?.user;
    if(user)emitObservation(user,{module,type:'unknown',action,durationMs:Math.max(0,performance.now()-started),errorCode:request.signal.aborted?'cancelled':'unknown'},request);
    throw error;
   }
  });
 };
}

type StoreEvidence={action:string;payload:Record<string,any>;type:'committed'|'rejected'|'unknown';previous?:any;current?:any;durationMs:number;errorCode?:string};
export function observeStoreCommand(user:AuthorizedActor,request:Request,evidence:StoreEvidence):void {
 try{
  const {action,payload,type,previous,current}=evidence,module=observationModule(action);
  const key=request.headers.get('Idempotency-Key');
  const entity:ObservationInput['entity']=typeof payload.purchaseId==='string'?{type:'purchase',id:payload.purchaseId}:typeof payload.kegId==='string'?{type:'keg',id:payload.kegId}:typeof payload.beerId==='string'?{type:'beer',id:payload.beerId}:typeof payload.id==='string'?{type:module==='catalog'?'beer':module==='procurement'||module==='payment'?'purchase':'keg',id:payload.id}:undefined;
  const input:ObservationInput={module,type,action,entity,durationMs:evidence.durationMs,errorCode:evidence.errorCode,businessKey:key?`${user.id}:store:${key}`:undefined};
  if(type==='committed'&&previous&&current){
   const locate=(state:any)=>entity?.type==='purchase'?state.purchases?.find((v:any)=>v.id===entity.id):entity?.type==='beer'?state.beers?.find((v:any)=>v.id===entity.id):entity?.type==='keg'?state.kegs?.find((v:any)=>v.id===entity.id):undefined;
   const before=locate(previous),after=locate(current),changes:ObservationChange[]=[];
   for(const [field,label] of [['name','beerName'],['liters','liters'],['status','status'],['paymentStatus','paymentStatus'],['logistics','logistics'],['count','quantity'],['purchasePrice','cost'],['slot','slot'],['tap','tap']] as const){
    if(after&&after[field]!==undefined&&before?.[field]!==after[field])changes.push({field:label,before:before?.[field]===undefined?undefined:String(before[field]).slice(0,200),after:String(after[field]).slice(0,200),reason:'business_changed'});
   }
   input.changes=changes;
   for(const field of ['status','paymentStatus','logistics'])if(before&&after&&before[field]!==after[field]&&after[field]!==undefined)emitObservation(user,{module,type:'stage',action:action+'.'+field,entity,stageFrom:before[field]===undefined?'unknown':String(before[field]),stageTo:String(after[field]),businessKey:input.businessKey},request);
  }
  emitObservation(user,input,request);
 }catch{/* An optional signal cannot reject a committed store command. */}
}
