import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';

// Only a fresh synthetic database on loopback; no existing local configuration.
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname));
const database='taproom_catalog_snapshot_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const auth=await import('../app/api/auth/route'),catalog=await import('../app/api/catalog/route');
const {readStore}=await import('../db/store');
const db=await getDb(),client=await getClient(),base='http://127.0.0.1:3000';
const request=(path:string,body:unknown,cookie='',key=randomUUID())=>new Request(base+path,{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
let cookie='';
const get=()=>catalog.GET(new Request(base+'/api/catalog',{headers:{Cookie:cookie}}));
const facts=(page:any)=>{
 const row=page.rows.find((r:any)=>r.id==='beer:fixed-normal');assert(row);
 return {revision:page.revision,version:row.version,beerId:row.beerId,name:row.values[0],abv:row.values[1],description:row.values[2]};
};

// Pause after Store assembly but before the first worksheet cursor executes.
// The concurrent mutation below still uses the real authorized business API.
async function duringCatalogRead(write:()=>Promise<void>){
 const originalFind=Collection.prototype.find;let armed=true,hit!:()=>void,resume!:()=>void,timer:ReturnType<typeof setTimeout>|undefined,pending:Promise<Response>|undefined;
 const paused=new Promise<void>(resolve=>{hit=resolve;}),continued=new Promise<void>(resolve=>{resume=resolve;});
 Collection.prototype.find=function(this:Collection,...args:any[]){
  const cursor=Reflect.apply(originalFind,this,args);
  if(armed&&this.collectionName==='catalog_research'){
   armed=false;const toArray=cursor.toArray.bind(cursor);
   cursor.toArray=async()=>{hit();await continued;return toArray();};
  }
  return cursor;
 } as typeof originalFind;
 try{
  pending=get();
  await Promise.race([paused,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Catalog read gate was not reached')),15000);})]);
  clearTimeout(timer);await write();resume();return await pending;
 }finally{
  clearTimeout(timer);resume();Collection.prototype.find=originalFind;await pending?.catch(()=>{});
 }
}

const originalFetch=globalThis.fetch;let externalCalls=0;
try{
 globalThis.fetch=async()=>{externalCalls++;throw Error('External HTTP is forbidden in this isolated regression');};
 await createIndexes(db);
 const hello=await db.admin().command({hello:1});assert(hello.isWritablePrimary&&hello.setName,'A real MongoDB replica set is required');
 const setup=await auth.POST(request('/api/auth',{action:'setup',username:'synthetic-snapshot',password:randomUUID()+'A1'}));assert.equal(setup.status,200,await setup.clone().text());
 await db.collection('users').updateOne({_id:'admin' as any},{$set:{accountType:'developer'}});
 cookie=setup.headers.get('set-cookie')!.split(';')[0];

 await test('catalog returns a complete snapshot when a concurrent transaction changes its master and worksheet row',async()=>{
  const before=(await get());assert.equal(before.status,200);const oldPage=await before.json(),oldFacts=facts(oldPage),snap=await readStore('admin');
  const beer=snap.state.beers.find(b=>b.id==='fixed-normal')!;assert.equal(beer.catalog?.['2'],undefined);
  const row=oldPage.rows.find((r:any)=>r.beerId===beer.id),values=[...row.values];values[0]='隔离事务后酒名';values[1]='6.0';values[2]='仅在新事务中写入的介绍';
  const body={id:row.id,beerId:beer.id,version:row.version,revision:oldPage.revision,values,createBeer:false,details:{brewery:beer.brewery,style:beer.style,origin:beer.origin},reason:'Synthetic snapshot regression'};
  const interrupted=await duringCatalogRead(async()=>{
   const saved=await catalog.POST(request('/api/catalog',body,cookie));assert.equal(saved.status,200,await saved.clone().text());
   const committed=await readStore('admin');assert.equal(committed.revision,snap.revision+1);assert.equal(committed.state.beers.find(b=>b.id===beer.id)!.catalog?.['2'],values[2]);
  });
  assert.equal(interrupted.status,200,await interrupted.clone().text());const returned=await interrupted.json();
  const latestResponse=await get();assert.equal(latestResponse.status,200);const latest=await latestResponse.json(),newFacts=facts(latest);
  assert.deepEqual(newFacts,{revision:snap.revision+1,version:row.version+1,beerId:beer.id,name:values[0],abv:values[1],description:values[2]});
  assert([oldFacts.revision,newFacts.revision].includes(returned.revision));
  assert.deepEqual(facts(returned),returned.revision===oldFacts.revision?oldFacts:newFacts,'A response must never mix old master facts with a new row version or undefined-field fallback');
  const stale=await catalog.POST(request('/api/catalog',body,cookie));assert.equal(stale.status,409,'The original revision still protects later writes');
 });

 await test('an existing empty legacy master never revives old worksheet identity fields; unlinked rows keep their own facts',async()=>{
  const snap=await readStore('admin'),beer=snap.state.beers.find(item=>item.id==='fixed-normal')!,rowId='beer:'+beer.id;
  // Normal beerSave rejects this incomplete identity. Reading legacy/imported
  // data must still distinguish an existing empty master from an absent one.
  const {command}=await import('../lib/domain');assert.throws(()=>command(snap.state,'beerSave',{...beer,brewery:''},{id:'admin',name:'合成管理员'}),/酒厂/);
  await db.collection('catalog_research').updateOne({_id:rowId as any},{$set:{brewery:'旧资料行酒厂',style:'旧资料行酒型',origin:'旧资料行产地',styleLabel:'旧行酒型标签',originLabel:'旧行产地标签'}});
  await db.collection('beers').updateOne({_id:beer.id as any},{$set:{brewery:'',style:'',origin:'',styleLabel:'',originLabel:''}});
  const values=Array(30).fill('');values[0]='未关联合成资料';
  await db.collection('catalog_research').insertOne({_id:'unlinked-legacy-row' as any,version:1,values,brewery:'独立资料行酒厂',style:'独立资料行酒型',origin:'独立资料行产地'});
  const response=await get();assert.equal(response.status,200,await response.clone().text());const page=await response.json(),linked=page.rows.find((item:any)=>item.id===rowId),unlinked=page.rows.find((item:any)=>item.id==='unlinked-legacy-row');
  assert(linked);for(const key of ['brewery','style','origin','styleLabel','originLabel'])assert.equal(linked[key],'',key+' follows the existing empty master, never the historical worksheet copy');
  assert.deepEqual([unlinked.brewery,unlinked.style,unlinked.origin],['独立资料行酒厂','独立资料行酒型','独立资料行产地']);
  const originalRow=await db.collection('catalog_research').findOne({_id:rowId as any});assert.equal(originalRow!.brewery,'旧资料行酒厂','Projection does not delete stored historical worksheet data');
  const after=await readStore('admin');assert.deepEqual(after.state.kegs,snap.state.kegs);assert.deepEqual(after.state.sessions,snap.state.sessions);assert.deepEqual(after.state.purchases,snap.state.purchases);assert.equal(after.revision,snap.revision);
 });

 await test('a coherent business snapshot does not bypass the final current-account permission check',async()=>{
  const response=await duringCatalogRead(async()=>{await db.collection('users').updateOne({_id:'admin' as any},{$set:{disabled:true}});});
  assert.equal(response.status,403);assert.deepEqual(await response.json(),{message:'查看权限已撤销'});
 });
 assert.equal(externalCalls,0);
}finally{
 globalThis.fetch=originalFetch;assert.equal(db.databaseName,database);await db.dropDatabase();await client.close();
}
