import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Binary,Collection,FindCursor} from 'mongodb';
import type {Permission} from '../lib/permissions';

// Every database operation in this file belongs to this disposable database.
process.env.MONGODB_DB='taproom_permission_long_tasks_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const db=await getDb(),client=await getClient();
const {initial}=await import('../lib/domain');
const {createSession,actor}=await import('../lib/auth');
const search=await import('../app/api/catalog/search/route');
const files=await import('../app/api/catalog/files/route');
const fileRoute=await import('../app/api/catalog/files/[id]/route');
const team=await import('../app/api/team/route');
const {readSearchResponse}=await import('../lib/catalog-search-stream');
const {searchDraftId}=await import('../lib/catalog-search-draft-db');
const {searchCatalogLibrary}=await import('../lib/catalog-library');
const base='http://127.0.0.1:3000';
const oldFetch=globalThis.fetch;
const envKeys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','HUNYUAN_LOCAL_URL','UNTAPPD_CLIENT_ID','UNTAPPD_CLIENT_SECRET','BEER_IMAGE_VISION_ENABLED'];
const savedEnv=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
for(const key of envKeys)delete process.env[key];
process.env.BEER_SEARCH_PROVIDER='searchpro';
process.env.TENCENT_SEARCHPRO_API_KEY='isolated-search-stub';
process.env.TENCENT_TOKENHUB_API_KEY='isolated-model-stub';
process.env.BEER_IMAGE_VISION_ENABLED='false';
const originalFindOne=Collection.prototype.findOne;
const originalToArray=FindCursor.prototype.toArray;
async function cleanup(){
 globalThis.fetch=oldFetch;Collection.prototype.findOne=originalFindOne;FindCursor.prototype.toArray=originalToArray;
 for(const key of envKeys){if(savedEnv[key]===undefined)delete process.env[key];else process.env[key]=savedEnv[key];}
 try{await db.dropDatabase();}finally{await client.close();}
}
try{
await createIndexes(db);
const state=initial('long-task-owner');
await db.collection('store_meta').insertOne({_id:'main' as any,owner:state.owner,businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
await db.collection('beers').insertMany(state.beers.map(beer=>({...beer,_id:beer.id as any})));
await db.collection('users').insertOne({_id:state.owner as any,username:state.owner,role:'admin'});
const ownerToken=await createSession(state.owner);
const request=(path:string,token:string,body?:unknown,key=randomUUID(),stream=false)=>new Request(base+path,{
 method:body===undefined?'GET':'POST',headers:{Origin:base,Cookie:'taproom_session='+token,'Content-Type':'application/json','Idempotency-Key':key,...(stream?{Accept:'application/x-ndjson'}:{})},
 ...(body===undefined?{}:{body:JSON.stringify(body)}),
});
const required:Permission[]=['search.web','model.call','catalog.view','files.read','files.write','supplier.contacts'];
async function employee(){
 const id='long-task-'+randomUUID();
 await db.collection('users').insertOne({_id:id as any,username:id,role:'staff',templateId:'staff',allow:required,deny:[],permissionVersion:0,passwordVersion:0});
 return {id,token:await createSession(id)};
}
async function change(userId:string,action:'grant'|'revoke',deny:Permission[]=[]){
 const user=await db.collection('users').findOne({_id:userId as any});
 const response=await team.PATCH(new Request(base+'/api/team',{method:'PATCH',headers:{Origin:base,Cookie:'taproom_session='+ownerToken},body:JSON.stringify({
  action,userId,version:user!.permissionVersion,name:'Temporary test employee',templateId:'staff',allow:required,deny,
 })}));
 assert.equal(response.status,200,await response.text());
}
function latch(){
 let release!:()=>void;const promise=new Promise<void>(resolve=>release=resolve);
 return {promise,release};
}
async function bounded<T>(value:Promise<T>){
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([value,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out waiting for controlled test boundary')),15000);})]);}
 finally{clearTimeout(timer);}
}
const page='https://halfwaycrooks.beer/beer/permission-long-task/';
function stub(name:string,before?:()=>Promise<void>){
 let calls=0;
 globalThis.fetch=async(input,init)=>{
  calls++;
  if(before)await before();
  const url=String(input);
  if(url==='https://api.wsa.cloud.tencent.com/SearchPro')return Response.json({Response:{Pages:[JSON.stringify({url:page,title:name,passage:name+' by Halfway Crooks Beer. ABV 5.2%. SENSITIVE_AFTER_REVOKE.'})],RequestId:'isolated-long-task'}});
  if(url==='https://tokenhub.tencentmaas.com/v1/chat/completions'){
   const content=JSON.parse(String(init?.body));const checker=content.messages[0].content.includes('严格证据校验员');
   return Response.json({choices:[{message:{content:JSON.stringify(checker?{identity:'matched',approvedFields:[1]}:{identity:'matched',brewery:'Halfway Crooks Beer',name,fields:[{field:1,value:'5.2',url:page,quote:'ABV 5.2%'}]})}}]});
  }
  if(url===page)return new Response('<p>'+name+' ABV 5.2%</p>',{headers:{'Content-Type':'text/html'}});
  throw Error('Unexpected external request blocked by test: '+url);
 };
 return ()=>calls;
}
async function noDraft(userId:string,key:string){assert.equal(await db.collection('catalog_search_drafts').countDocuments({_id:searchDraftId(userId,key) as any}),0);}

await test('live search restores source and evidence progress with current authorization',async()=>{
 const user=await employee(),name='Normal Long Task',key=randomUUID();stub(name);
 const progress:any[]=[];
 const result=await readSearchResponse(await search.POST(request('/api/catalog/search',user.token,{name,preview:true},key,true)),event=>progress.push(event));
 assert.equal(result.status,200);assert(progress.some(event=>event.sources?.length));assert(progress.some(event=>event.evidence?.some((e:any)=>e.field===1)));
 assert.equal(result.data.outcome?.values[1],'5.2');
});

await test('permission revoked during search suppresses later sensitive progress and final draft',async()=>{
 const user=await employee(),name='Revoked Stream',key=randomUUID(),entered=latch(),hold=latch();
 stub(name,async()=>{entered.release();await hold.promise;});
 const progress:any[]=[];
 const pending=readSearchResponse(await search.POST(request('/api/catalog/search',user.token,{name,preview:true},key,true)),event=>progress.push(event));
 await bounded(entered.promise);
 try{await change(user.id,'grant',['files.read']);}finally{hold.release();}
 const result=await bounded(pending);
 assert.equal(result.status,403);assert(!JSON.stringify(progress).includes('SENSITIVE_AFTER_REVOKE'));
 assert(!progress.some(event=>event.sources?.length||event.evidence?.length));await noDraft(user.id,key);
});

await test('a scope-only change during search blocks result even when required capabilities remain',async()=>{
 const user=await employee(),name='Scope Changed',key=randomUUID(),entered=latch(),hold=latch();
 stub(name,async()=>{entered.release();await hold.promise;});
 const pending=search.POST(request('/api/catalog/search',user.token,{name,preview:true},key));await bounded(entered.promise);
 try{await change(user.id,'grant',['supplier.contacts']);}finally{hold.release();}
 const result=await bounded(pending);assert.equal(result.status,403);assert.match(await result.text(),/权限已变化/);await noDraft(user.id,key);
});

await test('search replay and recent-preview reuse are isolated by current effective scope',async()=>{
 const user=await employee(),name='Cached Scope',key=randomUUID(),calls=stub(name);
 assert.equal((await search.POST(request('/api/catalog/search',user.token,{name,preview:true},key))).status,200);
 const firstCalls=calls();
 assert.equal((await search.POST(request('/api/catalog/search',user.token,{name,preview:true},key))).status,200);assert.equal(calls(),firstCalls);
 await change(user.id,'grant',['supplier.contacts']);
 assert.equal((await search.POST(request('/api/catalog/search',user.token,{name,preview:true},key))).status,409);assert.equal(calls(),firstCalls);
 const fresh=await search.POST(request('/api/catalog/search',user.token,{name,preview:true}));assert.equal(fresh.status,200);assert(calls()>firstCalls);
 assert.notEqual((await fresh.json()).reused,true);
});

await test('cached response checks authorization after fetching cached bytes',async()=>{
 const user=await employee(),name='Cache Delivery',key=randomUUID();stub(name);
 assert.equal((await search.POST(request('/api/catalog/search',user.token,{name,preview:true},key))).status,200);
 const entered=latch(),hold=latch();let intercepted=false;
 Collection.prototype.findOne=async function(this:Collection,...args:any[]){
  const result=await (originalFindOne as any).apply(this,args);
  if(!intercepted&&this.dbName===db.databaseName&&this.collectionName==='catalog_search_drafts'&&args[0]?._id===searchDraftId(user.id,key)){
   intercepted=true;entered.release();await hold.promise;
  }
  return result;
 } as typeof originalFindOne;
 const pending=search.POST(request('/api/catalog/search',user.token,{name,preview:true},key));
 try{await bounded(entered.promise);await change(user.id,'revoke');hold.release();const result=await bounded(pending);assert.equal(result.status,403);assert(!await result.text().then(text=>text.includes('SENSITIVE_AFTER_REVOKE')));}
 finally{hold.release();Collection.prototype.findOne=originalFindOne;}
});

for(const action of ['permission','session'] as const)await test(action+' revoked during raw upload prevents publication and cleans all staged chunks',async()=>{
 const user=await employee(),entered=latch(),hold=latch();
 const collections=['catalog_files','catalog_file_text','catalog_file_data.files','catalog_file_data.chunks'];
 const counts=await Promise.all(collections.map(name=>db.collection(name).countDocuments()));
 const body=new ReadableStream<Uint8Array>({async pull(controller){entered.release();await hold.promise;controller.enqueue(new TextEncoder().encode('Temporary upload '+randomUUID()));controller.close();}},{highWaterMark:0});
 const pending=files.POST(new Request(base+'/api/catalog/files',{method:'POST',headers:{Origin:base,Cookie:'taproom_session='+user.token,'X-Catalog-Filename':'temporary.txt'},body,duplex:'half'} as RequestInit&{duplex:'half'}));
 await bounded(entered.promise);try{await change(user.id,action==='session'?'revoke':'grant',['files.write']);}finally{hold.release();}
 const result=await bounded(pending);assert.equal(result.status,401,await result.clone().text());
 assert.deepEqual(await Promise.all(collections.map(name=>db.collection(name).countDocuments())),counts);
});

async function sourceFile(){
 const text=('INDEX_TEST '+randomUUID()+' ').repeat(350),id=createHash('sha256').update(text).digest('hex');
 await db.collection('catalog_files').insertOne({_id:id as any,name:'index-test.txt',mime:'text/plain',size:Buffer.byteLength(text),bytes:new Binary(Buffer.from(text)),textStatus:'pending',createdAt:new Date()});
 return id;
}

for(const action of ['permission','session'] as const)await test(action+' revoked while file list is loading prevents metadata delivery',async()=>{
 const user=await employee();await sourceFile();const entered=latch(),hold=latch();let intercepted=false;
 FindCursor.prototype.toArray=async function(this:FindCursor){
  const documents=await originalToArray.call(this);
  if(!intercepted&&this.namespace.db===db.databaseName&&this.namespace.collection==='catalog_files'){
   intercepted=true;entered.release();await hold.promise;
  }
  return documents;
 } as typeof originalToArray;
 const pending=files.GET(request('/api/catalog/files',user.token));
 try{
  await bounded(entered.promise);await change(user.id,action==='session'?'revoke':'grant',['files.read']);hold.release();
  const result=await bounded(pending);assert.equal(result.status,403);assert(!await result.text().then(text=>text.includes('index-test.txt')));
 }finally{hold.release();FindCursor.prototype.toArray=originalToArray;}
});

function holdTransaction(token:string,nth:number){
 const entered=latch(),hold=latch(),sessionId=createHash('sha256').update(token).digest('hex');let seen=0;
 Collection.prototype.findOne=async function(this:Collection,...args:any[]){
  if(this.dbName===db.databaseName&&this.collectionName==='auth_sessions'&&args[0]?._id===sessionId&&args[1]?.session&&++seen===nth){entered.release();await hold.promise;}
  return (originalFindOne as any).apply(this,args);
 } as typeof originalFindOne;
 return {entered:entered.promise,release:hold.release,restore:()=>{hold.release();Collection.prototype.findOne=originalFindOne;}};
}

for(const action of ['permission','session'] as const)await test(action+' revoked during upload indexing denies delivery without publishing further index chunks',async()=>{
 const user=await employee(),text=('UPLOAD_INDEX_TEST '+randomUUID()+' ').repeat(350),id=createHash('sha256').update(text).digest('hex');
 const gate=holdTransaction(user.token,5);
 const pending=files.POST(new Request(base+'/api/catalog/files',{method:'POST',headers:{Origin:base,Cookie:'taproom_session='+user.token,'X-Catalog-Filename':'upload-index-test.txt'},body:text}));
 try{
  await bounded(gate.entered);assert.equal(await db.collection('catalog_file_text').countDocuments({fileId:id}),1);
  await change(user.id,action==='session'?'revoke':'grant',['files.write']);gate.release();
  const result=await bounded(pending);assert.equal(result.status,403,await result.clone().text());
  const file=await db.collection('catalog_files').findOne({_id:id as any});assert(file?.fileId,'An original committed before revocation is retained');assert.equal(file.textStatus,'pending');
  assert.equal(await db.collection('catalog_file_text').countDocuments({fileId:id}),1);
  assert.equal((await searchCatalogLibrary(db,{name:'UPLOAD_INDEX_TEST'})).length,0);
 }finally{gate.restore();}
});

for(const action of ['permission','session'] as const)await test(action+' revoked between index chunks fences subsequent writes and returns a denial',async()=>{
 const user=await employee(),id=await sourceFile();
 // Audit transaction, pending state, deletion, first chunk; stop before the second chunk's authorization read.
 const gate=holdTransaction(user.token,5);
 const pending=fileRoute.POST(request('/api/catalog/files/'+id,user.token,{}),{params:Promise.resolve({id})});
 try{
  await bounded(gate.entered);assert.equal(await db.collection('catalog_file_text').countDocuments({fileId:id}),1);
  await change(user.id,action==='session'?'revoke':'grant',['files.write']);gate.release();
  const result=await bounded(pending);assert.equal(result.status,403,await result.clone().text());
  assert.equal(await db.collection('catalog_file_text').countDocuments({fileId:id}),1);
  assert.equal((await db.collection('catalog_files').findOne({_id:id as any}))!.textStatus,'pending');
  assert.equal((await searchCatalogLibrary(db,{name:'INDEX_TEST'})).length,0,'Partial revoked index must not become searchable evidence');
 }finally{gate.restore();}
});

for(const endpoint of ['index','upload'] as const)await test(endpoint+' storage failure is sanitized and an unpublished upload is cleaned',async()=>{
 const user=await employee(),id=await sourceFile(),sessionId=createHash('sha256').update(user.token).digest('hex');
 const collections=['catalog_file_data.files','catalog_file_data.chunks'];
 const before=await Promise.all(collections.map(name=>db.collection(name).countDocuments()));
 Collection.prototype.findOne=async function(this:Collection,...args:any[]){
  if(this.dbName===db.databaseName&&this.collectionName==='auth_sessions'&&args[0]?._id===sessionId&&args[1]?.session)throw Error('PRIVATE_DATABASE_CONNECTION_DETAIL');
  return (originalFindOne as any).apply(this,args);
 } as typeof originalFindOne;
 try{
  const result=endpoint==='index'
   ?await fileRoute.POST(request('/api/catalog/files/'+id,user.token,{}),{params:Promise.resolve({id})})
   :await files.POST(new Request(base+'/api/catalog/files',{method:'POST',headers:{Origin:base,Cookie:'taproom_session='+user.token,'X-Catalog-Filename':'failed-upload.txt'},body:'failed upload '+randomUUID()}));
  assert.equal(result.status,endpoint==='index'?503:400);assert(!await result.text().then(text=>text.includes('PRIVATE_DATABASE_CONNECTION_DETAIL')));
  assert.deepEqual(await Promise.all(collections.map(name=>db.collection(name).countDocuments())),before);
 }finally{Collection.prototype.findOne=originalFindOne;}
});

await test('shared index waiter rechecks its own session while authorized primary can finish',async()=>{
 const primary=await employee(),waiter=await employee(),id=await sourceFile(),gate=holdTransaction(primary.token,2);
 const first=fileRoute.POST(request('/api/catalog/files/'+id,primary.token,{}),{params:Promise.resolve({id})});
 let second:Promise<Response>|undefined;
 try{
  await bounded(gate.entered);
  second=fileRoute.POST(request('/api/catalog/files/'+id,waiter.token,{}),{params:Promise.resolve({id})});
  // The waiter's initial API transaction commits before it joins the in-flight index.
  await bounded((async()=>{while(!await db.collection('permission_audit').findOne({actorId:waiter.id,action:'files.index',target:id}))await new Promise(resolve=>setImmediate(resolve));})());
  await change(waiter.id,'revoke');gate.release();
  assert.equal((await bounded(first)).status,200);
  assert.equal((await bounded(second)).status,403);
  assert.equal((await db.collection('catalog_files').findOne({_id:id as any}))!.textStatus,'ready');
  assert.equal(await actor(request('/api/account',waiter.token)),null);
 }finally{gate.restore();}
});
}finally{await cleanup();}
