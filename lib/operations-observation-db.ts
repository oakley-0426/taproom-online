import {createHash,randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import {authorizedTransaction,PermissionError,type AuthorizedActor} from './authorization';
import {can,type Permission} from './permissions';
import {BUILD_INFO} from './build-info';
import {APP_VERSION} from './version';
import {buildObservationInsights} from './operations-observation-insights';
import {OBSERVATION_MODULES,OBSERVATION_TYPES,OBSERVATION_FIELDS,OBSERVATION_RETENTION_DAYS,defaultObservationSettings,observationCode,observationId,observationText,observationPercentile,type ObservationInput,type ObservationModule,type ObservationSettings,type ObservationStatus,type ObservationEventView,type ObservationDashboard,type ObservationRuntime} from './operations-observation';

const EVENTS='operations_observation_events',SETTINGS='operations_observation_settings';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const plain=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const own=(value:Record<string,unknown>,keys:readonly string[])=>Object.keys(value).every(key=>keys.includes(key));
const date=(value:unknown):value is Date=>value instanceof Date&&Number.isFinite(value.getTime());
const numeric=(value:unknown,maximum=1e12):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=maximum;
const validIso=(value:unknown):value is string=>typeof value==='string'&&value.length<=30&&Number.isFinite(Date.parse(value));
const errorCodes=new Set(['unknown','network','timeout','http_error','permission','validation','conflict','not_found','cancelled','provider','database','rate_limited','unavailable','response_unknown','queue_dropped','input_error','provider_error','save_failed']);
const modulePermissions:Record<ObservationModule,Permission[]>={inventory:['inventory.view'],procurement:['purchase.view'],preparation:['purchase.view'],taps:['inventory.view'],assistant:['inventory.view'],voice:['model.call'],catalog:['catalog.view'],poster:['catalog.view'],payment:['purchase.view'],supplier:['supplier.view'],navigation:[]};
export const observationAvailable=()=>process.env.APP_OPERATIONS_OBSERVATION_ENABLED==='true';
type SupplierObservationSubject={realm:'supplier-observation';id:string;mustChangePassword:boolean};
type ObservationSubject=AuthorizedActor|SupplierObservationSubject;
export function observationMayRecord(user:ObservationSubject,module:ObservationModule){
 if('realm' in user)return user.realm==='supplier-observation'&&!user.mustChangePassword&&(module==='supplier'||module==='payment');
 return !user.mustChangePassword&&(user.isDeveloper!==true||module==='navigation')&&modulePermissions[module].every(permission=>can(user,permission));
}
const allowedModule=(module:unknown):module is ObservationModule=>OBSERVATION_MODULES.includes(module as ObservationModule);
export class ObservationError extends Error{constructor(message:string,public status=400){super(message);}}

/** A single worker and a fixed capacity; enqueue is synchronous and never awaits business IO.
 * Best effort observation can be lost on process exit. Counters explicitly cover this process. */
export class ObservationQueue<T>{
 private items:T[]=[];private working=false;
 private counters={dropped:0,failed:0,written:0};private startedAt=new Date().toISOString();
 constructor(private writer:(item:T)=>Promise<boolean|void>,private capacity=128){}
 enqueue(item:T):boolean{if(this.items.length>=this.capacity){this.counters.dropped++;return false;}this.items.push(item);if(!this.working){this.working=true;queueMicrotask(()=>{void this.drain();});}return true;}
 private async drain(){try{while(this.items.length){const item=this.items.shift()!;try{if(await this.writer(item)!==false)this.counters.written++;}catch{this.counters.failed++;}}}finally{this.working=false;}}
 stats():ObservationRuntime{return {...this.counters,queued:this.items.length+(this.working?1:0),processStartedAt:this.startedAt};}
 invalid(){this.counters.failed++;}
 async flush(){while(this.working||this.items.length)await new Promise(resolve=>setTimeout(resolve,5));}
}

let settingsCache:{database:string;at:number;settings:ObservationSettings}|null=null;
export function observationSettingsFromDocument(doc:any):ObservationSettings{
 const empty=defaultObservationSettings();if(!doc)return empty;
 return {version:Number.isSafeInteger(doc.version)&&doc.version>=0?doc.version:0,enabled:doc.enabled===true,textDetails:doc.textDetails===true,modules:Object.fromEntries(OBSERVATION_MODULES.map(module=>[module,doc.modules?.[module]===true])) as ObservationSettings['modules'],enabledAt:date(doc.enabledAt)?doc.enabledAt.toISOString():null,updatedAt:date(doc.updatedAt)?doc.updatedAt.toISOString():null};
}
export async function readObservationSettings(db:Db,cache=false):Promise<ObservationSettings>{
 if(cache&&settingsCache?.database===db.databaseName&&Date.now()-settingsCache.at<5000)return settingsCache.settings;
 const settings=observationSettingsFromDocument(await db.collection(SETTINGS).findOne({_id:'main' as any},{maxTimeMS:1000}));settingsCache={database:db.databaseName,at:Date.now(),settings};return settings;
}
export function observationStatus(user:AuthorizedActor,settings:ObservationSettings):ObservationStatus{
 const available=observationAvailable(),modules=Object.fromEntries(OBSERVATION_MODULES.map(module=>[module,available&&settings.enabled&&settings.modules[module]&&observationMayRecord(user,module)])) as ObservationStatus['modules'];
 return {available,enabled:Object.values(modules).some(Boolean),textDetails:available&&settings.enabled&&settings.textDetails,modules,enabledAt:settings.enabledAt,retentionDays:OBSERVATION_RETENTION_DAYS,identityKey:hash([user.id,user.authSessionId??'',user.passwordVersion,user.permissionVersion,user.mustChangePassword,user.templateId,user.isOwner,user.isDeveloper,[...user.permissions].sort().join(',')].join(':'))};
}

const inputKeys=['eventId','taskId','attemptId','module','type','clientAt','action','entity','durationMs','errorCode','stageFrom','stageTo','changes','text','device','browser','lostEvents'];
const serverKeys=[...inputKeys,'provider','model','usage','businessKey','occurredAt'];
/** Reject unknown fields and client claims of transaction/provider outcomes. */
export function sanitizeObservationInput(value:unknown,source:'client'|'server',textDetails=false):ObservationInput{
 if(!plain(value)||!own(value,source==='server'?serverKeys:inputKeys)||!allowedModule(value.module)||!OBSERVATION_TYPES.includes(value.type))throw new ObservationError('观察事件格式不正确');
 if(source==='client'&&(!observationId(value.eventId)||!observationId(value.taskId)||['committed','rejected','provider_result'].includes(value.type)))throw new ObservationError('客户端不能提交服务端业务结果');
 const result:ObservationInput={module:value.module,type:value.type};
 for(const key of ['eventId','taskId','attemptId'] as const){if(value[key]!==undefined){if(!observationId(value[key]))throw new ObservationError('观察关联编号无效');result[key]=value[key];}}
 if(value.clientAt!==undefined){if(!validIso(value.clientAt))throw new ObservationError('观察时间无效');result.clientAt=new Date(value.clientAt).toISOString();}
 for(const key of ['action','stageFrom','stageTo'] as const){if(value[key]!==undefined){if(!observationCode(value[key]))throw new ObservationError('观察分类无效');result[key]=value[key];}}
 if(value.errorCode!==undefined){if(typeof value.errorCode!=='string')throw new ObservationError('观察错误分类无效');result.errorCode=errorCodes.has(value.errorCode)||/^HTTP_[1-5][0-9]{2}$/.test(value.errorCode)?value.errorCode:'unknown';}
 if(value.entity!==undefined){if(!plain(value.entity)||!own(value.entity,['type','id'])||!['order','purchase','beer','keg','supplier','plan','tap','slot'].includes(value.entity.type)||!observationId(value.entity.id))throw new ObservationError('观察对象引用无效');result.entity={type:value.entity.type,id:value.entity.id};}
 if(value.durationMs!==undefined){if(!numeric(value.durationMs,86400000))throw new ObservationError('观察耗时无效');result.durationMs=Math.round(value.durationMs);}
 if(value.lostEvents!==undefined){if(!Number.isSafeInteger(value.lostEvents)||value.lostEvents<0||value.lostEvents>10000)throw new ObservationError('观察缺失计数无效');result.lostEvents=value.lostEvents;}
 if(value.device!==undefined){if(!['mobile','tablet','desktop','unknown'].includes(value.device))throw new ObservationError('设备分类无效');result.device=value.device;}
 if(value.browser!==undefined){if(!['safari','chrome','firefox','edge','other','unknown'].includes(value.browser))throw new ObservationError('浏览器分类无效');result.browser=value.browser;}
 if(value.changes!==undefined){
  if(!Array.isArray(value.changes)||value.changes.length>16)throw new ObservationError('字段差异过多');
  result.changes=value.changes.map((change:any)=>{if(!plain(change)||!own(change,['field','before','after','reason'])||!OBSERVATION_FIELDS.includes(change.field)||change.before!==undefined&&typeof change.before!=='string'||change.after!==undefined&&typeof change.after!=='string'||change.reason!==undefined&&!['candidate_corrected','business_changed','master_updated','unknown'].includes(change.reason))throw new ObservationError('字段差异无效');return {field:change.field,reason:change.reason??'unknown',...(textDetails&&change.before!==undefined?{before:observationText(change.before,160)}:{}),...(textDetails&&change.after!==undefined?{after:observationText(change.after,160)}:{})};});
 }
 if(value.text!==undefined){if(!plain(value.text)||!own(value.text,['original','corrected','suggestion'])||Object.values(value.text).some(text=>typeof text!=='string'))throw new ObservationError('观察文字格式无效');if(textDetails)result.text=Object.fromEntries(Object.entries(value.text).map(([key,text])=>[key,observationText(text)]));}
 if(source==='server'){
  for(const key of ['provider','model'] as const){if(value[key]!==undefined){if(typeof value[key]!=='string'||value[key].length>100||!/^[A-Za-z0-9][A-Za-z0-9_./:-]*$/.test(value[key]))throw new ObservationError('提供方分类无效');result[key]=value[key];}}
  if(value.businessKey!==undefined){if(typeof value.businessKey!=='string'||value.businessKey.length>256)throw new ObservationError('业务关联键无效');result.businessKey=value.businessKey;}
  if(value.occurredAt!==undefined){if(!validIso(value.occurredAt))throw new ObservationError('业务发生时间无效');result.occurredAt=new Date(value.occurredAt).toISOString();}
  if(value.usage!==undefined){if(!plain(value.usage)||!own(value.usage,['inputTokens','outputTokens','audioSeconds','calls'])||Object.values(value.usage).some(number=>!numeric(number)))throw new ObservationError('用量无效');result.usage={...value.usage};}
 }
 return result;
}

export type ObservationDocument=Omit<ObservationInput,'businessKey'> & {_id:string;schemaVersion:1;eventId:string;taskId:string;taskKey:string;actorId:string;actorKey:string;source:'client'|'server';trusted:boolean;receivedAt:Date;expiresAt:Date;environment:'real'|'synthetic';version:string;build:string;sourceCommit:string;businessKeyHash?:string};
export function createObservationDocument(user:ObservationSubject,input:ObservationInput,source:'client'|'server',request?:Request,now=new Date()):ObservationDocument{
 const {businessKey,...data}=input,eventId=input.eventId??randomUUID();
 const headerTask=request?.headers.get('X-Observation-Task-Id'),headerAttempt=request?.headers.get('X-Observation-Attempt-Id');
 const taskId=input.taskId??(observationId(headerTask)?headerTask:randomUUID()),attemptId=input.attemptId??(observationId(headerAttempt)?headerAttempt:undefined);
 const build=process.env.TAPROOM_BUILD_ID??process.env.V084_DEVELOPMENT_BUILD_ID??'';
 return {...data,_id:hash([user.id,source,eventId].join(':')),schemaVersion:1,eventId,taskId,taskKey:hash(taskId),...(attemptId?{attemptId}:{}),actorId:user.id,actorKey:hash('observation-actor:'+user.id),source,trusted:source==='server',receivedAt:now,expiresAt:new Date(now.getTime()+OBSERVATION_RETENTION_DAYS*86400000),environment:process.env.V084_DEVELOPMENT_SERVICE_MODE==='synthetic'||process.env.APP_OBSERVATION_ENVIRONMENT==='synthetic'?'synthetic':'real',version:APP_VERSION,build:observationId(build)?build:'unknown',sourceCommit:BUILD_INFO.commit??'unknown',...(businessKey?{businessKeyHash:hash([input.module,input.action??'',businessKey].join(':'))}:{})};
}

type Queued={user:ObservationSubject;input:ObservationInput;source:'client'|'server';request?:Request};
const queue=new ObservationQueue<Queued>(async item=>{
 if(!observationAvailable()||!observationMayRecord(item.user,item.input.module))return false;
 const db:Db=await getDb();const settings=await readObservationSettings(db,true);
 if(!settings.enabled||!settings.modules[item.input.module])return false;
 const input=sanitizeObservationInput(item.input,item.source,settings.textDetails),doc=createObservationDocument(item.user,input,item.source,item.request);
 try{const written=await db.collection<ObservationDocument>(EVENTS).updateOne({_id:doc._id},{$setOnInsert:doc},{upsert:true,maxTimeMS:1000});return written.upsertedCount>0;}catch(error:any){if(error?.code===11000)return false;throw error;}
});
/** Deliberately returns void: observation must never delay or reject a business result. */
export function observeServerEvent(user:ObservationSubject|null,input:ObservationInput,request?:Request):void{
 if(!user||!observationAvailable())return;
 try{if(!observationMayRecord(user,input.module))return;const safe=sanitizeObservationInput(input,'server',true);const trace=request?new Request('http://localhost/',{headers:{'X-Observation-Task-Id':request.headers.get('X-Observation-Task-Id')??'','X-Observation-Attempt-Id':request.headers.get('X-Observation-Attempt-Id')??''}}):undefined;queue.enqueue({user:{...user},input:safe,source:'server',request:trace});}catch{queue.invalid(); /* Raw inputs/errors are never logged. */ }
}
/** Accepts only an already-authorized supplier transaction subject; no employee
 * permissions/session are manufactured, and it cannot enable collection/read it. */
export function observeSupplierServerEvent(subject:{supplierId:string;memberId:string;mustChangePassword:boolean},input:ObservationInput,request?:Request):void{
 try{if(!observationId(subject.supplierId)||!observationId(subject.memberId)||subject.mustChangePassword||!['supplier','payment'].includes(input.module))return;
  observeServerEvent({realm:'supplier-observation',id:`supplier:${subject.supplierId}:${subject.memberId}`,mustChangePassword:false},input,request);
 }catch{queue.invalid();}
}
export const observationRuntime=()=>queue.stats();
export const flushObservationQueue=()=>queue.flush();
export async function ingestObservationEvents(user:AuthorizedActor,values:unknown[],request:Request){
 const db=await getDb(),settings=await readObservationSettings(db),status=observationStatus(user,settings);
 if(request.headers.get('X-Observation-Identity-Key')!==status.identityKey)throw new ObservationError('登录身份已变化，旧采集批次已忽略',409);
 const events=values.map(value=>sanitizeObservationInput(value,'client',settings.textDetails));
 let accepted=0;for(const input of events)if(status.modules[input.module]&&queue.enqueue({user:{...user},input,source:'client'}))accepted++;
 return {accepted,ignored:events.length-accepted,enabled:status.enabled};
}

export async function updateObservationSettings(user:AuthorizedActor,input:unknown){
 if(!user.isOwner||user.isDeveloper||user.mustChangePassword)throw new PermissionError('仅门店所有者可设置运营采集');
 if(!plain(input)||!own(input,['version','enabled','modules','textDetails'])||!Number.isSafeInteger(input.version)||input.version<0||typeof input.enabled!=='boolean'||typeof input.textDetails!=='boolean'||!plain(input.modules)||!own(input.modules,OBSERVATION_MODULES)||OBSERVATION_MODULES.some(module=>typeof input.modules[module]!=='boolean'))throw new ObservationError('采集设置格式不正确');
 if(input.enabled&&!observationAvailable())throw new ObservationError('实例采集门禁未开启，请先由受控启动配置启用');
 await authorizedTransaction(user,[],'operations-observation.settings','main',{enabled:input.enabled,modules:input.modules,textDetails:input.textDetails},async(db,session,fresh)=>{
  if(!fresh.isOwner||fresh.isDeveloper||fresh.mustChangePassword)throw new PermissionError('采集设置权限已变化');
  const current=await db.collection(SETTINGS).findOne({_id:'main' as any},{session}),version=current?.version??0;
  if(version!==input.version)throw new ObservationError('设置已被其他操作更新，请刷新后重试',409);
  const now=new Date(),next={enabled:input.enabled,modules:input.modules,textDetails:input.textDetails,enabledAt:current?.enabledAt??(input.enabled?now:null),updatedAt:now,updatedBy:fresh.id,version:version+1};
  if(current)await db.collection(SETTINGS).updateOne({_id:'main' as any,version},{$set:next},{session});else await db.collection(SETTINGS).insertOne({_id:'main' as any,...next},{session});
 });settingsCache=null;
}

const rates=new Map<string,{until:number;count:number}>();
export function enforceObservationRate(userId:string,kind:'ingest'|'dashboard'|'status'){
 const now=Date.now(),key=kind+':'+hash(userId);let rate=rates.get(key);
 if(!rate||rate.until<=now){if(rates.size>=512){for(const [id,value] of rates)if(value.until<=now)rates.delete(id);if(rates.size>=512)throw new ObservationError('采集请求过多，请稍后重试',429);}rate={until:now+60000,count:0};rates.set(key,rate);}
 if(++rate.count>({ingest:30,dashboard:20,status:120}[kind]))throw new ObservationError('采集请求过多，请稍后重试',429);
}

export function observationEventView(doc:ObservationDocument,business:boolean):ObservationEventView{
 const event:ObservationEventView={eventId:business?doc.eventId:doc._id,taskId:business?doc.taskId:doc.taskKey,module:doc.module,type:doc.type,source:doc.source,timestamp:doc.receivedAt.toISOString(),actorKey:doc.actorKey,environment:doc.environment,version:doc.version,build:doc.build,sourceCommit:doc.sourceCommit,trusted:doc.trusted};
 for(const key of ['action','durationMs','errorCode','device','browser','lostEvents','provider','model','usage'] as const)if(doc[key]!==undefined)(event as any)[key]=doc[key];
 if(doc.attemptId)event.attemptId=business?doc.attemptId:hash(doc.attemptId);
 if(!business&&doc.changes)event.changes=doc.changes.map(change=>({field:change.field,reason:change.reason}));
 if(business)for(const key of ['entity','changes','text','stageFrom','stageTo','clientAt','occurredAt'] as const)if(doc[key]!==undefined)(event as any)[key]=doc[key];
 return event;
}
export async function observationDashboard(user:AuthorizedActor,query:URLSearchParams):Promise<ObservationDashboard>{
 if(user.mustChangePassword||!user.isOwner&&!user.isDeveloper)throw new PermissionError('仅所有者或开发人员可查看运营观察');
 const business=user.isOwner&&!user.isDeveloper;
 const allowed=['from','to','module','type','environment','taskId','cursor','limit'];if([...query.keys()].some(key=>!allowed.includes(key)||query.getAll(key).length>1))throw new ObservationError('查询参数无效');
 const day=(value:string|null,end=false)=>{if(!value)return null;if(/^\d{4}-\d{2}-\d{2}$/.test(value)){const check=new Date(value+'T00:00:00Z');if(!date(check)||check.toISOString().slice(0,10)!==value)return new Date(NaN);return new Date(value+(end?'T23:59:59.999+08:00':'T00:00:00+08:00'));}return validIso(value)?new Date(value):new Date(NaN);};
 const to=day(query.get('to'),true)??new Date(),from=day(query.get('from'))??new Date(to.getTime()-7*86400000);
 if(!date(from)||!date(to)||from>to||to.getTime()-from.getTime()>366*86400000)throw new ObservationError('请选择有效的时间范围，最多366天');
 const module=query.get('module'),type=query.get('type'),environment=query.get('environment')??'real',task=query.get('taskId'),limit=Number(query.get('limit')??25);
 if(module&&!allowedModule(module)||type&&!OBSERVATION_TYPES.includes(type as any)||!['real','synthetic'].includes(environment)||!Number.isSafeInteger(limit)||limit<1||limit>50||task&&!observationId(task))throw new ObservationError('查询筛选无效');
 const permitted=OBSERVATION_MODULES.filter(item=>business?modulePermissions[item].every(permission=>can(user,permission)):true);
 const filter:any={receivedAt:{$gte:from,$lte:to},environment,module:module&&permitted.includes(module as ObservationModule)?module:{$in:module?[]:permitted}};
 if(type)filter.type=type;if(task)filter[business?'taskId':'taskKey']=task;
 const db:Db=await getDb();const settings=await readObservationSettings(db),collection=db.collection<ObservationDocument>(EVENTS);
 const sampled=await collection.find(filter,{maxTimeMS:2000}).sort({receivedAt:-1,_id:-1}).limit(2001).toArray(),truncated=sampled.length>2000,sample=sampled.slice(0,2000);
 const pageFilter:any={...filter};if(query.get('cursor')){let cursor:any;try{if(query.get('cursor')!.length>256)throw Error();cursor=JSON.parse(Buffer.from(query.get('cursor')!,'base64url').toString());}catch{throw new ObservationError('分页游标无效');}if(!plain(cursor)||!validIso(cursor.at)||typeof cursor.id!=='string'||!/^[a-f0-9]{64}$/.test(cursor.id))throw new ObservationError('分页游标无效');pageFilter.$or=[{receivedAt:{$lt:new Date(cursor.at)}},{receivedAt:new Date(cursor.at),_id:{$lt:cursor.id}}];}
 const docs=await collection.find(pageFilter,{maxTimeMS:2000}).sort({receivedAt:-1,_id:-1}).limit(limit+1).toArray(),hasMore=docs.length>limit,page=docs.slice(0,limit),last=page.at(-1);
 const count=(type:string)=>sample.filter(event=>event.type===type).length,byModule:Record<string,number>={},byType:Record<string,number>={};
 for(const event of sample){byModule[event.module]=(byModule[event.module]??0)+1;byType[event.type]=(byType[event.type]??0)+1;}
 const durations=sample.flatMap(event=>event.module!=='navigation'&&['request','provider_result','feedback_received'].includes(event.type)&&typeof event.durationMs==='number'?[event.durationMs]:[]),committed=new Set(sample.filter(event=>event.source==='server'&&event.type==='committed').map(event=>event.businessKeyHash??event.taskKey));
 const insights=buildObservationInsights(sample.map(event=>observationEventView(event,business)),{from:from.toISOString(),to:to.toISOString(),truncated});
 if(!business){insights.stages=[];insights.stageUnknownTransitions=0;insights.activity={observedDays:0,operations:{},byDay:[]};}
 return {status:observationStatus(user,settings),settings,canManage:business,viewMode:business?'business':'technical',events:page.map(event=>observationEventView(event,business)),nextCursor:hasMore&&last?Buffer.from(JSON.stringify({at:last.receivedAt.toISOString(),id:last._id})).toString('base64url'):null,summary:{insights,totalEvents:sample.length,clientEvents:sample.filter(event=>event.source==='client').length,serverEvents:sample.filter(event=>event.source==='server').length,committedTasks:committed.size,unknownEvents:count('unknown'),rejectedEvents:count('rejected'),correctedEvents:count('correction'),cancelledEvents:count('cancel'),p95Ms:observationPercentile(durations),durationSamples:durations.length,usageUnknownEvents:sample.filter(event=>event.type==='provider_result'&&(!event.usage||!Object.keys(event.usage).length)).length,byModule,byType,coverage:{from:from.toISOString(),to:to.toISOString(),timeZone:'Asia/Shanghai',sampledEvents:sample.length,truncated,enabledAt:settings.enabledAt,historyBeforeEnable:'unavailable',missing:'unknown',reportedClientDropped:sample.reduce((sum,event)=>sum+(event.lostEvents??0),0)},runtime:queue.stats()}};
}

/** Used by backup validation without querying the running database. */
export function validObservationDocument(doc:any):boolean{
 if(!plain(doc)||!own(doc,[...inputKeys.filter(key=>key!=='businessKey'),'provider','model','usage','occurredAt','_id','schemaVersion','taskKey','actorId','actorKey','source','trusted','receivedAt','expiresAt','environment','version','build','sourceCommit','businessKeyHash'])||doc.schemaVersion!==1||!observationId(doc.eventId)||!observationId(doc.taskId)||typeof doc.actorId!=='string'||doc.actorId.length>256||!['client','server'].includes(doc.source)||doc.trusted!==(doc.source==='server')||!date(doc.receivedAt)||!date(doc.expiresAt)||doc.expiresAt<=doc.receivedAt||!['real','synthetic'].includes(doc.environment)||typeof doc.version!=='string'||doc.version.length>40||typeof doc.build!=='string'||doc.build.length>96||typeof doc.sourceCommit!=='string'||doc.sourceCommit.length>64)return false;
 if(![doc._id,doc.taskKey,doc.actorKey,...(doc.businessKeyHash?[doc.businessKeyHash]:[])].every(key=>typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)))return false;
 if(doc._id!==hash([doc.actorId,doc.source,doc.eventId].join(':'))||doc.taskKey!==hash(doc.taskId)||doc.actorKey!==hash('observation-actor:'+doc.actorId)||doc.expiresAt.getTime()-doc.receivedAt.getTime()!==OBSERVATION_RETENTION_DAYS*86400000)return false;
 if(doc.text&&Object.values(doc.text).some(text=>observationText(text)!==text)||doc.changes?.some((change:any)=>['before','after'].some(key=>change[key]!==undefined&&observationText(change[key],160)!==change[key])))return false;
 const input=Object.fromEntries([...serverKeys.filter(key=>key!=='businessKey')].filter(key=>doc[key]!==undefined).map(key=>[key,doc[key]]));try{sanitizeObservationInput(input,doc.source,true);return true;}catch{return false;}
}
export function validObservationSettingsDocument(doc:any):boolean{return plain(doc)&&own(doc,['_id','version','enabled','modules','textDetails','enabledAt','updatedAt','updatedBy'])&&doc._id==='main'&&Number.isSafeInteger(doc.version)&&doc.version>=1&&typeof doc.enabled==='boolean'&&typeof doc.textDetails==='boolean'&&plain(doc.modules)&&own(doc.modules,OBSERVATION_MODULES)&&OBSERVATION_MODULES.every(module=>typeof doc.modules[module]==='boolean')&&(doc.enabledAt===null||date(doc.enabledAt))&&date(doc.updatedAt)&&typeof doc.updatedBy==='string'&&doc.updatedBy.length<=200;}
