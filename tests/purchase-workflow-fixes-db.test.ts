import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'explicit loopback test replica set required');
const database='taproom_purchase_fixes_test_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');const {readStore}=await import('../db/store');const {createSession,actor}=await import('../lib/auth');
const orders=await import('../app/api/procurement/orders/route');const store=await import('../app/api/store/route');
const {preparationBeerForm,preparationBeerSave}=await import('../lib/preparation-beer');
const {savePreparationDraft,readPreparationDraft}=await import('../lib/preparation-drafts');
const {createSystemAssistantHandlers}=await import('../lib/system-assistant');
const {savePurchaseImportSource}=await import('../lib/purchase-import-db');const imports=await import('../app/api/procurement/imports/[id]/confirm/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';let tokens:Record<string,string>={};let externalCalls=0;const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{externalCalls++;throw Error('No external services in purchase fixes regression');};
const handlers=createSystemAssistantHandlers({modelStatus:()=>({configured:false,provider:'disabled'} as any),audio:()=>null as any,image:()=>false as any});
const permissions=['purchase.view','purchase.edit','purchase.pay','beer.view','supplier.view','beer.edit','supplier.edit'];
const existing=()=>({beerId:'fixed-normal',supplierId:'supplier',supplierVersion:2,liters:20,count:1,purchasePrice:'680',logistics:'reserved',settlementTerms:'monthly'});
const missing=(name='补录新酒',supplier='补录新供货方')=>({...existing(),beerId:'',supplierId:'',supplierVersion:0,settlementTerms:'',newBeer:{name,brewery:'合成酒厂'},newSupplier:{name:supplier}});
const correction=()=>({occurredAt:new Date(Date.now()-60_000).toISOString(),businessDay:initial('owner').businessDay,correctionReason:'闭店后核对原单补录'});
function req(body:unknown,who='developer',key=randomUUID(),path='/api/store'){return new Request(base+path,{method:'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key,'X-System-Assistant-User-Id':who},body:JSON.stringify(body)});}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function fixture(closed=true){for(const collection of await db.collections())await collection.deleteMany({});const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:closed?[state.businessDay]:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));await db.collection('permission_templates').insertOne({_id:'manager' as any,name:'测试店长',permissions:[],version:1});tokens={};for(const id of ['developer','owner','writer','historian']){await db.collection('users').insertOne({_id:id as any,username:id,role:id==='owner'?'admin':'staff',accountType:id==='developer'?'developer':'internal',templateId:id==='historian'||id==='writer'?'manager':'readonly',passwordVersion:0,permissionVersion:0,allow:id==='owner'?[]:[...permissions,...(id==='historian'?['history.write']:[])]});tokens[id]=await createSession(id);}await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成已有供应商',status:'active',version:2,settlementTerms:'monthly'});}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();assert.equal(externalCalls,0);});}
function manual(payload:unknown,revision=0,type='purchaseCreate',who='developer',key=randomUUID()){return store.POST(req({type,payload,revision},who,key));}
const body=(lines:unknown[],revision=0,correctionFields:unknown={})=>({number:'闭店采购核对单',confirmed:true,revision,lines,...correctionFields as object});
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','suppliers','purchases','kegs','keg_events','idempotency_requests','permission_audit'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
try{await createIndexes(db);
 await scenario('closed single purchase, edit and payment record the same explicit audit time/day/reason without stock',async()=>{
  await output(await manual(existing()),400);assert.equal((await readStore('owner')).revision,0);
  const audit=correction(),created=await output(await manual({...missing(),...audit})),purchase=created.state.purchases[0];assert.equal(created.state.beers.length,5);assert.equal(created.state.kegs.length,0);assert.equal(await db.collection('suppliers').countDocuments(),2);
  await output(await manual({...existing(),beerId:purchase.beerId,supplierId:purchase.supplierId,supplierVersion:1,settlementTerms:'',count:2,purchaseId:purchase.id,expectedUpdatedAt:purchase.updatedAt,...audit},1,'purchaseUpdate'));
  const latest=(await readStore('owner')).state.purchases[0];await output(await manual({purchaseId:latest.id,expectedUpdatedAt:latest.updatedAt,paymentStatus:'paid',...audit},2,'purchasePayment'));
  const snap=await readStore('owner');assert.equal(snap.state.kegs.length,0);assert.equal(snap.state.purchases[0].paymentStatus,'paid');assert(snap.state.events.every(event=>event.occurredAt===audit.occurredAt&&event.day===audit.businessDay&&event.reason===audit.correctionReason));
 });
 await scenario('history and master permissions are enforced for manual and multi-line transactions',async()=>{
  const before=await snapshot();await output(await manual({...missing(),...correction()},0,'purchaseCreate','writer'),403);await output(await orders.POST(req(body([missing()],0,correction()),'writer')),403);assert.deepEqual(await snapshot(),before);
  const created=await output(await orders.POST(req(body([missing()],0,correction()),'historian')));assert.equal(created.result.createdBeerIds.length,1);assert.equal(created.result.createdSupplierIds.length,1);assert.equal((await readStore('owner')).state.kegs.length,0);
 });
 await scenario('single-beer registration adds the chosen supplier link without editing other master fields',async()=>{
  const before=await db.collection('suppliers').findOne({_id:'supplier' as any});
  assert(before);
  const created=await output(await manual({...existing(),...correction()},0,'purchaseCreate','historian'));
  assert.equal(created.state.purchases.length,1);
  assert.equal(created.state.kegs.length,0);
  const supplier=await db.collection('suppliers').findOne({_id:'supplier' as any});
  assert(supplier);
  assert.deepEqual(supplier.beerIds,['fixed-normal']);
  assert.equal(supplier.version,before.version+1);
  assert.equal(supplier.settlementTerms,before.settlementTerms);
  assert.equal(supplier.name,before.name);
 });
 await scenario('explicit preparation of an existing order records its exact pair only after the beer save succeeds',async()=>{
  const created=await output(await manual({...existing(),...correction()})),purchase=created.state.purchases[0];
  const beer=created.state.beers.find((b:any)=>b.id===purchase.beerId);
  const suppliers=db.collection('suppliers');
  await suppliers.updateOne({_id:purchase.supplierId},{$set:{beerIds:[]}});
  const save={...beer,...correction(),abv:'5',preparationPurchase:{purchaseId:purchase.id,supplierId:purchase.supplierId}};
  await output(await manual({...save,preparationPurchase:{...save.preparationPurchase,supplierId:'other'}},created.revision,'beerSave'),400);
  assert.deepEqual((await suppliers.findOne({_id:purchase.supplierId}))?.beerIds,[]);
  const updated=await output(await manual({...save,...correction()},created.revision,'beerSave'));
  assert.deepEqual((await suppliers.findOne({_id:purchase.supplierId}))?.beerIds,[beer.id]);
  assert.deepEqual(updated.state.purchases,created.state.purchases);
 });
 await scenario('multi-line drafts preserve independent beers and deduplicate exact normalized masters atomically',async()=>{
  const audit=correction(),input=body([missing('新酒 Ａ','合成 新供应商'),missing('新酒 A','合成 新供应商'),missing('另一款','另一供应商')],0,audit),key=randomUUID();
  const created=await output(await orders.POST(req(input,'developer',key)));assert.equal(created.result.createdBeerIds.length,2);assert.equal(created.result.createdSupplierIds.length,2);const snap=await readStore('owner');assert.equal(snap.state.purchases.length,3);assert.equal(snap.state.purchases[0].beerId,snap.state.purchases[1].beerId);assert.equal(snap.state.kegs.length,0);assert(snap.state.events.every(event=>event.occurredAt===audit.occurredAt));
  const saved=await snapshot();assert.equal((await output(await orders.POST(req(input,'developer',key)))).reused,true);assert.deepEqual(await snapshot(),saved);await output(await orders.POST(req({...input,correctionReason:'变化的原因'},'developer',key)),409);assert.deepEqual(await snapshot(),saved);
 });
 await scenario('one stale supplier or invalid line rolls back all manual and multi-line master creation',async()=>{
  const before=await snapshot();await output(await orders.POST(req(body([missing(),{...existing(),supplierVersion:1}],0,correction()))),400);assert.deepEqual(await snapshot(),before);await output(await manual({...missing(),count:0,...correction()}),400);assert.deepEqual(await snapshot(),before);
 });
 await scenario('concurrent normalized supplier creation cannot leave a partial manual master or purchase',async()=>{
  const before=await snapshot(),original=Collection.prototype.findOneAndUpdate;let injected=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!injected&&this.dbName===database&&this.collectionName==='store_meta'){injected=true;await db.collection('suppliers').insertOne({_id:'concurrent' as any,name:'补录新供货方',status:'active',version:1,settlementTerms:''});await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}});}return original.apply(this,args as any);} as typeof original;
  try{const response=await manual({...missing(),...correction()});assert([400,409].includes(response.status),await response.text());}finally{Collection.prototype.findOneAndUpdate=original;}assert(injected);const after=await snapshot();for(const key of ['beers','purchases','kegs','keg_events','idempotency_requests','permission_audit'])assert.deepEqual(after[key],before[key],key);assert.equal(after.suppliers.length,2);
 });
 await scenario('image confirmation binds correction fields to the original atomic receipt and replay fingerprint',async()=>{
  const user=await actor(req({}));assert(user);const bytes=Buffer.from('synthetic archived bytes'),source=await savePurchaseImportSource(user,{bytes,mimeType:'image/png',name:'合成补录.png',sha256:createHash('sha256').update(bytes).digest('hex'),text:'历史文字原样保留'});
  const row={...missing(),sourceRowId:'one',settlementOverrideConfirmed:false,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true},input={confirmed:true,revision:0,rows:[row],...correction()},key=randomUUID(),context={params:Promise.resolve({id:source._id})};
  const created=await output(await imports.POST(req(input,'developer',key),context));assert.equal(created.state.beers.length,5);assert.equal(created.state.kegs.length,0);assert(created.state.events.every((event:any)=>event.occurredAt===input.occurredAt));const replay=await output(await imports.POST(req(input,'developer',key),context));assert.deepEqual(replay.result.purchaseIds,created.result.purchaseIds);await output(await imports.POST(req({...input,correctionReason:'不能换原因'},'developer',key),context),409);
 });
 await scenario('closed preparation information preserves correction in its private draft and original beerSave audit',async()=>{
  const snap=await readStore('owner'),beer=snap.state.beers[0],audit=correction(),forms={...preparationBeerForm(beer),abv:'0',description:'闭店后已核对的资料',informationLocalTime:audit.occurredAt.slice(0,16),informationOccurredAt:audit.occurredAt,informationBusinessDay:audit.businessDay,informationCorrectionReason:audit.correctionReason},user=await actor(req({}));assert(user);
  const draft=await savePreparationDraft(user,{key:'purchase:synthetic-closed-preparation',expectedVersion:0,payload:{activeStage:'information',beerId:beer.id,forms}},randomUUID());assert.equal((await readPreparationDraft(user,draft.key))!.payload.forms.informationCorrectionReason,audit.correctionReason);
  const payload=preparationBeerSave(beer,forms);await output(await manual(payload,0,'beerSave','writer'),403);await output(await manual({...payload,correctionReason:''},0,'beerSave'),400);const saved=await output(await manual(payload,0,'beerSave'));assert.equal(saved.state.beers[0].catalog['2'],forms.description);const event=saved.state.events.at(-1);assert.equal(event.occurredAt,audit.occurredAt);assert.equal(event.day,audit.businessDay);assert.equal(event.reason,audit.correctionReason);assert.equal(saved.state.kegs.length,0);
 });
 await scenario('history permission revoked at multi-line commit rolls back every master and order line',async()=>{
  const before=await snapshot(),original=Collection.prototype.findOneAndUpdate;let injected=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!injected&&this.dbName===database&&this.collectionName==='store_meta'){injected=true;await db.collection('users').updateOne({_id:'historian' as any},{$pull:{allow:'history.write'} as any,$inc:{permissionVersion:1}});}return original.apply(this,args as any);} as typeof original;
  try{await output(await orders.POST(req(body([missing('撤权甲'),missing('撤权乙')],0,correction()),'historian')),403);}finally{Collection.prototype.findOneAndUpdate=original;}assert(injected);assert.deepEqual(await snapshot(),before);
 });
 for(const sameKey of [true,false])await scenario(`simultaneous multi-line new-master confirmations ${sameKey?'reuse one idempotent receipt':'allow one CAS winner without partial records'}`,async()=>{
  const original=Collection.prototype.findOneAndUpdate,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let attempts=0;const key=randomUUID(),input=body([missing('并发新酒甲'),missing('并发新酒乙')],0,correction());
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='store_meta'&&args[0]?.revision===0){attempts++;if(attempts<=2){if(attempts===2)entered.resolve();await release.promise;}}return original.apply(this,args as any);} as typeof original;
  const pending=Promise.all([orders.POST(req(input,'developer',key)),orders.POST(req(input,'developer',sameKey?key:randomUUID()))]);let timer:ReturnType<typeof setTimeout>|undefined;
  try{await Promise.race([entered.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Both multi-line confirmations must reach CAS')),10000);})]);release.resolve();const responses=await pending;assert.deepEqual(responses.map(response=>response.status).sort(),sameKey?[200,200]:[200,409]);const success=await responses.find(response=>response.status===200)!.json(),snap=await readStore('owner');assert.equal(snap.revision,1);assert.equal(snap.state.beers.length,6);assert.equal(snap.state.purchases.length,2);assert.equal(snap.state.kegs.length,0);assert.equal(await db.collection('suppliers').countDocuments(),2);assert.equal(success.result.createdBeerIds.length,2);assert.equal(success.result.createdSupplierIds.length,1);assert.equal(new Set(snap.state.purchases.map(purchase=>purchase.orderRef!.id)).size,1);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);
  }finally{clearTimeout(timer);release.resolve();Collection.prototype.findOneAndUpdate=original;await pending.catch(()=>{});}
 });
 await scenario('signed document review includes closed-day correction, rejects tampering and reuses its confirmed receipt',async()=>{
  const audit=correction(),input={mode:'purchase_document_preview',documentKey:randomUUID(),number:'签名补录单',lines:[{id:'one',beer:'',supplier:'',newBeer:missing().newBeer,newSupplier:missing().newSupplier,count:1,liters:20,purchasePrice:'680'}],...audit};
  const preview=await output(await handlers.POST(req(input)));assert.equal(preview.proposal.command.payload.occurredAt,audit.occurredAt);assert.equal(preview.proposal.command.payload.correctionReason,audit.correctionReason);
  await output(await handlers.POST(req({mode:'execute',token:preview.proposal.token,confirmed:true,correctionReason:'签名外篡改'})),400);const result=await output(await handlers.POST(req({mode:'execute',token:preview.proposal.token,confirmed:true})));assert.equal(result.result.createdBeerIds.length,1);const snap=await readStore('owner');assert(snap.state.events.every(event=>event.occurredAt===audit.occurredAt&&event.reason===audit.correctionReason));assert.equal(snap.state.kegs.length,0);const repeated=await output(await handlers.POST(req({mode:'execute',token:preview.proposal.token,confirmed:true})));assert.equal(repeated.reused,true);
 });
}finally{globalThis.fetch=originalFetch;await db.dropDatabase();await client.close();}
