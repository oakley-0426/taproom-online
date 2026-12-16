import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import sharp from 'sharp';

const uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'explicit isolated loopback replica required');
process.env.MONGODB_DB='taproom_order_approval_'+randomUUID().replaceAll('-','');
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {createSession,passwordHash}=await import('../lib/auth');
const {readOrderPayment,mutateOrderPayment}=await import('../lib/order-payment-db');
const {mutateBookingInvoice,invoiceError}=await import('../lib/booking-invoice-db');
const {orderPaymentId,assertApprovedWholeOrderPayment,orderPaymentSnapshot}=await import('../lib/order-payment');
const {invoiceBalances}=await import('../lib/booking-invoice-lines');
const {SubmissionRejected}=await import('../lib/booking-approval-client');
const {requireOrderApprovalPaymentEntry}=await import('../lib/order-payment-guard');
const db=await getDb(),client=await getClient(),cookies:Record<string,string>={};
const base='http://localhost:3000';
const realFetch=globalThis.fetch;
let hideRemote=false,rejectCreate=false;
let external=0,sends=0,ready=false,timeout=true,status:'submitted'|'approved'|'rejected'='submitted',bound=true;
const sent=new Map<string,string>();
globalThis.fetch=async()=>{external++;throw Error('Real network is forbidden in isolated regression');};
const applicant=async()=>bound?{openId:'ou_fixture',appFingerprint:'fixture-app',name:'合成人员'}:undefined;
const provider=()=>({
 capability:{ready:false,formConfigured:false,applicantMapped:false,message:'legacy config absent'},
 async inspectOrderPayment(){return {ready,message:ready?'已就绪':'缺少审批发起权限',applicantMapped:bound,blockingReasons:ready?[]:['缺少审批发起权限'],formFingerprint:'fixture-definition'};},
 async inspectDefinition(){return {fields:[]};},
 async create(doc:any){
  if(rejectCreate)throw new SubmissionRejected('synthetic upload or permission rejection');
  sends++;assert.equal(doc.orderPayment.applicantId,'admin');assert.equal(doc.orderPayment.applicantOpenId,'ou_fixture');
  assert(!sent.has(doc.requestId),'repeated creation reached provider');
  const code='synthetic-'+sends;sent.set(doc.requestId,code);
  if(timeout)throw Error('accepted before connection timeout');
  return code;
 },
 async read(doc:any){if(hideRemote)return null;const instanceCode=sent.get(doc.requestId);return instanceCode?{instanceCode,status,archiveSourceId:'archive'}:null;}
}) as any;
const deps={provider,applicant:applicant as any};
function request(body?:any,who='admin',order='order-one',key:string=randomUUID()){
 const headers=new Headers({Host:'localhost:3000',Origin:base,Cookie:'taproom_session='+cookies[who],'Idempotency-Key':key});
 if(body!==undefined)headers.set('Content-Type','application/json');
 return new Request(base+'/api/procurement/order-approvals?orderId='+order,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});
}
const fail=async(job:Promise<unknown>,code:number)=>{try{await job;assert.fail('expected rejection');}catch(error){assert.equal(invoiceError(error).status,code,String(error));}};
const save=(version=0,extra:any={})=>({action:'save',orderId:'order-one',revision:0,version,paymentDate:'2026-11-15',settlementTerms:'cash',attachmentKey:'import:source-one',confirmed:true,...extra});
async function call(input:any,who='admin',key?:string){return(await mutateOrderPayment(request(input,who,input.orderId,key),deps)).json();}
try{
 await test('整单实付必须已批准且完整足额；被拒无实付释放占用',()=>{
  const doc:any={_id:'synthetic',orderPayment:{orderId:'fixture'},status:'matched',rows:[{allocations:[{purchaseId:'one',quantity:2,amountCents:2500},{purchaseId:'two',quantity:1,amountCents:3000}]}]};
  const full=[{purchaseId:'one',settled:2,amountCents:2500},{purchaseId:'two',settled:1,amountCents:3000}];
  assert.throws(()=>assertApprovedWholeOrderPayment(doc,full),/先完成/);
  doc.status='approved';
  assert.throws(()=>assertApprovedWholeOrderPayment(doc,full.slice(0,1)),/整单一次/);
  assert.throws(()=>assertApprovedWholeOrderPayment(doc,[{...full[0],amountCents:500},full[1]]),/整单一次/);
  assert.doesNotThrow(()=>assertApprovedWholeOrderPayment(doc,full));
  doc.payments=[{allocations:[]}];assert.throws(()=>assertApprovedWholeOrderPayment(doc,full),/已登记/);
  doc.status='rejected';doc.payments=[];assert.deepEqual(invoiceBalances(doc),[]);
  doc.payments=[{allocations:[{purchaseId:'one',settled:1,amountCents:1000}]}];assert.equal(invoiceBalances(doc)[0].paidCents,1000);
 });
 await test('已全取消明细保留快照但不阻断其余有效明细整单申请',()=>{
  const lines:any[]=[{id:'cancelled',supplierId:'s',beerId:'',liters:20,count:1,purchasePrice:'',paymentStatus:'unpaid',settlementTerms:'cash',booking:{cancelled:1}},{id:'active',supplierId:'s',beerId:'beer',liters:20,count:2,purchasePrice:'50.00',paymentStatus:'unpaid',settlementTerms:'cash'}];
  const snap=orderPaymentSnapshot(lines,new Map([['beer','合成']]));
  assert.deepEqual(snap.blockers,[]);assert.equal(snap.totalCents,10000);assert.equal(snap.rows.length,1);assert.equal(snap.rows[0].id,'active');assert.equal(snap.lines.length,2);
  const empty=orderPaymentSnapshot([lines[0]],new Map());assert(empty.blockers.length);assert.equal(empty.rows.length,0);
 });
 await test('历史确认预订共享每桶实付价，审批保留原始快照、取消数量与价格来源',()=>{
  const orderId='order-557498e9-afae-4049-9cdd-be94abd18056',names=new Map([['beer','合成酒款']]);
  const line=(id:string,price:string)=>({id,orderRef:{id:orderId,number:'预订-合成',lineId:id},supplierId:'s',beerId:'beer',liters:20,
   count:2,purchasePrice:'',paymentStatus:'unpaid',settlementTerms:'cash',
   booking:{orderDate:'2026-12-04',labelPrice:price,originalQuantity:2,cancelled:0,settled:0,history:[]}});
  const lines:any[]=[line('1','12.51'),line('2','23.40')];
  lines[1].booking.cancelled=1;
  const before=structuredClone(lines);
  const snap=orderPaymentSnapshot(lines,names);
  assert.deepEqual(snap.blockers,[]);assert.equal(snap.totalCents,4842);
  assert.equal(snap.snapshotHash,'7ede0997c9b852142596900a922840a8adc745bcfa9def96cd40d5e12a777f4e','existing approval snapshot must stay valid');
  assert.deepEqual(snap.rows.map(r=>r.amountCents),[2502,2340]);
  assert(snap.lines.every(r=>r.priceSource==='booking'));assert.deepEqual(lines,before);
  assert.equal(orderPaymentSnapshot([...lines].reverse(),names).snapshotHash,snap.snapshotHash);
  lines[0].booking.labelPrice='12.52';
  assert.notEqual(orderPaymentSnapshot(lines,names).snapshotHash,snap.snapshotHash);
  lines[0].purchasePrice='12.51';
  const mixed=orderPaymentSnapshot(lines,names);
  assert.deepEqual(mixed.blockers,[]);assert.equal(mixed.totalCents,4842);
  assert.equal(mixed.lines[0].priceSource,undefined);assert.notEqual(mixed.snapshotHash,snap.snapshotHash);
  for(const patch of [{purchasePrice:'0'},{purchasePrice:'?'},{paymentStatus:'paid'},{sourceItem:{submissionId:'other'}},
    {orderRef:{...lines[1].orderRef,id:'order-legacy:2'}},{orderRef:{...lines[1].orderRef,lineId:'1'}},
    ...[{labelPrice:''},{labelPrice:'0'},{labelPrice:'1.001'},{sourceKind:'seasonal-workbook'},{sourcePaymentStatus:'已付款'},
      {checkedCents:2340,checkedQuantity:1},{checkedQuantity:0},{settled:1},{history:[{kind:'payment'}]},{originalQuantity:3}]
      .map(fields=>({booking:{...lines[1].booking,...fields}}))]){
   const rejected=orderPaymentSnapshot([lines[0],{...lines[1],...patch}],names);
   assert(rejected.blockers.length,JSON.stringify(patch));assert.equal(rejected.lines[1].priceSource,undefined);
  }
  assert(orderPaymentSnapshot(lines,new Map()).blockers.length);
  assert(orderPaymentSnapshot([lines[0],{...lines[1],supplierId:'other'}],names).blockers.length);
 });
 await test('整单申请保存、真实路由权限、原件归属、并发提交与未知回执恢复',async()=>{
  const state=initial('admin');
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
  for(const id of ['admin','reader','other']){
   await db.collection('users').insertOne({_id:id as any,username:id,role:id==='reader'?'staff':'admin',templateId:'readonly',allow:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});
   cookies[id]=await createSession(id);
  }
  await db.collection('suppliers').insertMany([{_id:'supplier' as any,name:'合成供货商',status:'active',version:1},{_id:'foreign' as any,name:'其他供货商',status:'active',version:1}]);
  for(const [id,price,count] of [['one','12.50',2],['two','30.00',1]] as const){
   await db.collection('beers').insertOne({_id:('beer-'+id) as any,id:'beer-'+id,name:'合成酒款 '+id});
   await db.collection('purchases').insertOne({_id:id as any,id,supplierId:'supplier',supplierName:'合成供货商',beerId:'beer-'+id,count,liters:20,purchasePrice:price,paymentStatus:'unpaid',receiptIds:[],settlementTerms:'cash',orderRef:{id:'order-one',number:'ORD-001',lineId:id}});
  }
  const bytes=await sharp({create:{width:3,height:3,channels:3,background:'red'}}).png().toBuffer();
  const {createHash}=await import('node:crypto'),digest=createHash('sha256').update(bytes).digest('hex');
  await db.collection('purchase_import_sources').insertOne({_id:'source-one' as any,name:'供应商原单.png',mimeType:'image/png',sha256:digest,imageBase64:bytes.toString('base64'),registered:{purchaseIds:['one','two']}});
  await fail(readOrderPayment(request(undefined,'reader'),deps),403);
  let page=await(await readOrderPayment(request(),deps)).json();
  assert.equal(page.order.totalCents,5500);assert.equal(page.order.lines.length,2);assert.equal(page.invoice,null);assert.equal(page.capability.ready,false);assert.equal(page.attachments.length,1);
  assert.equal(await db.collection('booking_payment_invoices').countDocuments(),0,'GET must not create an invoice');
  await fail(call(save(0,{rows:[]})),400);
  await fail(call(save(0,{attachmentKey:'import:unrelated'})),409);
  await fail(call(save(0,{paymentDate:'2026-02-31'})),400);
  await fail(call(save(0,{revision:1})),409);
  const key=randomUUID();page=await call(save(), 'admin',key);
  assert.equal(page.invoice.status,'matched');assert.equal(page.invoice.rows.length,2);
  assert.equal(page.invoice.rows.reduce((n:number,r:any)=>n+r.amountCents,0),5500);
  assert.equal((await call(save(),'admin',key)).invoice.version,page.invoice.version);
  await fail(call(save(0,{paymentDate:'2026-11-16'}),'admin',key),409);
  const stored=await db.collection('booking_payment_invoices').findOne({_id:orderPaymentId('order-one') as any});
  assert(stored?.orderPayment);assert.equal(stored.orderPayment.applicantId,'admin');
  await fail(mutateBookingInvoice(request({action:'save',id:page.invoice.id,version:page.invoice.version,rows:[]})),400);
  await fail(mutateBookingInvoice(request({action:'saveDraft',id:page.invoice.id,version:page.invoice.version,rows:[]})),409);
  await fail(mutateBookingInvoice(request({action:'submit',id:page.invoice.id,version:page.invoice.version}),{provider}),400);
  const operation={action:'submit',orderId:'order-one',id:page.invoice.id,version:page.invoice.version,confirmed:true};
  await fail(call(operation),503);assert.equal(sends,0);
  await fail(call(operation,'other'),403);assert.equal(sends,0);
  ready=true;
  await db.collection('purchases').updateOne({id:'one'},{$set:{purchasePrice:'13.00'}});
  await fail(call(operation),409);assert.equal(sends,0);
  await db.collection('purchases').updateOne({id:'one'},{$set:{purchasePrice:'12.50'}});
  bound=false;await fail(call(operation),409);bound=true;
  const concurrent=await Promise.all([call(operation),call(operation)]);
  assert.equal(sends,1);
  const unknown=concurrent.find(p=>p.invoice.status==='unknown');assert(unknown);
  page=await call({...operation,version:unknown.invoice.version});
  assert.equal(page.invoice.status,'submitted');assert.equal(sends,1);
  assert(page.invoice.approvalUrl.startsWith('https://applink.feishu.cn/client/mini_program/open?'));
  status='approved';page=await call({...operation,action:'refresh',version:page.invoice.version});
  assert.equal(page.invoice.status,'approved');
  assert.equal(await db.collection('purchases').countDocuments({paymentStatus:'paid'}),0,'approval does not pay or create inventory');
  assert.equal(await db.collection('kegs').countDocuments(),0);
  status='rejected';page=await call({...operation,action:'refresh',version:page.invoice.version});
  assert.equal(page.invoice.status,'rejected');
  page=await call(save(page.invoice.version,{attachmentKey:'saved'}));
  assert.equal(page.invoice.status,'matched');assert.equal(page.invoice.attempts.length,1);
  timeout=false;
  page=await call({...operation,version:page.invoice.version});assert.equal(page.invoice.status,'submitted');assert.equal(sends,2);
  assert.equal(external,0);
 });
 await test('整单约束：已付款、跨供应商、酒款未关联及其他申请占用均阻止',async()=>{
  await db.collection('booking_payment_invoices').deleteMany({});
  await db.collection('purchases').updateOne({id:'one'},{$set:{paymentStatus:'paid'}});
  let page=await(await readOrderPayment(request(),deps)).json();assert(page.blockingReasons.length);
  await fail(call(save()),409);
  await db.collection('purchases').updateOne({id:'one'},{$set:{paymentStatus:'unpaid',supplierId:'foreign'}});
  await fail(call(save()),409);
  await db.collection('purchases').updateOne({id:'one'},{$set:{supplierId:'supplier',beerId:''}});
  await fail(call(save()),409);
  await db.collection('purchases').updateOne({id:'one'},{$set:{beerId:'beer-one'}});
  await db.collection('booking_payment_invoices').insertOne({_id:'other-invoice' as any,status:'matched',rows:[{allocations:[{purchaseId:'one',quantity:1,amountCents:1250}]}]});
  await fail(call(save()),409);
  assert.equal(external,0);
 });
 await test('未知提单回执不能因重试预提交失败降为可重新建单；旧入口受保护',async()=>{
  await db.collection('booking_payment_invoices').deleteMany({});
  const prepared=await call(save());
  await fail(requireOrderApprovalPaymentEntry(db,['one']),409);
  await requireOrderApprovalPaymentEntry(db,['unrelated']);
  const id=prepared.invoice.id,prior=await db.collection('booking_payment_invoices').findOne({_id:id as any});
  await db.collection('booking_payment_invoices').updateOne({_id:id as any},{$set:{status:'unknown'}});
  hideRemote=true;rejectCreate=true;
  const recovered=await call({action:'submit',orderId:'order-one',id,version:prepared.invoice.version,confirmed:true});
  assert.equal(recovered.invoice.status,'unknown');
  const after=await db.collection('booking_payment_invoices').findOne({_id:id as any});
  assert.equal(after?.requestId,prior?.requestId);
  await fail(call(save(recovered.invoice.version)),409);
  assert.equal(external,0);
 });
 await test('真实实付路由：审批后收货仍可整单入账，并发或重复第二笔不增加实付事实',async()=>{
  const {readStore}=await import('../db/store');
  const orders=await import('../app/api/procurement/orders/route');
  const store=await import('../app/api/store/route');
  const {recordBookingPayment,readBookingPayments}=await import('../lib/booking-payments-db');
  for(const c of await db.collections())await c.deleteMany({});
  const state=initial('admin');
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
  for(const id of ['admin','reader']){
   await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});
   cookies[id]=await createSession(id);
  }
  await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供货商',status:'active',version:1,beerIds:['fixed-normal','fixed-chat'],settlementTerms:'cash'});
  const req=(path:string,body?:any,key:string=randomUUID())=>new Request(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+cookies.admin,'Content-Type':'application/json','Idempotency-Key':key},body:body===undefined?undefined:JSON.stringify(body)});
  const body=async(response:Response,code=200)=>{assert.equal(response.status,code,await response.clone().text());return response.json();};
  const line=(beerId:string,count:number,price:string)=>({beerId,supplierId:'supplier',supplierVersion:1,liters:20,count,purchasePrice:price,labelPrice:price,expectedArrival:'2026-11',logistics:'reserved',settlementTerms:'cash'});
  const created=await body(await orders.POST(req('/api/procurement/orders',{number:'收货后整单实付回归',revision:0,confirmed:true,orderDate:'2026-11-15',orderNote:'synthetic',lines:[line('fixed-normal',2,'12.50'),line('fixed-chat',1,'30.00')]})));
  const orderId=created.result.orderId,purchaseIds=created.result.purchaseIds;
  const png=await sharp({create:{width:3,height:3,channels:3,background:'blue'}}).png().toBuffer();
  const {createHash}=await import('node:crypto'),digest=createHash('sha256').update(png).digest('hex');
  await db.collection('purchase_import_sources').insertOne({_id:'received-order-source' as any,name:'合成原单.png',mimeType:'image/png',sha256:digest,imageBase64:png.toString('base64'),registered:{purchaseIds}});
  ready=true;timeout=false;hideRemote=false;rejectCreate=false;status='submitted';bound=true;
  let page=await(await readOrderPayment(request(undefined,'admin',orderId),deps)).json();
  page=await call({action:'save',orderId,revision:page.revision,version:0,paymentDate:'2026-11-15',settlementTerms:'cash',attachmentKey:'import:received-order-source',confirmed:true});
  const approval={orderId,id:page.invoice.id,version:page.invoice.version,confirmed:true};
  page=await call({...approval,action:'submit'});
  status='approved';
  page=await call({...approval,version:page.invoice.version,action:'refresh'});
  assert.equal(page.invoice.status,'approved');
  // Receipts change revision, receiptIds and logistics, but never the approved purchase amount.
  for(const purchaseId of purchaseIds){
   const snap=await readStore('admin'),purchase=snap.state.purchases.find(p=>p.id===purchaseId)!;
   await body(await store.POST(req('/api/store',{type:'purchaseReceive',payload:{purchaseId,count:purchase.count,confirmed:true},revision:snap.revision})));
  }
  const received=await readStore('admin');
  assert.equal(received.state.kegs.length,3);
  assert(received.state.purchases.every(p=>p.receiptIds.length===p.count&&p.paymentStatus==='unpaid'));
  const ledger=await body(await readBookingPayments(req('/api/procurement/booking-payments?id='+page.invoice.id)));
  const input={id:page.invoice.id,revision:ledger.revision,version:ledger.version,confirmed:true,note:'合成银行水单，全额付清',amountCents:5500,allocations:ledger.lines.map((l:any)=>({purchaseId:l.purchaseId,amountCents:l.amountCents-l.paidCents,settled:l.quantity-l.settled})),proof:{name:'synthetic-transfer.png',type:'image/png',dataBase64:png.toString('base64')}};
  const keys=[randomUUID(),randomUUID()];
  const concurrent=await Promise.all(keys.map(key=>recordBookingPayment(req('/api/procurement/booking-payments',input,key))));
  assert.equal(concurrent.filter(r=>r.status===200).length,1,await Promise.all(concurrent.map(r=>r.clone().text())).then(v=>v.join('\n')));
  assert.equal(concurrent.filter(r=>r.status===409).length,1);
  const winner=concurrent.findIndex(r=>r.status===200);
  assert.equal((await body(await recordBookingPayment(req('/api/procurement/booking-payments',input,keys[winner])))).reused,true);
  const after=await readStore('admin'),saved=await db.collection('booking_payment_invoices').findOne({_id:page.invoice.id});
  assert.equal(saved?.payments.length,1);
  assert.equal(saved?.payments[0].amountCents,5500);
  assert.equal(await db.collection('booking_payment_proofs').countDocuments({invoiceId:page.invoice.id}),1);
  assert.equal(after.state.kegs.length,received.state.kegs.length);
  assert(after.state.purchases.every(p=>p.paymentStatus==='paid'&&p.paymentRecords?.length===1));
  assert.equal(after.state.purchases.reduce((total,p)=>total+p.paymentRecords!.reduce((n,r)=>n+r.amountCents,0),0),5500);
  const repeated={...input,revision:after.revision,version:saved!.version};
  await body(await recordBookingPayment(req('/api/procurement/booking-payments',repeated)),409);
  assert.equal((await db.collection('booking_payment_invoices').findOne({_id:page.invoice.id}))?.payments.length,1);
  assert.equal(external,0);
 });
}finally{
 globalThis.fetch=realFetch;
 await db.dropDatabase();await client.close();
}

