import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Db} from 'mongodb';
import sharp from 'sharp';
import type {PurchaseDocumentDraft} from '../lib/purchase-document';
import type {FeishuApprovalSource,FeishuApprovalVersion} from '../lib/feishu-approval-store-types';

const mongoUri=process.env.MONGODB_URI;
assert(mongoUri&&['127.0.0.1','localhost','[::1]'].includes(new URL(mongoUri).hostname),'Feishu image tests require an explicit loopback MongoDB');
process.env.MONGODB_DB='taproom_feishu_image_test_'+randomUUID().replaceAll('-','');
process.env.SYSTEM_ASSISTANT_ENABLED='false';
process.env.FEISHU_APPROVAL_ENABLED='false';
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {createSession,cookieName}=await import('../lib/auth');
const {createFeishuPurchaseImageHandler}=await import('../lib/feishu-purchase-image');
const {feishuApprovalPermissions}=await import('../lib/feishu-approval-db');
const db:Db=await getDb(),client=await getClient(),base='http://localhost:3000',endpoint='/api/procurement/imports/feishu/recognize';
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const sourceId=hash('synthetic-source'),versionId=hash('synthetic-version'),fileId=hash('synthetic-file');
const reference={sourceId,versionId,fileId};
const png=await sharp({create:{width:2,height:2,channels:3,background:'#456'}}).png().toBuffer();
const permissions=[...feishuApprovalPermissions,'model.call'] as const;
const document:PurchaseDocumentDraft={classification:'purchase',documentType:'purchase-order',supplierName:'合成供应商',orderNumber:'合成订单',rows:[{id:'line-1',name:'合成酒',brewery:'合成酒厂',milliliters:'20000',count:'2',purchasePrice:'680',priceBasis:'per-keg',packaging:'keg'}],hasUnallocatedDiscount:false};
const recognized={text:'合成酒，20 L，2 桶，每桶 680 元。',questions:[],provider:'synthetic-image',reviewSource:'structured_candidate' as const,purchaseDocument:document};
let tokens:Record<string,string>={},modelCalls=0,externalCalls=0;
const originalFetch=globalThis.fetch;
globalThis.fetch=async()=>{externalCalls++;throw Error('No real provider calls in Feishu image tests');};
function request(body:unknown=reference,who='worker',id=randomUUID()){
 return new Request(base+endpoint,{method:'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:cookieName+'='+(tokens[who]||'invalid'),'Content-Type':'application/json','X-System-Assistant-Request-Id':id,...(who==='unknown'?{}:{'X-System-Assistant-User-Id':who})},body:JSON.stringify(body)});
}
async function output(response:Response,status=200):Promise<any>{assert.equal(response.status,status,await response.clone().text());return response.json();}
const handler=(work?:()=>Promise<void>)=>createFeishuPurchaseImageHandler({recognize:async(input,options)=>{modelCalls++;assert.deepEqual(Buffer.from(input.data),png);assert.equal(input.mimeType,'image/png');assert(options?.signal);await work?.();return recognized;}});
async function snapshot(){const names=(await db.collections()).map(collection=>collection.collectionName).sort();return Object.fromEntries(await Promise.all(names.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){
 for(const collection of await db.collections())await collection.deleteMany({});
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',revision:7});
 tokens={};
 for(const id of ['admin','worker','reader']){
  await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:id==='worker'?[...permissions]:[],deny:[],permissionVersion:0,passwordVersion:0});
  tokens[id]=await createSession(id);
 }
 const source:FeishuApprovalSource={_id:sourceId,tenantKey:'synthetic-tenant',approvalCode:'synthetic-definition',instanceId:'synthetic-instance',kind:'purchase',number:'合成审批',status:'APPROVED',startedAt:1,completedAt:2,latestVersionId:versionId,createdAt:'synthetic',updatedAt:'synthetic',createdBy:'worker',sourceRevision:1,links:[]};
 const version:FeishuApprovalVersion={_id:versionId,sourceId,fingerprint:hash('synthetic-fingerprint'),fields:[],files:[{id:fileId,name:'合成图片.png',mimeType:'image/png',size:png.length,sha256:hash(png),status:'saved',dataBase64:png.toString('base64')}],warnings:[],createdAt:'synthetic',createdBy:'worker'};
 await db.collection<FeishuApprovalSource>('feishu_approval_sources').insertOne(source);
 await db.collection<FeishuApprovalVersion>('feishu_approval_versions').insertOne(version);
 await db.collection('purchases').insertOne({_id:'synthetic-purchase' as any,paymentStatus:'unpaid',receivedCount:0});
 modelCalls=0;
}
async function scenario(name:string,work:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await work();assert.equal(externalCalls,0);});}

