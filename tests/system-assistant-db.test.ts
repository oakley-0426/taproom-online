import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';

assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'system assistant tests require an isolated loopback MongoDB');
const database='taproom_system_assistant_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash,actor}=await import('../lib/auth');
const {createSystemAssistantHandlers,buildSystemAssistantPreview,systemAssistantProposalLifetimeMs,systemAssistantConversationLifetimeMs,systemAssistantIdempotencyKey}=await import('../lib/system-assistant');
const {summarizeSystemAssistantResponse}=await import('../lib/system-assistant-diagnostics');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000';
const fetchOriginal=globalThis.fetch;let externalCalls=0,modelCalls=0,clock=Date.now();
globalThis.fetch=async()=>{externalCalls++;throw Error('Real external calls are forbidden in system-assistant database tests');};
const naturalIntents=new Map<string,unknown>();
const api=createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic'}),recognize:async({text})=>{modelCalls++;return {provider:'synthetic-tool-calls',intent:naturalIntents.get(text)??JSON.parse(text)};},audio:()=>undefined,image:()=>undefined,now:()=>clock});
const workerPermissions=['inventory.view','inventory.receive','inventory.assign','inventory.dates','beer.view','beer.edit','tap.mount','tap.finish','tap.pause','purchase.view','purchase.edit','purchase.receive','supplier.view','model.call'];
let tokens:Record<string,string>={};
const hash=passwordHash(randomUUID());
function request(body?:unknown,who='worker',extra:Record<string,string>={}){return new Request(base+'/api/system-assistant',{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+(tokens[who]||''),'Content-Type':'application/json','X-System-Assistant-User-Id':who,'X-System-Assistant-Request-Id':randomUUID(),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function out(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function recognize(tool:string,args:Record<string,unknown>={},who='worker',handler=api){
 let text=JSON.stringify({tool,args});
 if(tool==='receive_purchase'){const state=(await readStore('worker')).state,purchase=state.purchases.find(item=>item.id===args.purchase)!;text=`收到${args.count??purchase.count}桶${state.beers.find(beer=>beer.id===purchase.beerId)!.name}，明确来自采购 ${purchase.id}，每桶${purchase.liters}升，按这笔采购整笔收货`;naturalIntents.set(text,{tool,args});}
 if(tool==='receive_stock'){const state=(await readStore('worker')).state,beer=state.beers.find(item=>item.id===args.beer||item.name===args.beer);text=`直接入库，不关联采购：收到${args.count}桶${beer?.name||args.beer}，每桶${args.liters}升`;naturalIntents.set(text,{tool,args});}
 return out(await handler.POST(request({mode:'recognize',text},who)));
}
async function proposal(tool:string,args:Record<string,unknown>={},who='worker'){const result=await recognize(tool,args,who);assert(result.proposal,JSON.stringify(result));return result.proposal;}
function confirmation(item:any,extra:Record<string,unknown>={}){return {mode:'execute',token:item.token,confirmed:true,...(item.confirmation?.kind==='physical_connection'?{connectionConfirmed:true}:{}),...extra};}
async function execute(item:any,who='worker',extra:Record<string,unknown>={}){return api.POST(request(confirmation(item,extra),who));}
async function businessSnapshot(){const collections=['store_meta','beers','kegs','purchases','suppliers','tap_sessions','keg_events','daily_reports','stocktakes','idempotency_requests','permission_audit'];return Object.fromEntries(await Promise.all(collections.map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){
 assert.equal(db.databaseName,database);clock=Date.now();for(const collection of await db.collections())await collection.deleteMany({});
 let state=initial('owner');const owner={id:'owner',name:'Synthetic owner'};
 state=command(state,'receive',{beerId:'fixed-normal',count:2,liters:20,expires:'2099-01-01',slot:'A1'},owner).state;
 state=command(state,'receive',{beerId:'fixed-chat',count:1,liters:20,expires:'2099-01-01',slot:'A2'},owner).state;
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});assert(await saveStore(state,0));
 await db.collection('permission_templates').insertOne({_id:'manager' as any,name:'测试店长',permissions:[],version:1});tokens={};for(const id of ['owner','worker','peer','catalog','restricted','no-model']){await db.collection('users').insertOne({_id:id as any,username:id,displayName:'Synthetic '+id,role:id==='owner'?'admin':'staff',templateId:['worker','peer'].includes(id)?'manager':'readonly',allow:['worker','peer'].includes(id)?workerPermissions:id==='catalog'?['beer.view','model.call']:id==='restricted'?['model.call']:id==='no-model'?['beer.view']:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:hash});tokens[id]=await createSession(id);}
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',status:'active',version:1,settlementTerms:'monthly',beerIds:['fixed-normal'],contact:'secret contact',phone:'secret phone',wechat:'secret wechat',notes:'secret notes'});
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();});}

try{
 await createIndexes(db);const hello=await db.admin().command({hello:1});assert(hello.setName&&hello.isWritablePrimary,'real writable replica set required');
 await scenario('configured status is not provider verification; default-disabled and unauthorized model requests never call a provider',async()=>{
  const disabled=createSystemAssistantHandlers({modelStatus:()=>({configured:false,message:'系统助手模型尚未配置'}),recognize:async()=>{throw Error('disabled provider must never be called');},audio:()=>undefined,image:()=>undefined});
  const status=await out(await disabled.GET(request(undefined,'catalog')));assert.equal(status.capabilities.text,false);assert.equal(status.capabilities.audio,false);assert.equal(status.capabilities.image,false);assert(!status.tools.some((tool:any)=>tool.function.name==='query_inventory'));
  const before=await businessSnapshot(),calls=modelCalls;await out(await disabled.POST(request({mode:'recognize',text:'查询酒款'},'catalog')),503);await out(await api.POST(request({mode:'recognize',text:'{}'},'no-model')),403);assert.equal(modelCalls,calls);assert.deepEqual(await businessSnapshot(),before);
  await out(await api.POST(request({mode:'recognize',text:'{}'},'worker',{Origin:'https://untrusted.invalid'})),403);await out(await api.GET(request(undefined,'anonymous')),401);await out(await api.POST(request({mode:'recognize',text:'{}'},'worker',{'X-System-Assistant-User-Id':'peer'})),409);
 });
 await scenario('model failure reasons and structural diagnostics survive the API without exposing provider content or writing business data',async()=>{
  const before=await businessSnapshot();
  const diagnostic=summarizeSystemAssistantResponse({choices:[{index:0,finish_reason:'length',message:{role:'assistant',content:'PRIVATE_PROVIDER_CONTENT',reasoning_content:'PRIVATE_REASONING',tool_calls:[]}}]},200);
  const failure=Object.assign(new Error('模型响应未通过校验'),{name:'SystemAssistantModelError',status:503,reasonCode:'truncated',diagnostic});
  const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic'}),recognize:async()=>{throw failure;},now:()=>clock});
  const result=await out(await handler.POST(request({mode:'recognize',text:'合成诊断需求'})),503);
  assert.equal(result.reasonCode,'truncated');assert.deepEqual(result.diagnostic,{...diagnostic});
  assert(!JSON.stringify(result).includes('PRIVATE_'));
  failure.reasonCode='PRIVATE_UNKNOWN_REASON';Object.assign(failure,{diagnostic:{...diagnostic,raw:'PRIVATE_RAW_BODY'}});
  const rejected=await out(await handler.POST(request({mode:'recognize',text:'合成诊断需求'})),503);
  assert.equal(rejected.reasonCode,undefined);assert.equal(rejected.diagnostic,undefined);
  assert(!JSON.stringify(rejected).includes('PRIVATE_'));assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('read tools return bounded local projections without stock or supplier-contact leakage or writes',async()=>{
  const before=await businessSnapshot(),beers=await recognize('query_beers',{},'catalog');assert(beers.query.result.rows.length>=4);assert.equal(beers.proposal,undefined);
  const inventory=await recognize('query_inventory',{kegId:'K-000001'});assert.equal(inventory.query.result.total,1);assert.equal(inventory.query.result.rows[0].id,'K-000001');assert.equal(inventory.proposal,undefined);
  await out(await api.POST(request({mode:'recognize',text:JSON.stringify({tool:'query_inventory',args:{}})},'catalog')),403);
  const supplier=await recognize('query_suppliers');assert(!JSON.stringify(supplier.query).includes('secret'));assert.equal(supplier.query.result.rows[0].name,'合成供应商');assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('strict single-tool parsing rejects arbitrary code, unknown fields and multiple intents; high-risk tools navigate only',async()=>{
  const before=await businessSnapshot();for(const intent of [{tool:'run_code',args:{code:'db.dropDatabase()'}},{tool:'create_beer',args:{name:'X',brewery:'Y',script:'delete'}},{tool:'query_beers',args:{},actions:[{tool:'create_beer',args:{}}]},[{tool:'query_beers',args:{}},{tool:'create_beer',args:{}}]])await out(await api.POST(request({mode:'recognize',text:JSON.stringify(intent)})),400);
  const navigation=await recognize('navigate',{page:'account'},'catalog');assert(navigation.navigation.href);assert.equal(navigation.proposal,undefined);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('preview and abandoned confirmation never write; explicit confirmation creates one shared beer and repeated confirmation writes once',async()=>{
  const before=await businessSnapshot(),item=await proposal('create_beer',{name:'合成助手新酒',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'5.5'});assert.equal(item.command.type,'beerSave');assert.deepEqual(await businessSnapshot(),before);
  await out(await execute(item,'worker',{confirmed:false}),400);assert.deepEqual(await businessSnapshot(),before);await out(await execute(item));const after=await businessSnapshot();assert.equal(await db.collection('beers').countDocuments(),5);assert.equal(await db.collection('kegs').countDocuments(),3);await out(await execute(item));assert.deepEqual(await businessSnapshot(),after);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);
 });
 await scenario('signature tampering, actor/session binding, body mutation and expiry are rejected before any write',async()=>{
  const item=await proposal('create_beer',{name:'合成安全新酒',brewery:'合成酒厂',abv:'5.5'}),before=await businessSnapshot();await out(await execute(item,'peer'),409);
  await out(await api.POST(request({...confirmation(item),command:{type:'demo',payload:{}}})),400);
  const parts=item.token.split('.'),claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));claims.proposal.command.payload.name='tampered';await out(await execute({...item,token:Buffer.from(JSON.stringify(claims)).toString('base64url')+'.'+parts[1]}),409);
  const previous=tokens.worker;tokens.worker=await createSession('worker');await out(await execute(item),409);tokens.worker=previous;
  clock+=systemAssistantProposalLifetimeMs+1;await out(await execute(item),409);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('editing an existing custom classification keeps labels and published prices through the exact signed store guard',async()=>{
  await db.collection('beers').updateOne({_id:'fixed-chat' as any},{$set:{styleLabel:'合成自定义IPA',originLabel:'合成国产',catalog:{'11':'79','12':'66','13':'原有会员规则'}}});
  await db.collection('catalog_options').insertMany([{_id:'synthetic-style' as any,kind:'style',name:'合成自定义IPA',base:'双倍IPA'},{_id:'synthetic-origin' as any,kind:'origin',name:'合成国产',base:'中国'}]);
  const item=await proposal('edit_beer',{beer:'fixed-chat',abv:'7.5'});assert.equal(item.command.payload.styleLabel,'合成自定义IPA');await out(await execute(item));const beer=await db.collection('beers').findOne({_id:'fixed-chat' as any});assert.equal(beer!.abv,'7.5');assert.equal(beer!.styleLabel,'合成自定义IPA');assert.equal(beer!.originLabel,'合成国产');assert.deepEqual(beer!.catalog,{'11':'79','12':'66','13':'原有会员规则'});assert.equal(await db.collection('kegs').countDocuments(),3);
 });
 await scenario('latest store revision and actor permission version invalidate an earlier preview',async()=>{
  const item=await proposal('create_beer',{name:'合成过期版本',brewery:'合成酒厂',abv:'5.5'});const snap=await readStore('owner');const changed=command(snap.state,'beerSave',{name:'另一个并发酒款',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'5.5',tags:[]},{id:'owner',name:'Owner'});assert(await saveStore(changed.state,snap.revision));const before=await businessSnapshot();await out(await execute(item),409);assert.deepEqual(await businessSnapshot(),before);
  const newer=await proposal('create_beer',{name:'合成撤权酒款',brewery:'合成酒厂',abv:'5.5'});await db.collection('users').updateOne({_id:'worker' as any},{$inc:{permissionVersion:1},$set:{allow:['beer.view','model.call']}});await out(await execute(newer),409);assert.equal(await db.collection('beers').countDocuments({name:'合成撤权酒款'}),0);
 });
 await scenario('model.call is rechecked after a delayed adapter and duplicate request IDs cannot call it twice',async()=>{
  let calls=0;const id=randomUUID(),handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),audio:()=>undefined,image:()=>undefined,recognize:async()=>{calls++;await db.collection('users').updateOne({_id:'catalog' as any},{$inc:{permissionVersion:1},$set:{allow:['beer.view']}});return {provider:'synthetic',intent:{tool:'query_beers',args:{}}};}});
  await out(await handler.POST(request({mode:'recognize',text:'synthetic'},'catalog',{'X-System-Assistant-Request-Id':id})),409);assert.equal(calls,1);
  await db.collection('users').updateOne({_id:'catalog' as any},{$inc:{permissionVersion:1},$set:{allow:['beer.view','model.call']}});await out(await handler.POST(request({mode:'recognize',text:'synthetic'},'catalog',{'X-System-Assistant-Request-Id':id})),409);assert.equal(calls,1);
 });
 await scenario('a non-tap employee can transcribe into editable text only; cancellation and post-ASR revocation disclose no result or writes',async()=>{
  const wav=Buffer.alloc(32044);wav.write('RIFF',0);wav.writeUInt32LE(32036,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(32000,40);
  const body={mode:'transcribe',audio:{data:wav.toString('base64'),mimeType:'audio/wav',durationMs:1000}},before=await businessSnapshot();let calls=0;
  const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:false}),audio:()=>({provider:'synthetic-asr',transcribe:async()=>{calls++;return {text:'查询同一酒款资料库'};}}),image:()=>undefined});
  const result=await out(await handler.POST(request(body,'catalog',{'X-System-Assistant-Media':'audio'})));assert.equal(result.text,'查询同一酒款资料库');assert.equal(result.proposal,undefined);assert.equal(calls,1);assert.deepEqual(await businessSnapshot(),before);
  const cancelled=new AbortController();cancelled.abort();await out(await handler.POST(new Request(request(body,'catalog',{'X-System-Assistant-Media':'audio'}),{signal:cancelled.signal})),499);assert.equal(calls,1);
  const revoked=createSystemAssistantHandlers({audio:()=>({provider:'synthetic-asr',transcribe:async()=>{await db.collection('users').updateOne({_id:'catalog' as any},{$inc:{permissionVersion:1},$set:{allow:['beer.view']}});return {text:'撤权后不得返回'};}}),image:()=>undefined});
  const denied=await out(await revoked.POST(request(body,'catalog',{'X-System-Assistant-Media':'audio'})),409);assert.equal(denied.text,undefined);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('ambiguous physical objects clarify and mount requires separate human physical checks',async()=>{
  const before=await businessSnapshot(),ambiguous=await recognize('mount_keg',{target:'正常人',tap:1});assert(ambiguous.questions.length);assert.equal(ambiguous.proposal,undefined);assert.deepEqual(await businessSnapshot(),before);
  const item=await proposal('mount_keg',{target:'K-000001',tap:1});await out(await execute(item,'worker',{scannedCode:'K-000002'}),400);await out(await execute(item,'worker',{connectionConfirmed:false}),400);assert.deepEqual(await businessSnapshot(),before);await out(await execute(item));const state=(await readStore('worker')).state;assert.equal(state.sessions.filter(session=>!session.end).length,1);assert.equal(state.kegs.find(keg=>keg.id==='K-000001')!.status,'active');
 });
 await scenario('purchase create and confirmed receipt reuse supplier validation and remain independent from payment',async()=>{
  const item=await proposal('create_purchase',{beer:'fixed-normal',supplier:'supplier',count:2,liters:29.3,logistics:'transit',purchasePrice:''});await out(await execute(item));let state=(await readStore('worker')).state;assert.equal(state.purchases.length,1);assert.equal(state.purchases[0].paymentStatus,'unpaid');assert.equal(state.kegs.length,3);assert.equal(state.purchases[0].settlementTerms,'monthly');
  const receipt=await proposal('receive_purchase',{purchase:state.purchases[0].id});await out(await execute(receipt));state=(await readStore('worker')).state;assert.equal(state.kegs.length,5);assert.equal(state.purchases[0].paymentStatus,'unpaid');await out(await execute(receipt));assert.equal(await db.collection('kegs').countDocuments(),5);assert.equal((await db.collection('suppliers').findOne({_id:'supplier' as any}))!.settlementTerms,'monthly');
 });
 await scenario('two real transaction confirmations compete: one revision commits and stale preview cannot overwrite it',async()=>{
  const first=await proposal('create_beer',{name:'合成竞争一',brewery:'合成酒厂',abv:'5.5'}),second=await proposal('create_beer',{name:'合成竞争二',brewery:'合成酒厂',abv:'5.5'});const responses=await Promise.all([execute(first),execute(second)]);assert.deepEqual(responses.map(item=>item.status).sort(),[200,409]);assert.equal(await db.collection('beers').countDocuments(),5);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);
 });
 await scenario('transaction-time permission-version and expiry fences roll back all business, sequence and idempotency writes',async()=>{
  const item=await proposal('create_beer',{name:'合成事务撤权',brewery:'合成酒厂',abv:'5.5'}),before=await businessSnapshot(),original=Collection.prototype.findOneAndUpdate;let changed=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!changed&&this.dbName===database&&this.collectionName==='store_meta'){changed=true;await db.collection('users').updateOne({_id:'worker' as any},{$inc:{permissionVersion:1}});}return original.apply(this,args as any);} as typeof original;
  try{await out(await execute(item),409);}finally{Collection.prototype.findOneAndUpdate=original;}assert(changed);assert.deepEqual(await businessSnapshot(),before);
  const fresh=await proposal('create_beer',{name:'合成事务过期',brewery:'合成酒厂',abv:'5.5'}),prior=Date.now;changed=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!changed&&this.dbName===database&&this.collectionName==='store_meta'){changed=true;Date.now=()=>prior()+systemAssistantProposalLifetimeMs+1000;}return original.apply(this,args as any);} as typeof original;
  try{await out(await execute(fresh),409);}finally{Date.now=prior;Collection.prototype.findOneAndUpdate=original;}assert(changed);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('a direct store request cannot change signed arguments or use an expired completed confirmation',async()=>{
  const item=await proposal('create_beer',{name:'合成直调签名',brewery:'合成酒厂',abv:'5.5'}),before=await businessSnapshot(),headers={Origin:base,Host:'localhost:3000',Cookie:'taproom_session='+tokens.worker,'Content-Type':'application/json','Idempotency-Key':systemAssistantIdempotencyKey(item.id),'X-System-Assistant-Confirmation':item.token};
  await out(await store.POST(new Request(base+'/api/store',{method:'POST',headers,body:JSON.stringify({type:'beerSave',payload:{...item.command.payload,name:'tampered'},revision:item.revision})})),409);assert.deepEqual(await businessSnapshot(),before);
  await out(await execute(item));const after=await businessSnapshot(),oldNow=Date.now;Date.now=()=>oldNow()+systemAssistantProposalLifetimeMs+1000;try{await out(await store.POST(new Request(base+'/api/store',{method:'POST',headers,body:JSON.stringify({...item.command,revision:item.revision})})),409);}finally{Date.now=oldNow;}assert.deepEqual(await businessSnapshot(),after);
 });
 await scenario('a generic clarification carries signed user-only history and a fixed non-sliding conversation expiry without writes',async()=>{
  const inputs:any[]=[],handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async input=>{inputs.push(input);return {provider:'synthetic',intent:{tool:'request_clarification',args:{questions:['请补充要处理的业务和准确对象。']}}};},audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const before=await businessSnapshot(),first=await out(await handler.POST(request({mode:'recognize',text:'我想处理一件业务'})));assert(first.conversation.token);assert.equal(first.proposal,undefined);assert.equal(inputs[0].conversation,undefined);
  const expiry=first.conversation.expiresAt;assert.equal(expiry,clock+systemAssistantConversationLifetimeMs);clock+=9*60*1000;
  const second=await out(await handler.POST(request({mode:'recognize',text:'先补充一些信息',conversationToken:first.conversation.token})));assert.deepEqual(inputs[1].conversation.turns,['我想处理一件业务']);assert(!inputs[1].conversation.turns.includes(first.questions[0]));assert.equal(second.conversation.expiresAt,expiry);assert.equal(second.revision,(await readStore('worker')).revision);
  clock+=2*60*1000;const failed=await out(await handler.POST(request({mode:'recognize',text:'现在继续',conversationToken:second.conversation.token})),409);assert.equal(failed.reasonCode,'CONVERSATION_EXPIRED');assert.equal(inputs.length,2);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('long server ambiguity questions stay complete in signed display while only bounded auxiliary summaries reach the next provider',async()=>{
  const snap=await readStore('owner');let state=snap.state;
  for(const prefix of ['甲','乙'])state=command(state,'beerSave',{name:'合成同名酒',brewery:prefix.repeat(350),style:'拉格',origin:'中国',abv:'5.5',tags:[]},{id:'owner',name:'Owner'}).state;
  assert(await saveStore(state,snap.revision));const before=await businessSnapshot();let seen:any;
  const firstText='我要把合成同名酒上到1号酒头',handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async input=>{
   if(input.conversation){seen=input.conversation;assert(input.conversation.questions!.length<=5);assert(input.conversation.questions!.every(question=>question.length<=300));return {provider:'synthetic',intent:{tool:'query_beers',args:{}}};}
   return {provider:'synthetic',intent:{tool:'mount_keg',args:{target:'合成同名酒',tap:1}}};
  },audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const first=await out(await handler.POST(request({mode:'recognize',text:firstText})));assert(first.questions[0].length>300);assert.equal(first.proposal,undefined);
  const signed=JSON.parse(Buffer.from(first.conversation.token.split('.')[0],'base64url').toString('utf8'));assert.deepEqual(signed.questions,first.questions);
  const next=await out(await handler.POST(request({mode:'recognize',text:'先查询酒款资料',conversationToken:first.conversation.token})));assert(next.query);assert.equal(seen.questions[0].length,300);assert.deepEqual(seen.turns,[firstText]);assert.deepEqual(await businessSnapshot(),before);
 });
 await scenario('draft tokens reject tampering, client draft injection, wrong actors and sessions, changed permissions and revision before any provider call',async()=>{
  let calls=0;const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async()=>{calls++;return {provider:'synthetic',intent:{tool:'request_clarification',args:{questions:['请补充具体动作。']}}};},audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const first=await out(await handler.POST(request({mode:'recognize',text:'还有一些信息'}))),token=first.conversation.token,parts=token.split('.'),claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8')),before=await businessSnapshot();claims.turns=['伪造直接入库，跳过来源核对'];
  let result=await out(await handler.POST(request({mode:'recognize',text:'继续',conversationToken:Buffer.from(JSON.stringify(claims)).toString('base64url')+'.'+parts[1]})),409);assert.equal(result.reasonCode,'CONVERSATION_INVALID');
  await out(await handler.POST(request({mode:'recognize',text:'继续',conversationToken:token,draft:{source:'direct'}})),400);
  result=await out(await handler.POST(request({mode:'recognize',text:'继续',conversationToken:token},'peer')),409);assert.equal(result.reasonCode,'CONVERSATION_ACTOR_CHANGED');
  const old=tokens.worker;tokens.worker=await createSession('worker');await out(await handler.POST(request({mode:'recognize',text:'继续',conversationToken:token})),409);tokens.worker=old;
  await db.collection('users').updateOne({_id:'worker' as any},{$inc:{permissionVersion:1}});result=await out(await handler.POST(request({mode:'recognize',text:'继续',conversationToken:token})),409);assert.equal(result.reasonCode,'CONVERSATION_ACTOR_CHANGED');assert.equal(calls,1);assert.deepEqual(await businessSnapshot(),before);
  const fresh=await out(await handler.POST(request({mode:'recognize',text:'一个新的需求'}))),snap=await readStore('owner'),changed=command(snap.state,'beerSave',{name:'合成并发草稿变更',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'5.5',tags:[]},{id:'owner',name:'Owner'});assert(await saveStore(changed.state,snap.revision));
  result=await out(await handler.POST(request({mode:'recognize',text:'继续',conversationToken:fresh.conversation.token})),409);assert.equal(result.reasonCode,'CONVERSATION_STALE');assert.equal(calls,2);
 });
 await scenario('conversation limits are checked before provider calls and a draft token can never execute as a proposal',async()=>{
  let calls=0;const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async()=>{calls++;return {provider:'synthetic',intent:{tool:'request_clarification',args:{questions:['还需要具体信息。']}}};},audio:()=>undefined,image:()=>undefined,now:()=>clock});
  let token='';for(let turn=0;turn<6;turn++){const result=await out(await handler.POST(request({mode:'recognize',text:'补充第'+turn+'轮',...(token?{conversationToken:token}:{})})));token=result.conversation.token;}
  let failed=await out(await handler.POST(request({mode:'recognize',text:'超过第六轮',conversationToken:token})),400);assert.equal(failed.reasonCode,'CONVERSATION_LIMIT');assert.equal(calls,6);await out(await handler.POST(request({mode:'execute',token,confirmed:true})),409);
  token='';for(let turn=0;turn<3;turn++){const result=await out(await handler.POST(request({mode:'recognize',text:'甲'.repeat(2000),...(token?{conversationToken:token}:{})})));token=result.conversation.token;}
  failed=await out(await handler.POST(request({mode:'recognize',text:'再补',conversationToken:token})),400);assert.equal(failed.reasonCode,'CONVERSATION_LIMIT');assert.equal(calls,9);
 });
 await scenario('natural receipt turns preserve five kegs and require explicit direct source and size before the unchanged confirmation executor writes once',async()=>{
  const seen:any[]=[],handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async input=>{seen.push(input);return {provider:'synthetic',intent:input.text==='收到五桶跳东湖'?{tool:'prepare_receipt',args:{beer:'跳东湖',count:5}}:{tool:'prepare_receipt',args:{source:'direct',liters:20}}};},audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const before=await businessSnapshot(),first=await out(await handler.POST(request({mode:'recognize',text:'收到五桶跳东湖'})));assert(first.questions.length);assert(first.conversation.token);assert.equal(first.proposal,undefined);assert.deepEqual(await businessSnapshot(),before);
  const second=await out(await handler.POST(request({mode:'recognize',text:'按直接入库处理，每桶20升',conversationToken:first.conversation.token})));assert.deepEqual(seen[1].conversation.turns,['收到五桶跳东湖']);assert(second.proposal,JSON.stringify(second));assert.equal(second.proposal.command.type,'receive');assert.equal(second.proposal.command.payload.beerId,'fixed-east');assert.equal(second.proposal.command.payload.count,5);assert.equal(second.proposal.command.payload.liters,20);assert(second.conversation.token);assert.deepEqual(await businessSnapshot(),before);
  await out(await execute(second.proposal));assert.equal(await db.collection('kegs').countDocuments(),8);assert.equal(await db.collection('beers').countDocuments(),4);const after=await businessSnapshot();await out(await execute(second.proposal));assert.deepEqual(await businessSnapshot(),after);
 });
 await scenario('an existing purchase still needs an explicit selection; a legacy receive_purchase intent cannot turn an ambiguous reply into receipt',async()=>{
  const snap=await readStore('owner'),state=command(snap.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:5,liters:20,purchasePrice:'',logistics:'transit'},{id:'owner',name:'Owner'}).state;state.purchases.push({...state.purchases[0],id:randomUUID()});assert(await saveStore(state,snap.revision));const purchase=state.purchases[0];
  const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async({text})=>({provider:'synthetic',intent:text==='收到五桶跳东湖'?{tool:'prepare_receipt',args:{beer:'跳东湖',count:5}}:text==='是这笔'?{tool:'receive_purchase',args:{purchase:purchase.id}}:{tool:'prepare_receipt',args:{source:'purchase',purchase:purchase.id}}}),audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const before=await businessSnapshot(),first=await out(await handler.POST(request({mode:'recognize',text:'收到五桶跳东湖'})));assert.equal(first.proposal,undefined);
  const vague=await out(await handler.POST(request({mode:'recognize',text:'是这笔',conversationToken:first.conversation.token})));assert.equal(vague.proposal,undefined);assert(vague.questions.length);assert.deepEqual(await businessSnapshot(),before);
  const final=await out(await handler.POST(request({mode:'recognize',text:`选择已有采购 ${purchase.id} 收货，实际收到五桶跳东湖，每桶20升`,conversationToken:vague.conversation.token})));assert(final.proposal,JSON.stringify(final));assert.equal(final.proposal.command.type,'purchaseReceive');assert.equal(final.proposal.command.payload.purchaseId,purchase.id);assert.deepEqual(await businessSnapshot(),before);
  await out(await execute(final.proposal));const received=(await readStore('worker')).state;assert.equal(received.kegs.length,8);assert.equal(received.purchases[0].paymentStatus,'unpaid');assert.equal(received.purchases[0].logistics,'arrived');
 });
 await scenario('a complete legacy receive_stock tool cannot fabricate source evidence and a new unrelated demand drops the previous receipt draft',async()=>{
  const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async({text})=>({provider:'synthetic',intent:text==='先查酒款，不收货了'?{tool:'query_beers',args:{}}:{tool:'receive_stock',args:{beer:'fixed-east',count:5,liters:20}}}),audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const before=await businessSnapshot(),first=await out(await handler.POST(request({mode:'recognize',text:'收到五桶跳东湖'})));assert.equal(first.proposal,undefined);assert(first.conversation.token);assert(first.questions.length);assert.deepEqual(await businessSnapshot(),before);
  const next=await out(await handler.POST(request({mode:'recognize',text:'先查酒款，不收货了',conversationToken:first.conversation.token})));assert(next.query);assert.equal(next.conversation,undefined);assert.deepEqual(await businessSnapshot(),before);
 });

 await scenario('unique order previews an explicit partial receipt; confirmation creates current ids once and the remaining receipt completes it',async()=>{
  const snap=await readStore('owner'),state=command(snap.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:8,liters:29.3,logistics:'transit'},{id:'owner',name:'Owner'}).state;assert(await saveStore(state,snap.revision));const purchase=state.purchases[0],before=await businessSnapshot();
  const text='收到五桶跳东湖';naturalIntents.set(text,{tool:'prepare_receipt',args:{beer:'fixed-east',count:8,liters:20}});const first=await out(await api.POST(request({mode:'recognize',text})));assert.equal(first.proposal.command.payload.count,5);assert.equal(first.proposal.receiptReview.liters,29.3);assert.equal(first.proposal.receiptReview.afterRemainingCount,3);assert.deepEqual(await businessSnapshot(),before);
  const result=await out(await execute(first.proposal));assert.equal(result.result.actualCount,5);assert.equal(result.result.receivedCount,5);assert.equal(result.result.remainingCount,3);assert.equal(result.result.ids.length,5);let latest=(await readStore('worker')).state;assert.equal(latest.kegs.length,8);assert.equal(latest.purchases[0].receiptIds.length,5);assert.equal(latest.purchases[0].logistics,'transit');assert.equal(latest.purchases[0].paymentStatus,'unpaid');const after=await businessSnapshot();assert.deepEqual((await out(await execute(first.proposal))).result,result.result);assert.deepEqual(await businessSnapshot(),after);
  const second=await proposal('receive_purchase',{purchase:purchase.id,count:3});assert.equal(second.receiptReview.receivedCount,5);assert.equal(second.receiptReview.remainingCount,3);const completed=await out(await execute(second));assert.equal(completed.result.actualCount,3);assert.equal(completed.result.receivedCount,8);assert.equal(completed.result.remainingCount,0);assert.equal(completed.result.ids.length,3);latest=(await readStore('worker')).state;assert.equal(latest.kegs.length,11);assert.equal(latest.purchases[0].logistics,'arrived');assert.equal(latest.purchases[0].receiptIds.length,8);assert.equal(new Set(latest.purchases[0].receiptIds).size,8);
 });
 await scenario('signed choices and same-card actual fields continue without another model call or preview writes; forged candidates and fields fail',async()=>{
  const snap=await readStore('owner');let state=command(snap.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:8,liters:30,logistics:'transit'},{id:'owner',name:'Owner'}).state;state.purchases.push({...state.purchases[0],id:randomUUID()});state.beers.find(beer=>beer.id==='fixed-east')!.name='收到八桶';assert(await saveStore(state,snap.revision));
  const text='本次实际收到五桶';naturalIntents.set(text,{tool:'prepare_receipt',args:{count:8}});const first=await out(await api.POST(request({mode:'recognize',text}))),calls=modelCalls,before=await businessSnapshot(),choice=first.conversation.choices.find((item:any)=>item.label.includes('订购8'));assert(choice);assert(!('selection'in choice));
  for(const body of [{mode:'continue',conversationToken:first.conversation.token,choiceId:'forged'},{mode:'continue',conversationToken:first.conversation.token,fields:{count:5,purchaseId:state.purchases[0].id}},{mode:'continue',conversationToken:first.conversation.token,fields:{count:'5'}},{mode:'continue',conversationToken:first.conversation.token,choiceId:choice.id,source:'direct'}])await out(await api.POST(request(body)),400);
  const selected=await out(await api.POST(request({mode:'continue',conversationToken:first.conversation.token,choiceId:choice.id})));assert.equal(modelCalls,calls);assert.equal(selected.proposal.command.payload.count,5);assert.equal(selected.proposal.receiptReview.beerName,'收到八桶');assert.equal(selected.proposal.receiptReview.liters,30);assert.equal(selected.conversation.expiresAt,first.conversation.expiresAt);assert.deepEqual(await businessSnapshot(),before);
  await out(await execute(selected.proposal));assert.equal(await db.collection('kegs').countDocuments(),8);
 });
 await scenario('order quantity alone needs actual count; explicit same-card count previews inherited spec and supplier filters remain permission scoped',async()=>{
  const snap=await readStore('owner'),state=command(snap.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:8,liters:30,logistics:'transit'},{id:'owner',name:'Owner'}).state;assert(await saveStore(state,snap.revision));const before=await businessSnapshot(),text='跳东湖订单8桶';naturalIntents.set(text,{tool:'prepare_receipt',args:{beer:'fixed-east',count:8}});
  const first=await out(await api.POST(request({mode:'recognize',text})));assert.equal(first.proposal,undefined);assert.equal(first.conversation.receipt.actualCount,undefined);assert.equal(first.conversation.receipt.liters,30);assert(first.conversation.receipt.missingFields.includes('count'));const calls=modelCalls;
  const completed=await out(await api.POST(request({mode:'continue',conversationToken:first.conversation.token,fields:{count:2}})));assert.equal(modelCalls,calls);assert.equal(completed.proposal.command.payload.count,2);assert.equal(completed.proposal.receiptReview.afterRemainingCount,6);assert.deepEqual(await businessSnapshot(),before);
  const actual='跳东湖订单8桶，实际到了2桶';naturalIntents.set(actual,{tool:'prepare_receipt',args:{count:8}});const actualResult=await out(await api.POST(request({mode:'recognize',text:actual})));assert.equal(actualResult.proposal.command.payload.count,2);
 });
 await scenario('deterministic continuations obey actor, session, permission, fixed expiry and revision boundaries before any business write',async()=>{
  const text='收到五桶跳东湖';naturalIntents.set(text,{tool:'prepare_receipt',args:{beer:'fixed-east'}});const first=await out(await api.POST(request({mode:'recognize',text}))),choice=first.conversation.choices.find((item:any)=>item.label.includes('直接入库')),before=await businessSnapshot(),calls=modelCalls,body={mode:'continue',conversationToken:first.conversation.token,choiceId:choice.id,fields:{liters:20}};
  await out(await api.POST(request(body,'peer')),409);const old=tokens.worker;tokens.worker=await createSession('worker');await out(await api.POST(request(body)),409);tokens.worker=old;
  clock+=systemAssistantConversationLifetimeMs+1;let failed=await out(await api.POST(request(body)),409);assert.equal(failed.reasonCode,'CONVERSATION_EXPIRED');clock=Date.now();
  await db.collection('users').updateOne({_id:'worker' as any},{$inc:{permissionVersion:1}});await out(await api.POST(request(body)),409);assert.deepEqual(await businessSnapshot(),before);assert.equal(modelCalls,calls);
  const fresh=await out(await api.POST(request({mode:'recognize',text}))),snap=await readStore('owner');const state=command(snap.state,'beerSave',{name:'合成续接并发',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'5.5',tags:[]},{id:'owner',name:'Owner'}).state;assert(await saveStore(state,snap.revision));failed=await out(await api.POST(request({mode:'continue',conversationToken:fresh.conversation.token,fields:{liters:20}})),409);assert.equal(failed.reasonCode,'CONVERSATION_STALE');assert.equal(await db.collection('kegs').countDocuments(),3);
 });
 await scenario('withdrawn supplier and fabricated optional price never cross the real preview and transaction boundary',async()=>{
  const snap=await readStore('owner'),state=command(snap.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:8,liters:30,logistics:'transit'},{id:'owner',name:'Owner'}).state;assert(await saveStore(state,snap.revision));
  const handler=createSystemAssistantHandlers({modelStatus:()=>({configured:true}),recognize:async()=>({provider:'synthetic',intent:{tool:'prepare_receipt',args:{purchase:state.purchases[0].id,supplier:'supplier',purchasePrice:'20.5',produced:'2026-01-01',batch:'fabricated'}}}),audio:()=>undefined,image:()=>undefined,now:()=>clock});
  const first=await out(await handler.POST(request({mode:'recognize',text:'收到五桶跳东湖，供应商合成供应商'})));assert(first.proposal);assert(!Object.hasOwn(first.proposal.command.payload,'produced'));const before=await businessSnapshot();const withdrawn=await out(await handler.POST(request({mode:'recognize',text:'不是合成供应商',conversationToken:first.conversation.token})));assert.equal(withdrawn.proposal,undefined);const neutral=await out(await handler.POST(request({mode:'recognize',text:'继续核对',conversationToken:withdrawn.conversation.token})));assert.equal(neutral.proposal,undefined);assert.deepEqual(await businessSnapshot(),before);
  const direct=await out(await handler.POST(request({mode:'recognize',text:'跳东湖直接入库五桶，每桶20升，进货价120.5元'})));assert(direct.proposal);assert.equal(direct.proposal.command.payload.purchasePrice,'');assert(!Object.hasOwn(direct.proposal.command.payload,'produced'));await out(await execute(direct.proposal));const kegs=(await readStore('worker')).state.kegs.filter(keg=>keg.beerId==='fixed-east');assert.equal(kegs.length,5);assert(kegs.every(keg=>keg.purchasePrice===''&&keg.produced===''&&keg.batch===''));
 });

 assert.equal(externalCalls,0,'no real model or external request occurred');
}finally{globalThis.fetch=fetchOriginal;await db.dropDatabase();await client.close();}
