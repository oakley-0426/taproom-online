import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';

const uri=new URL(process.env.MONGODB_URI||'');
assert(uri.protocol==='mongodb:'&&['127.0.0.1','localhost','[::1]'].includes(uri.hostname),'Explicit isolated loopback replica set required');
process.env.MONGODB_DB='taproom_voice_focus_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const {allPermissions}=await import('../lib/permissions');
const {parseAssistantIntent}=await import('../lib/system-assistant-tools');
const {createSession,passwordHash}=await import('../lib/auth');
const {createSystemAssistantHandlers}=await import('../lib/system-assistant');
const db=await getDb(),client=await getClient(),base='http://127.0.0.1:39927';
const nativeFetch=globalThis.fetch;let externalCalls=0,modelCalls=0;
globalThis.fetch=async()=>{externalCalls++;throw Error('Real external calls forbidden in focus database tests');};
try{
 await createIndexes(db);const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName);
 const actor={id:'owner',name:'合成焦点验收',permissions:allPermissions};let state=initial(actor.id);
 for(const liters of [20,30])state=command(state,'purchaseCreate',{beerId:'fixed-east',supplierId:'focus-synthetic-supplier',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:5,liters,logistics:'transit'},actor).state;
 const unlinkedName='合成尚未关联供货款';
 state=command(state,'purchaseCreate',{beerId:'',supplierId:'focus-synthetic-supplier',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:5,liters:20,logistics:'transit',sourceItem:{submissionId:'supplier-submission-'+randomUUID(),itemId:'focus-unlinked-item',libraryId:'supplier-library-'+randomUUID(),libraryVersion:1,beerName:unlinkedName,brewery:'合成供货酒厂',packageSpec:'钢桶',productVersion:'合成未关联版本'},orderRef:{id:'focus-unlinked-order',number:'SYN-FOCUS-UNLINKED',lineId:'focus-unlinked-item'}},actor,new Date().toISOString(),{supplierOrder:true}).state;
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:actor.id,businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});assert(await saveStore(state,0));
 await db.collection('users').insertOne({_id:actor.id as any,username:'focus-synthetic-owner',displayName:actor.name,role:'admin',templateId:'owner',allow:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:passwordHash(randomUUID())});
 await db.collection('suppliers').insertOne({_id:'focus-synthetic-supplier' as any,name:'合成供方',status:'active',version:1,settlementTerms:'monthly',beerIds:['fixed-east']});
 const token=await createSession(actor.id),first=state.purchases[0].id,second=state.purchases[1].id,unlinked=state.purchases[2].id;
 const before=await readStore(actor.id);
 function request(body:unknown){return new Request(base+'/api/system-assistant',{method:'POST',headers:{Origin:base,Host:'127.0.0.1:39927',Cookie:'taproom_session='+token,'Content-Type':'application/json','X-System-Assistant-User-Id':actor.id,'X-System-Assistant-Request-Id':randomUUID()},body:JSON.stringify(body)});}
 async function out(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
 const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic-captured-intent'}),audio:()=>undefined,image:()=>undefined,recognize:async({text})=>{modelCalls++;return {provider:'synthetic-captured-intent',intent:text.includes('关联哪张')?{tool:'request_clarification',args:{questions:['请明确关联哪张采购单。']}}:{tool:'prepare_receipt',args:{purchase:text.includes('另一笔')?second:first,count:2}}};}});
 // These captured model suggestions are deliberately imperfect. Explicit user
 // evidence and the trusted focus must be reconciled by the real handler.
 const receiptHandler=(purchase:string)=>createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic-captured-intent'}),audio:()=>undefined,image:()=>undefined,recognize:async()=>{modelCalls++;return {provider:'synthetic-captured-intent',intent:{tool:'prepare_receipt',args:{purchase,count:2}}};}});
 const signedDraft=(conversation:{token:string})=>JSON.parse(Buffer.from(conversation.token.split('.')[0],'base64url').toString('utf8')).draft;
 await test('authenticated selected purchase reaches receipt preparation without redundant selection',async()=>{
  const result=await out(await handler.POST(request({mode:'recognize',text:'当前这单实际到了2桶，先核对，不要提交',purchaseId:first})));
  assert.equal(result.proposal.receiptReview.purchaseId,first);assert.equal(result.proposal.receiptReview.actualCount,2);assert.equal(result.proposal.receiptReview.liters,20);assert.equal(result.conversation.receipt.purchaseId,first);
 });
 await test('explicit other purchase overrides trusted page focus',async()=>{
  const result=await out(await handler.POST(request({mode:'recognize',text:`改办另一笔采购 ${second}，本次实际收到2桶`,purchaseId:first})));
  assert.equal(result.proposal.receiptReview.purchaseId,second);assert.equal(result.proposal.receiptReview.liters,30);
 });
 await test('a real signed clarification retains two barrels and continues by selected choice without another model call',async()=>{
  const result=await out(await handler.POST(request({mode:'recognize',text:'跳东湖本次实际到了2桶，先核对关联哪张采购'})));
  assert.equal(result.proposal,undefined);assert.equal(result.conversation.receipt.actualCount,2);
  const choice=result.conversation.choices.find((item:any)=>item.label.includes(first));assert(choice);
  const calls=modelCalls,continued=await out(await handler.POST(request({mode:'continue',conversationToken:result.conversation.token,choiceId:choice.id})));
  assert.equal(continued.proposal.receiptReview.purchaseId,first);assert.equal(continued.proposal.receiptReview.actualCount,2);assert.equal(modelCalls,calls);
 });
 await test('explicit unknown purchase cannot be replaced with trusted UI focus or a previously selected order',async()=>{
  const unknown='P-SYNTHETIC-UNKNOWN-ORDER',strict=receiptHandler(unknown),prepared=await out(await handler.POST(request({mode:'recognize',text:'当前这单实际到了2桶，先核对，不要提交',purchaseId:first})));
  for(const conversationToken of [undefined,prepared.conversation.token]){
   const result=await out(await strict.POST(request({mode:'recognize',text:`采购 ${unknown} 本次实际收到2桶`,purchaseId:first,...(conversationToken?{conversationToken}:{})})));
   assert.equal(result.proposal,undefined);assert(result.questions.length>0);assert.equal(result.conversation.receipt.actualCount,2);assert.notEqual(result.conversation.receipt.purchaseId,first);assert.notEqual(result.conversation.receipt.purchaseId,second);
   const draft=signedDraft(result.conversation);assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:draft}));assert.equal(draft.count,2);assert.notEqual(draft.purchase,first);
  }
 });
 await test('explicit current-order rejection blocks a stale model target with UI focus and signed prior selection',async()=>{
  const strict=receiptHandler(first),prepared=await out(await handler.POST(request({mode:'recognize',text:'当前这单实际到了2桶，先核对，不要提交',purchaseId:first})));
  for(const conversationToken of [undefined,prepared.conversation.token]){
   const result=await out(await strict.POST(request({mode:'recognize',text:'这单先不要收货，本次实际收到2桶，请重新核对对应采购',purchaseId:first,...(conversationToken?{conversationToken}:{})})));
   assert.equal(result.proposal,undefined);assert(result.questions.length>0);assert.equal(result.conversation.receipt.actualCount,2);assert.notEqual(result.conversation.receipt.purchaseId,first);assert.notEqual(signedDraft(result.conversation).purchase,first);
  }
 });
 await test('unlinked supplier order retains a parseable non-executable signed receipt draft and preparation-association question',async()=>{
  const strict=receiptHandler(unlinked),result=await out(await strict.POST(request({mode:'recognize',text:`采购 ${unlinked} 本次实际收到2桶`,purchaseId:unlinked})));
  assert.equal(result.proposal,undefined);assert.match(result.questions.join(' '),/酒款准备.*关联/);assert.equal(result.conversation.receipt.purchaseId,unlinked);assert.equal(result.conversation.receipt.actualCount,2);assert.equal(result.conversation.receipt.liters,20);assert.equal(result.conversation.receipt.beerName,unlinkedName);
  const draft=signedDraft(result.conversation);assert.deepEqual(draft,{source:'purchase',purchase:unlinked,count:2,liters:20});assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:draft}));
  const calls=modelCalls,continued=await out(await strict.POST(request({mode:'continue',conversationToken:result.conversation.token,fields:{count:2}})));
  assert.equal(continued.proposal,undefined);assert.match(continued.questions.join(' '),/酒款准备.*关联/);assert.equal(continued.conversation.receipt.purchaseId,unlinked);assert.equal(continued.conversation.receipt.actualCount,2);assert.equal(modelCalls,calls);assert.deepEqual(signedDraft(continued.conversation),draft);
 });
 await test('a signed clarification refreshes denied quantity without reviving it on a neutral follow-up',async()=>{
  const clarify=createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic-clarification-refresh'}),audio:()=>undefined,image:()=>undefined,recognize:async({text})=>{modelCalls++;return {provider:'synthetic-clarification-refresh',intent:text.includes('实际收到2桶')?{tool:'prepare_receipt',args:{purchase:first,count:2}}:{tool:'request_clarification',args:{questions:['请核对本次实际收到多少桶。']}}};}});
  const prepared=await out(await clarify.POST(request({mode:'recognize',text:'当前这单实际收到2桶，先核对',purchaseId:first})));
  assert.equal(prepared.conversation.receipt.actualCount,2);
  const withdrawn=await out(await clarify.POST(request({mode:'recognize',text:'其实没有收到2桶，数量还不能确定，不要提交。',conversationToken:prepared.conversation.token,purchaseId:first})));
  assert.equal(withdrawn.proposal,undefined);assert.equal(signedDraft(withdrawn.conversation).count,undefined);assert.equal(withdrawn.conversation.receipt.actualCount,undefined);assert.equal(withdrawn.conversation.receipt.purchaseId,first);
  const neutral=await out(await clarify.POST(request({mode:'recognize',text:'继续核对。',conversationToken:withdrawn.conversation.token,purchaseId:first})));
  assert.equal(neutral.proposal,undefined);assert.equal(signedDraft(neutral.conversation).count,undefined);assert.equal(neutral.conversation.receipt.actualCount,undefined);assert.equal(neutral.conversation.receipt.purchaseId,first);
 });
 await test('a single receive plan carries a signed receipt draft into a quantity-preserving capacity correction',async()=>{
  let modelHistory:any;
  const planned=createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic-single-plan-memory'}),audio:()=>undefined,image:()=>undefined,recognize:async({text,conversation})=>{modelCalls++;modelHistory=conversation;return {provider:'synthetic-single-plan-memory',intent:text.includes('30升')?{tool:'prepare_receipt',args:{liters:30}}:{tool:'plan_operations',args:{operations:[{action:'receive',beer:'fixed-east',source:'direct',count:2,liters:20}]}}};}});
  const firstResult=await out(await planned.POST(request({mode:'recognize',text:'跳东湖直接入库2桶，每桶20升，先核对不要提交。'})));
  assert(firstResult.proposal);assert.equal(firstResult.conversation.receipt.actualCount,2);assert.equal(firstResult.conversation.receipt.liters,20);assert.equal(signedDraft(firstResult.conversation).source,'direct');
  const updated=await out(await planned.POST(request({mode:'recognize',text:'每桶容量更正为30升，数量不变，别提交。',conversationToken:firstResult.conversation.token})));
  assert.equal(modelHistory.draft.count,2);assert.equal(modelHistory.draft.beer,'fixed-east');assert.equal(modelHistory.draft.source,'direct');
  assert.equal(updated.proposal.receiptReview.actualCount,2);assert.equal(updated.proposal.receiptReview.liters,30);assert.equal(updated.proposal.receiptReview.source,'direct');
 });
 await test('unrecognized focus is rejected before model invocation and previews never write inventory',async()=>{
  const calls=modelCalls;await out(await handler.POST(request({mode:'recognize',text:'当前这单实际到了2桶',purchaseId:'unrecognized-synthetic-purchase'})),400);assert.equal(modelCalls,calls);
  assert.deepEqual(await readStore(actor.id),before);assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('idempotency_requests').countDocuments(),0);assert.equal(externalCalls,0);
 });
}finally{globalThis.fetch=nativeFetch;await db.dropDatabase();await client.close();}
