import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'isolated procurement tests require loopback MongoDB');
const database='taproom_v07_procurement_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command,validate}=await import('../lib/domain');
const {purchaseReceiptProgress}=await import('../lib/procurement');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash,actor}=await import('../lib/auth');
const {authorizeCommit}=await import('../lib/authorization');
const {captureDataHealth}=await import('../lib/data-health-db');
const {analyzeDataHealth}=await import('../lib/data-health');
const {migrateProcurement,rollbackProcurement,applyProcurementMigration}=await import('../scripts/migrate-v07-procurement');
const {captureBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const store=await import('../app/api/store/route');
const suppliers=await import('../app/api/suppliers/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
let tokens:Record<string,string>={};
function req(body?:unknown,who='admin',key=randomUUID()){return new Request(base+'/api/store',{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
const purchase={beerId:'fixed-normal',supplierId:'supplier',liters:29.3,count:2,logistics:'reserved',futures:true,purchasePrice:''};
async function send(type:string,payload:any,who='admin',key=randomUUID()){return store.POST(req({type,payload,revision:(await readStore('admin')).revision},who,key));}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','purchases','suppliers','keg_events','idempotency_requests','permission_audit'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){for(const collection of await db.collections())await collection.deleteMany({});const state=initial('admin');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));tokens={};for(const id of ['admin','readonly','receiver']){await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:id==='receiver'?['purchase.view','purchase.receive','inventory.receive']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});tokens[id]=await createSession(id);}await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',status:'active',beerIds:['fixed-normal'],version:1,settlementTerms:'monthly'});}
async function scenario(name:string,run:()=>Promise<void>,timeout=30000){await test(name,{timeout},async()=>{await fixture();await run();});}
let backup:any;const restoreName='taproom_v07_restore_'+randomUUID().replaceAll('-',''),partialRestoreName='taproom_v07_partial_restore_'+randomUUID().replaceAll('-','');
try{
 await createIndexes(db);const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary);
 await scenario('server supplier defaults, override confirmation and separate payment/logistics with empty optional receipt fields',async()=>{
  const created=await output(await send('purchaseCreate',purchase)),id=created.result.purchaseId;assert.equal(created.state.purchases[0].settlementTerms,'monthly');assert.equal(created.state.kegs.length,0);assert.equal(created.state.beers.length,4);
  await output(await send('purchasePayment',{purchaseId:id,paymentStatus:'paid'}));await output(await send('purchaseUpdate',{...purchase,purchaseId:id,logistics:'transit'}));let state=(await readStore('admin')).state;assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.purchases[0].logistics,'transit');assert.equal(state.kegs.length,0);
  const key=randomUUID(),body={type:'purchaseReceive',payload:{purchaseId:id,confirmed:true},revision:(await readStore('admin')).revision};const receipt=await output(await store.POST(req(body,'admin',key)));assert.equal(receipt.state.kegs.length,2);assert.deepEqual(receipt.state.kegs.map((item:any)=>[item.produced,item.expires,item.arrived,item.purchasePrice]),[['','','',''],['','','','']]);assert.equal(receipt.state.purchases[0].paymentStatus,'paid');
  const saved=await snapshot();await output(await store.POST(req(body,'admin',key)));assert.deepEqual(await snapshot(),saved,'same-key replay does not write');await output(await send('purchaseReceive',{purchaseId:id,confirmed:true}));assert.equal(await db.collection('kegs').countDocuments(),2,'different-key confirmation also cannot receive twice');assert.equal((await db.collection('suppliers').findOne({_id:'supplier' as any}))!.settlementTerms,'monthly');
  await output(await send('purchaseCreate',{...purchase,settlementTerms:'cash'}),400);await output(await send('purchaseCreate',{...purchase,settlementTerms:'cash',settlementOverrideConfirmed:true}));assert.equal((await db.collection('suppliers').findOne({_id:'supplier' as any}))!.settlementTerms,'monthly');
  const health=analyzeDataHealth(await captureDataHealth(db,client));assert.equal(health.summary.errors,0,JSON.stringify(health.findings));backup=await captureBackup(db,client);
 });
 await test('actual V0.7 backup restores purchases, physical receipt links and historical fields to another isolated database',async()=>{
  assert(backup);const result=await restoreBackup(client,backup,restoreName,database);assert.equal(result.target,restoreName);const restored=client.db(restoreName);assert.equal(await restored.collection('purchases').countDocuments(),2);assert.equal(await restored.collection('kegs').countDocuments(),2);const received=await restored.collection('purchases').findOne({logistics:'arrived'});assert(received);assert.deepEqual((await restored.collection('kegs').find({purchaseId:received.id}).toArray()).map((item:any)=>item.id).sort(),[...received.receiptIds].sort());
 });
 await scenario('optional intake and order fields survive actual API saves, database reads and refreshes without inventing dates or zero costs',async()=>{
  const examples=[
   {produced:'',expires:'',arrived:'',purchasePrice:''},
   {produced:'2026-09-01',expires:'',arrived:'',purchasePrice:'0'},
   {produced:'2026-09-01',expires:'2099-01-01',arrived:'2026-10-17',purchasePrice:'123.45'}
  ];
  const fields=['produced','expires','arrived','purchasePrice'] as const;
  for(const expected of examples){
   const direct=await output(await send('receive',{beerId:'fixed-normal',count:1,liters:20,...expected}));
   const directId=direct.result.ids[0],physicalCount=await db.collection('kegs').countDocuments();
   const created=await output(await send('purchaseCreate',{...purchase,count:1,...expected})),id=created.result.purchaseId;
   assert.equal(await db.collection('kegs').countDocuments(),physicalCount,'registering an order does not add inventory');
   const receipt=await output(await send('purchaseReceive',{purchaseId:id,count:1,confirmed:true,...expected}));
   const refreshed=await output(await store.GET(req()));
   for(const kegId of [directId,receipt.result.ids[0]]){
    const stored=await db.collection('kegs').findOne({id:kegId}),shown=refreshed.state.kegs.find((item:any)=>item.id===kegId);assert(stored);assert(shown);
    for(const key of fields){assert.equal(stored[key],expected[key]);assert.equal(shown[key],expected[key]);}
   }
   const savedOrder=await db.collection('purchases').findOne({id});assert(savedOrder);for(const key of fields)assert.equal(savedOrder[key],expected[key]);
  }
  const editable=await output(await send('purchaseCreate',{...purchase,count:1,...examples[2]})),id=editable.result.purchaseId;
  await output(await send('purchaseUpdate',{...purchase,purchaseId:id,count:1,...examples[0]}));
  const cleared=(await readStore('admin')).state.purchases.find(item=>item.id===id)!;for(const key of fields)assert.equal(cleared[key],'');
  const separatelyDated=await output(await send('purchaseCreate',{...purchase,count:1,...examples[2]})),separateId=separatelyDated.result.purchaseId;
  const delivered=await output(await send('purchaseReceive',{purchaseId:separateId,count:1,confirmed:true,produced:'',expires:'',arrived:''}));
  const state=(await readStore('admin')).state,order=state.purchases.find(item=>item.id===separateId)!,keg=state.kegs.find(item=>item.id===delivered.result.ids[0])!;
  assert.deepEqual([keg.produced,keg.expires,keg.arrived],['','','']);assert.equal(keg.purchasePrice,'123.45');
  for(const key of fields)assert.equal(order[key],examples[2][key],'order dates and actual batch dates remain independent');
  await output(await send('purchaseUpdate',{...purchase,purchaseId:separateId,...examples[0]}),400);
 });
 await scenario('actual two deliveries of 2 plus 3 preserve payment, progress, per-delivery IDs and partial backup recovery',async()=>{
  const created=await output(await send('purchaseCreate',{...purchase,count:5,logistics:'transit'})),id=created.result.purchaseId;
  await output(await send('purchasePayment',{purchaseId:id,paymentStatus:'paid'}));
  const key=randomUUID(),body={type:'purchaseReceive',payload:{purchaseId:id,count:2,confirmed:true,batch:'合成首批'},revision:(await readStore('admin')).revision},first=await output(await store.POST(req(body,'receiver',key)));
  assert.deepEqual(first.result.ids,['K-000001','K-000002']);assert.equal(first.result.actualCount,2);assert.equal(first.result.receivedCount,2);assert.equal(first.result.remainingCount,3);
  let state=(await readStore('admin')).state;assert.deepEqual(purchaseReceiptProgress(state.purchases[0]),{ordered:5,received:2,remaining:3});assert.equal(state.purchases[0].logistics,'transit');assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.purchases[0].batch,'');assert(state.kegs.every(item=>item.purchaseId===id&&item.batch==='合成首批'));
  const before=await snapshot(),replay=await output(await store.POST(req(body,'receiver',key)));assert.deepEqual(replay.result,first.result);assert.deepEqual(await snapshot(),before);
  await output(await store.POST(req({...body,payload:{...body.payload,count:3}},'receiver',key)),409);assert.deepEqual(await snapshot(),before);
  for(const count of [4,0,-1,1.5,'3',null])await output(await send('purchaseReceive',{purchaseId:id,count,confirmed:true},'receiver'),400);
  await output(await send('purchaseUpdate',{...purchase,count:5,purchaseId:id,logistics:'reserved'}),400);assert.deepEqual(await snapshot(),before);
  const health=analyzeDataHealth(await captureDataHealth(db,client));assert.equal(health.summary.errors,0,JSON.stringify(health.findings));
  const partialBackup=await captureBackup(db,client);await restoreBackup(client,partialBackup,partialRestoreName,database);const restored=client.db(partialRestoreName),restoredOrder=await restored.collection('purchases').findOne({id});assert(restoredOrder);assert.deepEqual(purchaseReceiptProgress(restoredOrder as any),{ordered:5,received:2,remaining:3});assert.equal(restoredOrder.paymentStatus,'paid');assert.equal(restoredOrder.logistics,'transit');assert.deepEqual((await restored.collection('kegs').find({purchaseId:id}).toArray()).map((item:any)=>item.id).sort(),['K-000001','K-000002']);
  validate({beers:await restored.collection('beers').find().toArray(),purchases:[restoredOrder],kegs:await restored.collection('kegs').find().toArray(),sessions:[]} as any);
  const second=await output(await send('purchaseReceive',{purchaseId:id,count:3,confirmed:true,batch:'合成次批'},'receiver'));assert.deepEqual(second.result.ids,['K-000003','K-000004','K-000005']);assert.equal(second.result.actualCount,3);assert.equal(second.result.receivedCount,5);assert.equal(second.result.remainingCount,0);
  state=(await readStore('admin')).state;assert.equal(state.kegs.length,5);assert.equal(state.purchases[0].logistics,'arrived');assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.beers.length,4);assert.deepEqual(state.kegs.map(item=>item.batch),['合成首批','合成首批','合成次批','合成次批','合成次批']);validate(state);
  const completeReplay=await output(await send('purchaseReceive',{purchaseId:id,confirmed:true},'receiver'));assert.equal(completeReplay.result.actualCount,0);assert.deepEqual(completeReplay.result.ids,state.purchases[0].receiptIds);
 // This scenario includes a complete 51-collection restore as well as both real receipts.
 },120000);
 await scenario('unauthorized actions and invalid supplier/payment data never mutate business data',async()=>{
  const before=await snapshot();for(const type of ['purchaseCreate','purchaseUpdate','purchasePayment','purchaseReceive'])await output(await send(type,purchase,'readonly'),403);assert.deepEqual(await snapshot(),before);
  for(const extra of [{supplierId:'missing'},{supplierName:'spoof',supplierVersion:0},{paidAmount:10},{settlementTerms:'cash'}])await output(await send('purchaseCreate',{...purchase,...extra}),400);assert.deepEqual(await snapshot(),before);
  const created=await output(await send('purchaseCreate',purchase));const hidden=await output(await store.GET(req(undefined,'readonly')));assert.deepEqual(hidden.state.purchases,[]);assert.deepEqual(hidden.state.kegs,[]);
  await output(await send('purchasePayment',{purchaseId:created.result.purchaseId,paymentStatus:'partial'}),400);
 });
 await scenario('two users compete at the actual Mongo revision fence: exactly one payment/receipt commits and retries preserve both facts',async()=>{
  const created=await output(await send('purchaseCreate',purchase)),id=created.result.purchaseId,revision=created.revision;
  const original=Collection.prototype.findOneAndUpdate,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let attempts=0;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='store_meta'&&args[0]?.revision===revision){attempts++;if(attempts<=2){if(attempts===2)entered.resolve();await release.promise;}}return original.apply(this,args as any);} as typeof original;
  const bodies=[{type:'purchasePayment',payload:{purchaseId:id,paymentStatus:'paid'},revision},{type:'purchaseReceive',payload:{purchaseId:id,confirmed:true},revision}];const pending=Promise.all([store.POST(req(bodies[0])),store.POST(req(bodies[1],'receiver'))]);let timer:ReturnType<typeof setTimeout>|undefined,results:Response[];
  try{await Promise.race([entered.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('both commands must reach transaction revision fence')),10000);})]);release.resolve();results=await pending;}finally{clearTimeout(timer);release.resolve();Collection.prototype.findOneAndUpdate=original;await pending.catch(()=>{});}
  assert.deepEqual(results!.map(item=>item.status).sort(),[200,409]);const loser=results![0].status===409?0:1;await output(await send(bodies[loser].type,bodies[loser].payload,loser?'receiver':'admin'));const state=(await readStore('admin')).state;assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.purchases[0].logistics,'arrived');assert.equal(state.kegs.length,2);assert.equal(state.beers.length,4);
 });
 await scenario('authorization revoked after preview rolls back all receipt, sequence, revision and idempotency changes',async()=>{
  const created=await output(await send('purchaseCreate',{...purchase,count:5})),id=created.result.purchaseId;await output(await send('purchaseReceive',{purchaseId:id,count:2,confirmed:true},'receiver'));const user=await actor(req(undefined,'receiver'));assert(user);const snap=await readStore('receiver'),outcome=command(snap.state,'purchaseReceive',{purchaseId:id,count:3,confirmed:true},user);outcome.state.processed.push({key:'receiver:rollback',hash:'synthetic-hash',result:outcome.result});await db.collection('users').updateOne({_id:'receiver' as any},{$set:{allow:['purchase.view']},$inc:{permissionVersion:1}});const before=await snapshot();await assert.rejects(()=>saveStore(outcome.state,snap.revision,(transactionDb,session)=>authorizeCommit(transactionDb,session,user,['purchase.receive','inventory.receive']).then(()=>{})),/权限/);assert.deepEqual(await snapshot(),before);assert.equal(await db.collection('kegs').countDocuments(),2);assert.deepEqual(purchaseReceiptProgress((await readStore('admin')).state.purchases[0]),{ordered:5,received:2,remaining:3});await output(await send('purchaseReceive',{purchaseId:id,count:1,confirmed:true},'receiver'),403);assert.deepEqual(await snapshot(),before);
 });
 await scenario('an actual transaction abort after partial-receipt writes retains the previous receipt, sequence and request records',async()=>{
  const created=await output(await send('purchaseCreate',{...purchase,count:5})),id=created.result.purchaseId;await output(await send('purchaseReceive',{purchaseId:id,count:2,confirmed:true}));
  const snap=await readStore('admin'),outcome=command(snap.state,'purchaseReceive',{purchaseId:id,count:3,confirmed:true},{id:'admin',name:'合成管理员'});outcome.state.processed.push({key:'admin:synthetic-abort',hash:'synthetic-hash',result:outcome.result});const before=await snapshot();
  await assert.rejects(()=>saveStore(outcome.state,snap.revision,async()=>{throw Error('synthetic receipt transaction interruption');}),/synthetic receipt/);assert.deepEqual(await snapshot(),before);assert.deepEqual(purchaseReceiptProgress((await readStore('admin')).state.purchases[0]),{ordered:5,received:2,remaining:3});
  const retry=await output(await send('purchaseReceive',{purchaseId:id,count:3,confirmed:true}));assert.deepEqual(retry.result.ids,['K-000003','K-000004','K-000005']);assert.equal(retry.result.receivedCount,5);
 });
 await scenario('two partial receivers at the same Mongo revision cannot over-receive or duplicate this delivery on retry',async()=>{
  const created=await output(await send('purchaseCreate',{...purchase,count:5})),id=created.result.purchaseId;await output(await send('purchaseReceive',{purchaseId:id,count:2,confirmed:true}));const revision=(await readStore('admin')).revision;
  const original=Collection.prototype.findOneAndUpdate,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let attempts=0;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='store_meta'&&args[0]?.revision===revision){attempts++;if(attempts<=2){if(attempts===2)entered.resolve();await release.promise;}}return original.apply(this,args as any);} as typeof original;
  const body={type:'purchaseReceive',payload:{purchaseId:id,count:3,confirmed:true},revision},keys=[randomUUID(),randomUUID()],users=['admin','receiver'],pending=Promise.all(users.map((who,index)=>store.POST(req(body,who,keys[index]))));let timer:ReturnType<typeof setTimeout>|undefined,results:Response[];
  try{await Promise.race([entered.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('both partial receipts must reach the transaction revision fence')),10000);})]);release.resolve();results=await pending;}finally{clearTimeout(timer);release.resolve();Collection.prototype.findOneAndUpdate=original;await pending.catch(()=>{});}
  assert.deepEqual(results!.map(response=>response.status).sort(),[200,409]);const winner=results![0].status===200?0:1,receipt=await results![winner].json();assert.equal(receipt.result.actualCount,3);assert.deepEqual(receipt.result.ids,['K-000003','K-000004','K-000005']);
  const before=await snapshot(),replay=await output(await store.POST(req(body,users[winner],keys[winner])));assert.deepEqual(replay.result,receipt.result);assert.deepEqual(await snapshot(),before);const state=(await readStore('admin')).state;assert.equal(state.kegs.length,5);assert.deepEqual(purchaseReceiptProgress(state.purchases[0]),{ordered:5,received:5,remaining:0});validate(state);
 });
 await scenario('additive migration is repeatable and rollback retains old masters and all new purchase data',async()=>{
  for(const index of ['beerId_1_logistics_1','supplierId_1_paymentStatus_1'])await db.collection('purchases').dropIndex(index);
  const before=await snapshot();const directory=await mkdtemp(join(tmpdir(),'taproom-v07-migration-')),path=join(directory,'receipt.json');await writeFile(path,'existing receipt',{flag:'wx'});try{const beforeIndexes=await db.collection('purchases').listIndexes().toArray();await assert.rejects(()=>applyProcurementMigration(db,path),(error:any)=>error.code==='EEXIST');assert.deepEqual(await db.collection('purchases').listIndexes().toArray(),beforeIndexes);assert.equal(await readFile(path,'utf8'),'existing receipt');assert.deepEqual(await snapshot(),before);await rm(path);const receipt=await applyProcurementMigration(db,path);assert.deepEqual(JSON.parse(await readFile(path,'utf8')),receipt);assert.equal(receipt.createdIndexes.length,2);assert.deepEqual(await snapshot(),before);assert.deepEqual((await migrateProcurement(db)).createdIndexes,[]);
  await output(await send('purchaseCreate',purchase));const populated=await snapshot();const rollback=await rollbackProcurement(db,receipt);assert.equal(rollback.retainedRecords,1);assert.deepEqual(await snapshot(),populated);assert.equal((await readStore('admin')).state.purchases.length,1);const originalCreateIndex=Collection.prototype.createIndex;Collection.prototype.createIndex=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='purchases'&&args[1]?.name==='supplierId_1_paymentStatus_1')throw Error('synthetic second-index interruption');return originalCreateIndex.apply(this,args as any);} as typeof originalCreateIndex;const partialPath=join(directory,'partial.json');try{await assert.rejects(()=>applyProcurementMigration(db,partialPath),/synthetic second-index/);}finally{Collection.prototype.createIndex=originalCreateIndex;}const interrupted=JSON.parse(await readFile(partialPath,'utf8'));assert.deepEqual(interrupted.createdIndexes,['beerId_1_logistics_1']);assert.equal(interrupted.pendingIndex,'supplierId_1_paymentStatus_1');await rollbackProcurement(db,interrupted);assert.deepEqual(await snapshot(),populated);assert.equal((await migrateProcurement(db)).createdIndexes.length,2);}finally{await rm(directory,{recursive:true,force:true});}
 });
}finally{await client.db(partialRestoreName).dropDatabase();await client.db(restoreName).dropDatabase();await db.dropDatabase();await client.close();}
