import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {preorderCapacityHistory} from '../lib/preorder-capacity';
import {Collection} from 'mongodb';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'explicit loopback test replica set required');
const database='taproom_order_lines_'+randomUUID().replaceAll('-',''),restoreName=database+'_restore';process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');const {initial}=await import('../lib/domain');const {readStore}=await import('../db/store');const {createSession,passwordHash}=await import('../lib/auth');
const orders=await import('../app/api/procurement/orders/route');const store=await import('../app/api/store/route');const {captureBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';let tokens:Record<string,string>={};
const row=(beerId='fixed-normal',liters=20,purchasePrice='1000')=>({beerId,supplierId:'supplier',supplierVersion:1,liters,count:2,purchasePrice,logistics:'reserved',settlementTerms:'monthly'});
function req(body?:unknown,who='admin',key=randomUUID(),path='/api/procurement/orders'){return new Request(base+path,{method:body?'POST':'GET',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})});}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function fixture(){for(const c of await db.collections())await c.deleteMany({});const state=initial('admin');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));tokens={};for(const id of ['admin','reader']){await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',passwordVersion:0,permissionVersion:0,passwordHash:passwordHash(randomUUID()),allow:id==='reader'?['purchase.view','beer.view','supplier.view']:[]});tokens[id]=await createSession(id);}await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',beerIds:['fixed-normal','fixed-chat'],status:'active',version:1,settlementTerms:'monthly'});}
const body=()=>({number:'合成订购单 A',revision:0,confirmed:true,lines:[row(),row('fixed-chat',30,'1500')]});
try{await createIndexes(db);
 await test('a confirmed multi-beer order is atomic, independently identified and idempotent without stock or payment writes',async()=>{await fixture();const input=body(),key=randomUUID(),created=await output(await orders.POST(req(input,'admin',key)));assert.equal(created.result.purchaseIds.length,2);const snap=await readStore('admin');assert.equal(snap.state.kegs.length,0);assert.equal(snap.state.purchases.length,2);assert(snap.state.purchases.every(item=>item.orderRef?.id===created.result.orderId&&item.paymentStatus==='unpaid'));const replay=await output(await orders.POST(req(input,'admin',key)));assert.equal(replay.reused,true);assert.equal((await readStore('admin')).revision,snap.revision);await output(await orders.POST(req({...input,number:'不同单'},'admin',key)),409);const list=await output(await orders.GET(req()));assert.equal(list.orders.length,1);assert.deepEqual(list.orders[0].lines.map((item:any)=>[item.beerId,item.liters,item.purchaseCost]),[['fixed-normal',20,'1000'],['fixed-chat',30,'1500']]);});
 await test('overriding historical 20 L saves 30 L without rewriting the original order',async()=>{
  await fixture();
  const prior=await output(await orders.POST(req({...body(),number:'容量历史',orderDate:'2026-12-01',orderNote:'',lines:[{...row(),labelPrice:'1000',expectedArrival:'2027-01'}]})));
  const snapshot=await readStore('admin');
  assert.equal(preorderCapacityHistory(snapshot.state,'fixed-normal')?.liters,20);
  const current=await output(await orders.POST(req({...body(),number:'容量覆盖',revision:snapshot.revision,orderDate:'2026-12-02',orderNote:'',lines:[{...row('fixed-normal',30),labelPrice:'1000',expectedArrival:'2027-01'}]})));
  const reopened=await output(await orders.GET(req()));
  assert.equal(reopened.orders.find((order:any)=>order.id===current.result.orderId)?.lines[0].liters,30);
  assert.equal(reopened.orders.find((order:any)=>order.id===prior.result.orderId)?.lines[0].liters,20);
 });
 await test('confirmed preorder normalizes the old input once, preserves retry identity and rejects missing or invalid unit prices',async()=>{
  await fixture();
  const plan={...body(),orderDate:'2026-11-13',orderNote:'',lines:[
   {...row('fixed-normal',20,''),labelPrice:'1450.50',expectedArrival:'2027-02'},
   {...row('fixed-chat',30,'1600'),expectedArrival:'2027-02'}]};
  for(const purchasePrice of ['','0','bad','10.123']){
   const invalid={...plan,lines:[{...plan.lines[0],purchasePrice,labelPrice:purchasePrice===''?'':'1500'}]};
   await output(await orders.POST(req(invalid)),400);
  }
  assert.equal((await readStore('admin')).state.purchases.length,0);
  const key=randomUUID();
  await output(await orders.POST(req(plan,'admin',key)));
  assert.equal((await output(await orders.POST(req(plan,'admin',key)))).reused,true);
  const saved=(await readStore('admin')).state.purchases;
  assert.deepEqual(saved.map(p=>[p.purchasePrice,p.booking?.labelPrice]),[['1450.50','1450.50'],['1600','1600']]);
  assert.deepEqual((await output(await orders.GET(req()))).orders[0].lines.map((p:any)=>p.estimateCents),[290100,320000]);
 });
 await test('pending seasonal reservations expose only order fields, exclude exact registered sources, and keep the same names from other rows',async()=>{
  await fixture();
  const sourceHash='4'.repeat(64),values=Array<string>(30).fill('');
  values[0]='合成同名酒';values[9]='合成供应商';values[15]='865';values[27]='不公开原始资料';
  const pending=(id:string,sourceRow:number,status='pending')=>({_id:id as any,values,privateData:'不公开原件',seasonalReservation:{
   sourceHash,row:sourceRow,status,quantity:1,expectedArrival:'',arrivalNote:'27年2-3月',orderNote:'待补规格与报价',privateField:'来源细节'
  }});
  await db.collection('catalog_research').insertMany([pending('registered',2),pending('pending-A',3),pending('pending-A-copy',3),pending('other',4,'archived')]);
  const created=await output(await orders.POST(req({...body(),orderDate:'2026-11-13',orderNote:'来源已核对',lines:[{...row(),count:1,labelPrice:'1080',expectedArrival:'2027-02'}]})));
  await db.collection('purchases').updateOne({_id:created.result.purchaseIds[0]},{$set:{
   'booking.sourceKind':'seasonal-workbook','booking.sourceHash':sourceHash,'booking.sourceRow':2
  }});
  const result=await output(await orders.GET(req(undefined,'reader')));
  assert.deepEqual(result.pendingReservations,[{id:'pending-A',beerName:'合成同名酒',supplierName:'合成供应商',quantity:1,arrivalNote:'27年2-3月',orderNote:'待补规格与报价',expectedArrival:''}]);
  assert.equal(result.orders.length,1);assert.equal(result.orders[0].lines.length,1);assert.equal(result.orders[0].lines[0].ordered,1);
  for(const range of ['2027-02~2027-03','2027-02~2027-13','2027-03~2027-02']){
   await db.collection('catalog_research').updateOne({_id:'pending-A' as any},{$set:{'seasonalReservation.arrivalRange':range}});
   const listed=await output(await orders.GET(req(undefined,'reader')));
   const original=result.pendingReservations[0];
   assert.deepEqual(listed.pendingReservations,[range==='2027-02~2027-03'?{...original,arrivalRange:range}:original]);
   assert.deepEqual(listed.orders,result.orders);
  }
  await db.collection('users').updateOne({_id:'reader' as any},{$set:{deny:['purchase.view']}});
  await output(await orders.GET(req(undefined,'reader')),403);
 });
 await test('confirmed orders remember each distinct supply relationship once and retain other suppliers',async()=>{
  await fixture();
  const suppliers=db.collection('suppliers');
  const newSupplier='second-supplier';
  await suppliers.insertOne({_id:newSupplier as any,name:'合成第二供应商',status:'active',version:4,settlementTerms:'monthly'});
  const secondRow=(beerId:string)=>({...row(beerId),supplierId:newSupplier,supplierVersion:4});
  const input={...body(),lines:[row(),secondRow('fixed-normal'),secondRow('fixed-normal'),secondRow('fixed-east')]};
  const key=randomUUID();
  const original=await suppliers.find().sort({_id:1}).toArray();
  await output(await orders.POST(req(input,'reader')),403);
  await output(await orders.POST(req({...input,lines:[...input.lines,{...row(),supplierVersion:99}]})),400);
  assert.deepEqual(await suppliers.find().sort({_id:1}).toArray(),original);
  await db.collection('users').updateOne({_id:'reader' as any},{$set:{allow:['purchase.view','beer.view','supplier.view','purchase.edit']}});
  const saved=await output(await orders.POST(req(input,'reader',key)));
  assert.equal(saved.result.purchaseIds.length,4);
  const second=await suppliers.findOne({_id:newSupplier as any});
  assert(second);
  assert.deepEqual([...second.beerIds].sort(),['fixed-east','fixed-normal']);
  assert.equal(second.version,5);
  const first=await suppliers.findOne({_id:'supplier' as any});
  assert(first);
  assert.deepEqual(first.beerIds,['fixed-normal','fixed-chat']);
  assert.equal(first.version,1);
  assert.equal((await output(await orders.POST(req(input,'reader',key)))).reused,true);
  const next={...body(),revision:(await readStore('admin')).revision,lines:[{...secondRow('fixed-normal'),supplierVersion:5}]};
  await output(await orders.POST(req(next)));
  const repeated=await suppliers.findOne({_id:newSupplier as any});
  assert(repeated);
  assert.deepEqual(repeated.beerIds,second.beerIds);
  assert.equal(repeated.version,second.version);
  assert.equal((await readStore('admin')).state.kegs.length,0);
 });
 await test('preorders link both existing and deduplicated new beers only after confirmation and preserve the supplier catalog',async()=>{
  await fixture();await db.collection('users').updateOne({_id:'reader' as any},{$set:{templateId:'manager'}});
  const draft={...row(''),newBeer:{name:'合成新增供应酒款20L',brewery:'合成酒厂'},labelPrice:'1200',expectedArrival:'2026-12'};
  const input={...body(),orderDate:'2026-11-15',orderNote:'',lines:[{...row('fixed-east'),labelPrice:'1200',expectedArrival:'2026-12'},draft,{...draft,count:3}]},key=randomUUID();
  const before=await db.collection('suppliers').findOne({_id:'supplier' as any});
  await output(await orders.POST(req({...input,confirmed:false})),400);
  assert.deepEqual(await db.collection('suppliers').findOne({_id:'supplier' as any}),before);
  assert.equal(await db.collection('beers').countDocuments(),4);
  const created=await output(await orders.POST(req(input,'reader',key))),beerId=created.result.createdBeerIds[0];
  assert.equal(created.result.createdBeerIds.length,1);
  assert.deepEqual(created.result.createdSupplierIds,[]);
  const supplier=await db.collection('suppliers').findOne({_id:'supplier' as any});assert(supplier);
  assert.deepEqual([...supplier.beerIds].sort(),['fixed-normal','fixed-chat','fixed-east',beerId].sort());
  assert.equal(supplier.version,2);assert.equal(supplier.purchaseLinkRevisions,1);
  assert.equal(supplier.settlementTerms,'monthly');assert.equal(supplier.name,before!.name);
  const state=(await readStore('admin')).state;
  assert.deepEqual(state.purchases.map(line=>line.beerId),['fixed-east',beerId,beerId]);
  assert.equal(state.beers.length,5);assert.equal(state.kegs.length,0);
  assert.equal((await output(await orders.POST(req(input,'reader',key)))).reused,true);
  assert.deepEqual(await db.collection('suppliers').findOne({_id:'supplier' as any}),supplier);
 });
 await test('a new supplier receives every distinct beer from the confirmed preorder at its initial version',async()=>{
  await fixture();await db.collection('users').updateOne({_id:'reader' as any},{$set:{templateId:'manager'}});
  const supply={supplierId:'',supplierVersion:0,newSupplier:{name:'合成新订购供应商'},settlementTerms:''};
  const fresh={...row(''),...supply,newBeer:{name:'合成新供货方酒款',brewery:''},labelPrice:'1000',expectedArrival:'2026-12'};
  const input={...body(),orderDate:'2026-11-15',orderNote:'',lines:[{...row('fixed-east'),...supply,labelPrice:'1000',expectedArrival:'2026-12'},fresh,{...fresh,count:1}]};
  const original=await db.collection('suppliers').findOne({_id:'supplier' as any});
  const result=await output(await orders.POST(req(input,'reader'))),beerId=result.result.createdBeerIds[0];
  assert.equal(result.result.createdBeerIds.length,1);assert.equal(result.result.createdSupplierIds.length,1);
  const supplier=await db.collection('suppliers').findOne({_id:result.result.createdSupplierIds[0]});assert(supplier);
  assert.deepEqual([...supplier.beerIds].sort(),['fixed-east',beerId].sort());
  assert.equal(supplier.version,1);assert.equal(supplier.settlementTerms,'');
  assert.deepEqual(await db.collection('suppliers').findOne({_id:'supplier' as any}),original);
  assert.equal((await readStore('admin')).state.kegs.length,0);
 });
 await test('a failed supplier link rolls back the new beer and every order line, then the same request can retry',async()=>{
  await fixture();await db.collection('users').updateOne({_id:'reader' as any},{$set:{templateId:'manager'}});
  const snapshot=async()=>Object.fromEntries(await Promise.all(['store_meta','beers','purchases','kegs','suppliers','idempotency_requests','permission_audit'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));
  const input={...body(),orderDate:'2026-11-15',orderNote:'',lines:[{...row('fixed-east'),labelPrice:'1000',expectedArrival:'2026-12'},{...row(''),newBeer:{name:'合成回滚酒款',brewery:''},labelPrice:'1000',expectedArrival:'2026-12'}]},key=randomUUID(),before=await snapshot();
  const original=Collection.prototype.updateOne;let injected=false;
  Collection.prototype.updateOne=async function(this:Collection,...args:any[]){
   if(this.dbName===database&&this.collectionName==='suppliers'&&args[1]?.$addToSet?.beerIds){injected=true;throw Error('synthetic supplier link transaction failure');}
   return original.apply(this,args as any);
  } as typeof original;
  try{await output(await orders.POST(req(input,'reader',key)),503);}finally{Collection.prototype.updateOne=original;}
  assert(injected);assert.deepEqual(await snapshot(),before);
  const saved=await output(await orders.POST(req(input,'reader',key)));
  assert.equal(saved.result.purchaseIds.length,2);assert.equal(saved.result.createdBeerIds.length,1);
  const supplier=await db.collection('suppliers').findOne({_id:'supplier' as any});assert(supplier);
  assert(supplier.beerIds.includes(saved.result.createdBeerIds[0]));assert(supplier.beerIds.includes('fixed-east'));
  assert.equal(supplier.version,2);assert.equal((await readStore('admin')).state.kegs.length,0);
 });
 await test('one invalid line, insufficient permission, source mismatch or stale revision leaves no partial order',async()=>{await fixture();await output(await orders.POST(req(body(),'reader')),403);await output(await orders.POST(req({...body(),revision:20})),409);await output(await orders.POST(req({...body(),lines:[row(),{...row('fixed-chat'),supplierVersion:99}]})),400);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal((await readStore('admin')).revision,0);const foreign=req(body());foreign.headers.set('Origin','https://foreign.example');await output(await orders.POST(foreign),403);});
 await test('partial receipt and full backup restore preserve one order head and independent line costs/progress',async()=>{await fixture();const created=await output(await orders.POST(req(body()))),id=created.result.purchaseIds[0],before=await readStore('admin');await output(await store.POST(req({type:'purchaseReceive',payload:{purchaseId:id,count:1,confirmed:true},revision:before.revision},'admin',randomUUID(),'/api/store')));const list=await output(await orders.GET(req()));assert.deepEqual(list.orders[0].lines.map((item:any)=>item.received),[1,0]);const backup=await captureBackup(db,client);await restoreBackup(client,backup,restoreName,database);const restored=await client.db(restoreName).collection('purchases').find().toArray();assert.equal(restored.length,2);assert.equal(new Set(restored.map((item:any)=>item.orderRef.id)).size,1);assert.deepEqual(restored.map((item:any)=>item.orderRef.lineId).sort(),['1','2']);assert.equal((await client.db(restoreName).collection('purchases').listIndexes().toArray()).some((index:any)=>index.name==='unique_order_line'),true);});
 await test('planned rows keep month/day estimates and allocate deposits, explicit settlement, receipts and cancellation independently',async()=>{
  await fixture();
  const {recordBookingPayment,readBookingPayments}=await import('../lib/booking-payments-db');
  const {default:sharp}=await import('sharp');
  const png=await sharp({create:{width:2,height:2,channels:3,background:'#fff'}}).png().toBuffer();
  const input={...body(),orderDate:'2026-11-13',orderNote:'合成预订',lines:[{...row('fixed-normal',20,'918'),count:4,labelPrice:'1080',expectedArrival:'2026-12'}]};
  const created=await output(await orders.POST(req(input)));
  const purchaseId=created.result.purchaseIds[0],id='a'.repeat(64);
  const line=async()=>(await output(await orders.GET(req()))).orders[0].lines[0];
  assert.equal((await line()).estimateCents,367200);
  const rev=async()=>(await readStore('admin')).revision;
  const patch=async(action:string,fields:any,status=200)=>{const payload={action,reason:'供应商确认',purchaseId,revision:await rev(),...fields},request=req(payload);return output(await orders.PATCH(new Request(request,{method:'PATCH'})),status);};
  await output(await store.POST(req({type:'purchaseReceive',payload:{purchaseId,count:2,confirmed:true},revision:await rev()},'admin',randomUUID(),'/api/store')));
  await patch('reschedule',{expectedArrival:'2027-01-02'});
  assert.deepEqual((await line()).calendar,[{date:'2026-12',remaining:0,estimateCents:183600},{date:'2027-01-02',remaining:2,estimateCents:183600}]);
  await patch('cancel',{count:1});await patch('cancel',{count:1});await patch('cancel',{count:1},400);
  const reduced=await line();assert.deepEqual([reduced.ordered,reduced.received,reduced.cancelled,reduced.remaining,reduced.estimateCents],[4,2,2,0,183600]);
  assert.equal((await readStore('admin')).state.kegs.length,2);
  await db.collection('booking_payment_invoices').insertOne({_id:id as any,version:1,status:'approved',supplierId:'supplier',rows:[{allocations:[{purchaseId,quantity:2,amountCents:183600}]}]});
  assert.equal((await line()).estimateCents,183600);
  const pay=(revision:number,version:number,amountCents:number,settled:number)=>({id,revision,version,confirmed:true,note:'合成转账',amountCents,allocations:[{purchaseId,amountCents,settled}],proof:{name:'synthetic.png',type:'image/png',dataBase64:png.toString('base64')}});
  const first=pay(await rev(),1,10000,0),key=randomUUID();
  await output(await recordBookingPayment(req(first,'reader')),403);
  await output(await recordBookingPayment(req(first,'admin',key)));
  assert.equal((await output(await recordBookingPayment(req(first,'admin',key)))).reused,true);
  const deposit=await line();assert.deepEqual([deposit.actualBalanceCents,deposit.paidCents,deposit.settled,deposit.estimateCents],[173600,10000,0,183600]);
  await output(await recordBookingPayment(req(pay(await rev(),2,81800,1))));
  const half=await line();assert.deepEqual([half.actualBalanceCents,half.settled,half.estimateCents],[91800,1,91800]);
  const last=pay(await rev(),3,91800,1);
  await output(await recordBookingPayment(req(last)));
  const done=await line();assert.deepEqual([done.originalEstimateCents,done.estimateCents,done.paidCents,done.actualBalanceCents,done.complete],[367200,0,183600,0,true]);
  const entries=await output(await readBookingPayments(req(undefined,'admin',randomUUID(),'/api/procurement/booking-payments?id='+id)));
  assert.equal(entries.payments.length,3);
  const url='/api/procurement/booking-payments?id='+id+'&proofId='+entries.payments[0].proofId;
  assert.equal((await readBookingPayments(req(undefined,'reader',randomUUID(),url))).status,403);
  assert.equal((await readBookingPayments(req(undefined,'admin',randomUUID(),url))).headers.get('Content-Type'),'image/png');
 });
}finally{await db.dropDatabase();await client.db(restoreName).dropDatabase();await client.close();}
