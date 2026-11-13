import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
const uri=process.env.MONGODB_URI??'';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'Explicit isolated loopback MongoDB required');
process.env.MONGODB_DB='taproom_observation_business_'+randomUUID().replaceAll('-','');
process.env.APP_OPERATIONS_OBSERVATION_ENABLED='true';
process.env.APP_OBSERVATION_ENVIRONMENT='synthetic';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initializeStore,readStore}=await import('../db/store');
const {passwordHash,createSession}=await import('../lib/auth');
const {defaultObservationSettings}=await import('../lib/operations-observation');
const {flushObservationQueue,observationRuntime}=await import('../lib/operations-observation-db');
const observation=await import('../app/api/operations-observation/route');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),origin='http://localhost:3000';
let token='';
const request=(path:string,body?:unknown,key='synthetic-receipt',task='receipt-task')=>new Request(origin+path,{method:body===undefined?'GET':path.endsWith('operations-observation')?'PATCH':'POST',headers:{Host:'localhost:3000',Origin:origin,'Content-Type':'application/json',Cookie:'taproom_session='+token,'Idempotency-Key':key,'X-Observation-Task-Id':task,'X-Observation-Attempt-Id':randomUUID()},...(body===undefined?{}:{body:JSON.stringify(body)})});
const originalUpdate=Collection.prototype.updateOne;
try{
 await createIndexes(db);
 await db.collection('users').insertOne({_id:'admin' as any,username:'synthetic-owner',role:'admin',passwordHash:passwordHash('Synthetic-observation-12345')});
 await initializeStore();token=await createSession('admin');
 const modules=Object.fromEntries(Object.keys(defaultObservationSettings().modules).map(module=>[module,true]));
 const enabled=await observation.PATCH(request('/api/operations-observation',{version:0,enabled:true,modules,textDetails:false}));assert.equal(enabled.status,200,await enabled.clone().text());
 const before=await readStore('admin');
 const payload={beerId:'fixed-normal',count:1,liters:20,slot:'',produced:before.state.businessDay,arrived:before.state.businessDay,expires:'2099-01-01'};
 const body={type:'receive',payload,revision:before.revision};
 // The first response is deliberately discarded: retry must preserve the business result.
 assert.equal((await store.POST(request('/api/store',body))).status,200);
 const retry=await store.POST(request('/api/store',body));assert.equal(retry.status,200,await retry.clone().text());
 await flushObservationQueue();
 const after=await readStore('admin');assert.equal(after.state.kegs.length,before.state.kegs.length+1);assert.equal(after.revision,before.revision+1);
 const rows=await db.collection('operations_observation_events').find({taskId:'receipt-task',type:'committed'}).toArray();assert.equal(rows.length,2);assert.equal(new Set(rows.map((row:any)=>row.businessKeyHash)).size,1);
 assert.equal(await db.collection('permission_audit').countDocuments({action:'receive'}),1);
 const rejected=await store.POST(request('/api/store',{...body,revision:after.revision,payload:{...payload,count:0}},'rejected-receipt','rejected-task'));assert.equal(rejected.status,400);await flushObservationQueue();assert.equal(await db.collection('operations_observation_events').countDocuments({taskId:'rejected-task',type:'committed'}),0);
 // Fail only optional observation writes. The existing store transaction/audit must still work.
 const failures=observationRuntime().failed;
 Collection.prototype.updateOne=async function(this:Collection,...args:any[]){if(this.collectionName==='operations_observation_events')throw Error('synthetic observation outage');return (originalUpdate as any).apply(this,args);} as any;
 const during=await readStore('admin');const saved=await store.POST(request('/api/store',{...body,revision:during.revision},'outage-receipt','outage-task'));assert.equal(saved.status,200,await saved.clone().text());await flushObservationQueue();
 assert(observationRuntime().failed>failures);assert.equal((await readStore('admin')).state.kegs.length,before.state.kegs.length+2);assert.equal(await db.collection('permission_audit').countDocuments({action:'receive'}),2);
 Collection.prototype.updateOne=originalUpdate;
 const disabled=await observation.PATCH(request('/api/operations-observation',{version:1,enabled:false,modules,textDetails:false}));assert.equal(disabled.status,200,await disabled.clone().text());await flushObservationQueue();
 const count=await db.collection('operations_observation_events').countDocuments();const last=await readStore('admin');assert.equal((await store.POST(request('/api/store',{...body,revision:last.revision},'disabled-receipt','disabled-task'))).status,200);await flushObservationQueue();assert.equal(await db.collection('operations_observation_events').countDocuments(),count);assert.equal((await readStore('admin')).state.kegs.length,before.state.kegs.length+3);
 const reopened=await observation.PATCH(request('/api/operations-observation',{version:2,enabled:true,modules,textDetails:false}));assert.equal(reopened.status,200,await reopened.clone().text());
 const baseline:number[]=[],collecting:number[]=[];
 // Paired requests reuse one already committed idempotency key: identical business data,
 // no additional stock or payment, and queue flushing stays outside measured business time.
 for(let pair=0;pair<12;pair++)for(const enabled of [false,true]){
  process.env.APP_OPERATIONS_OBSERVATION_ENABLED=String(enabled);
  const start=performance.now();const reply=await store.POST(request('/api/store',{...body,revision:last.revision},'disabled-receipt','performance-task'));const elapsed=performance.now()-start;
  assert.equal(reply.status,200,await reply.clone().text());(enabled?collecting:baseline).push(elapsed);await flushObservationQueue();
 }
 const p95=(values:number[])=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1];
 const performanceResult={samplesPerMode:12,baselineP95Ms:p95(baseline),collectingP95Ms:p95(collecting),additionalBudgetMs:50};
 assert(performanceResult.collectingP95Ms<=performanceResult.baselineP95Ms+50,'paired synthetic business API P95 exceeded the 50ms additional budget');
 assert.equal((await readStore('admin')).state.kegs.length,before.state.kegs.length+3);
 console.log('Observation synthetic paired API performance: '+JSON.stringify(performanceResult));
 console.log('Observation business isolation: lost response, retry, rejection, observation outage and disabled mode passed');
}finally{Collection.prototype.updateOne=originalUpdate;await flushObservationQueue();await db.dropDatabase();await client.close();}