try{
 await scenario('offline local archive returns only review candidates without changing any collection',async()=>{
  const before=await snapshot(),result=await output(await handler()(request()));
  assert.equal(modelCalls,1);assert.equal(result.me.id,'worker');assert.deepEqual(result.purchaseDocument,document);assert.deepEqual(result.source,{...reference,name:'合成图片.png',number:'合成审批'});assert.equal(result.reviewSource,'structured_candidate');
  for(const forbidden of ['dataBase64','sha256','tenantKey','approvalCode','proposal','intent','tool_calls'])assert(!JSON.stringify(result).includes('"'+forbidden+'"'));
  assert.deepEqual(await snapshot(),before);assert.equal(result.me.permissions.includes('model.call'),true);
 });
 await scenario('every permission, session, account header and same-origin check precedes model access',async()=>{
  const api=handler();await output(await api(request(reference,'unknown')),401);await output(await api(request(reference,'reader')),403);
  for(const missing of permissions){await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:permissions.filter(value=>value!==missing)},$inc:{permissionVersion:1}});await output(await api(request()),403);}
  await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[...permissions]},$inc:{permissionVersion:1}});
  const wrongAccount=request();wrongAccount.headers.set('X-System-Assistant-User-Id','other-user');await output(await api(wrongAccount),409);
  const foreign=request();foreign.headers.set('Origin','https://foreign.synthetic.invalid');await output(await api(foreign),403);assert.equal(modelCalls,0);
 });
 await scenario('strict references reject caller-controlled URLs, bytes, fields and cross-source versions',async()=>{
  const api=handler();
  for(const body of [null,[],{}, {...reference,sourceUrl:'https://private.invalid'}, {...reference,image:png.toString('base64')},{...reference,confirmed:true},{...reference,fileId:'invalid'},{sourceId,versionId}])await output(await api(request(body)),400);
  await output(await api(request({...reference,sourceId:hash('missing-source')})),404);
  await output(await api(request({...reference,versionId:hash('old-version')})),409);
  await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{sourceId:hash('another-source')}});await output(await api(request()),404);
  assert.equal(modelCalls,0);
 });
 await scenario('unavailable sources, missing files and PDFs fail before model access',async()=>{
  const api=handler();await db.collection('feishu_approval_sources').updateOne({_id:sourceId as any},{$set:{status:'UNAVAILABLE'}});await output(await api(request()),409);
  await db.collection('feishu_approval_sources').updateOne({_id:sourceId as any},{$set:{status:'APPROVED'}});
  await output(await api(request({...reference,fileId:hash('missing-file')})),404);
  await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{'files.0.status':'failed'}});await output(await api(request()),404);
  await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{'files.0.status':'saved','files.0.mimeType':'application/pdf'}});const pdf=await output(await api(request()),415);assert.match(pdf.message,/PDF.*图片/);
  await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{'files.0.mimeType':'image/heic'}});await output(await api(request()),415);assert.equal(modelCalls,0);
 });
 await scenario('byte integrity, format, size and animations are checked before model access',async()=>{
  const api=handler();
  for(const patch of [{'files.0.size':png.length+1},{'files.0.sha256':hash('wrong')},{'files.0.dataBase64':'not-base64'},{'files.0.size':5*1024*1024+1}]){
   await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{'files.0.size':png.length,'files.0.sha256':hash(png),'files.0.dataBase64':png.toString('base64'),...patch}});await output(await api(request()),typeof patch['files.0.size']==='number'&&patch['files.0.size']>5*1024*1024?413:409);
  }
  const invalid=Buffer.from('invalid PNG');await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{'files.0.size':invalid.length,'files.0.sha256':hash(invalid),'files.0.dataBase64':invalid.toString('base64')}});await output(await api(request()),400);
  const frames=Buffer.from([255,0,0,255,0,255,0,255]),animated=await sharp(frames,{raw:{width:1,height:2,channels:4,pageHeight:1}}).webp({loop:0,delay:[100,100]}).toBuffer();assert.equal((await sharp(animated,{animated:true}).metadata()).pages,2);
  await db.collection('feishu_approval_versions').updateOne({_id:versionId as any},{$set:{'files.0.mimeType':'image/webp','files.0.size':animated.length,'files.0.sha256':hash(animated),'files.0.dataBase64':animated.toString('base64')}});await output(await api(request()),400);assert.equal(modelCalls,0);
 });
 await scenario('permission or same-grant version changes during recognition discard candidates',async()=>{
  const revoke=handler(async()=>{await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[]},$inc:{permissionVersion:1}});});const denied=await output(await revoke(request()),403);assert(!('purchaseDocument'in denied));
  await db.collection('users').updateOne({_id:'worker' as any},{$set:{allow:[...permissions]},$inc:{permissionVersion:1}});
  const change=handler(async()=>{await db.collection('users').updateOne({_id:'worker' as any},{$inc:{permissionVersion:1}});});const stale=await output(await change(request()),409);assert(!('purchaseDocument'in stale));assert.equal(modelCalls,2);
 });
 await scenario('source revision or approval status changes during recognition discard candidates',async()=>{
  for(const update of [{$inc:{sourceRevision:1}},{$set:{status:'UNAVAILABLE'}},{$set:{latestVersionId:hash('updated-version')}}]){
   await db.collection('feishu_approval_sources').updateOne({_id:sourceId as any},{$set:{status:'APPROVED',latestVersionId:versionId}});
   const api=handler(async()=>{await db.collection('feishu_approval_sources').updateOne({_id:sourceId as any},update);}),result=await output(await api(request()),409);assert(!('purchaseDocument'in result));
  }
  assert.equal(modelCalls,3);
 });
 await scenario('recognition admission prevents repeated or overlapping provider calls',async()=>{
  let complete!:()=>void,entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;}),wait=new Promise<void>(resolve=>{complete=resolve;}),api=handler(async()=>{entered();await wait;});
  const id=randomUUID(),first=api(request(reference,'worker',id));await ready;
  try{await output(await api(request(reference,'worker',id)),409);await output(await api(request()),409);assert.equal(modelCalls,1);}finally{complete();}
  await output(await first);await output(await api(request(reference,'worker',id)),409);await output(await handler()(request()));assert.equal(modelCalls,2);
 });
 await scenario('provider failures redact details and release admission without implicit retry',async()=>{
  const failed=handler(async()=>{throw Error('PRIVATE_PROVIDER_SECRET');}),result=await output(await failed(request()),503);assert(!JSON.stringify(result).includes('PRIVATE_PROVIDER_SECRET'));assert.equal(modelCalls,1);
  await output(await handler()(request()));assert.equal(modelCalls,2);
  const aborted=request(),controller=new AbortController();controller.abort();const cancelled=new Request(aborted,{signal:controller.signal});await output(await handler()(cancelled),499);assert.equal(modelCalls,2);
 });
}finally{
 globalThis.fetch=originalFetch;
 try{await db.dropDatabase();}finally{await client.close();}
}
