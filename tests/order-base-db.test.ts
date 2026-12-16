import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname));
const database='taproom_base_edit_'+randomUUID().replaceAll('-','');process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {createSession,passwordHash}=await import('../lib/auth');
const base=await import('../app/api/procurement/order-base/route');
const orders=await import('../app/api/procurement/orders/route');
const db=await getDb(),client=await getClient(),state=initial('owner'),tokens=new Map<string,string>();
const host='http://localhost:3000';
function req(url:string,who:string,body?:unknown,key:string=randomUUID()){
 return new Request(host+url,{method:body?'POST':'GET',headers:{Origin:host,Host:'localhost:3000',Cookie:'taproom_session='+tokens.get(who),'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})});
}
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
try{
 await createIndexes(db);
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map((b,order)=>({...b,_id:b.id as any,order})));
 for(const id of ['owner','manager','editor','developer']){
  await db.collection('users').insertOne({_id:id as any,username:id,displayName:id,role:id==='owner'?'admin':'staff',templateId:id==='manager'?'manager':'readonly',passwordVersion:0,permissionVersion:0,passwordHash:passwordHash(randomUUID()),...(id==='developer'?{accountType:'developer'}:{allow:['purchase.view','beer.view','supplier.view','purchase.edit']})});tokens.set(id,await createSession(id));
 }
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',beerIds:['fixed-normal','fixed-chat'],status:'active',version:1,settlementTerms:'cash'});
 await test('实名角色授权、并发重试、审计追溯和保存重开',async()=>{
  const order=await json(await orders.POST(req('/api/procurement/orders','owner',{number:'底单专项',revision:0,confirmed:true,orderDate:'2026-12-05',orderNote:'初稿',lines:[{beerId:'fixed-normal',supplierId:'supplier',supplierVersion:1,liters:20,count:2,purchasePrice:'10',labelPrice:'10',logistics:'reserved',settlementTerms:'cash',expectedArrival:'2026-12'}]})));
  const url='/api/procurement/order-base?orderId='+order.result.orderId;
  const {draft}=await json(await base.GET(req(url,'manager')));
  await json(await base.GET(req(url,'editor')),403);
  draft.orderNote='变更';draft.lines[0].lineAmountCents=1999;
  await json(await base.POST(req(url,'editor',draft)),403);
  const key=randomUUID();
  const responses=await Promise.all([base.POST(req(url,'manager',draft,key)),base.POST(req(url,'manager',draft,key))]);for(const response of responses)await json(response);
  const reopened=await json(await base.GET(req(url,'owner')));assert.equal(reopened.draft.orderNote,'变更');assert.equal(reopened.draft.lines[0].lineAmountCents,1999);assert.equal(reopened.history.length,1);assert.equal(reopened.history[0].actorName,'manager');assert.equal(reopened.history[0].changes.before[0].orderNote,'初稿');
  await json(await base.POST(req(url,'manager',{...draft,orderNote:'冲突'},key)),409);
  await json(await base.POST(req(url,'manager',draft)),409);
  const dev=await json(await base.GET(req(url,'developer')));
  assert.equal(dev.draft.orderNote,'变更');
  await json(await base.POST(req(url,'developer',{...dev.draft,orderNote:'开发人员更正'})));
  const verified=await json(await base.GET(req(url,'developer')));
  assert.equal(verified.draft.orderNote,'开发人员更正');
  assert.equal(verified.draft.lines[0].lineAmountCents,1999);
  assert.equal(verified.history.length,2);
  assert.equal(verified.history[0].actorName,'developer');
  assert.equal(verified.history[0].changes.before[0].orderNote,'变更');
 });
}finally{assert.equal(db.databaseName,database);await db.dropDatabase();await client.close();}
