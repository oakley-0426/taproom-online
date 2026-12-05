import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MongoClient,BSON,Db} from 'mongodb';
const uri=process.env.MONGODB_URI??'';assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'Observation tests require explicitly supplied loopback MongoDB');
const database='taproom_obs_test_'+randomUUID().replaceAll('-',''),target=database+'_restore';process.env.MONGODB_DB=database;process.env.APP_OPERATIONS_OBSERVATION_ENABLED='true';process.env.APP_OBSERVATION_ENVIRONMENT='synthetic';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initializeStore}=await import('../db/store');
const {passwordHash,createSession,actor}=await import('../lib/auth');
const api=await import('../app/api/operations-observation/route');
const service=await import('../lib/operations-observation-db');
const {defaultObservationSettings}=await import('../lib/operations-observation');
const {captureBackup,writeBackup,readBackup,restoreBackup,backupCollections}=await import('../scripts/backup-store.mjs');
const db=await getDb(),client:MongoClient=await getClient(),directory=await mkdtemp(join(tmpdir(),'taproom-observation-'));const tokens:Record<string,string>={};const origin='http://localhost:3000';
function request(method='GET',body?:unknown,who='admin',query='',identity?:string){return new Request(origin+'/api/operations-observation'+query,{method,headers:{Host:'localhost:3000',Origin:origin,'Content-Type':'application/json',Cookie:'taproom_session='+(tokens[who]??''),...(identity?{'X-Observation-Identity-Key':identity}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
try{
 await createIndexes(db);const password=passwordHash('Synthetic-Only-Password-123');
 await db.collection('users').insertMany([{_id:'admin',username:'observation-admin',role:'admin',passwordHash:password},{_id:'worker',username:'observation-worker',role:'staff',passwordHash:password,allow:['model.call']},{_id:'developer',username:'observation-developer',role:'staff',accountType:'developer',passwordHash:password}]);
 await initializeStore();for(const id of ['admin','worker','developer'])tokens[id]=await createSession(id);
 const initial=await json(await api.GET(request()));assert.equal(initial.settings.enabled,false);assert.equal(initial.status.enabled,false);assert.equal(initial.canManage,true);
 assert.equal((await api.GET(request('GET',undefined,'worker'))).status,403);assert.equal((await api.GET(request('GET',undefined,'missing'))).status,401);
 const settings=defaultObservationSettings();settings.modules.voice=true;settings.modules.inventory=true;settings.modules.navigation=true;
 const saved=await json(await api.PATCH(request('PATCH',{version:0,enabled:true,modules:settings.modules,textDetails:true})));assert.equal(saved.settings.version,1);assert(saved.settings.enabledAt);
 assert.equal((await api.PATCH(request('PATCH',{version:0,enabled:true,modules:settings.modules,textDetails:true}))).status,409);
 assert.equal((await api.PATCH(request('PATCH',{version:1,enabled:false,modules:settings.modules,textDetails:true},'developer'))).status,403);
 const status=await json(await api.GET(request('GET',undefined,'worker','?view=status')));
 const event={eventId:'repeat-event',taskId:'synthetic-task',module:'voice',type:'correction',durationMs:75,text:{original:'合成酒原文',corrected:'合成酒修正'},entity:{type:'beer',id:'fixed-normal'},changes:[{field:'transcript',before:'合成误字',after:'合成正字'}]};
 assert.equal((await api.POST(request('POST',{events:[event]},'worker',undefined,'wrong-identity'))).status,409);
 assert.equal((await api.POST(request('POST',{events:[{...event,type:'committed'}]},'worker',undefined,status.identityKey))).status,400);
 await json(await api.POST(request('POST',{events:[event,event]},'worker',undefined,status.identityKey)),202);await service.flushObservationQueue();assert.equal(await db.collection('operations_observation_events').countDocuments(),1);
 const user=(await actor(request('GET',undefined,'worker')))!;
 service.observeServerEvent(user,{module:'inventory',type:'committed',taskId:'synthetic-task',attemptId:'first',businessKey:'same-business',durationMs:100});
 service.observeServerEvent(user,{module:'inventory',type:'committed',taskId:'synthetic-task',attemptId:'second',businessKey:'same-business',durationMs:200});
 service.observeServerEvent(user,{module:'voice',type:'provider_result',taskId:'synthetic-task',durationMs:200});
 await service.flushObservationQueue();
 const business=await json(await api.GET(request('GET',undefined,'admin','?environment=synthetic&limit=1')));assert.equal(business.events.length,1);assert(business.nextCursor);assert.equal(business.summary.committedTasks,1);assert.equal(business.summary.totalEvents,4);assert.equal(business.summary.p95Ms,200);assert.equal(business.summary.durationSamples,1);assert.equal(business.summary.usageUnknownEvents,1);assert.equal(business.summary.coverage.missing,'unknown');
 const next=await json(await api.GET(request('GET',undefined,'admin','?environment=synthetic&limit=1&cursor='+encodeURIComponent(business.nextCursor))));assert.notEqual(next.events[0].eventId,business.events[0].eventId);
 const technical=await json(await api.GET(request('GET',undefined,'developer','?environment=synthetic')));assert.equal(technical.viewMode,'technical');assert.equal(technical.canManage,false);assert.deepEqual(technical.summary.insights.stages,[]);assert.deepEqual(technical.summary.insights.activity.byDay,[]);assert(!JSON.stringify(technical).includes('合成酒原文'));assert(!JSON.stringify(technical).includes('fixed-normal'));assert(technical.events.every((item:any)=>!item.entity&&!item.text&&!item.actorId));
 const trace=await json(await api.GET(request('GET',undefined,'developer','?environment=synthetic&taskId='+technical.events[0].taskId)));assert.equal(trace.events.length,4);
 const snapshot=await captureBackup(db,client),path=await writeBackup(snapshot,directory),decoded=await readBackup(path);assert.equal(decoded.summary.counts.operations_observation_events,4);assert.equal(decoded.summary.counts.operations_observation_settings,1);assert.equal(backupCollections.length,66);assert(backupCollections.includes('purchase_order_originals'));assert(backupCollections.includes('purchase_order_trash'));
 // An expired detail in a historical archive must survive until ALL restored
 // content digests have been compared. Resume normal TTL only afterwards.
 const records=(await readFile(path,'utf8')).trimEnd().split('\n').map(line=>BSON.EJSON.parse(line));const expired=records.find(record=>record.collection==='operations_observation_events').document;
 expired.receivedAt=new Date(Date.now()-100*86400000);expired.expiresAt=new Date(expired.receivedAt.getTime()+90*86400000);
 const lines=records.slice(0,-1).map(record=>BSON.EJSON.stringify(record,undefined,0,{relaxed:false})+'\n');records.at(-1).manifest.sha256=createHash('sha256').update(lines.join('')).digest('hex');
 const expiredPath=join(directory,'expired-observation.jsonl');await writeFile(expiredPath,lines.join('')+BSON.EJSON.stringify(records.at(-1),undefined,0,{relaxed:false})+'\n');const expiredArchive=await readBackup(expiredPath),restored=client.db(target),verifiedCollections=new Set<string>();let ttlAfterVerification=false;
 const targetProxy=new Proxy(restored,{get(realDb,key){
  if(key==='collection')return(name:string)=>{const collection=realDb.collection(name);return new Proxy(collection,{get(realCollection,method){
   if(method==='createIndex'&&name==='operations_observation_events')return async(spec:any,options:any)=>{if(options?.expireAfterSeconds!==undefined){assert.equal((await realDb.collection('restore_status').findOne({_id:'main' as any}))?.status,'preparing');assert.deepEqual([...verifiedCollections].sort(),[...backupCollections].sort());assert.equal((await realCollection.findOne({_id:expired._id}))?.expiresAt.getTime(),expired.expiresAt.getTime());ttlAfterVerification=true;}return realCollection.createIndex(spec,options);};
   if(method==='find')return(...args:any[])=>{const cursor=(realCollection.find as any)(...args);let wrapped:any;wrapped=new Proxy(cursor,{get(realCursor,member){if(member==='sort')return(...sort:any[])=>{realCursor.sort(...sort);return wrapped;};if(member===Symbol.asyncIterator)return async function*(){for await(const document of realCursor)yield document;verifiedCollections.add(name);};const value=Reflect.get(realCursor,member,realCursor);return typeof value==='function'?value.bind(realCursor):value;}});return wrapped;};
   const value=Reflect.get(realCollection,method,realCollection);return typeof value==='function'?value.bind(realCollection):value;
  }});};const value=Reflect.get(realDb,key,realDb);return typeof value==='function'?value.bind(realDb):value;
 }});
 const restoreClient=new Proxy(client,{get(realClient,key){if(key==='db')return(name:string)=>name===target?targetProxy:realClient.db(name);const value=Reflect.get(realClient,key,realClient);return typeof value==='function'?value.bind(realClient):value;}});
 await restoreBackup(restoreClient,expiredArchive,target);assert(ttlAfterVerification);assert.equal((await restored.collection('restore_status').findOne({_id:'main' as any}))?.status,'verified');assert.equal((await restored.collection('operations_observation_settings').findOne({_id:'main' as any}))?.enabled,true);
 const ttl=(await restored.collection('operations_observation_events').listIndexes().toArray()).find(index=>index.name==='observation_detail_expiry');assert.equal(ttl?.expireAfterSeconds,0);assert((await db.collection('permission_audit').listIndexes().toArray()).every((index:any)=>index.expireAfterSeconds===undefined));
 await json(await api.PATCH(request('PATCH',{version:1,enabled:false,modules:settings.modules,textDetails:false})));service.observeServerEvent(user,{module:'inventory',type:'committed',taskId:'off-task'});await service.flushObservationQueue();assert.equal(await db.collection('operations_observation_events').countDocuments(),4);
 await json(await api.PATCH(request('PATCH',{version:2,enabled:true,modules:settings.modules,textDetails:false})));
 const originalCollection=Db.prototype.collection,failures=service.observationRuntime().failed;
 Db.prototype.collection=function(this:Db,name:string,...args:any[]){if(this.databaseName===database&&name==='operations_observation_events')return {updateOne:async()=>{throw Error('synthetic observation storage unavailable');}} as any;return (originalCollection as any).call(this,name,...args);};
 try{assert.doesNotThrow(()=>service.observeServerEvent(user,{module:'inventory',type:'committed',taskId:'failure-task'}));await service.flushObservationQueue();}finally{Db.prototype.collection=originalCollection;}
 assert(service.observationRuntime().failed>failures);
 console.log('PASS observation DB: default-off gates, owner CAS, staff/supplier denial, identity binding, client authority rejection, duplicate events, business-key dedupe, technical projection/trace, pagination/P95/unknown coverage, 51-collection backup and verified restore/TTL, off/fault isolation');
}finally{await service.flushObservationQueue();await client.db(target).dropDatabase();await db.dropDatabase();await client.close();await rm(directory,{recursive:true,force:true});}
