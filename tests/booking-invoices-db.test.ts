import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {test} from 'node:test';

const uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'explicit isolated loopback replica required');
const database='taproom_booking_invoice_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {createSession,passwordHash}=await import('../lib/auth');
const {bookingInvoiceFile,mutateBookingInvoice,listBookingInvoices,invoiceError}=await import('../lib/booking-invoice-db');
const {bookingApprovalProvider}=await import('../lib/booking-approval-client');
const {checkRows}=await import('../lib/booking-invoice');
const db=await getDb(),client=await getClient();
const base='http://localhost:3000',cookies:Record<string,string>={};
const denied=async(fn:Promise<any>,status:number)=>{try{await fn;}catch(e){assert.equal(invoiceError(e).status,status,String(e));return;}assert.fail('expected rejection')};
const form={applicants:{admin:'ou_synthetic'},amount:{id:'amount',type:'amount',currency:'CNY'},supplier:{id:'supplier',type:'radioV2',options:{s:'synthetic-supplier-option'}},attachment:{id:'attachment',type:'attachmentV2'},details:{id:'details',name:{id:'name',type:'input'},amount:{id:'lineAmount',type:'number'},order:{id:'order',type:'input'}}};
const env={FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'booking-fixture',FEISHU_APP_SECRET:'synthetic',FEISHU_TENANT_KEY:'synthetic',FEISHU_PURCHASE_APPROVAL_CODE:'purchase',FEISHU_PAYMENT_APPROVAL_CODE:'payment',FEISHU_PAYMENT_SUBMISSION_CONFIG:JSON.stringify(form)};
let sends=0,uploads=0,reads=0,external=0,providerStatus='PENDING',simulateTimeout=true;
const oldFetch=globalThis.fetch;
globalThis.fetch=async()=>{external++;throw Error('fixture forbids real network');};
const instances=new Map<string,string>();
const mock:typeof fetch=async(url,init)=>{
  const path=new URL(String(url)).pathname;
  if(path==='/oauth/v3/token') return Response.json({code:0,access_token:'synthetic',expires_in:1800,scope:'approval:approval:readonly approval:instance'});
  assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic');
  if(path==='/open-apis/approval/v4/approvals/payment')return Response.json({code:0,data:{status:'ACTIVE',node_list:[],form:JSON.stringify([{id:'amount',type:'amount',required:true,name:'金额'}])}});
  if(path==='/approval/openapi/v2/file/upload'){
    assert(init?.body instanceof FormData);
    assert((init.body.get('content') as File).size>0);assert.equal(init.body.get('type'),'attachment');uploads++;
    return Response.json({code:0,data:{code:'synthetic-file'}});
  }
  if(path==='/open-apis/approval/v4/instances'){
    const submitted=JSON.parse(String(init?.body)),fields=JSON.parse(submitted.form);
    assert.equal(submitted.open_id,'ou_synthetic');assert.deepEqual(fields.find((f:any)=>f.id==='attachment').value,['synthetic-file']);
    assert.equal(fields.find((f:any)=>f.id==='supplier').value,'synthetic-supplier-option');assert.equal(fields.find((f:any)=>f.id==='amount').currency,'CNY');
    const details=fields.find((f:any)=>f.id==='details').value;
    assert.equal(details.reduce((n:number,row:any[])=>n+Number(row.find(f=>f.id==='lineAmount').value),0),Number(fields.find((f:any)=>f.id==='amount').value));
    assert(!instances.has(submitted.uuid),'a duplicate create reached the provider');sends++;
    instances.set(submitted.uuid,'code-'+sends);
    if(simulateTimeout)throw Error('accepted then transport timed out');
    return Response.json({code:0,data:{instance_code:instances.get(submitted.uuid)}});
  }
  const id=decodeURIComponent(path.slice(path.lastIndexOf('/')+1));
  const match=[...instances.entries()].find(([k,v])=>id===k||id===v);
  assert(match);reads++;return Response.json({code:0,data:{approval_code:'payment',uuid:match[0],instance_code:match[1],status:providerStatus}});
};
function request(payload?:any,who='admin',suffix=''){
  const headers=new Headers({Host:'localhost:3000',Origin:base,Cookie:'taproom_session='+cookies[who]});
  if(payload!==undefined&&!(payload instanceof FormData))headers.set('Content-Type','application/json');
  return new Request(base+'/api/procurement/booking-invoices'+suffix,{method:payload===undefined?'GET':'POST',headers,body:payload instanceof FormData?payload:payload===undefined?undefined:JSON.stringify(payload)});
}
const deps={provider:(id:string)=>bookingApprovalProvider(id,env,mock),recognize:async()=>{throw Error('OCR intentionally failed');}};
async function upload(color:string){
  const bytes=await sharp({create:{width:2,height:2,channels:3,background:color}}).png().toBuffer();
  const f=new FormData();f.set('supplierId','s');f.set('file',new Blob([Uint8Array.from(bytes)],{type:'image/png'}),'合成付款单.png');
  return (await mutateBookingInvoice(request(f),deps)).json();
}
async function action(doc:any,action:string,rows?:any[]){
  return (await (await mutateBookingInvoice(request({id:doc.id,version:doc.version,action,rows}),deps)).json()).invoice;
}
const row=(id:string,purchaseId:string,amount=91800)=>({id,name:'示例 IPA',liters:20,quantity:1,amountCents:amount,allocations:[{purchaseId,quantity:1,amountCents:amount}]});
try {
  await test('供应商原件、分配、并发占用及审批超时恢复均通过真实路由处理函数和隔离副本集',async()=>{
    const state=initial('admin');
    await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
    for(const id of ['admin','reader']){
      await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});
      cookies[id]=await createSession(id);
    }
    for(const supplierId of ['s','other'])await db.collection('suppliers').insertOne({_id:supplierId as any,name:'合成',status:'active',version:1});
    for(const [id,supplierId,count] of [['p1','s',2],['p2','s',1],['p3','other',1]] as const){
      await db.collection('purchases').insertOne({_id:id as any,id,supplierId,count,beerId:id==='p2'?'other-beer':'beer',liters:20,paymentStatus:'unpaid',orderRef:{number:'ORD-'+id}});
    }
    const diagnostic=await (await mutateBookingInvoice(request({action:'inspectDefinition'}),deps)).json();assert.equal(diagnostic.definition.scopes.create,true);assert.equal(diagnostic.definition.fields[0].mapped,true);assert.equal(uploads,0);assert.equal(sends,0);
    const a=await upload('red');
    assert(a.warning);assert.equal(a.invoice.status,'draft');
    assert.equal((await upload('red')).invoice.id,a.invoice.id);
    assert.equal((await bookingInvoiceFile(request(),a.invoice.id)).status,200);
    await denied(bookingInvoiceFile(request(undefined,'reader'),a.invoice.id),403);
    await denied(mutateBookingInvoice(request({id:a.invoice.id,version:1,action:'save',rows:[]},'reader'),deps),403);
    const draft=await action(a.invoice,'saveDraft',[{...row('r','p1'),allocations:[]}]);
    await denied(action(draft,'save',[{...row('r','p1'),amountCents:123}]),400);
    await denied(action(draft,'save',[row('r','p3')]),409);
    await db.collection('purchases').insertOne({_id:'source-paid' as any,id:'source-paid',supplierId:'s',count:1,beerId:'beer',liters:20,paymentStatus:'paid',purchasePrice:'',booking:{sourceKind:'seasonal-workbook',sourcePaymentStatus:'已付款',settled:1}});
    await denied(action(draft,'save',[row('external','source-paid')]),409);
    await db.collection('purchases').deleteOne({_id:'source-paid' as any});

    const split={...row('r','p1'),quantity:2,amountCents:183600,allocations:[...row('r','p1').allocations,...row('r','p2').allocations]};
    await denied(action(draft,'save',[{...split,confirmAlias:true}]),400);
    const matched=await action(draft,'save',[split]);assert.equal(sends,0);
    const b=(await upload('blue')).invoice,c=(await upload('green')).invoice;
    const conflicts=await Promise.allSettled([action(b,'save',[{...row('r','p1'),confirmAlias:true}]),action(c,'save',[{...row('r','p1'),confirmAlias:true}])]);
    assert.equal(conflicts.filter(c=>c.status==='fulfilled').length,1);
    assert.equal(conflicts.filter(c=>c.status==='rejected'&&invoiceError(c.reason).status===409).length,1);
    const responses=await Promise.all([action(matched,'submit'),action(matched,'submit')]);
    assert.equal(sends,1);assert.equal(uploads,1);
    const unknown=responses.find(d=>d.status==='unknown');assert(unknown);
    const recovered=await action(unknown,'submit');assert.equal(recovered.status,'submitted');assert.equal(reads,1);assert.equal(sends,1);
    assert.equal((await action(unknown,'submit')).instanceCode,recovered.instanceCode);
    providerStatus='APPROVED';const approved=await action(recovered,'refresh');assert.equal(approved.status,'approved');assert(approved.archiveSourceId);
    assert.equal((await db.collection('purchases').find({paymentStatus:'paid'}).toArray()).length,0);
    simulateTimeout=false;const single=conflicts.find(c=>c.status==='fulfilled') as PromiseFulfilledResult<any>;
    const direct=await action(single.value,'submit');assert.equal(direct.status,'submitted');assert.equal(sends,2);assert.equal(uploads,2);
    const listed=await (await listBookingInvoices(request(undefined,'admin','?supplierId=s'))).json();assert.equal(listed.invoices.length,3);assert(!JSON.stringify(listed).includes('dataBase64'));
    const pdf=new FormData();pdf.set('supplierId','s');pdf.set('file',new Blob(['%PDF-1.7  sample %%%%EOF'],{type:'application/pdf'}),'合成.pdf');
    const pdfDoc=await (await mutateBookingInvoice(request(pdf),deps)).json();assert.equal(pdfDoc.invoice.mimeType,'application/pdf');assert.equal(pdfDoc.invoice.rows.length,0);
    assert.equal((await bookingInvoiceFile(request(),pdfDoc.invoice.id)).headers.get('Content-Type'),'application/pdf');
    assert.equal(bookingApprovalProvider('reader',env,mock).capability.ready,false);
    assert.throws(()=>checkRows([row('r','p1'),row('r','p2')],true));assert.equal(external,0);
  });
} finally {
  globalThis.fetch=oldFetch;
  await db.dropDatabase();await client.close();
}

