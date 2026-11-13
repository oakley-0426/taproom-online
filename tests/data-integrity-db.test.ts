import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';

// Only a newly generated synthetic database on loopback is allowed. Damage
// below is deliberate test-fixture corruption, never a business-data repair.
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname));
const database='taproom_data_integrity_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initializeStore,readStore,saveStore}=await import('../db/store');
const {command}=await import('../lib/domain');
const {createSession,passwordHash}=await import('../lib/auth');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient();
const collections=['store_meta','beers','kegs','tap_sessions','keg_events','daily_reports','stocktakes','idempotency_requests'];
let cookie='';
async function snapshot(){return Object.fromEntries(await Promise.all(collections.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){
 assert.equal(db.databaseName,database);
 for(const col of await db.collections())await col.deleteMany({});
 await initializeStore();
 await db.collection('users').insertOne({_id:'admin' as any,username:'synthetic-owner',role:'admin',passwordHash:passwordHash(randomUUID()),passwordVersion:0});
 cookie='taproom_session='+await createSession('admin');
 const before=await readStore('admin');
 let state=command(before.state,'receive',{beerId:'fixed-normal',produced:before.state.businessDay,arrived:before.state.businessDay,expires:'2099-01-01',count:2,liters:20,slot:'A1'},{id:'admin',name:'Synthetic owner'}).state;
 state=command(state,'mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true},{id:'admin',name:'Synthetic owner'}).state;
 state=command(state,'countStart',{}, {id:'admin',name:'Synthetic owner'}).state;
 state=command(state,'countEnd',{countId:state.counts[0].id},{id:'admin',name:'Synthetic owner'}).state;
 state=command(state,'close',{}, {id:'admin',name:'Synthetic owner'}).state;
 state.processed.push({key:'admin:synthetic-command',hash:'synthetic-fingerprint',result:{ids:['K-000001','K-000002']}});
 assert(await saveStore(state,before.revision));
 return readStore('admin');
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,async()=>{await fixture();await run();});}
try {
 await createIndexes(db);
 const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'real writable MongoDB replica set required');
 await scenario('all persisted business IDs use the unique MongoDB _id; existing active binding indexes remain intact',async()=>{
  for(const name of collections){assert((await db.collection(name).indexes()).some((index:any)=>index.name==='_id_'));if(name==='store_meta')continue;for(const doc of await db.collection(name).find().toArray())assert.equal(doc._id,name==='idempotency_requests'?doc.key:doc.id);}
  const indexes=await db.collection('tap_sessions').indexes();for(const field of ['tap','kegId','slot','beerId']){const index=indexes.find((item:any)=>item.name===(field==='slot'?'active_unique_assigned_slot':'active_unique_'+field));assert(index?.unique);assert.deepEqual(index.partialFilterExpression,field==='slot'?{active:true,slot:{$gt:''}}:{active:true});}
 });
 await scenario('duplicate event and idempotency IDs fail before a write or related callback; persisted history is preserved',async()=>{
  const before=await readStore('admin'),original=await snapshot();let called=false;
  const events=structuredClone(before.state);events.events.push({...events.events[0],summary:'must never overwrite history'});
  await assert.rejects(()=>saveStore(events,before.revision,async()=>{called=true;}),/事件编号/);
  const processed=structuredClone(before.state);processed.processed.push({...processed.processed[0],hash:'must not overwrite replay'});
  await assert.rejects(()=>saveStore(processed,before.revision),/幂等记录/);
  assert.equal(called,false);assert.deepEqual(await snapshot(),original);
 });
 await scenario('a stale keg sequence cannot be saved and corrupt persisted sequence fails closed without repair',async()=>{
  const before=await readStore('admin'),bad=structuredClone(before.state);bad.nextKeg=1;
  await assert.rejects(()=>saveStore(bad,before.revision),/桶号序列/);assert.equal((await readStore('admin')).revision,before.revision);
  await db.collection('store_meta').updateOne({_id:'main' as any},{$set:{nextKeg:1}});const damaged=await snapshot();
  await assert.rejects(()=>readStore('admin'),/桶号序列/);assert.deepEqual(await snapshot(),damaged);
 });
 await scenario('corrupt document/business ID mismatch is rejected on reads and on writes from an earlier valid snapshot',async()=>{
  const before=await readStore('admin');await db.collection('beers').updateOne({_id:'fixed-normal' as any},{$set:{id:'alias-beer'}});const damaged=await snapshot();
  await assert.rejects(()=>readStore('admin'),/业务编号与文档编号/);
  await assert.rejects(()=>saveStore(before.state,before.revision),/业务编号与文档编号/);
  assert.equal(await db.collection('beers').countDocuments(),4);assert.deepEqual(await snapshot(),damaged);
  const originalError=console.error;let logged=false;
  try{console.error=()=>{logged=true;};const response=await store.GET(new Request('http://localhost:3000/api/store',{headers:{Cookie:cookie}}));assert.equal(response.status,503);assert.deepEqual(await response.json(),{message:'数据暂时无法读取，请稍后重试'});}finally{console.error=originalError;}
  assert(logged,'the expected corruption should be logged server-side');
  assert.deepEqual(await snapshot(),damaged);
 });
 await scenario('corrupt idempotency identity and active-session derived references cannot be read as valid main data',async()=>{
  await db.collection('idempotency_requests').updateOne({_id:'admin:synthetic-command' as any},{$set:{key:'different-replay-key'}});
  await assert.rejects(()=>readStore('admin'),/业务编号与文档编号/);
  await db.collection('idempotency_requests').updateOne({_id:'admin:synthetic-command' as any},{$set:{key:'admin:synthetic-command'}});
  await db.collection('tap_sessions').updateOne({active:true},{$set:{active:false}});const damaged=await snapshot();
  await assert.rejects(()=>readStore('admin'),/绑定派生状态/);assert.deepEqual(await snapshot(),damaged);
 });
 await scenario('omitting existing records cannot create a successful response that diverges from the stored master data',async()=>{
  const before=await readStore('admin'),original=await snapshot(),bad=structuredClone(before.state);bad.beers.pop();
  await assert.rejects(()=>saveStore(bad,before.revision),/不允许删除已有业务记录/);assert.deepEqual(await snapshot(),original);
 });
 await scenario('initializeStore participates in the caller transaction and rolls back with account setup',async()=>{
  for(const col of await db.collections())await col.deleteMany({});
  const session=client.startSession();try{await assert.rejects(()=>session.withTransaction(async()=>{
   await db.collection('users').insertOne({_id:'admin' as any,username:'transaction-fixture'},{session});await initializeStore(session);throw Error('synthetic setup rollback');
  }),/synthetic setup rollback/);}finally{await session.endSession();}
  for(const name of ['users',...collections])assert.equal(await db.collection(name).countDocuments(),0,name+' must roll back');
 });
} finally {await client.db(database).dropDatabase();await client.close();}
