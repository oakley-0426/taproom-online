import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Collection} from 'mongodb';
import sharp from 'sharp';
import type {TencentRequest,TencentTransport} from '../lib/tap-control-tencent-transport';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'purchase import tests require explicit loopback MongoDB');
const database='taproom_purchase_import_test_'+randomUUID().replaceAll('-',''),restoreName='taproom_purchase_restore_test_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {readStore}=await import('../db/store');
const {actor,createSession,passwordHash}=await import('../lib/auth');
const {savePurchaseImportSource,uploadPurchaseImport,purchaseImportFailure}=await import('../lib/purchase-import-db');
const {recognizeSystemAssistantImage}=await import('../lib/system-assistant-tencent');
const {analyzePurchaseImport}=await import('../lib/purchase-import');
const {captureBackup,restoreBackup,writeBackup,readBackup}=await import('../scripts/backup-store.mjs');
const uploads=await import('../app/api/procurement/imports/route');
const confirms=await import('../app/api/procurement/imports/[id]/confirm/route');
const statuses=await import('../app/api/procurement/imports/[id]/status/route');
const images=await import('../app/api/procurement/imports/[id]/route');
const feishu=await import('../app/api/procurement/imports/feishu/route');
const store=await import('../app/api/store/route');
const {createSystemAssistantHandlers}=await import('../lib/system-assistant');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const png=await sharp({create:{width:40,height:30,channels:3,background:'#137956'}}).png().toBuffer();
const pngTwo=await sharp({create:{width:40,height:30,channels:3,background:'#791356'}}).png().toBuffer();
let tokens:Record<string,string>={};
function request(path:string,body?:unknown,who='admin',key=randomUUID()){return new Request(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who],'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});}
const context=(id:string)=>({params:Promise.resolve({id})});
function assistantRequest(body:unknown,who='importer',headers:Record<string,string>={}){const original=request('/api/system-assistant',body,who);return new Request(original,{headers:{...Object.fromEntries(original.headers),'X-System-Assistant-User-Id':who,'X-System-Assistant-Request-Id':randomUUID(),...headers}});}
function multipart({bytes=png,extra=false,origin=base,who='admin',signal}: {bytes?:Buffer;extra?:boolean;origin?:string;who?:string;signal?:AbortSignal}={}){const data=new FormData();data.append('file',new File([new Uint8Array(bytes)],'合成订单.png',{type:'image/png'}));if(extra)data.append('kind','feishu-approval');return new Request(base+'/api/procurement/imports',{method:'POST',headers:{Origin:origin,Host:'localhost:3000',Cookie:'taproom_session='+tokens[who]},body:data,...(signal?{signal}:{})});}
async function recognizeUpload(dependencies:Parameters<typeof uploadPurchaseImport>[1],options:Parameters<typeof multipart>[0]={}){try{return await uploadPurchaseImport(multipart(options),dependencies);}catch(error){return purchaseImportFailure(error);}}
const imageEnvironment={SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'research',TENCENT_TOKENHUB_API_KEY:'SYNTHETIC_KEY_ONLY',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash'};
const imageDocument={classification:'purchase',documentType:'supplier-sales-order',supplierName:'合成销售公司',orderNumber:'SYNTHETIC-ORDER-083',rows:[['合成海岸完整酒款20L','1580.00'],['合成逐浪完整酒款20L','1680.00'],['合成果粉完整酒款20L','1680.00']].map(([name,purchasePrice])=>({name,brewery:'',milliliters:'20000',count:'1',purchasePrice,priceBasis:'per-keg',packaging:'keg'})),hasUnallocatedDiscount:true};
function imageRecognition(wire:TencentRequest[],body:unknown=imageDocument){const transport:TencentTransport=async request=>{wire.push(request);return {status:200,body:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(body)}}]}};};return (input:Parameters<typeof recognizeSystemAssistantImage>[0],options:Parameters<typeof recognizeSystemAssistantImage>[1])=>recognizeSystemAssistantImage(input,options,{env:imageEnvironment,transport});}
const receiptPermissions=['purchase.view','purchase.receive','inventory.receive','inventory.view','beer.view','supplier.view'];

