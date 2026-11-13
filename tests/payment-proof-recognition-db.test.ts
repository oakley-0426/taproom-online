import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import sharp from 'sharp';
const uri=process.env.MONGODB_URI||'';assert(['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'requires explicit loopback replica set');
process.env.MONGODB_DB='taproom_proof_recognition_'+randomUUID().replaceAll('-','');
process.env.SYSTEM_ASSISTANT_ENABLED='true';process.env.SYSTEM_ASSISTANT_MODEL_SOURCE='dedicated';process.env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY='synthetic-proof-key';process.env.SYSTEM_ASSISTANT_MODEL='deepseek/deepseek-flash';process.env.SYSTEM_ASSISTANT_IMAGE_MODEL='deepseek/deepseek-flash';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),auth=await import('../lib/auth'),{settlementHash}=await import('../lib/supplier-settlement'),api=await import('../app/api/procurement/order-payments/recognize/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000',originalFetch=globalThis.fetch;let calls=0,mode='paid',duringCall:(()=>Promise<void>)|undefined;const cookies:Record<string,string>={};
const paid=(amount:string)=>({amount,currency:'CNY',status:'paid',evidence:'支付成功 '+amount});
globalThis.fetch=async(input,init)=>{calls++;assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');const body=JSON.parse(String(init?.body));assert.equal(body.model,'deepseek/deepseek-flash');assert.equal(body.response_format,undefined);assert(body.messages[1].content[0].image_url.url.startsWith('data:image/jpeg;base64,'));assert.match(body.messages[0].content,/不执行付款/);if(duringCall){const invoke=duringCall;duringCall=undefined;await invoke();}if(mode==='failed')return Response.json({error:{code:'internal',message:'NEVER_ECHO_SYNTHETIC_PRIVATE_PROVIDER_DETAIL'}},{status:503});const content=mode==='multiple'?{visibleText:'支付成功 12.00 支付成功 20.00',amounts:[paid('12.00'),paid('20.00')],reason:'两笔金额，请人工核对'}:mode==='substring'?{visibleText:'支付成功 132.50',amounts:[{...paid('32.50'),evidence:'支付成功 132.50'}],reason:'金额数字不一致'}:{visibleText:'支付成功 32.50',amounts:[paid('32.50')],reason:''};return Response.json({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(content)}}]});};
const req=(proofId:string,who='owner',extra:Record<string,unknown>={},signal?:AbortSignal)=>new Request(base+'/api/procurement/order-payments/recognize',{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookies[who]||''},body:JSON.stringify({statementId:'synthetic-statement',proofId,...extra}),signal});
const json=async(r:Response,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
const auditCount=()=>db.collection('permission_audit').countDocuments({action:'payment.proof-recognition'});
const business=async()=>({statement:await db.collection('supplier_settlements').findOne({_id:'synthetic-statement' as any}),store:await db.collection('store_meta').findOne({_id:'main' as any}),purchases:await db.collection('purchases').find({}).toArray(),kegs:await db.collection('kegs').find({}).toArray()});
try{
 await createIndexes(db);await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',revision:0});
 for(const [id,allow] of [['owner',[]],['payer',['purchase.view','purchase.pay','supplier.view']],['reader',['purchase.view','supplier.view','model.call']]] as const){await db.collection('users').insertOne({_id:id as any,username:id,role:id==='owner'?'admin':'staff',templateId:'readonly',allow:[...allow],passwordHash:auth.passwordHash(randomUUID()),passwordVersion:0,permissionVersion:0});cookies[id]=auth.cookieName+'='+await auth.createSession(id);}
 const bytes=await sharp({create:{width:20,height:30,channels:3,background:'#336644'}}).png().toBuffer(),dataBase64=bytes.toString('base64'),proofs=Array.from({length:8},(_,i)=>({id:'settlement-proof-'+randomUUID(),type:'image/png',size:bytes.length,dataBase64,sha256:settlementHash(dataBase64),name:'合成水单'+i,createdBy:'owner',createdAt:new Date().toISOString()}));
 await db.collection('supplier_settlements').insertOne({_id:'synthetic-statement' as any,supplierId:'synthetic-supplier',version:1,proofs,payments:[],lines:[],approvals:[],adjustments:[],mutations:[]});
 const before=await business();
 await test('authentication, payment/model grants, stored proof provenance and explicit Flash configuration guard all provider spending',async()=>{
  await json(await api.POST(req(proofs[0].id,'anonymous')),401);await json(await api.POST(req(proofs[0].id,'payer')),403);await json(await api.POST(req(proofs[0].id,'reader')),403);
  await json(await api.POST(req('unregistered-proof')),400);await json(await api.POST(req(proofs[0].id,'owner',{dataBase64,amount:'999'})),400);
  await db.collection('supplier_settlements').updateOne({_id:'synthetic-statement' as any},{$set:{'proofs.0.sha256':'f'.repeat(64)}});await json(await api.POST(req(proofs[0].id)),400);await db.collection('supplier_settlements').updateOne({_id:'synthetic-statement' as any},{$set:{'proofs.0.sha256':proofs[0].sha256}});
  process.env.SYSTEM_ASSISTANT_ENABLED='false';await json(await api.POST(req(proofs[0].id)),400);process.env.SYSTEM_ASSISTANT_ENABLED='true';process.env.SYSTEM_ASSISTANT_IMAGE_MODEL='kimi-k3.1-pro';await json(await api.POST(req(proofs[0].id)),400);process.env.SYSTEM_ASSISTANT_IMAGE_MODEL='deepseek/deepseek-flash';assert.equal(calls,0);assert.equal(await auditCount(),0);
 });
 await test('actual stored proof is recognized read-only, cached and traceable without posting a payment or changing revision',async()=>{
  const result=await json(await api.POST(req(proofs[0].id)));assert.equal(result.amount,'32.50');assert.equal(result.model,'deepseek/deepseek-flash');assert.equal(calls,1);assert.deepEqual(await business(),before);
  assert.equal((await json(await api.POST(req(proofs[0].id)))).reused,true);assert.equal(calls,1);assert.equal(await auditCount(),1);
  const audit=await db.collection('permission_audit').findOne({action:'payment.proof-recognition'});assert.equal(audit?.changes.proofId,proofs[0].id);assert.equal(audit?.changes.sha256,proofs[0].sha256);assert.equal(audit?.changes.result.amount,'32.50');
 });
 await test('multiple amounts and mismatched numeric evidence remain manual; provider failures retry without caching or leaking details',async()=>{
  mode='multiple';assert.equal((await json(await api.POST(req(proofs[1].id)))).amount,null);mode='substring';assert.equal((await json(await api.POST(req(proofs[2].id)))).amount,null);
  mode='failed';const failed=await json(await api.POST(req(proofs[3].id)),400);assert(!failed.message.includes('NEVER_ECHO'));assert.equal(await auditCount(),3);mode='paid';assert.equal((await json(await api.POST(req(proofs[3].id)))).amount,'32.50');assert.equal(await auditCount(),4);assert.deepEqual(await business(),before);
 });
 await test('live revocation, changed proof bytes and cancellation prevent accepting provider results',async()=>{
  const saved=await auditCount();duringCall=async()=>{await db.collection('users').updateOne({_id:'owner' as any},{$set:{deny:['model.call']},$inc:{permissionVersion:1}});};await json(await api.POST(req(proofs[4].id)),403);assert.equal(await auditCount(),saved);const called=calls;await json(await api.POST(req(proofs[0].id)),403);assert.equal(calls,called);
  await db.collection('users').updateOne({_id:'owner' as any},{$set:{deny:[]},$inc:{permissionVersion:1}});
  duringCall=async()=>{await db.collection('supplier_settlements').updateOne({_id:'synthetic-statement' as any},{$set:{'proofs.5.sha256':'f'.repeat(64)}});};await json(await api.POST(req(proofs[5].id)),400);assert.equal(await auditCount(),saved);
  await db.collection('supplier_settlements').updateOne({_id:'synthetic-statement' as any},{$set:{'proofs.5.sha256':proofs[5].sha256}});
  const controller=new AbortController();duringCall=async()=>{controller.abort();};await json(await api.POST(req(proofs[6].id,'owner',{},controller.signal)),400);assert.equal(await auditCount(),saved);assert.deepEqual(await business(),before);
 });
}finally{globalThis.fetch=originalFetch;await db.dropDatabase();await client.close();}
