import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';
import sharp from 'sharp';

assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'purchase master tests require an explicit loopback MongoDB');
const database='taproom_purchase_master_test_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {readStore}=await import('../db/store');
const {actor,createSession}=await import('../lib/auth');
const {savePurchaseImportSource}=await import('../lib/purchase-import-db');
const confirms=await import('../app/api/procurement/imports/[id]/confirm/route');
const statuses=await import('../app/api/procurement/imports/[id]/status/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const originalFetch=globalThis.fetch;let externalCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('No external model or service calls in master creation tests');};
const png=await sharp({create:{width:4,height:4,channels:3,background:'#456'}}).png().toBuffer();
const basePermissions=['purchase.view','purchase.edit','beer.view','supplier.view'];
let tokens:Record<string,string>={};
const context=(id:string)=>({params:Promise.resolve({id})});
function request(path:string,body?:unknown,who='creator',key=randomUUID()){
 return new Request(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function output(response:Response,status=200):Promise<any>{assert.equal(response.status,status,await response.clone().text());return response.json();}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','purchases','suppliers','keg_events','idempotency_requests','permission_audit','purchase_import_sources'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){
 for(const collection of await db.collections())await collection.deleteMany({});
 const state=initial('owner');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
 await db.collection('permission_templates').insertOne({_id:'manager' as any,name:'测试店长',permissions:[],version:1});tokens={};for(const id of ['owner','writer','beerCreator','supplierCreator','creator']){
  const allow=[...basePermissions,...(['beerCreator','creator'].includes(id)?['beer.edit']:[]),...(['supplierCreator','creator'].includes(id)?['supplier.edit']:[])];
  await db.collection('users').insertOne({_id:id as any,username:id,role:id==='owner'?'admin':'staff',templateId:['beerCreator','creator'].includes(id)?'manager':'readonly',allow,deny:[],permissionVersion:0,passwordVersion:0});tokens[id]=await createSession(id);
 }
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成已有供应商',status:'active',beerIds:['fixed-normal'],version:2,settlementTerms:'monthly'});
}
async function source(){const user=await actor(request('/'));assert(user);return savePurchaseImportSource(user,{bytes:png,mimeType:'image/png',name:'合成订购原图.png',sha256:createHash('sha256').update(png).digest('hex'),text:'历史识别原文保持不变'});}
const existing={sourceRowId:'document-row-1',beerId:'fixed-normal',supplierId:'supplier',supplierVersion:2,liters:20,count:1,purchasePrice:'680',logistics:'transit',settlementTerms:'monthly',settlementOverrideConfirmed:false,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true};
const missing={...existing,beerId:'',supplierId:'',supplierVersion:0,settlementTerms:'',newBeer:{name:'合成新增酒款完整版本20L',brewery:''},newSupplier:{name:'合成新增供应商'}};
async function confirm(id:string,rows:unknown[]=[missing],revision=0,who='creator',key=randomUUID()){return confirms.POST(request('/confirm',{revision,confirmed:true,rows},who,key),context(id));}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();assert.equal(externalCalls,0);});}
try{
 await createIndexes(db);assert((await db.admin().command({hello:1})).setName,'master tests require a replica set');
 await scenario('one explicit confirmation atomically creates deduplicated masters and all purchase lines with no inventory',async()=>{
  const original=await source(),before=await snapshot(),rows=[missing,{...missing,sourceRowId:'document-row-2',count:2,liters:30,purchasePrice:''}, {...existing,sourceRowId:'document-row-3'}],key=randomUUID();
  const created=await output(await confirm(original._id,rows,0,'creator',key));
  assert.equal(created.revision,1);assert.equal(created.state.beers.length,5);assert.equal(created.state.kegs.length,0);assert.equal(created.state.purchases.length,3);assert.equal(created.result.createdBeerIds.length,1);assert.equal(created.result.createdSupplierIds.length,1);
  const beer=created.state.beers.find((value:any)=>value.id===created.result.createdBeerIds[0]);assert.equal(beer.name,missing.newBeer.name);assert.equal(beer.brewery,'待核实');assert.equal(beer.style,'待分类');assert.equal(beer.origin,'未知');
  const supplier=await db.collection('suppliers').findOne({_id:created.result.createdSupplierIds[0] as any});assert(supplier);assert.equal(supplier.name,missing.newSupplier.name);assert.equal(supplier.version,1);assert.equal(supplier.settlementTerms,'');assert.deepEqual(supplier.beerIds,[beer.id]);assert.equal(supplier.contact,'');
  const lines=created.state.purchases;assert.equal(lines[0].beerId,lines[1].beerId);assert.equal(lines[0].supplierId,lines[1].supplierId);assert(lines.every((value:any)=>value.paymentStatus==='unpaid'&&value.logistics==='transit'&&value.receiptIds.length===0));assert.equal(lines[1].purchasePrice,'');assert.equal(lines[2].supplierVersion,2);assert.equal(lines[2].settlementTerms,'monthly');assert.equal(new Set(lines.map((value:any)=>value.orderRef.id)).size,1);
  const archived=await db.collection('purchase_import_sources').findOne({_id:original._id});const {registered,...image}=archived!;const {registered:_,...originalImage}=original;assert.deepEqual(image,originalImage);assert.deepEqual(registered.createdBeerIds,created.result.createdBeerIds);
  const saved=await snapshot();const replay=await output(await confirm(original._id,rows,0,'creator',key));assert.deepEqual(replay.result.purchaseIds,created.result.purchaseIds);assert.equal(replay.result.registered,true);assert.deepEqual(await snapshot(),saved);
  const restoredReceipt=await output(await statuses.GET(request('/status',undefined,'writer'),context(original._id)));assert.deepEqual(restoredReceipt.registered.createdSupplierIds,created.result.createdSupplierIds);assert.deepEqual(restoredReceipt.registered.purchaseIds,created.result.purchaseIds);
  await output(await confirm(original._id,[{...missing,count:9}],1),409);assert.deepEqual(await snapshot(),saved);assert.equal(before.beers.length,4);
 });
 await scenario('beer and supplier edit grants are independently required, including at the commit fence',async()=>{
  const original=await source(),before=await snapshot();
  for(const who of ['writer','beerCreator','supplierCreator'])await output(await confirm(original._id,[missing],0,who),403);
  assert.deepEqual(await snapshot(),before);
  const beerOnly={...missing,supplierId:'supplier',supplierVersion:2,settlementTerms:'monthly',newSupplier:undefined};delete beerOnly.newSupplier;
  await output(await confirm(original._id,[beerOnly],0,'beerCreator'));assert.equal((await readStore('owner')).state.beers.length,5);assert.equal(await db.collection('suppliers').countDocuments(),1);
 });
 await scenario('a new supplier can carry a confirmed per-order settlement override without rewriting its blank default',async()=>{
  const original=await source(),before=await snapshot(),supplierOnly={...missing,beerId:'fixed-normal',newBeer:undefined,settlementTerms:'cash'};delete supplierOnly.newBeer;
  await output(await confirm(original._id,[supplierOnly],0,'supplierCreator'),400);assert.deepEqual(await snapshot(),before);
  const created=await output(await confirm(original._id,[{...supplierOnly,settlementOverrideConfirmed:true}],0,'supplierCreator'));
  assert.equal(created.state.beers.length,4);assert.equal(created.state.kegs.length,0);assert.equal(created.state.purchases[0].settlementTerms,'cash');assert.equal(created.state.purchases[0].defaultSettlementTerms,'');
  assert.equal((await db.collection('suppliers').findOne({_id:created.result.createdSupplierIds[0] as any}))!.settlementTerms,'');
 });
 await scenario('invalid nested candidates, dual identities and missing confirmations cannot write partial masters',async()=>{
  const original=await source(),before=await snapshot();
  for(const change of [{newBeer:{name:'',brewery:''}},{newBeer:{name:'合成',brewery:'',id:'forged'}},{newSupplier:{name:'合成',settlementTerms:'monthly'}},{beerId:'fixed-normal'},{supplierId:'supplier'},{supplierVersion:1},{identityConfirmed:false},{packagingConfirmed:false},{priceBasisConfirmed:false}])await output(await confirm(original._id,[{...missing,...change}]),400);
  await output(await confirm(original._id,[missing,{...existing,sourceRowId:'document-row-2',beerId:'missing'}]),400);await output(await confirm(original._id,[missing],99),409);assert.deepEqual(await snapshot(),before);
 });
 await scenario('stale existing supplier versions and ambiguous or inactive same-name masters abort the entire batch',async()=>{
  const original=await source();let before=await snapshot();await output(await confirm(original._id,[missing,{...existing,sourceRowId:'document-row-2',supplierVersion:1}]),409);assert.deepEqual(await snapshot(),before);
  await db.collection('suppliers').insertOne({_id:'inactive' as any,name:missing.newSupplier.name,status:'inactive',version:1,settlementTerms:''});before=await snapshot();await output(await confirm(original._id),400);assert.deepEqual(await snapshot(),before);
  await db.collection('suppliers').deleteOne({_id:'inactive' as any});await db.collection('suppliers').insertMany(['one','two'].map(id=>({_id:id as any,name:missing.newSupplier.name,status:'active',version:1,settlementTerms:''})));before=await snapshot();await output(await confirm(original._id),400);assert.deepEqual(await snapshot(),before);
 });
 await scenario('exact existing candidates are reused while ambiguous beer versions require an explicit choice',async()=>{
  const original=await source(),beer=(await readStore('owner')).state.beers[0];
  const exact={...missing,newBeer:{name:beer.name,brewery:beer.brewery},newSupplier:{name:'合成已有供应商'},settlementTerms:'monthly'};
  const created=await output(await confirm(original._id,[exact]));assert.deepEqual(created.result.createdBeerIds,[]);assert.deepEqual(created.result.createdSupplierIds,[]);assert.equal(created.state.beers.length,4);assert.equal(await db.collection('suppliers').countDocuments(),1);assert.equal(created.state.purchases[0].supplierVersion,2);
  await fixture();const second=await source();await db.collection('beers').insertMany(['甲厂','乙厂'].map((brewery,index)=>({...beer,id:'synthetic-same-name-'+index,_id:('synthetic-same-name-'+index) as any,name:missing.newBeer.name,brewery,order:4+index})));const before=await snapshot();await output(await confirm(second._id),400);assert.deepEqual(await snapshot(),before);
 });
 await scenario('permission revocation at the transactional fence leaves no master, order, registration or audit writes',async()=>{
  const original=await source(),before=await snapshot(),originalUpdate=Collection.prototype.findOneAndUpdate;let injected=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!injected&&this.dbName===database&&this.collectionName==='store_meta'){injected=true;await db.collection('users').updateOne({_id:'creator' as any},{$set:{allow:basePermissions},$inc:{permissionVersion:1}});}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
  try{await output(await confirm(original._id),403);}finally{Collection.prototype.findOneAndUpdate=originalUpdate;}
  assert(injected);assert.deepEqual(await snapshot(),before);
 });
 await scenario('source-marker failure rolls back both new masters and purchase rows; retry uses the same original source',async()=>{
  const original=await source(),before=await snapshot(),originalUpdate=Collection.prototype.updateOne,key=randomUUID();let injected=false;
  Collection.prototype.updateOne=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='purchase_import_sources'&&args[0]?.registered===null){injected=true;throw Error('synthetic marker failure');}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
  try{await output(await confirm(original._id,[missing],0,'creator',key),503);}finally{Collection.prototype.updateOne=originalUpdate;}
  assert(injected);assert.deepEqual(await snapshot(),before);const created=await output(await confirm(original._id,[missing],0,'creator',key));assert.equal(created.result.createdBeerIds.length,1);assert.equal(created.result.createdSupplierIds.length,1);assert.equal(created.state.kegs.length,0);
 });
 await scenario('a supplier created by another operation between preparation and commit cannot be duplicated or partially create the beer',async()=>{
  const original=await source(),before=await snapshot(),originalUpdate=Collection.prototype.findOneAndUpdate;let injected=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){
   if(!injected&&this.dbName===database&&this.collectionName==='store_meta'){
    injected=true;await db.collection('suppliers').insertOne({_id:'concurrent-supplier' as any,name:missing.newSupplier.name,status:'active',version:1,settlementTerms:'',beerIds:[]});await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}});
   }
   return originalUpdate.apply(this,args as any);
  } as typeof originalUpdate;
  try{await output(await confirm(original._id),409);}finally{Collection.prototype.findOneAndUpdate=originalUpdate;}
  assert(injected);const after=await snapshot();for(const key of ['beers','kegs','purchases','keg_events','idempotency_requests','permission_audit','purchase_import_sources'])assert.deepEqual(after[key],before[key],key+' has no partial new-master writes');assert.equal(after.suppliers.length,2);assert.equal(after.store_meta[0].revision,0);assert.equal(after.store_meta[0].supplierMasterFence,1);
 });
 await scenario('simultaneous confirmations create one set of masters and return one source receipt',async()=>{
  const original=await source(),originalUpdate=Collection.prototype.findOneAndUpdate,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let attempts=0;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='store_meta'&&args[0]?.revision===0){attempts++;if(attempts<=2){if(attempts===2)entered.resolve();await release.promise;}}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
  const pending=Promise.all([confirm(original._id),confirm(original._id)]);let timer:ReturnType<typeof setTimeout>|undefined;
  try{
   await Promise.race([entered.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('both new-master confirmations must reach the commit fence')),10000);})]);release.resolve();
   const replies=await pending;assert.deepEqual(replies.map(value=>value.status),[200,200]);const results=await Promise.all(replies.map(value=>value.json()));assert.deepEqual(results[0].result.purchaseIds,results[1].result.purchaseIds);assert.deepEqual(results[0].result.createdBeerIds,results[1].result.createdBeerIds);assert.equal(await db.collection('beers').countDocuments(),5);assert.equal(await db.collection('suppliers').countDocuments(),2);assert.equal(await db.collection('purchases').countDocuments(),1);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);assert.equal((await readStore('owner')).revision,1);
  }finally{clearTimeout(timer);release.resolve();Collection.prototype.findOneAndUpdate=originalUpdate;await pending.catch(()=>{});}
 });
}finally{globalThis.fetch=originalFetch;await db.dropDatabase();await client.close();}
