import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'business tests require isolated loopback MongoDB');
const database='taproom_voice_business_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command,current}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash}=await import('../lib/auth');
const {allPermissions}=await import('../lib/permissions');
const {createSystemAssistantHandlers}=await import('../lib/system-assistant');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),origin='http://localhost:3000',hash=passwordHash(randomUUID());
let cookie='',modelCalls=0;const natural=new Map<string,unknown>();
const api=createSystemAssistantHandlers({modelStatus:()=>({configured:true,provider:'synthetic-business-test'}),recognize:async({text,businessContext,conversation})=>{modelCalls++;assert(businessContext);if(text==='本次实收2桶，每桶20升'){assert.deepEqual(conversation?.turns,['聊天记录到了几桶']);}return {provider:'synthetic-business-test',intent:natural.get(text)};},audio:()=>undefined,image:()=>undefined});
function request(body:unknown,extra:Record<string,string>={}){return new Request(origin+'/api/system-assistant',{method:'POST',headers:{Origin:origin,Host:'localhost:3000',Cookie:cookie,'Content-Type':'application/json','X-System-Assistant-User-Id':'worker','X-System-Assistant-Request-Id':randomUUID(),...extra},body:JSON.stringify(body)});}
async function output(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function preview(text:string,operations:unknown[],conversationToken?:string){natural.set(text,{tool:'plan_operations',args:{operations}});return output(await api.POST(request({mode:'recognize',text,...(conversationToken?{conversationToken}:{})})));}
function execute(proposal:any,extra:Record<string,unknown>={}){return api.POST(request({mode:'execute',token:proposal.token,confirmed:true,confirmations:(proposal.confirmations||[]).map((item:any)=>({actionId:item.actionId,connectionConfirmed:true})),...extra}));}
async function snapshot(){return Object.fromEntries(await Promise.all(['store_meta','beers','kegs','purchases','tap_sessions','keg_events','idempotency_requests','permission_audit'].map(async name=>[name,await db.collection(name).find().sort({_id:1}).toArray()])));}
async function fixture(){
 assert.equal(db.databaseName,database);for(const collection of await db.collections())await collection.deleteMany({});natural.clear();modelCalls=0;
 let state=initial('owner');const owner={id:'owner',name:'Synthetic owner'};
 for(const [beerId,count,slot] of [['fixed-normal',3,'A1'],['fixed-chat',2,'A2'],['fixed-east',1,'A3']] as const)state=command(state,'receive',{beerId,count,slot,liters:20,expires:'2099-01-01'},owner).state;
 state=command(state,'mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true},owner).state;
 state=command(state,'purchaseCreate',{beerId:'fixed-east',supplierId:'synthetic-supplier',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:3,liters:30,expires:'2099-01-01',logistics:'transit'},owner).state;
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});assert(await saveStore(state,0));
 for(const id of ['owner','worker'])await db.collection('users').insertOne({_id:id as any,username:id,displayName:'Synthetic '+id,role:id==='owner'?'admin':'staff',templateId:'readonly',allow:id==='worker'?allPermissions:[],deny:[],permissionVersion:0,passwordVersion:0,passwordHash:hash});cookie='taproom_session='+await createSession('worker');
}
async function scenario(name:string,run:()=>Promise<void>){await test(name,{timeout:30000},async()=>{await fixture();await run();});}
try{
 await createIndexes(db);assert((await db.admin().command({hello:1})).setName);
 await scenario('batch replacement and another tap mount commit once; double click and lost-response retry return one persistent result',async()=>{
  const before=await snapshot(),result=await preview('1号换聊天记录，3号上枪跳东湖',[{action:'replace',tap:1,beer:'聊天记录'},{action:'mount',tap:3,beer:'跳东湖'}]);assert(result.proposal,JSON.stringify(result));assert.equal(result.proposal.confirmations.length,2);assert.deepEqual(await snapshot(),before);
  const responses=await Promise.all([execute(result.proposal),execute(result.proposal)]),bodies=await Promise.all(responses.map(item=>output(item)));assert.deepEqual(bodies[0].result,bodies[1].result);const after=await snapshot(),retry=await output(await execute(result.proposal));assert.deepEqual(retry.result,bodies[0].result);assert.deepEqual(await snapshot(),after);
  const fresh=await readStore('worker');assert.equal(fresh.state.kegs[0].status,'empty');assert.equal(fresh.state.sessions.filter(item=>!item.end).length,2);assert.equal(current(fresh.state,'K-000004')?.tap,1);assert.equal(current(fresh.state,'K-000006')?.tap,3);assert.equal(await db.collection('idempotency_requests').countDocuments(),1);assert.equal(await db.collection('permission_audit').countDocuments({action:'assistantBatch'}),1);assert.equal(fresh.revision,bodies[0].revision);
 });
 await scenario('omitted tap is fixed in the preview, and a stale confirmation cannot move the keg to another tap',async()=>{
  const before=await snapshot();
  const planned=await preview('跳东湖上枪',[{action:'mount',beer:'跳东湖'}]);
  assert.equal(planned.proposal.actions[0].target.tap,undefined);
  assert.equal(planned.proposal.command.payload.commands[0].payload.tap,2);
  assert.deepEqual(await snapshot(),before);
  const other=await preview('聊天记录上2号酒头',[{action:'mount',beer:'聊天记录',tap:2}]);
  await output(await execute(other.proposal));
  const changed=await snapshot();
  await output(await execute(planned.proposal),409);
  assert.deepEqual(await snapshot(),changed);
  const refreshed=await preview('跳东湖上枪',[{action:'mount',beer:'跳东湖'}]);
  assert.equal(refreshed.proposal.actions[0].target.tap,undefined);
  assert.equal(refreshed.proposal.command.payload.commands[0].payload.tap,3);
  await output(await execute(refreshed.proposal));
  assert.equal(current((await readStore('worker')).state,'K-000006')?.tap,3);
 });
 await scenario('partial order receipt followed by another direct receipt atomically persists order progress, keg IDs and original main data',async()=>{
  const result=await preview('跳东湖实际收到1桶；正常人到货2桶，每桶20升',[{action:'receive',beer:'跳东湖',count:1},{action:'receive',beer:'正常人',count:2,liters:20}]);assert(result.proposal,JSON.stringify(result));const before=await readStore('worker');await output(await execute(result.proposal));const fresh=await readStore('worker');
  assert.equal(fresh.state.kegs.length,before.state.kegs.length+3);assert.equal(fresh.state.purchases[0].receiptIds.length,1);assert.equal(fresh.state.purchases[0].logistics,'transit');assert.equal(fresh.state.purchases[0].paymentStatus,'unpaid');assert.equal(fresh.state.beers.length,4);assert.equal(fresh.state.kegs.find(item=>item.purchaseId===fresh.state.purchases[0].id)!.liters,30);
  const received=result.proposal.actions[0].target.ids;assert.deepEqual(fresh.state.purchases[0].receiptIds,received);await output(await execute(result.proposal));assert.equal((await readStore('worker')).state.kegs.length,fresh.state.kegs.length);
 });
 await scenario('generic signed conversation collects missing receipt information through the real recognizer path before one confirmation writes',async()=>{
  const before=await snapshot(),first=await preview('聊天记录到了几桶',[{action:'receive',beer:'聊天记录'}]);assert.equal(first.proposal,undefined);assert.equal(first.questions.length,1);assert.match(first.questions[0],/多少桶.*多少升/);assert(first.conversation.token);assert.deepEqual(await snapshot(),before);
  const second=await preview('本次实收2桶，每桶20升',[{action:'receive',beer:'聊天记录',count:2,liters:20}],first.conversation.token);assert(second.proposal,JSON.stringify(second));assert.equal(modelCalls,2);assert.deepEqual(await snapshot(),before);await output(await execute(second.proposal));assert.equal((await readStore('worker')).state.kegs.filter(item=>item.beerId==='fixed-chat').length,4);
 });
 await scenario('failed multi-action previews, unsigned direct batches, altered physical checks and stale previews leave all business collections unchanged',async()=>{
  const before=await snapshot(),bad=await preview('先下1号，再2号上枪不存在的酒',[{action:'finish',tap:1},{action:'mount',tap:2,beer:'不存在'}]);assert.equal(bad.proposal,undefined);assert.deepEqual(await snapshot(),before);
  const snap=await readStore('worker');await output(await store.POST(request({type:'assistantBatch',payload:{commands:[{type:'finish',payload:{kegId:'K-000001',sessionId:snap.state.sessions[0].id}}]},revision:snap.revision},{'Idempotency-Key':'unsigned-batch'})),403);assert.deepEqual(await snapshot(),before);
  const proposed=await preview('1号同款换桶',[{action:'replace',tap:1,sameBeer:true}]);assert(proposed.proposal);await output(await execute(proposed.proposal,{confirmations:[{actionId:'action-1',scannedCode:'K-000099',connectionConfirmed:true}]}),400);assert.deepEqual(await snapshot(),before);
  const other=await preview('1号售罄下枪',[{action:'finish',tap:1}]);await output(await execute(other.proposal));const changed=await snapshot();await output(await execute(proposed.proposal),409);assert.deepEqual(await snapshot(),changed);
 });
 await scenario('transaction-time permission change rolls back every child action, sequences, audit and idempotency together',async()=>{
  const proposed=await preview('1号换聊天记录，跳东湖到货1桶',[{action:'replace',tap:1,beer:'聊天记录'},{action:'receive',beer:'跳东湖',count:1}]);assert(proposed.proposal,JSON.stringify(proposed));const before=await snapshot(),original=Collection.prototype.findOneAndUpdate;let changed=false;
  Collection.prototype.findOneAndUpdate=async function(this:Collection,...args:any[]){if(!changed&&this.dbName===database&&this.collectionName==='store_meta'){changed=true;await db.collection('users').updateOne({_id:'worker' as any},{$inc:{permissionVersion:1},$set:{allow:['inventory.view','model.call']}});}return original.apply(this,args as any);} as typeof original;
  try{const response=await execute(proposed.proposal);assert([403,409].includes(response.status),await response.text());}finally{Collection.prototype.findOneAndUpdate=original;}
  assert(changed);assert.deepEqual(await snapshot(),before);
 });
}finally{await db.dropDatabase();await client.close();}
