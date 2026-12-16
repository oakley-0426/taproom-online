import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {test} from 'node:test';
import {Collection} from 'mongodb';
import type {Store,Session} from '../lib/domain';

// Actual production modules, a random disposable loopback database, no service
// credentials, production data or external model/network calls.
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname));
const database='taproom_store_performance_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
process.env.FEEDBACK_WECOM_ENABLED='false';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initializeStore,readStore,readStoreForDisplay,saveStore}=await import('../db/store');
const {command}=await import('../lib/domain');
const {visibleStore}=await import('../lib/visibility');
const {allPermissions}=await import('../lib/permissions');
const {createSession,passwordHash,cookieName}=await import('../lib/auth');
const route=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const actor={id:'admin',name:'Synthetic performance owner'};
const mappingCollections=['beers','kegs','tap_sessions','keg_events','daily_reports','stocktakes','idempotency_requests','purchases'];
const snapshotCollections=['store_meta',...mappingCollections,'permission_audit','succession_plans'];
let cookie='';
const originalFetch=globalThis.fetch;
let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('External calls are prohibited in store performance regression');};

async function persisted(){
 const result:Record<string,unknown[]>={};
 for(const name of snapshotCollections)result[name]=await db.collection(name).find({}).sort({_id:1}).toArray();
 return result;
}
async function fixture(){
 assert.equal(db.databaseName,database);
 for(const collection of await db.collections())await collection.deleteMany({});
 await initializeStore();
 await db.collection('users').insertOne({_id:'admin' as any,username:'synthetic-performance-owner',role:'admin',passwordHash:passwordHash(randomUUID()),passwordVersion:0,permissionVersion:0});
 cookie=cookieName+'='+await createSession('admin');
 const before=await readStore(actor.id);
 let state=receive(before.state,2);
 state=command(state,'mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true},actor).state;
 state.processed.push({key:'admin:preserved-history',hash:'preserved-fingerprint',result:{ids:['K-000001','K-000002'],message:'Original replay'}});
 assert(await saveStore(state,before.revision));
}
function receive(state:Store,count:number,beerId='fixed-normal'){
 return command(state,'receive',{beerId,count,liters:20,slot:'A1',produced:state.businessDay,arrived:state.businessDay,expires:'2099-01-01'},actor).state;
}
function largeState(state:Store){
 let next=state;
 for(let index=0;index<6;index++)next=receive(next,100);
 for(let index=0;index<601;index++)next.processed.push({key:'admin:bulk-'+index,hash:'synthetic-bulk-fingerprint-'+index,result:{record:index}});
 return next;
}
async function scenario(name:string,run:()=>Promise<void>){
 await test(name,{timeout:120000},async()=>{await fixture();await run();});
}
function request(body?:unknown,key=randomUUID()){
 return new Request(base+'/api/store',{method:body===undefined?'GET':'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
type QueryObservation={finds:Record<string,number>;projections:unknown[];batches:{collection:string;size:number;ordered:unknown}[]};
async function observeQueries<T>(work:()=>Promise<T>){
 const seen:QueryObservation={finds:{},projections:[],batches:[]};
 const find=Collection.prototype.find,bulk=Collection.prototype.bulkWrite;
 Collection.prototype.find=function(this:Collection,...args:any[]){
  if(this.dbName===database){
   seen.finds[this.collectionName]=(seen.finds[this.collectionName]||0)+1;
   if(this.collectionName==='idempotency_requests')seen.projections.push(args[1]?.projection);
  }
  return find.apply(this,args as any);
 } as typeof find;
 Collection.prototype.bulkWrite=async function(this:Collection,...args:any[]){
  if(this.dbName===database)seen.batches.push({collection:this.collectionName,size:args[0].length,ordered:args[1]?.ordered});
  return bulk.apply(this,args as any);
 } as typeof bulk;
 const started=performance.now();
 try{return {result:await work(),seen,milliseconds:performance.now()-started};}
 finally{Collection.prototype.find=find;Collection.prototype.bulkWrite=bulk;}
}

try{
 await createIndexes(db);
 const hello=await db.admin().command({hello:1});
 assert(hello.isWritablePrimary&&hello.setName,'a writable MongoDB replica set is required');
 await scenario('display snapshots preserve all public business data without loading historical replay bodies',async()=>{
  const before=await readStore(actor.id),body='synthetic-history-'.repeat(2048);
  for(let index=0;index<80;index++)before.state.processed.push({key:'admin:large-'+index,hash:'synthetic-large-'+index,result:{body,index}});
  assert(await saveStore(before.state,before.revision));
  const full=await observeQueries(()=>readStore(actor.id)),display=await observeQueries(()=>readStoreForDisplay(actor.id));
  assert.equal(display.result.revision,full.result.revision);
  assert(!Object.hasOwn(display.result.state,'processed'));
  assert.equal(full.result.state.processed.at(-1)!.result.body,body);
  for(const permissions of [allPermissions,['inventory.view','beer.view'],[]]){
   assert.deepEqual(visibleStore(display.result.state,{permissions}),visibleStore(full.result.state,{permissions}));
  }
  const fullBytes=Buffer.byteLength(JSON.stringify(full.result.state));
  const displayBytes=Buffer.byteLength(JSON.stringify(display.result.state));
  assert(displayBytes<fullBytes/10,'the large replay result history must not remain in the display snapshot');
  assert.equal(display.seen.projections.length,1);
  const projection=display.seen.projections[0] as Record<string,unknown>;
  assert(projection&&projection.key===1&&projection.hash===1&&projection.result!==1,'identity and fingerprint remain validated while replay bodies are not fetched');
  const response=await route.GET(request());
  assert.equal(response.status,200,await response.clone().text());
  const page=await response.json();
  assert.deepEqual(page.state,JSON.parse(JSON.stringify(visibleStore(full.result.state,page.me))));
  console.log('METRIC display snapshot '+JSON.stringify({fullBytes,displayBytes,fullMs:full.milliseconds,displayMs:display.milliseconds}));
 });
 await scenario('display reads still reject damaged idempotency identity and fingerprints without repairing history',async()=>{
  for(const corruption of [{key:'wrong-key'},{hash:''}]){
   await db.collection('idempotency_requests').updateOne({_id:'admin:preserved-history' as any},{$set:corruption});
   const damaged=await persisted();
   await assert.rejects(()=>readStoreForDisplay(actor.id),/业务编号与文档编号|幂等记录/);
   assert.deepEqual(await persisted(),damaged);
   await db.collection('idempotency_requests').updateOne({_id:'admin:preserved-history' as any},{$set:{key:'admin:preserved-history',hash:'preserved-fingerprint'}});
  }
 });
 await scenario('display snapshots and cloned display snapshots cannot be saved or advance the revision',async()=>{
  const view=await readStoreForDisplay(actor.id),before=await persisted();
  for(const state of [view.state,structuredClone(view.state)]){
   await assert.rejects(()=>saveStore(state as Store,view.revision),/状态不完整|只读/);
   assert.deepEqual(await persisted(),before);
  }
 });
 await scenario('one revision admits only one concurrent stock write and retains all previous records',async()=>{
  const before=await readStore(actor.id),left=receive(before.state,1),right=receive(before.state,1,'fixed-chat');
  const outcomes=await Promise.all([saveStore(left,before.revision),saveStore(right,before.revision)]);
  assert.equal(outcomes.filter(Boolean).length,1);
  const after=await readStore(actor.id);
  assert.equal(after.revision,before.revision+1);
  assert.equal(after.state.kegs.length,before.state.kegs.length+1);
  assert.deepEqual(after.state.kegs.slice(0,before.state.kegs.length),before.state.kegs);
  assert.deepEqual(after.state.processed,before.state.processed);
  assert.deepEqual(after.state.events.slice(0,before.state.events.length),before.state.events);
 });
 await scenario('an old request key replays its original receipt after a display read and rejects a different fingerprint',async()=>{
  const before=await readStore(actor.id),key=randomUUID();
  const payload={beerId:'fixed-chat',count:1,liters:20,slot:'A2',produced:before.state.businessDay,arrived:before.state.businessDay,expires:'2099-01-01'};
  const body={type:'receive',payload,revision:before.revision};
  const first=await route.POST(request(body,key));
  assert.equal(first.status,200,await first.clone().text());
  const result=await first.json(),saved=await persisted();
  await readStoreForDisplay(actor.id);
  const replay=await route.POST(request(body,key));
  assert.equal(replay.status,200,await replay.clone().text());
  assert.deepEqual((await replay.json()).result,result.result);
  assert.deepEqual(await persisted(),saved);
  const conflict=await route.POST(request({...body,payload:{...payload,count:2}},key));
  assert.equal(conflict.status,409);
  assert.deepEqual(await persisted(),saved);
 });
 await scenario('a failure after multiple write batches rolls back inventory, history, sequence and revision together',async()=>{
  const before=await readStore(actor.id),original=await persisted(),state=largeState(before.state);
  let batches=0;
  const bulk=Collection.prototype.bulkWrite;
  Collection.prototype.bulkWrite=async function(this:Collection,...args:any[]){
   if(this.dbName===database&&this.collectionName==='kegs')batches++;
   return bulk.apply(this,args as any);
  } as typeof bulk;
  try{
   await assert.rejects(()=>saveStore(state,before.revision,async()=>{
    assert(batches>=2,'the failure occurs after multiple inventory batches have reached MongoDB');
    throw Error('synthetic post-batch rollback');
   }),/synthetic post-batch rollback/);
  }finally{Collection.prototype.bulkWrite=bulk;}
  assert.deepEqual(await persisted(),original);
 });
 await scenario('large ordered batches preserve historical records and release unique tap bindings before replacement',async()=>{
  const before=await readStore(actor.id);
  let state=largeState(before.state);
  const binding=state.sessions.find(item=>!item.end)!;
  state=command(state,'finish',{kegId:binding.kegId,sessionId:binding.id},actor).state;
  state=command(state,'mount',{kegId:'K-000002',tap:1,scannedCode:'K-000002',connectionConfirmed:true},actor).state;
  // Historical, ended sessions exercise more than one batch without allocating
  // additional physical taps or altering today's active binding.
  const history:Session[]=Array.from({length:501},(_,index)=>({id:'synthetic-ended-'+index,kegId:'K-000001',tap:1,slot:'A1',start:'2020-01-01T00:00:00.000Z',end:'2020-01-01T00:01:00.000Z',endKind:'temporary',paused:false,historical:true}));
  state.sessions.unshift(...history);
  const measured=await observeQueries(()=>saveStore(state,before.revision));
  assert(measured.result);
  for(const name of mappingCollections)assert.equal(measured.seen.finds[name],1,name+' should be read once inside the saving transaction');
  for(const batch of measured.seen.batches){assert(batch.size>0&&batch.size<=500);assert.equal(batch.ordered,true);}
  for(const name of ['kegs','tap_sessions','idempotency_requests'])assert(measured.seen.batches.filter(batch=>batch.collection===name).length>=2,name+' spans multiple bounded write batches');
  const after=await readStore(actor.id);
  assert.equal(after.revision,before.revision+1);
  assert.equal(after.state.kegs.length,602);
  assert.equal(after.state.sessions.length,503);
  assert.equal(after.state.processed.length,602);
  assert.deepEqual(after.state.events.slice(0,before.state.events.length),before.state.events);
  assert.deepEqual(after.state.processed[0],before.state.processed[0]);
  const live=await db.collection('tap_sessions').find({active:true}).toArray();
  assert.equal(live.length,1);assert.equal(live[0].kegId,'K-000002');assert.equal(live[0].tap,1);assert.equal(live[0].slot,'A1');
  const ended=await db.collection('tap_sessions').findOne({_id:binding.id as any});
  assert(ended?.end);assert.equal(ended.active,false);
  assert.equal(after.state.kegs.find(keg=>keg.id==='K-000001')?.status,'empty');
  const stable=await persisted(),omitted=structuredClone(after.state);
  omitted.events.shift();
  await assert.rejects(()=>saveStore(omitted,after.revision),/不允许删除已有业务记录/);
  assert.deepEqual(await persisted(),stable);
  console.log('METRIC batched store write '+JSON.stringify({milliseconds:measured.milliseconds,finds:measured.seen.finds,batches:measured.seen.batches}));
 });
 assert.equal(externalCalls,0);
}finally{
 globalThis.fetch=originalFetch;
 assert.equal(db.databaseName,database);
 await db.dropDatabase();
 await client.close();
}