async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','purchases','suppliers','keg_events','idempotency_requests','permission_audit','purchase_import_sources'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){for(const collection of await db.collections())await collection.deleteMany({});const state=initial('admin');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));tokens={};for(const id of ['admin','readonly','importer']){await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:id==='importer'?['purchase.view','purchase.edit','supplier.view','beer.view']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});tokens[id]=await createSession(id);}await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',status:'active',beerIds:['fixed-normal'],version:1,settlementTerms:'monthly'});}
async function source(text='合成酒 20L 2桶 680元/桶',bytes=png){const user=await actor(request('/'));assert(user);return savePurchaseImportSource(user,{bytes,mimeType:'image/png',name:'合成订购图片.png',sha256:createHash('sha256').update(bytes).digest('hex'),text});}
const row={sourceRowId:'manual-1',beerId:'fixed-normal',supplierId:'supplier',supplierVersion:1,liters:20,count:2,purchasePrice:'680',logistics:'reserved',settlementTerms:'monthly',settlementOverrideConfirmed:false,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true};
async function confirm(id:string,rows:unknown[]=[row],revision?:number,who='admin',key=randomUUID()){return confirms.POST(request('/api/procurement/imports/'+id+'/confirm',{revision:revision??(await readStore('admin')).revision,confirmed:true,rows},who,key),context(id));}
async function scenario(name:string,run:()=>Promise<void>,timeout=30000){await test(name,{timeout},async()=>{await fixture();await run();});}
const archiveDirectory=await mkdtemp(join(tmpdir(),'taproom-purchase-backup-test-'));
try{
 await createIndexes(db);assert((await db.admin().command({hello:1})).setName,'tests require a replica set');
 // This integration case restores a complete backup and builds indexes in a new random DB.
 // Its 90s recovery budget is independent of the unchanged 30s business-case limit.
 await scenario('multiple human-confirmed rows commit together as unpaid procurement without receiving inventory, and source replay cannot duplicate',async()=>{
  const original=await source(),key=randomUUID(),rows=[row,{...row,sourceRowId:'manual-2',beerId:'fixed-chat',liters:30,purchasePrice:'920',logistics:'transit'}];
  const created=await output(await confirm(original._id,rows,0,'admin',key));assert.equal(created.revision,1);assert.equal(created.result.purchaseIds.length,2);assert.equal(created.state.kegs.length,0);assert.equal(created.state.beers.length,4);assert.equal(created.state.purchases.length,2);
  for(const item of created.state.purchases){assert.equal(item.paymentStatus,'unpaid');assert.deepEqual([item.produced,item.expires,item.arrived,item.batch],['','','','']);assert.deepEqual(item.receiptIds,[]);assert(item.notes.includes(original._id));}
  assert.equal(created.result.fingerprint,undefined);const before=await snapshot();
  const retry=await output(await confirm(original._id,rows,0,'admin',key));assert.deepEqual(retry.result.purchaseIds,created.result.purchaseIds);assert.equal(retry.result.registered,true);
  const newKey=await output(await confirm(original._id,[...rows].reverse(),0));assert.deepEqual(newKey.result.purchaseIds,created.result.purchaseIds);assert.deepEqual(await snapshot(),before);
  await output(await confirm(original._id,[{...row,count:9}]),409);assert.deepEqual(await snapshot(),before);
  const status=await output(await statuses.GET(request('/status'),context(original._id)));assert.deepEqual(status.registered.purchaseIds,created.result.purchaseIds);assert.equal(status.source.imageBase64,undefined);assert.equal(status.registered.fingerprint,undefined);
  const image=await images.GET(request('/image'),context(original._id));assert.equal(image.status,200);assert(Buffer.from(await image.arrayBuffer()).equals(png));assert.equal(image.headers.get('Cache-Control'),'private, no-store');
  const archive=await captureBackup(db,client),path=await writeBackup(archive,archiveDirectory),checked=await readBackup(path);assert.equal(checked.summary.counts.purchase_import_sources,1);
  const restored=await restoreBackup(client,checked,restoreName,database);assert.equal(restored.counts.purchase_import_sources,1);const restoredSource=await client.db(restoreName).collection('purchase_import_sources').findOne({_id:original._id as any});assert(restoredSource);assert.equal(restoredSource.imageBase64,png.toString('base64'));assert.deepEqual(restoredSource.registered.purchaseIds,created.result.purchaseIds);
 },90000);

 await scenario('human-confirmed empty purchase price stays empty rather than becoming zero',async()=>{
  const original=await source('合成酒 20L 2桶'),created=await output(await confirm(original._id,[{...row,purchasePrice:''}]));assert.equal(created.state.purchases[0].purchasePrice,'');assert.equal((await db.collection('purchases').findOne({_id:created.result.purchaseIds[0] as any}))!.purchasePrice,'');assert.equal(created.state.kegs.length,0);
 });
 await scenario('image-created order links through signed purchase-only receipt preparation without a model; partial receipts reuse its ID and payment, complete orders leave candidates',async()=>{
  const original=await source(),created=await output(await confirm(original._id,[{...row,count:3,logistics:'transit'}])),purchaseId=created.result.purchaseIds[0];
  assert.equal(created.state.purchases[0].paymentStatus,'unpaid');
  await output(await store.POST(request('/api/store',{type:'purchasePayment',payload:{purchaseId,paymentStatus:'paid'},revision:created.revision})));
  await db.collection('users').updateOne({_id:'importer' as any},{$set:{allow:receiptPermissions},$inc:{permissionVersion:1}});
  let modelCalls=0;const api=createSystemAssistantHandlers({modelStatus:()=>{modelCalls++;throw Error('purchase link must not inspect a model');},recognize:async()=>{modelCalls++;throw Error('purchase link must not call a model');},audio:()=>undefined,image:()=>undefined});
  const before=await snapshot(),listed=await output(await api.POST(assistantRequest({mode:'purchase_receipt'})));
  assert.equal(listed.provider,'server-confirmation');assert.equal(listed.proposal,undefined);assert.equal(listed.conversation.receipt.source,'purchase');assert.equal(listed.conversation.receipt.actualCount,undefined);
  const choice=listed.conversation.choices.find((item:any)=>item.label.includes(purchaseId));assert(choice);assert(listed.conversation.choices.every((item:any)=>!item.label.includes('直接入库')));assert.equal(choice.selection,undefined);
  const selected=await output(await api.POST(assistantRequest({mode:'continue',conversationToken:listed.conversation.token,choiceId:choice.id})));assert.equal(selected.proposal,undefined);assert.equal(selected.conversation.receipt.purchaseId,purchaseId);assert.equal(selected.conversation.receipt.liters,20);assert.equal(selected.conversation.receipt.actualCount,undefined);assert.equal(selected.conversation.receipt.remainingCount,3);assert((selected.conversation.choices||[]).every((item:any)=>!item.label.includes('直接入库')));
  const first=await output(await api.POST(assistantRequest({mode:'continue',conversationToken:selected.conversation.token,fields:{count:1}})));assert.equal(first.proposal.command.type,'purchaseReceive');assert.equal(first.proposal.command.payload.purchaseId,purchaseId);assert.equal(first.proposal.receiptReview.afterRemainingCount,2);assert.deepEqual(await snapshot(),before,'linking and actual-count preview are read only');
  const executed=await output(await api.POST(assistantRequest({mode:'execute',token:first.proposal.token,confirmed:true})));assert.equal(executed.result.purchaseId,purchaseId);assert.equal(executed.result.ids.length,1);
  let state=(await readStore('admin')).state;assert.equal(state.purchases.length,1);assert.equal(state.purchases[0].id,purchaseId);assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.purchases[0].logistics,'transit');assert.equal(state.kegs[0].purchaseId,purchaseId);assert.equal(state.kegs[0].purchasePrice,'680');
  const afterFirst=await snapshot();const replay=await output(await api.POST(assistantRequest({mode:'execute',token:first.proposal.token,confirmed:true})));assert.deepEqual(replay.result,executed.result);assert.deepEqual(await snapshot(),afterFirst);
  const linkedAgain=await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId})));assert.equal(linkedAgain.conversation.receipt.actualCount,undefined,'new links never inherit the preceding actual count');assert.equal(linkedAgain.conversation.receipt.receivedCount,1);assert.equal(linkedAgain.conversation.receipt.remainingCount,2);
  const second=await output(await api.POST(assistantRequest({mode:'continue',conversationToken:linkedAgain.conversation.token,fields:{count:2}})));const finished=await output(await api.POST(assistantRequest({mode:'execute',token:second.proposal.token,confirmed:true})));assert.equal(finished.result.purchaseId,purchaseId);assert.equal(finished.result.ids.length,2);
  state=(await readStore('admin')).state;assert.equal(state.purchases.length,1);assert.equal(state.purchases[0].logistics,'arrived');assert.equal(state.purchases[0].paymentStatus,'paid');assert.equal(state.purchases[0].receiptIds.length,3);assert.equal(state.kegs.length,3);assert(state.kegs.every(item=>item.purchaseId===purchaseId));assert.deepEqual((await output(await statuses.GET(request('/status'),context(original._id)))).registered.purchaseIds,[purchaseId]);
  const completed=await snapshot(),none=await output(await api.POST(assistantRequest({mode:'purchase_receipt'})));assert(!(none.conversation.choices||[]).some((item:any)=>item.label.includes(purchaseId)));assert(!(none.conversation.choices||[]).some((item:any)=>item.label.includes('直接入库')));assert.equal(none.proposal,undefined);
  const already=await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId})));assert.equal(already.proposal,undefined);assert.match(already.questions.join(''),/已经收齐/);assert.equal(already.conversation.receipt.purchaseId,purchaseId);assert.deepEqual(await snapshot(),completed);assert.equal(modelCalls,0);
 });
 await scenario('purchase-link entry rejects unauthorized users, forged fields/choices, wrong account/CSRF and stale or revoked signed continuations without writes',async()=>{
  const original=await source(),created=await output(await confirm(original._id,[{...row,count:3}])),purchaseId=created.result.purchaseIds[0];
  await db.collection('users').updateOne({_id:'importer' as any},{$set:{allow:receiptPermissions},$inc:{permissionVersion:1}});let calls=0;
  const api=createSystemAssistantHandlers({modelStatus:()=>{calls++;return {configured:false};},recognize:async()=>{calls++;throw Error('external provider forbidden');},audio:()=>undefined,image:()=>undefined});
  const before=await snapshot();for(const extra of [{count:3},{source:'direct'},{fields:{count:3}},{choiceId:'spoof'},{conversationToken:'prior'}])await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId,...extra})),400);
  await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId:'missing'})),404);await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId},'readonly')),403);await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId},'importer',{'X-System-Assistant-User-Id':'admin'})),409);await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId},'importer',{Origin:'https://foreign.invalid'})),403);assert.deepEqual(await snapshot(),before);
  const prepared=await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId})));await output(await api.POST(assistantRequest({mode:'continue',conversationToken:prepared.conversation.token,choiceId:'forged-direct'})),400);
  await db.collection('users').updateOne({_id:'importer' as any},{$set:{allow:receiptPermissions.filter(permission=>permission!=='purchase.receive')},$inc:{permissionVersion:1}});const unchanged=await snapshot();await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId})),403);await output(await api.POST(assistantRequest({mode:'continue',conversationToken:prepared.conversation.token,fields:{count:1}})),409);assert.deepEqual(await snapshot(),unchanged);
  await db.collection('users').updateOne({_id:'importer' as any},{$set:{allow:receiptPermissions},$inc:{permissionVersion:1}});const next=await output(await api.POST(assistantRequest({mode:'purchase_receipt',purchaseId})));await output(await store.POST(request('/api/store',{type:'purchasePayment',payload:{purchaseId,paymentStatus:'paid'},revision:created.revision})));const changed=await snapshot();await output(await api.POST(assistantRequest({mode:'continue',conversationToken:next.conversation.token,fields:{count:1}})),409);assert.deepEqual(await snapshot(),changed);assert.equal(calls,0);
 });
 await scenario('invalid later row, unsupported packaging, missing confirmation and stale supplier or store versions create no partial records',async()=>{
  const original=await source(),before=await snapshot();
  await output(await confirm(original._id,[row,{...row,sourceRowId:'manual-2',beerId:'missing'}]),400);assert.deepEqual(await snapshot(),before);
  await output(await confirm(original._id,[{...row,priceBasisConfirmed:false}]),400);await output(await confirm(original._id,[{...row,paymentStatus:'paid'}]),400);await output(await confirm(original._id,[row,row]),400);await output(await confirm(original._id,[row],99),409);assert.deepEqual(await snapshot(),before);
  await db.collection('suppliers').updateOne({_id:'supplier' as any},{$inc:{version:1}});const changed=await snapshot();await output(await confirm(original._id),409);assert.deepEqual(await snapshot(),changed);
  const unsupported=await source('罐装酒 500mL 24罐 20元/罐',pngTwo),draft=analyzePurchaseImport(unsupported.text).rows.find(item=>item.packaging==='unsupported');assert(draft);await output(await confirm(unsupported._id,[{...row,sourceRowId:draft.id,supplierVersion:2}]),422);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 await scenario('all private source endpoints and retry results recheck the four purchase permissions, and disabled Feishu creates no records',async()=>{
  const original=await source(),before=await snapshot();
  await output(await images.GET(request('/image',undefined,'readonly'),context(original._id)),403);await output(await statuses.GET(request('/status',undefined,'readonly'),context(original._id)),403);await output(await confirm(original._id,[row],0,'readonly'),403);
  await output(await images.GET(request('/image',undefined,'unknown'),context(original._id)),401);
  await output(await feishu.GET(request('/feishu',undefined,'readonly')),403);const capability=await output(await feishu.GET(request('/feishu')));assert.equal(capability.enabled,false);await output(await feishu.POST(request('/feishu',{instanceCode:'spoof'})),501);assert.deepEqual(await snapshot(),before);
  const created=await output(await confirm(original._id,[row],0,'importer'));assert.equal(created.result.purchaseIds.length,1);await db.collection('users').updateOne({_id:'importer' as any},{$set:{allow:['purchase.view','purchase.edit','beer.view']},$inc:{permissionVersion:1}});await output(await confirm(original._id,[row],0,'importer'),403);await output(await statuses.GET(request('/status',undefined,'importer'),context(original._id)),403);
 });
 await scenario('revocation immediately before the commit fence rolls the entire batch back',async()=>{
  const original=await source(),before=await snapshot(),originalUpdate=Collection.prototype.findOneAndUpdate;let injected=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!injected&&this.dbName===database&&this.collectionName==='store_meta'){injected=true;await db.collection('users').updateOne({_id:'importer' as any},{$set:{allow:[]},$inc:{permissionVersion:1}});}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
  try{await output(await confirm(original._id,[row,{...row,sourceRowId:'manual-2'}],0,'importer'),403);}finally{Collection.prototype.findOneAndUpdate=originalUpdate;}
  assert.equal(injected,true);assert.deepEqual(await snapshot(),before);assert.equal((await readStore('admin')).revision,0);
 });
 await scenario('an interruption after purchase writes but before source marking rolls back all rows, audit, revision and idempotency',async()=>{
  const original=await source(),before=await snapshot(),originalUpdate=Collection.prototype.updateOne;let injected=false;
  Collection.prototype.updateOne=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='purchase_import_sources'&&args[0]?.registered===null){injected=true;throw Error('synthetic source-marker interruption');}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
  const key=randomUUID();try{await output(await confirm(original._id,[row,{...row,sourceRowId:'manual-2'}],0,'admin',key),503);}finally{Collection.prototype.updateOne=originalUpdate;}
  assert.equal(injected,true);assert.deepEqual(await snapshot(),before);assert.equal((await output(await statuses.GET(request('/status'),context(original._id)))).registered,null);
  assert.equal((await output(await confirm(original._id,[row,{...row,sourceRowId:'manual-2'}],0,'admin',key))).result.purchaseIds.length,2);
 });
 await scenario('simultaneous confirmations with distinct request keys reuse one source registration',async()=>{
  const original=await source(),originalUpdate=Collection.prototype.findOneAndUpdate,entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let attempts=0;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(this.dbName===database&&this.collectionName==='store_meta'&&args[0]?.revision===0){attempts++;if(attempts<=2){if(attempts===2)entered.resolve();await release.promise;}}return originalUpdate.apply(this,args as any);} as typeof originalUpdate;
  const pending=Promise.all(['admin','importer'].map(who=>confirm(original._id,[row],0,who)));let timer:ReturnType<typeof setTimeout>|undefined;
  try{await Promise.race([entered.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('both confirmations should reach revision fence')),10000);})]);release.resolve();const results=await pending;assert.deepEqual(results.map(item=>item.status),[200,200]);const outputs=await Promise.all(results.map(item=>item.json()));assert.deepEqual(outputs[0].result.purchaseIds,outputs[1].result.purchaseIds);assert.equal(await db.collection('purchases').countDocuments(),1);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);assert.equal((await readStore('admin')).revision,1);}finally{clearTimeout(timer);release.resolve();Collection.prototype.findOneAndUpdate=originalUpdate;await pending.catch(()=>{});}
 });
 await scenario('the same unregistered image reruns the assistant recognizer and replaces stale OCR candidates without changing its immutable archive or business state',async()=>{
  const original=await source('9692026 | 合成旧错误酒名 | 1580.00'),before=await snapshot(),wire:TencentRequest[]=[],recognize=imageRecognition(wire);
  for(let attempt=1;attempt<=2;attempt++){
   const result=await output(await recognizeUpload({recognize}));
   assert.equal(wire.length,attempt,'every explicit upload must invoke the shared image recognizer once');assert.equal(result.source.id,original._id);assert.equal(result.source.sha256,original.sha256);assert.equal(result.provider,'tencent-tokenhub');assert.equal(result.reviewSource,'structured_candidate');assert.equal(result.purchaseDocument.rows.length,3);assert.equal(result.purchaseDocument.hasUnallocatedDiscount,true);
   assert.deepEqual(result.analysis.rows.map((item:any)=>[item.name,item.liters,item.count,item.purchasePrice,item.packaging,item.priceBasis]),imageDocument.rows.map(item=>[item.name,'20','1',item.purchasePrice,'keg','per-keg']));assert(result.analysis.rows.every((item:any)=>item.warnings.length===1&&/不自动分摊优惠/.test(item.warnings[0])),'complete facts only need the document discount notice');assert(!result.text.includes('旧错误'));assert(!('registered'in result));assert(!('proposal'in result));assert(!('intent'in result));
   assert.deepEqual(await snapshot(),before,'recognition must leave the original SHA, image bytes, archived OCR, procurement, inventory, revision and audit unchanged');
  }
  const body=JSON.parse(wire[0].body);assert.equal(body.model,imageEnvironment.TENCENT_RESEARCH_MODEL);assert.equal(body.messages[0].content,JSON.parse(wire[1].body).messages[0].content);assert(!Object.hasOwn(body,'response_format'),'The explicitly selected Flash model rejects response_format; structured output is still validated by the shared parser');assert.equal(body.tool_choice,'none');assert(!('tools'in body));assert.match(body.messages[1].content[0].image_url.url,/^data:image\/jpeg;base64,/);

 });
 await scenario('a mixed item table replaces an uncertain review with independent keg candidates while leaving orders, inventory and the original archive unchanged',async()=>{
  const original=await source('本次未读出可核对明细'),before=await snapshot(),wire:TencentRequest[]=[];
  const table={classification:'line-items',documentType:'item-table',supplierName:'',orderNumber:'',hasUnallocatedDiscount:false,rows:[
   ...['3','4'].map(count=>({name:'合成五星铁桶装啤酒20L*1',brewery:'',milliliters:'20000',count,purchasePrice:'340',priceBasis:'per-keg',packaging:'keg'})),
   ...['合成热带水果无醇啤酒330ml*24','合成红无醇啤酒330ml*24'].map(name=>({name,brewery:'',milliliters:'330',count:'24',purchasePrice:'13.3333',priceBasis:'unknown',packaging:'unsupported'})),
  ]};
  const result=await output(await recognizeUpload({recognize:imageRecognition(wire,table)}));
  assert.equal(wire.length,1);assert.equal(result.source.id,original._id);assert.equal(result.purchaseDocument.classification,'line-items');assert.equal(result.analysis.rows.length,4);
  assert.deepEqual(result.analysis.rows.map((item:any)=>[item.liters,item.count,item.purchasePrice,item.packaging]),[['20','3','340','keg'],['20','4','340','keg'],['0.33','24','','unsupported'],['0.33','24','','unsupported']]);
  assert.notEqual(result.analysis.rows[0].id,result.analysis.rows[1].id);assert(result.analysis.rows[0].warnings.some((text:string)=>text.includes('单据性质')));
  assert.match(result.text,/单据性质/);assert.deepEqual(await snapshot(),before,'candidate recognition never creates an order, receives stock or overwrites the first archive');
 });
 await scenario('new uploads archive the original once, and registered image retries return only the receipt without any recognition or writes',async()=>{
  await output(await uploads.POST(multipart({extra:true})),400);const rejectedUpload=await output(await uploads.POST(multipart({origin:'https://foreign.invalid'})),403);
  assert.equal(rejectedUpload.code,'ORIGIN_MISMATCH');
  const confirmRequest=request('/api/procurement/imports/invalid/confirm',{});
  confirmRequest.headers.set('Origin','https://foreign.invalid');
  const rejectedConfirm=await output(await confirms.POST(confirmRequest,context('invalid')),403);
  assert.equal(rejectedConfirm.code,'ORIGIN_MISMATCH');assert.equal(await db.collection('purchase_import_sources').countDocuments(),0);
  const before=(await readStore('admin')),wire:TencentRequest[]=[],created=await output(await recognizeUpload({recognize:imageRecognition(wire)}));assert.equal(wire.length,1);assert.equal(created.source.kind,'local-image');assert.equal(created.analysis.rows.length,3);assert.equal(await db.collection('purchase_import_sources').countDocuments(),1);assert.deepEqual(await readStore('admin'),before,'recognition and image archival cannot create procurement or inventory');
  const archived=await db.collection('purchase_import_sources').findOne({_id:created.source.id as any});assert(archived);assert.equal(archived.imageBase64,png.toString('base64'));assert.equal(archived.sha256,createHash('sha256').update(png).digest('hex'));
  const registered=await output(await confirm(created.source.id)),after=await snapshot();
  const retry=await output(await recognizeUpload({recognize:async()=>{throw Error('registered source must never invoke an image provider');}}));assert.equal(retry.source.id,created.source.id);assert.deepEqual(retry.registered.purchaseIds,registered.result.purchaseIds);assert.equal(retry.reviewSource,'registered_receipt');assert.equal(retry.text,'');assert.deepEqual(retry.analysis,{rows:[],unassigned:[]});assert(!('purchaseDocument'in retry));assert.deepEqual(await snapshot(),after);
  const receiptOnly=await output(await recognizeUpload({recognize:async()=>{throw Error('receipt viewing must not require model.call');}},{who:'importer'}));assert.deepEqual(receiptOnly.registered.purchaseIds,registered.result.purchaseIds);assert.deepEqual(await snapshot(),after);
 });
 await scenario('disabled, failing, invalid and nonorder image recognition never falls back to an archived OCR result',async()=>{
  await source('旧OCR合成酒 20L 2桶 680元/桶');const before=await snapshot(),wire:TencentRequest[]=[];
  const priorEnabled=process.env.SYSTEM_ASSISTANT_ENABLED;process.env.SYSTEM_ASSISTANT_ENABLED='false';
  try{const disabled=await output(await uploads.POST(multipart()),503);assert(!('text'in disabled));assert(!('analysis'in disabled));assert(!('purchaseDocument'in disabled));}finally{if(priorEnabled===undefined)delete process.env.SYSTEM_ASSISTANT_ENABLED;else process.env.SYSTEM_ASSISTANT_ENABLED=priorEnabled;}
  const failed=await output(await recognizeUpload({recognize:async()=>{throw Error('SYNTHETIC_PRIVATE_PROVIDER_FAILURE');}}),503);assert(!JSON.stringify(failed).includes('SYNTHETIC_PRIVATE_PROVIDER_FAILURE'));assert(!('text'in failed));assert(!('analysis'in failed));
  await output(await recognizeUpload({recognize:imageRecognition(wire,{...imageDocument,rows:Array(21).fill(imageDocument.rows[0])})}),503);assert.equal(wire.length,1,'invalid structured output is rejected without retrying or reinterpreting archived OCR');
  for(const [classification,documentType] of [['not-purchase','other'],['uncertain','uncertain']]){const response=await output(await recognizeUpload({recognize:imageRecognition(wire,{classification,documentType,supplierName:'',orderNumber:'',rows:[],hasUnallocatedDiscount:false})}));assert.equal(response.purchaseDocument.classification,classification);assert.deepEqual(response.analysis.rows,[]);assert(!response.text.includes('旧OCR'));}
  assert.deepEqual(await snapshot(),before);
 });
 await scenario('unregistered image model permission checks, timeout and cancellation cannot reuse archived OCR or commit changes',async()=>{
  await source('旧OCR合成酒 20L 2桶 680元/桶');const before=await snapshot();let calls=0;
  const forbidden=await output(await recognizeUpload({recognize:async()=>{calls++;throw Error('forbidden');}},{who:'importer'}),403);assert.equal(forbidden.code,'MODEL_PERMISSION_REQUIRED');assert(!('text'in forbidden));assert.equal(calls,0);
  const noPurchaseAccess=await output(await uploads.POST(multipart({who:'readonly'})),403);
  assert.equal(noPurchaseAccess.code,undefined);
  let timedSignal:AbortSignal|undefined;await output(await recognizeUpload({recognitionTimeoutMs:10,recognize:async(_input,options)=>{calls++;timedSignal=options?.signal;return new Promise(()=>{});}}),504);assert.equal(calls,1);assert.equal(timedSignal?.aborted,true);
  const controller=new AbortController();controller.abort();await output(await recognizeUpload({recognize:async()=>{calls++;throw Error('aborted images must not invoke provider');}},{signal:controller.signal}),499);assert.equal(calls,1);assert.deepEqual(await snapshot(),before);
  const wire:TencentRequest[]=[],recognize=imageRecognition(wire);await output(await recognizeUpload({recognize:async(input,options)=>{const result=await recognize(input,options);await db.collection('users').updateOne({_id:'admin' as any},{$inc:{permissionVersion:1}});return result;}},{bytes:pngTwo}),409);assert.equal(wire.length,1);assert.deepEqual(await snapshot(),before,'permissions changing during recognition must discard its result before archiving a new source');
  const revoked=await output(await recognizeUpload({recognize:async(input,options)=>{
   const result=await recognize(input,options);
   await db.collection('users').updateOne({_id:'admin' as any},{$set:{deny:['model.call']},$inc:{permissionVersion:1}});
   return result;
  }},{bytes:pngTwo}),403);
  assert.equal(revoked.code,undefined);
  assert.deepEqual(await snapshot(),before,'revocation during recognition must discard the result');
 });
}finally{await client.db(restoreName).dropDatabase();await db.dropDatabase();await client.close();await rm(archiveDirectory,{recursive:true,force:true});}
