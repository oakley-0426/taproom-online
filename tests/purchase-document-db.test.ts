import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';

assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'purchase-document tests require an explicit isolated loopback replica set');
const database='taproom_purchase_document_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash}=await import('../lib/auth');
const {orderWritePermissions}=await import('../lib/purchase-orders-db');
const {createSystemAssistantHandlers,systemAssistantProposalLifetimeMs}=await import('../lib/system-assistant');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const fetchOriginal=globalThis.fetch;
let externalCalls=0,modelCalls=0,clock=Date.now(),tokens:Record<string,string>={};
globalThis.fetch=async()=>{externalCalls++;throw Error('Real external requests are forbidden in purchase-document database tests');};
const api=createSystemAssistantHandlers({
 modelStatus:()=>({configured:false,provider:'synthetic-disabled'}),
 recognize:async()=>{modelCalls++;throw Error('A reviewed purchase document must not call the text model');},
 audio:()=>undefined,image:()=>undefined,now:()=>clock,
});
const beerIds=['fixed-normal','fixed-chat','fixed-east'];
const beerNames=['合成海滩木太平洋海岸高速','合成海滩木逐浪乐天派','合成海滩木奇异果粉碎机'];
const hash=passwordHash(randomUUID());
function request(body?:unknown,who='writer',extra:Record<string,string>={}){
 return new Request(base+'/api/system-assistant',{method:body===undefined?'GET':'POST',headers:{
  Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+(tokens[who]||''),'Content-Type':'application/json',
  'X-System-Assistant-User-Id':who,'X-System-Assistant-Request-Id':randomUUID(),...extra,
 },...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
function body(){return {mode:'purchase_document_preview',number:'合成订购单 XH20261014003',lines:beerIds.map((beer,index)=>({beer,supplier:'supplier',count:1,liters:20,purchasePrice:index===0?'1580.00':'1680.00'}))};}
async function preview(input:unknown=body(),who='writer'){
 const result=await output(await api.POST(request(input,who)));
 assert(result.proposal,JSON.stringify(result));return result.proposal;
}
function confirmation(proposal:any){return {mode:'execute',token:proposal.token,confirmed:true};}
async function execute(proposal:any,who='writer'){return output(await api.POST(request(confirmation(proposal),who)));}
async function businessSnapshot(){
 const names=['store_meta','beers','kegs','purchases','suppliers','tap_sessions','keg_events','daily_reports','stocktakes','idempotency_requests','permission_audit','lifecycle_plans','lifecycle_versions','feishu_approval_sources','feishu_approval_versions'];
 return Object.fromEntries(await Promise.all(names.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));
}
async function fixture(){
 assert.equal(db.databaseName,database);clock=Date.now();
 for(const collection of await db.collections())await collection.deleteMany({});
 let state=initial('owner');
 for(const [index,id] of beerIds.entries()){const beer=state.beers.find(item=>item.id===id)!;beer.name=beerNames[index];beer.brewery='合成酒厂';}
 const unrelated=state.beers.find(beer=>!beerIds.includes(beer.id))!;
 state=command(state,'receive',{beerId:unrelated.id,count:1,liters:20,expires:'2099-01-01'},{id:'owner',name:'Synthetic owner'}).state;
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 assert(await saveStore(state,0));
 tokens={};
 const actors:Record<string,string[]>={owner:[],secondCreator:[...orderWritePermissions,'beer.edit','supplier.edit'],writer:orderWritePermissions,peer:orderWritePermissions,creator:[...orderWritePermissions,'beer.edit','supplier.edit'],beerCreator:[...orderWritePermissions,'beer.edit'],supplierCreator:[...orderWritePermissions,'supplier.edit'],reader:['purchase.view','beer.view','supplier.view'],modelOnly:['model.call']};
 for(const permission of orderWritePermissions)actors['missing-'+permission]=orderWritePermissions.filter(item=>item!==permission);
 for(const [id,allow] of Object.entries(actors)){
  await db.collection('users').insertOne({_id:id as any,username:id,displayName:'Synthetic '+id,role:id==='owner'?'admin':'staff',templateId:['creator','secondCreator','beerCreator'].includes(id)?'manager':'readonly',allow,deny:id==='beerCreator'?['supplier.edit']:[],permissionVersion:0,passwordVersion:0,passwordHash:hash});
  tokens[id]=await createSession(id);
 }
 await db.collection('suppliers').insertMany([
  {_id:'supplier' as any,name:'合成玖璋供应商',status:'active',version:1,settlementTerms:'monthly',beerIds,contact:'PRIVATE CONTACT',phone:'PRIVATE PHONE',notes:'PRIVATE NOTES'},
  {_id:'inactive-supplier' as any,name:'合成停用供应商',status:'inactive',version:3,settlementTerms:'cash',beerIds:[]},
 ]);
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();});}

try{
 await createIndexes(db);
 const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary,'a writable isolated replica set is required');
 await scenario('review choices expose only permitted beer and active supplier projections without a provider or business write',async()=>{
  const before=await businessSnapshot(),status=await output(await api.GET(request()));
  assert.equal(status.capabilities.text,false);
  assert.equal(status.purchaseOptions.beers.length,4);
  assert.deepEqual(status.purchaseOptions.beers.find((beer:any)=>beer.id===beerIds[0]),{id:beerIds[0],name:beerNames[0],brewery:'合成酒厂'});
  assert(status.purchaseOptions.beers.every((beer:any)=>Object.keys(beer).sort().join(',')==='brewery,id,name'));
  assert.deepEqual(status.purchaseOptions.suppliers,[{id:'supplier',name:'合成玖璋供应商'}]);
  assert.equal(status.purchaseOptions.canCreateBeer,false);assert.equal(status.purchaseOptions.canCreateSupplier,false);
  const ownerStatus=await output(await api.GET(request(undefined,'owner')));assert.equal(ownerStatus.purchaseOptions.canCreateBeer,false);assert.equal(ownerStatus.purchaseOptions.canCreateSupplier,true);
  assert(!JSON.stringify(status.purchaseOptions).includes('PRIVATE'));
  for(const who of ['reader','modelOnly',...orderWritePermissions.map(permission=>'missing-'+permission)]){
   const limited=await output(await api.GET(request(undefined,who)));assert.equal(limited.purchaseOptions,undefined);
  }
  assert.deepEqual(await businessSnapshot(),before);assert.equal(modelCalls,0);
 });
 await scenario('three reviewed image rows become one signed order only after confirmation, with independent prices and no physical receipt or payment',async()=>{
  const before=await businessSnapshot(),result=await output(await api.POST(request(body()))),proposal=result.proposal;
  assert.equal(result.provider,'server-purchase-review');assert.deepEqual(result.questions,[]);assert(proposal);
  assert.equal(proposal.command.type,'purchaseOrder');assert.equal(proposal.command.payload.number,body().number);
  assert.deepEqual(proposal.command.payload.lines.map((line:any)=>[line.beerId,line.supplierId,line.count,line.liters,Number(line.purchasePrice),line.logistics,line.settlementTerms]),beerIds.map((beer,index)=>[beer,'supplier',1,20,index===0?1580:1680,'reserved','monthly']));
  assert.equal(proposal.actions.length,3);assert.deepEqual(await businessSnapshot(),before);assert.equal(modelCalls,0);
  await output(await api.POST(request({...confirmation(proposal),confirmed:false})),400);
  assert.deepEqual(await businessSnapshot(),before);
  const created=await execute(proposal),snapshot=await readStore('writer'),lines=snapshot.state.purchases;
  assert.equal(created.result.purchaseIds.length,3);assert.equal(lines.length,3);assert.equal(snapshot.state.kegs.length,1);
  assert.equal(new Set(lines.map(line=>line.orderRef!.id)).size,1);
  assert(lines.every(line=>line.orderRef?.id===created.result.orderId&&line.orderRef?.number===body().number&&line.logistics==='reserved'&&line.paymentStatus==='unpaid'&&line.settlementTerms==='monthly'&&line.receiptIds.length===0));
  assert.deepEqual(lines.map(line=>[line.orderRef!.lineId,line.beerId,line.count,line.liters,Number(line.purchasePrice)]),beerIds.map((beer,index)=>[String(index+1),beer,1,20,index===0?1580:1680]));
  const after=await businessSnapshot(),replayed=await execute(proposal);
  assert.equal(replayed.reused,true);assert.equal(replayed.result.orderId,created.result.orderId);assert.deepEqual(replayed.result.purchaseIds,created.result.purchaseIds);
  assert.deepEqual(await businessSnapshot(),after);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);
  const receipt=await output(await api.POST(request({mode:'execution_status',token:proposal.token})));
  assert.equal(receipt.status,'completed');assert.equal(receipt.result.orderId,created.result.orderId);assert.deepEqual(await businessSnapshot(),after);
 });
 await scenario('missing optional price stays blank and unrelated footer fields are not requested; only unresolved business essentials block a preview',async()=>{
  const input=body();input.lines[1].purchasePrice='';
  const before=await businessSnapshot(),proposal=await preview(input);
  assert.equal(proposal.command.payload.lines[1].purchasePrice,'');
  assert(!/销售人员|结算账户|欠款|优惠后金额|规格型号|断句/.test(JSON.stringify(proposal)));
  assert.deepEqual(await businessSnapshot(),before);
  const invalid=[{...input,number:''},...['beer','supplier'].map(field=>({...input,lines:[{...input.lines[0],[field]:''}]})),{...input,lines:[{...input.lines[0],count:0}]},{...input,lines:[{...input.lines[0],liters:0}]}];
  for(const item of invalid){const failure=await output(await api.POST(request(item)),400);assert(failure.message);assert(!/销售人员|结算账户|欠款|优惠后金额|规格型号|断句/.test(failure.message));}
  for(const field of ['beer','supplier']){
   const unresolved=await output(await api.POST(request({...input,lines:[{...input.lines[0],[field]:'不存在的合成候选'}]})));
   assert.equal(unresolved.proposal,undefined);assert(unresolved.questions.length>0);
  }
  assert.deepEqual(await businessSnapshot(),before);await execute(proposal);
  const saved=(await readStore('writer')).state;assert.equal(saved.purchases.find(line=>line.beerId===beerIds[1])!.purchasePrice,'');assert.equal(saved.kegs.length,1);
 });
 await scenario('image review refuses footer balances, payment, arrival, confirmation and client supplied stable command fields atomically',async()=>{
  const before=await businessSnapshot(),input=body();
  for(const extra of [{paymentStatus:'paid'},{logistics:'arrived'},{receivedCount:1},{confirmed:true},{beerId:'fixed-normal'},{supplierId:'supplier',supplierVersion:1},{settlementTerms:'cash'},{command:{type:'receive',payload:{}}},{totalDebt:'13965.50'}]){
   await output(await api.POST(request({...input,...extra})),400);
   await output(await api.POST(request({...input,lines:[input.lines[0],{...input.lines[1],...extra},input.lines[2]]})),400);
  }
  await output(await api.POST(request(input,'writer',{'X-System-Assistant-Media':'image'})),400);
  assert.deepEqual(await businessSnapshot(),before);assert.equal(modelCalls,0);
 });
 await scenario('same-origin, signed actor and session boundaries and all order permissions are enforced without model permission',async()=>{
  const before=await businessSnapshot();
  for(const who of ['reader','modelOnly',...orderWritePermissions.map(permission=>'missing-'+permission)])await output(await api.POST(request(body(),who)),403);
  await output(await api.POST(request(body(),'anonymous')),401);
  await output(await api.POST(request(body(),'writer',{Origin:'https://untrusted.invalid'})),403);
  await output(await api.POST(request(body(),'writer',{'X-System-Assistant-User-Id':'peer'})),409);
  await output(await api.POST(request(body(),'writer',{'X-System-Assistant-User-Id':''})),409);
  const proposal=await preview();await output(await api.POST(request(confirmation(proposal),'peer')),409);
  await output(await api.POST(request({...confirmation(proposal),command:proposal.command})),400);
  const [payload,signature]=proposal.token.split('.'),claims=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  claims.proposal.command.payload.lines[0].purchasePrice='1';
  await output(await api.POST(request({...confirmation(proposal),token:Buffer.from(JSON.stringify(claims)).toString('base64url')+'.'+signature})),409);
  const original=tokens.writer;tokens.writer=await createSession('writer');await output(await api.POST(request(confirmation(proposal))),409);tokens.writer=original;
  clock+=systemAssistantProposalLifetimeMs+1;await output(await api.POST(request(confirmation(proposal))),409);clock=Date.now();
  const current=await preview();await db.collection('users').updateOne({_id:'writer' as any},{$inc:{permissionVersion:1},$set:{allow:orderWritePermissions.filter(permission=>permission!=='purchase.edit')}});
  await output(await api.POST(request(confirmation(current))),409);await output(await api.POST(request(body())),403);
  assert.deepEqual(await businessSnapshot(),before);assert.equal(modelCalls,0);
 });
 await scenario('supplier version or store revision changes invalidate the whole old signed order before any line is saved',async()=>{
  const supplierPreview=await preview();
  await db.collection('suppliers').updateOne({_id:'supplier' as any},{$inc:{version:1}});
  const supplierChanged=await businessSnapshot();await output(await api.POST(request(confirmation(supplierPreview))),409);
  assert.deepEqual(await businessSnapshot(),supplierChanged);assert.equal(await db.collection('purchases').countDocuments(),0);
  const revisionPreview=await preview(),snap=await readStore('owner');
  const updated=command(snap.state,'beerSave',{name:'合成并发新增酒款',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'5',tags:[]},{id:'owner',name:'Synthetic owner'});
  assert(await saveStore(updated.state,snap.revision));
  const revisionChanged=await businessSnapshot();await output(await api.POST(request(confirmation(revisionPreview))),409);
  assert.deepEqual(await businessSnapshot(),revisionChanged);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),1);
 });

 function reviewed(){return {mode:'purchase_document_preview',documentKey:'synthetic-image-document-1',number:'合成图片逐款单',lines:[
  {id:'document-row-1',beer:'',supplier:'',newBeer:{name:'合成新酒款完整名20L',brewery:''},newSupplier:{name:'合成新供应商'},count:1,liters:20,purchasePrice:'1580.00'},
  {id:'document-row-2',beer:'',supplier:'',newBeer:{name:'合成新酒款完整名20L',brewery:''},newSupplier:{name:'合成新供应商'},count:2,liters:30,purchasePrice:''},
 ]};}
 const sourceRef={id:'a'.repeat(64),versionId:'b'.repeat(64)};
 async function sourceReview(){
  const at=new Date().toISOString();
  await db.collection('feishu_approval_sources').insertOne({_id:sourceRef.id as any,tenantKey:'synthetic-tenant',approvalCode:'synthetic-purchase',instanceId:'synthetic-instance',kind:'purchase',number:'合成来源单',status:'APPROVED',startedAt:1,completedAt:2,latestVersionId:sourceRef.versionId,createdAt:at,updatedAt:at,createdBy:'owner',sourceRevision:1,links:[]});
  await db.collection('feishu_approval_versions').insertOne({_id:sourceRef.versionId as any,sourceId:sourceRef.id,fingerprint:'synthetic-fingerprint',fields:[],files:[],warnings:[],createdAt:at,createdBy:'owner'});
  return {...reviewed(),source:sourceRef};
 }
 await scenario('approved source preview stays pending and signs the exact source/version and server revision; registration links all committed rows once',async()=>{
  const input=await sourceReview(),before=await businessSnapshot(),proposal=await preview(input,'creator');
  assert.deepEqual(await businessSnapshot(),before,'preview never formally registers pending source data');
  assert.deepEqual(proposal.command.payload.documentReview.source,{...sourceRef,sourceRevision:1});
  const claims=JSON.parse(Buffer.from(proposal.token.split('.')[0],'base64url').toString());assert.deepEqual(claims.intent.args.source,sourceRef);
  const created=await execute(proposal,'creator'),source=await db.collection('feishu_approval_sources').findOne({_id:sourceRef.id as any});
  assert.equal(source!.sourceRevision,2);assert.equal(source!.links.length,1);assert.equal(source!.links[0].orderId,created.result.orderId);assert.deepEqual(source!.links[0].purchaseIds,created.result.purchaseIds);assert.equal(source!.links[0].versionId,sourceRef.versionId);
  const audit=await db.collection('permission_audit').findOne({action:'purchaseDocumentOrderCreate'});assert.deepEqual(audit!.changes.source,{...sourceRef,sourceRevision:1});
  const after=await businessSnapshot(),replay=await execute(proposal,'creator');assert.equal(replay.reused,true);assert.deepEqual(await businessSnapshot(),after);
  await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$set:{status:'UNAVAILABLE'},$inc:{sourceRevision:1}});
  const withdrawn=await businessSnapshot(),receipt=await execute(proposal,'creator');assert.equal(receipt.reused,true);assert.deepEqual(receipt.result.purchaseIds,created.result.purchaseIds);assert.deepEqual(await businessSnapshot(),withdrawn,'a completed idempotency receipt remains readable without registering from a withdrawn source');
 });
 await scenario('source identity unifies document keys and actors, rejects a registered row globally and appends separate confirmations to current source links',async()=>{
  const input=await sourceReview(),first={...input,lines:[input.lines[0]]},second={...input,documentKey:'different-page-document-key',lines:[input.lines[1]]};
  const firstProposal=await preview(first,'creator'),parallel=await preview({...first,documentKey:'another-actor-page-key'},'secondCreator'),staleSecond=await preview(second,'secondCreator');
  assert.equal(firstProposal.command.payload.documentReview.orderId,parallel.command.payload.documentReview.orderId,'the order identity does not depend on actor or page key');
  const one=await execute(firstProposal,'creator');await output(await api.POST(request(confirmation(parallel),'secondCreator')),409);await output(await api.POST(request({...first,documentKey:'new-page-key'},'secondCreator')),409);
  const unrelated={orderId:'other-formally-linked-order',orderNumber:'既有关联单',purchaseIds:['existing-related-purchase'],versionId:sourceRef.versionId,at:new Date().toISOString(),by:'owner'};
  await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$push:{links:unrelated} as any,$inc:{sourceRevision:1}});
  const refreshed=await output(await api.POST(request({mode:'refresh_proposal',token:staleSecond.token},'secondCreator'))),two=await execute(refreshed.proposal,'secondCreator');
  assert.equal(one.result.orderId,two.result.orderId);const source=await db.collection('feishu_approval_sources').findOne({_id:sourceRef.id as any});
  assert(source!.links.some((link:any)=>link.orderId===unrelated.orderId),'latest unrelated links survive');
  const link=source!.links.find((link:any)=>link.orderId===one.result.orderId);assert.deepEqual(link.purchaseIds,[...one.result.purchaseIds,...two.result.purchaseIds]);assert.equal(source!.sourceRevision,4);
  assert.equal((await readStore('creator')).state.beers.length,5);assert.equal(await db.collection('purchases').countDocuments(),2);assert.equal(await db.collection('kegs').countDocuments(),1);
 });
 await scenario('missing, nonpurchase, withdrawn, stale and incomplete archived sources cannot produce an executable preview',async()=>{
  const input=await sourceReview(),before=await businessSnapshot();
  for(const source of [{...sourceRef,id:'c'.repeat(64)},{...sourceRef,versionId:'c'.repeat(64)}])await output(await api.POST(request({...input,source},'creator')),409);
  for(const extra of [{sourceRevision:1},{orderId:'forged'},{id:'not-an-archive-id'}])await output(await api.POST(request({...input,source:{...sourceRef,...extra}},'creator')),400);
  await output(await api.POST(request({...body(),source:sourceRef})),400);assert.deepEqual(await businessSnapshot(),before);
  for(const patch of [{kind:'payment'},{kind:'purchase',status:'UNAVAILABLE'},{status:'APPROVED',sourceRevision:0}]){
   await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$set:patch});const changed=await businessSnapshot();await output(await api.POST(request(input,'creator')),409);assert.deepEqual(await businessSnapshot(),changed);
  }
  await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$set:{sourceRevision:1}});await db.collection('feishu_approval_versions').deleteOne({_id:sourceRef.versionId as any});
  const incomplete=await businessSnapshot();await output(await api.POST(request(input,'creator')),409);assert.deepEqual(await businessSnapshot(),incomplete);
 });
 await scenario('a new source version cannot silently relabel previously registered rows when appending a new row',async()=>{
  const input=await sourceReview(),first=await preview({...input,lines:[input.lines[0]]},'creator'),registered=await execute(first,'creator');
  const versionId='c'.repeat(64),at=new Date().toISOString();
  await db.collection('feishu_approval_versions').insertOne({_id:versionId as any,sourceId:sourceRef.id,fingerprint:'synthetic-version-two',fields:[],files:[],warnings:[],createdAt:at,createdBy:'owner'});
  await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$set:{latestVersionId:versionId},$inc:{sourceRevision:1}});
  const before=await businessSnapshot(),second={...input,source:{...sourceRef,versionId},lines:[{...input.lines[1],newBeer:{name:'合成第二版新增酒款',brewery:'合成酒厂'},newSupplier:{name:'合成第二版新增供应商'}}]};
  const blocked=await output(await api.POST(request(second,'creator')),409);assert.match(blocked.message,/先复核已登记明细/);assert.deepEqual(await businessSnapshot(),before,'blocked version mixing does not create new master records or change the original rows/association');
  const source=await db.collection('feishu_approval_sources').findOne({_id:sourceRef.id as any});assert.equal(source!.links[0].versionId,sourceRef.versionId);assert.deepEqual(source!.links[0].purchaseIds,registered.result.purchaseIds);assert.equal(await db.collection('purchases').countDocuments(),1);
 });
 await scenario('source-only changes invalidate signed confirmation even without a global store revision change; changed source cannot reuse the old signature',async()=>{
  const input=await sourceReview(),proposal=await preview(input,'creator'),revision=(await readStore('creator')).revision;
  const [encoded,signature]=proposal.token.split('.'),claims=JSON.parse(Buffer.from(encoded,'base64url').toString());claims.intent.args.source.id='c'.repeat(64);
  await output(await api.POST(request({...confirmation(proposal),token:Buffer.from(JSON.stringify(claims)).toString('base64url')+'.'+signature},'creator')),409);
  await output(await api.POST(request({...confirmation(proposal),source:{...sourceRef,id:'c'.repeat(64)}},'creator')),400);
  await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$inc:{sourceRevision:1}});
  const changed=await businessSnapshot();await output(await api.POST(request(confirmation(proposal),'creator')),409);assert.equal((await readStore('creator')).revision,revision);assert.deepEqual(await businessSnapshot(),changed);
  const current=await preview(input,'creator');await db.collection('feishu_approval_sources').updateOne({_id:sourceRef.id as any},{$set:{status:'UNAVAILABLE'},$inc:{sourceRevision:1}});
  const withdrawn=await businessSnapshot();await output(await api.POST(request(confirmation(current),'creator')),409);assert.deepEqual(await businessSnapshot(),withdrawn);assert.equal(await db.collection('beers').countDocuments(),4);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 for(const change of ['version','withdrawal'] as const)await scenario(`a source ${change} race after transactional read rolls back new master/order writes and never overwrites latest source state`,async()=>{
  const input=await sourceReview(),proposal=await preview(input,'creator'),before=await businessSnapshot(),original=Collection.prototype.updateOne;let raced=false;
  Collection.prototype.updateOne=async function(this:Collection,...args:any[]){
   if(!raced&&this.dbName===database&&this.collectionName==='feishu_approval_sources'&&args[2]?.session&&args[0]?._id===sourceRef.id){
    raced=true;
    await original.call(db.collection('feishu_approval_sources'),{_id:sourceRef.id as any},{$set:change==='version'?{latestVersionId:'c'.repeat(64)}:{status:'UNAVAILABLE'},$inc:{sourceRevision:1}});
   }
   return original.apply(this,args as any);
  } as typeof original;
  try{await output(await api.POST(request(confirmation(proposal),'creator')),409);}finally{Collection.prototype.updateOne=original;}
  assert.equal(raced,true,'the race occurs after the transactional source read and before the conditional source write');
  const after=await businessSnapshot();for(const key of Object.keys(before).filter(key=>key!=='feishu_approval_sources'))assert.deepEqual(after[key],before[key],key+' rolls back completely');
  const source=after.feishu_approval_sources[0];assert.equal(source.sourceRevision,2);assert.deepEqual(source.links,[]);assert.equal(source[change==='version'?'latestVersionId':'status'],change==='version'?'c'.repeat(64):'UNAVAILABLE');
 });
 await scenario('a final audit failure rolls back source association together with masters, order lines and idempotency receipt',async()=>{
  const input=await sourceReview(),proposal=await preview(input,'creator'),before=await businessSnapshot();
  await db.command({collMod:'permission_audit',validator:{action:{$ne:'purchaseDocumentOrderCreate'}}});
  try{await output(await api.POST(request(confirmation(proposal),'creator')),503);assert.deepEqual(await businessSnapshot(),before);}finally{await db.command({collMod:'permission_audit',validator:{}});}
  const created=await execute(proposal,'creator');assert.equal(created.result.purchaseIds.length,2);assert.equal((await db.collection('feishu_approval_sources').findOne({_id:sourceRef.id as any}))!.links.length,1);
 });
 await scenario('confirmed review creates missing beer and supplier master data atomically once, deduplicates repeated candidates and never receives stock',async()=>{
  const input=reviewed(),before=await businessSnapshot(),proposal=await preview(input,'creator');
  assert.deepEqual(await businessSnapshot(),before);
  assert.equal(proposal.command.payload.documentReview.newBeers.length,1);assert.equal(proposal.command.payload.documentReview.newSuppliers.length,1);
  assert(proposal.impact.some((message:string)=>message.includes('新增')));assert(proposal.actions[0].impact.some((message:string)=>message.includes('待核实')));
  const saved=await execute(proposal,'creator'),snapshot=(await readStore('creator')).state;
  assert.deepEqual(saved.result.lineIds,['document-row-1','document-row-2']);assert.equal(saved.result.documentKey,input.documentKey);
  assert.equal(saved.result.createdBeerIds.length,1);assert.equal(saved.result.createdSupplierIds.length,1);
  assert.equal(snapshot.beers.length,5);assert.equal(snapshot.purchases.length,2);assert.equal(snapshot.kegs.length,1);
  const beer=snapshot.beers.find(beer=>beer.id===saved.result.createdBeerIds[0])!;
  assert.equal(beer.name,input.lines[0].newBeer.name);assert.equal(beer.brewery,'待核实');assert.equal(beer.style,'待分类');assert.equal(beer.origin,'未知');assert.equal(beer.abv,'');
  const supplier=await db.collection('suppliers').findOne({_id:saved.result.createdSupplierIds[0]});assert(supplier);assert.equal(supplier.version,1);assert.equal(supplier.status,'active');assert.equal(supplier.settlementTerms,'');assert.deepEqual(supplier.beerIds,[beer.id]);
  assert(snapshot.purchases.every(purchase=>purchase.beerId===beer.id&&purchase.supplierId===supplier._id&&purchase.paymentStatus==='unpaid'&&purchase.logistics==='reserved'&&purchase.receiptIds.length===0));
  assert.equal(new Set(snapshot.purchases.map(purchase=>purchase.orderRef!.id)).size,1);
  const after=await businessSnapshot(),replayed=await execute(proposal,'creator');assert.equal(replayed.reused,true);assert.deepEqual(replayed.result.purchaseIds,saved.result.purchaseIds);assert.deepEqual(await businessSnapshot(),after);
  const receipt=await output(await api.POST(request({mode:'execution_status',token:proposal.token},'creator')));assert.equal(receipt.status,'completed');assert.deepEqual(receipt.result.lineIds,saved.result.lineIds);
 });
 await scenario('separate confirmations append stable source rows to one order, reuse master records and refuse an already registered row',async()=>{
  const input=reviewed(),first={...input,lines:[input.lines[0]]},second={...input,lines:[input.lines[1]]};
  const firstProposal=await preview(first,'creator'),staleSecond=await preview(second,'creator'),savedFirst=await execute(firstProposal,'creator');
  await output(await api.POST(request(confirmation(staleSecond),'creator')),409);
  const refreshed=await output(await api.POST(request({mode:'refresh_proposal',token:staleSecond.token},'creator'))),secondProposal=refreshed.proposal;assert(secondProposal);
  assert.deepEqual(secondProposal.command.payload.documentReview.newBeers,[]);assert.deepEqual(secondProposal.command.payload.documentReview.newSuppliers,[]);
  const savedSecond=await execute(secondProposal,'creator');assert.equal(savedSecond.result.orderId,savedFirst.result.orderId);assert.deepEqual(savedSecond.result.lineIds,['document-row-2']);
  const state=(await readStore('creator')).state;assert.equal(state.beers.length,5);assert.equal(state.purchases.length,2);assert.equal(await db.collection('suppliers').countDocuments(),3);
  assert.deepEqual(state.purchases.map(purchase=>purchase.orderRef!.lineId),['document-row-1','document-row-2']);assert.equal(new Set(state.purchases.map(purchase=>purchase.orderRef!.id)).size,1);
  const after=await businessSnapshot(),failure=await output(await api.POST(request(first,'creator')),409);assert(failure.message.includes('已登记'));assert.deepEqual(await businessSnapshot(),after);
  await output(await api.POST(request({...input,number:'不同单头',lines:[{...input.lines[1],id:'document-row-3'}]},'creator')),409);
 });
 await scenario('only actual new masters require their original maintenance permissions and revocation invalidates the signed whole operation',async()=>{
  const input=reviewed(),before=await businessSnapshot();
  for(const who of ['writer','beerCreator','supplierCreator'])await output(await api.POST(request(input,who)),403);
  const onlyBeer={...input,lines:[{...input.lines[0],supplier:'supplier',newSupplier:undefined}]};delete onlyBeer.lines[0].newSupplier;
  const beerProposal=await preview(onlyBeer,'beerCreator');assert.equal(beerProposal.command.payload.documentReview.newSuppliers.length,0);
  const onlySupplier={...input,lines:[{...input.lines[0],beer:beerIds[0],newBeer:undefined}]};delete onlySupplier.lines[0].newBeer;
  const supplierProposal=await preview(onlySupplier,'supplierCreator');assert.equal(supplierProposal.command.payload.documentReview.newBeers.length,0);
  const exact={...input,lines:[{...input.lines[0],newBeer:{name:beerNames[0],brewery:'合成酒厂'},newSupplier:{name:'合成玖璋供应商'}}]};
  const exactProposal=await preview(exact,'writer');assert.equal(exactProposal.command.payload.documentReview.newBeers.length,0);assert.equal(exactProposal.command.payload.documentReview.newSuppliers.length,0);
  assert.deepEqual(await businessSnapshot(),before);
  const proposal=await preview(input,'creator');await db.collection('users').updateOne({_id:'creator' as any},{$inc:{permissionVersion:1},$set:{deny:['supplier.edit']}});
  await output(await api.POST(request(confirmation(proposal),'creator')),409);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('same-name variants and inactive or ambiguous supplier records are never silently merged or reactivated',async()=>{
  const snap=await readStore('owner'),variant=command(snap.state,'beerSave',{name:beerNames[0],brewery:'另一合成酒厂',style:'拉格',origin:'未知',abv:'5',tags:[]},{id:'owner',name:'Synthetic owner'});assert(await saveStore(variant.state,snap.revision));
  const input=reviewed(),before=await businessSnapshot();
  const ambiguous={...input,lines:[{...input.lines[0],newBeer:{name:beerNames[0],brewery:''}}]};const beerFailure=await output(await api.POST(request(ambiguous,'creator')),400);assert(beerFailure.message.includes('多个版本'));
  const inactive={...input,lines:[{...input.lines[0],newSupplier:{name:'合成停用供应商'}}]};const supplierFailure=await output(await api.POST(request(inactive,'creator')),400);assert(supplierFailure.message.includes('已停用'));
  assert.deepEqual(await businessSnapshot(),before);
  await db.collection('suppliers').insertOne({_id:'same-name-supplier' as any,name:'合成玖璋供应商',status:'active',version:1,beerIds:[]});
  const duplicate={...input,lines:[{...input.lines[0],newSupplier:{name:'合成玖璋供应商'}}]};const duplicateFailure=await output(await api.POST(request(duplicate,'creator')),400);assert(duplicateFailure.message.includes('多条资料'));
 });
 await scenario('a concurrently created master or changed supplier version invalidates all pending new records and all order lines',async()=>{
  const input=reviewed(),proposal=await preview(input,'creator');
  await db.collection('suppliers').insertOne({_id:'concurrent-supplier' as any,name:input.lines[0].newSupplier.name,status:'active',version:1,beerIds:[],settlementTerms:'monthly'});
  const before=await businessSnapshot();await output(await api.POST(request(confirmation(proposal),'creator')),409);assert.deepEqual(await businessSnapshot(),before);assert.equal(await db.collection('purchases').countDocuments(),0);
  const existingSupplier={...input,lines:[{...input.lines[0],supplier:'supplier',newSupplier:undefined}]};delete existingSupplier.lines[0].newSupplier;
  const second=await preview(existingSupplier,'creator');await db.collection('suppliers').updateOne({_id:'supplier' as any},{$inc:{version:1}});
  const changed=await businessSnapshot();await output(await api.POST(request(confirmation(second),'creator')),409);assert.deepEqual(await businessSnapshot(),changed);assert.equal(await db.collection('beers').countDocuments(),4);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 await scenario('a transaction rejection after master and order writes rolls back every new record, revision, event and idempotency receipt',async()=>{
  const proposal=await preview(reviewed(),'creator'),before=await businessSnapshot();
  // This isolated collection validator fails only the final audit write, after the business writes ran.
  await db.command({collMod:'permission_audit',validator:{action:{$ne:'purchaseDocumentOrderCreate'}}});
  try{await output(await api.POST(request(confirmation(proposal),'creator')),503);assert.deepEqual(await businessSnapshot(),before);}
  finally{await db.command({collMod:'permission_audit',validator:{}});}
  const saved=await execute(proposal,'creator');assert.equal(saved.result.purchaseIds.length,2);assert.equal(saved.result.createdBeerIds.length,1);assert.equal(saved.result.createdSupplierIds.length,1);
 });
 assert.equal(modelCalls,0,'manual purchase review never called the text model');
 assert.equal(externalCalls,0,'no real model or other external request occurred');
}finally{
 globalThis.fetch=fetchOriginal;await db.dropDatabase();await client.close();
}
