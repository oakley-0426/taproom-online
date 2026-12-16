import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'explicit loopback test replica set required');
const database='taproom_order_mgmt_'+randomUUID().replaceAll('-',''),restoreName=database+'_restore';
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {readStore,readStoreWithRelated,saveStore}=await import('../db/store');
const {createSession,passwordHash}=await import('../lib/auth');
const {resolveUser}=await import('../lib/authorization');
const {canManagePurchaseOrders}=await import('../lib/order-management');
const {managePurchaseOrder}=await import('../lib/order-management-db');
const orders=await import('../app/api/procurement/orders/route');
const management=await import('../app/api/procurement/order-management/route');
const store=await import('../app/api/store/route');
const {resolveAssistantIntent}=await import('../lib/system-assistant-tools');
const {directStoreOrderSources}=await import('../lib/supplier-direct-logistics');
const supplierProjection=async()=>(await readStoreWithRelated('admin',(d,s)=>directStoreOrderSources(d,'supplier',s))).related;
const {captureBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const {transaction}=await import('../lib/supplier-settlement-db');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
let tokens:Record<string,string>={};
const row=(beerId='fixed-normal')=>({beerId,supplierId:'supplier',supplierVersion:1,liters:20,count:2,purchasePrice:'1000',logistics:'reserved',settlementTerms:'monthly',labelPrice:'1200',expectedArrival:'2026-12'});
function req(body?:unknown,who='admin',key=randomUUID(),path='/api/procurement/order-management'){
 return new Request(base+path,{method:body?'POST':'GET',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})});
}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function fixture(){
 for(const c of await db.collections())await c.deleteMany({});
 const state=initial('admin');
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
 tokens={};
 for(const id of ['admin','editor','manager']){
  await db.collection('users').insertOne({_id:id as any,username:id,displayName:'合成'+id,role:id==='admin'?'admin':'staff',templateId:id==='manager'?'manager':'readonly',passwordVersion:0,permissionVersion:0,passwordHash:passwordHash(randomUUID()),allow:id==='editor'?['purchase.view','beer.view','supplier.view','purchase.edit']:[]});
  tokens[id]=await createSession(id);
 }
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',beerIds:['fixed-normal','fixed-chat'],status:'active',version:1,settlementTerms:'monthly'});
}
const rev=async()=>(await readStore('admin')).revision;
async function create(){
 return output(await orders.POST(req({number:'合成整单',revision:await rev(),confirmed:true,orderDate:'2026-11-16',orderNote:'合成订单管理测试',lines:[row(),row('fixed-chat')]},'admin',randomUUID(),'/api/procurement/orders')));
}
const change=async(orderId:string,action='delete',extra={})=>({action,orderId,revision:await rev(),confirmed:true,reason:'合成误建订单处理',...extra});
const who=async(id='admin')=>resolveUser(db,(await db.collection('users').findOne({_id:id as any}))!);
try{
 await createIndexes(db);
 await test('manage permission is independent of edit, respects revoke and protects same-origin mutations',async()=>{
  await fixture();const created=await create();
  assert.equal(canManagePurchaseOrders(await who('editor')),false);assert.equal(canManagePurchaseOrders(await who('manager')),true);
  await output(await management.GET(req(undefined,'editor')),403);
  await output(await management.POST(req(await change(created.result.orderId),'editor')),403);
  const cross=req(await change(created.result.orderId));cross.headers.set('Origin','https://example.com');
  await output(await management.POST(cross),403);
  const user=await who('manager');await db.collection('users').updateOne({_id:'manager' as any},{$set:{deny:['purchase.manage']}});
  const deniedInput=await change(created.result.orderId);
  await assert.rejects(()=>managePurchaseOrder(user,deniedInput,randomUUID()),/权限不足|撤销/);
 });
 await test('whole-order recycle updates source projections and restores original IDs without master or stock changes',async()=>{
  await fixture();const created=await create(),before=await readStore('admin'),supplier=await db.collection('suppliers').findOne({_id:'supplier' as any});
  const visible=await output(await orders.GET(req(undefined,'admin',randomUUID(),'/api/procurement/orders')));
  // Two lines of two kegs use the paid price of 1000, never the historical label of 1200.
  assert.deepEqual(visible.orders[0].lines.map((line:any)=>line.purchaseCost),['1000','1000']);
  assert.equal(visible.orders[0].lines.reduce((n:number,l:any)=>n+l.estimateCents,0),400000);
  assert.equal(visible.orders[0].lines.flatMap((l:any)=>l.calendar).reduce((n:number,c:any)=>n+c.estimateCents,0),400000);
  assert.equal(visible.orders[0].lines.flatMap((l:any)=>l.calendar).reduce((n:number,c:any)=>n+c.remaining,0),4);
  const payload=await change(created.result.orderId),key=randomUUID();
  await output(await management.POST(req(payload,'admin',key)));
  const removed=await readStore('admin'),list=await output(await management.GET(req()));
  assert.equal(list.orders.length,0);assert.equal(list.trash.length,1);assert.equal(list.trash[0].deletedBy,'合成admin');
  assert.equal((await output(await orders.GET(req(undefined,'admin',randomUUID(),'/api/procurement/orders')))).orders.length,0);
  const assistant=resolveAssistantIntent({tool:'query_purchases',args:{}},{state:removed.state,permissions:(await who()).permissions});
  assert.equal(assistant.status,'ready');if(assistant.status==='ready')assert.equal((assistant.query!.result as any).total,0);
  assert.equal((await supplierProjection()).length,0);
  assert.equal(removed.state.purchases.length,0);assert.deepEqual(removed.state.kegs,before.state.kegs);assert.deepEqual(removed.state.beers,before.state.beers);
  assert.deepEqual(await db.collection('suppliers').findOne({_id:'supplier' as any}),supplier);
  const replay=await output(await management.POST(req(payload,'admin',key)));assert.equal(replay.reused,true);assert.equal(replay.revision,removed.revision);
  await output(await management.POST(req({...payload,reason:'不同原因'},'admin',key)),409);
  await output(await management.POST(req(await change(created.result.orderId,'restore'))));
  const restored=await readStore('admin');assert.deepEqual(restored.state.purchases,before.state.purchases);
  const restoredVisible=await output(await orders.GET(req(undefined,'admin',randomUUID(),'/api/procurement/orders')));
  assert.deepEqual(restoredVisible.orders,visible.orders);assert.equal((await supplierProjection()).length,1);
  assert.equal((await output(await management.GET(req()))).trash.length,0);
  assert.equal(await db.collection('permission_audit').countDocuments({action:{$in:['purchaseOrder.delete','purchaseOrder.restore']}}),2);
 });
 await test('stale snapshots, missing confirmations and closed business day permission reject without changes',async()=>{
  await fixture();const created=await create(),payload=await change(created.result.orderId);
  await output(await management.POST(req({...payload,revision:0})),409);
  await output(await management.POST(req({...payload,confirmed:false})),400);
  await output(await management.POST(req({...payload,reason:' '})),400);
  const snap=await readStore('admin');await db.collection('store_meta').updateOne({_id:'main' as any},{$set:{closedDays:[snap.state.businessDay]}});
  await db.collection('users').updateOne({_id:'manager' as any},{$set:{deny:['history.write']}});
  await output(await management.POST(req(payload,'manager')),403);
  assert.equal(await db.collection('purchase_order_trash').countDocuments(),0);assert.equal(await rev(),snap.revision);
 });
 await test('deleted purchase IDs cannot receive, change or record payment through old entrances',async()=>{
  await fixture();const created=await create(),purchase=(await readStore('admin')).state.purchases[0];
  await output(await management.POST(req(await change(created.result.orderId))));
  for(const [type,payload] of [
   ['purchaseReceive',{purchaseId:purchase.id,count:1,confirmed:true}],
   ['purchasePaymentRecord',{purchaseId:purchase.id,expectedUpdatedAt:purchase.updatedAt,amount:'1',confirmed:true,note:'不能付款'}],
   ['purchasePayment',{purchaseId:purchase.id,paymentStatus:'paid'}],
  ] as const){
   const response=await store.POST(req({type,payload,revision:await rev()},'admin',randomUUID(),'/api/store'));
   assert.notEqual(response.status,200,await response.clone().text());
  }
  assert.equal((await readStore('admin')).state.purchases.length,0);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await test('actual receipt and payment history are blocked and keep all business originals',async()=>{
  await fixture();let created=await create(),id=created.result.purchaseIds[0];
  await output(await store.POST(req({type:'purchaseReceive',payload:{purchaseId:id,count:1,confirmed:true},revision:await rev()},'admin',randomUUID(),'/api/store')));
  const receipt=await output(await management.GET(req()));assert(receipt.orders[0].blockers.some((s:string)=>s.includes('收货')));
  await output(await management.POST(req(await change(created.result.orderId))),409);
  assert.equal(await db.collection('kegs').countDocuments(),1);
  await fixture();created=await create();id=created.result.purchaseIds[0];
  await db.collection('purchases').updateOne({_id:id},{$set:{'booking.sourceKind':'seasonal-workbook','booking.sourcePaymentStatus':'已付款'}});
  const paid=await output(await management.GET(req()));assert(paid.orders[0].blockers.some((s:string)=>s.includes('付款')));
  await output(await management.POST(req(await change(created.result.orderId))),409);
 });
 await test('all cross-module references block deletion including draft payment allocations',async()=>{
  const refs=[
   ['booking_payment_invoices',(id:string,orderId:string)=>({rows:[{allocations:[{purchaseId:id}]}],status:'draft'})],
   ['supplier_settlements',(id:string)=>({lines:[{purchaseId:id}]})],
   ['supplier_intake_submissions',(id:string)=>({items:[{purchaseId:id}]})],
   ['supplier_preparation_tasks',(id:string)=>({purchaseId:id})],
   ['supplier_direct_logistics',(_id:string,orderId:string)=>({orderKey:orderId})],
   ['feishu_approval_sources',(id:string,orderId:string)=>({links:[{orderId,purchaseIds:[id]}]})],
   ['lifecycle_plans',(id:string)=>({purchaseId:id})],
   ['lifecycle_versions',(id:string)=>({plan:{purchaseId:id}})],
   ['succession_plans',(id:string)=>({supply:{kind:'purchase',purchaseId:id}})],
  ] as const;
  for(const [collection,document] of refs){
   await fixture();const created=await create(),id=created.result.purchaseIds[0];
   await db.collection(collection).insertOne({_id:'synthetic-ref' as any,...document(id,created.result.orderId)});
   const listed=await output(await management.GET(req()));assert(listed.orders[0].blockers.length,collection);
   await output(await management.POST(req(await change(created.result.orderId))),409);
   assert.equal(await db.collection('purchases').countDocuments(),2);assert.equal(await db.collection('purchase_order_trash').countDocuments(),0);
  }
 });
 await test('transactional dependency recheck catches a payment allocation committed after initial snapshot',async()=>{
  await fixture();const created=await create(),user=await who(),payload=await change(created.result.orderId);
  const original=Collection.prototype.findOneAndUpdate;let injected=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,filter:any,update:any,options:any){
   if(this.collectionName==='store_meta'&&update.$inc?.revision===1&&!injected){
    injected=true;await transaction(user,['purchase.view','purchase.pay','supplier.view'],async(d,s)=>{
     await d.collection('booking_payment_invoices').insertOne({_id:'concurrent-draft' as any,status:'draft',rows:[{allocations:[{purchaseId:created.result.purchaseIds[0]}]}]},{session:s});
    });
   }
   return (original as any).call(this,filter,update,options);
  } as any;
  try{await output(await management.POST(req(payload)),409);}finally{Collection.prototype.findOneAndUpdate=original;}
  assert(injected);assert.equal(await db.collection('purchases').countDocuments(),2);assert.equal(await db.collection('purchase_order_trash').countDocuments(),0);
 });
 await test('an audit failure rolls back archive and active-order removal together; global deletion guard remains',async()=>{
  await fixture();const created=await create(),snapshot=await readStore('admin');
  const original=Collection.prototype.insertOne;
  Collection.prototype.insertOne=async function(this:Collection,doc:any,options:any){
   if(this.collectionName==='permission_audit'&&doc.action==='purchaseOrder.delete')throw Error('synthetic audit failure');
   return original.call(this,doc,options) as any;
  } as any;
  try{await output(await management.POST(req(await change(created.result.orderId))),503);}finally{Collection.prototype.insertOne=original;}
  assert.deepEqual((await readStore('admin')).state.purchases,snapshot.state.purchases);
  assert.equal(await db.collection('purchase_order_trash').countDocuments(),0);assert.equal(await rev(),snapshot.revision);
  const invalid=structuredClone(snapshot.state);invalid.purchases=[];
  await assert.rejects(()=>saveStore(invalid,snapshot.revision),/不允许删除/);
 });
 await test('seasonal and image registrations remain deduplicated while original orders are recycled',async()=>{
  await fixture();const created=await create(),sourceHash='4'.repeat(64),values=Array<string>(30).fill('');
  values[0]='合成待补';values[9]='合成供应商';
  await db.collection('catalog_research').insertOne({_id:'seasonal' as any,values,seasonalReservation:{status:'pending',quantity:1,sourceHash,row:2}});
  await db.collection('purchases').updateOne({_id:created.result.purchaseIds[0]},{$set:{'booking.sourceKind':'seasonal-workbook','booking.sourceHash':sourceHash,'booking.sourceRow':2}});
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9xkAAAAASUVORK5CYII=','base64'),hash=createHash('sha256').update(bytes).digest('hex');
  const orderOriginal={_id:(created.result.orderId+':source1') as any,source:'source1',orderId:created.result.orderId,name:'synthetic.png',mimeType:'image/png',sha256:hash,dataBase64:bytes.toString('base64')};
  await db.collection('purchase_order_originals').insertOne(orderOriginal);
  await db.collection('purchase_import_sources').insertOne({_id:hash as any,kind:'local-image',sha256:hash,mimeType:'image/png',name:'synthetic.png',size:bytes.length,imageBase64:bytes.toString('base64'),text:'合成',createdAt:new Date(),createdBy:'admin',registered:{purchaseIds:created.result.purchaseIds,sourceId:hash,at:new Date().toISOString(),by:'admin',fingerprint:'1'.repeat(64),message:'已登记'}});
  await output(await management.POST(req(await change(created.result.orderId))));
  const listed=await output(await orders.GET(req(undefined,'admin',randomUUID(),'/api/procurement/orders')));
  assert.equal(listed.orders.length,0);assert.equal(listed.pendingReservations.length,0);
  assert.deepEqual((await db.collection('purchase_import_sources').findOne({_id:hash as any}))!.registered.purchaseIds,created.result.purchaseIds);
  const backup=await captureBackup(db,client);await restoreBackup(client,backup,restoreName,database);
  const restored=client.db(restoreName);
  assert.deepEqual(await restored.collection('purchase_order_originals').findOne({_id:orderOriginal._id}),orderOriginal);
  assert((await restored.collection('purchase_order_originals').listIndexes().toArray()).some((i:any)=>i.unique&&i.key.orderId&&i.key.source));
  assert.equal(await restored.collection('purchases').countDocuments(),0);
  assert.deepEqual((await restored.collection('purchase_order_trash').findOne({_id:created.result.orderId}))!.purchaseIds,created.result.purchaseIds);
  assert.equal((await restored.collection('purchase_order_trash').listIndexes().toArray()).some((i:{key:Record<string,unknown>})=>i.key.status===1),true);
  await output(await management.POST(req(await change(created.result.orderId,'restore'))));
  assert.equal((await output(await orders.GET(req(undefined,'admin',randomUUID(),'/api/procurement/orders')))).pendingReservations.length,0);
 });
 await test('corrupted archive identity fails closed on restore',async()=>{
  await fixture();const created=await create();await output(await management.POST(req(await change(created.result.orderId))));
  await db.collection('purchase_order_trash').updateOne({_id:created.result.orderId},{$set:{purchaseIds:['other-id']}});
  await output(await management.POST(req(await change(created.result.orderId,'restore'))),409);
  assert.equal(await db.collection('purchases').countDocuments(),0);
 });
}finally{
 try{await db.dropDatabase();}finally{try{await client.db(restoreName).dropDatabase();}finally{await client.close();}}
}
