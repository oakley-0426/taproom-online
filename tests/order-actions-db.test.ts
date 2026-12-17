import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Purchase} from '../lib/procurement';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname));
const database='taproom_order_actions_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command,validate}=await import('../lib/domain');
const {readStore}=await import('../db/store');
const {createSession,passwordHash}=await import('../lib/auth');
const base=await import('../app/api/procurement/order-base/route');
const {POST}=await import('../app/api/procurement/orders/actions/route');
const db=await getDb(),client=await getClient(),cookies:Record<string,string>={};
const host='http://localhost:3000',url='/api/procurement/orders/actions';
const state=initial('owner'),at=new Date().toISOString();
function req(who:string,body?:unknown,key:string=randomUUID(),origin=host){
 return new Request(host+(body?url:'/api/procurement/order-base?orderId='+orderId),{
  method:body?'POST':'GET',headers:{Origin:origin,Host:'localhost:3000',Cookie:cookies[who]||'','Content-Type':'application/json','Idempotency-Key':key},
  ...(body?{body:JSON.stringify(body)}:{})});
}
async function json(response:Response,status=200){
 assert.equal(response.status,status,(await response.clone().text()).slice(0,500));
 const data=await response.json();
 if(status!==200)assert.equal(data.executionStatus,'rejected');
 return data;
}
function seed(number:string,counts:number[]){
 const id='seasonal-'+randomUUID().replaceAll('-','');
 return counts.map((count,i)=>{
  const p:Purchase={id:randomUUID(),supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'cash',settlementTerms:'cash',
   orderRef:{id,number,lineId:String(i+1)},beerId:state.beers[i].id,count,liters:20,purchasePrice:'',paymentStatus:'unpaid',logistics:'reserved',futures:false,
   produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:[],createdBy:'seasonal-workbook-import',createdAt:at,updatedAt:at,receivedAt:null,
   booking:{orderDate:'',orderNote:'',expectedArrival:'',originalArrival:'',labelPrice:'',originalQuantity:count,sourceKind:'seasonal-workbook',
    sourceQuotedPrice:'918',sourceLogistics:{recordId:'r'+i,beerId:state.beers[i].id,name:state.beers[i].name,status:'已订货',checkedAt:at},
    cancelled:0,settled:0,history:[]}};
  state.purchases.push(p);return p;
 });
}
const [first,second,third,cancelled]=seed('订单一',[3,2,1,1]),orderId=first.orderRef!.id;
const [other,failing]=seed('订单二',[2,1]);
const samples=[1440,390,320].map(width=>({width,orderId:seed('屏幕核验 '+width,[1,2,1])[0].orderRef!.id}));
try{
 await createIndexes(db);
 const mark=(p:Purchase,n:number)=>{
  p.booking!.cancelled=n;
  p.booking!.history.push({kind:'cancel',at,quantity:n,by:'owner',reason:'订购变更'});
 };
 mark(first,1);mark(cancelled,1);failing.arrived='2099-12-30';
 const seeded=command(state,'purchaseReceive',{confirmed:true,purchaseId:first.id,count:1},{id:'owner',name:'owner'},at).state;
 validate(seeded);
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'owner',businessDay:seeded.businessDay,closedDays:[],nextKeg:seeded.nextKeg,revision:0});
 for(const [key,items] of [['beers',seeded.beers],['purchases',seeded.purchases],['kegs',seeded.kegs],['keg_events',seeded.events]] as const){
  await db.collection(key).insertMany(items.map((item,order)=>({...item,_id:item.id as any,order})));
 }
 for(const id of ['owner','clerk','developer']){
  await db.collection('users').insertOne({_id:id as any,username:id,displayName:id,role:id==='owner'?'admin':'staff',templateId:'readonly',
   passwordVersion:0,permissionVersion:0,passwordHash:passwordHash(randomUUID()),
   ...(id==='developer'?{accountType:'developer'}:{allow:['purchase.view','beer.view','supplier.view','purchase.edit']})});
  cookies[id]='taproom_session='+await createSession(id);
 }
 await db.collection('suppliers').insertOne({_id:'supplier' as any,name:'合成供应商',beerIds:state.beers.map(b=>b.id),status:'active',version:1,settlementTerms:'cash'});
 const actorId='developer',line={purchaseId:second.id,beerId:second.beerId,count:3,liters:10,lineAmountCents:100000};
 const edit={orderId,revision:0,actorId,action:'editLine',line};
 const receive={action:'receive',mode:'selected',orderId,actorId,revision:1,purchaseIds:[first.id,third.id]};
 await json(await POST(req('none',edit)),401);
 await json(await POST(req(actorId,edit,randomUUID(),'https://invalid.invalid')),403);
 await json(await POST(req('owner',edit)),403);
 for(const data of [edit,receive])await json(await POST(req('clerk',{...data,actorId:'clerk'})),403);
 await json(await POST(req(actorId,{...edit,line:{...line,purchaseId:other.id}})),409);
 await json(await POST(req(actorId,{...edit,line:{...line,purchaseId:first.id,beerId:first.beerId,count:1}})),400);
 await json(await POST(req(actorId,{...edit,line:{...line,purchaseId:first.id,beerId:first.beerId}})),400);
 const before=await json(await base.GET(req(actorId)));
 assert.equal(before.draft.lines[1].lineAmountCents,null);
 const key=randomUUID();
 for(const response of await Promise.all([POST(req(actorId,edit,key)),POST(req(actorId,edit,key))]))await json(response);
 const reopened=await json(await base.GET(req(actorId)));
 assert.deepEqual(reopened.draft.lines[1],line);assert.equal(reopened.history.length,1);
 assert.equal(reopened.history[0].actorName,actorId);
 assert.equal(reopened.history[0].changes.before[1].orderDate,'');
 const afterEdit=await readStore(actorId),saved=afterEdit.state.purchases[1];
 assert.equal(afterEdit.revision,1);assert.equal(saved.purchasePrice,'333.33');assert.equal(saved.booking?.sourceQuotedPrice,'918');
 assert.equal(saved.booking?.orderDate,'');assert.equal(saved.booking?.lineAmountCents,100000);
 assert.equal(saved.paymentStatus,'unpaid');assert.deepEqual(afterEdit.state.kegs,seeded.kegs);
 assert.deepEqual(afterEdit.state.purchases[0],seeded.purchases[0]);
 await json(await POST(req(actorId,edit)),409);
 await json(await POST(req(actorId,{...edit,revision:1,line:{...line,lineAmountCents:null}})),400);
 console.log('PASS developer authorization, source price/count/capacity, exact total, audit, replay and reopen');
 for(const bad of [{count:5},{mode:'all'},{arrived:'2026-02-31'},{arrived:'2099-12-01'},{purchaseIds:[first.id,cancelled.id]},{purchaseIds:[first.id,other.id]},
   {orderId:other.orderRef!.id,mode:'all',purchaseIds:[other.id,failing.id]}]){
  await json(await POST(req(actorId,{...receive,...bad})),400);
 }
 assert.deepEqual(await readStore(actorId),afterEdit);
 const ticket=randomUUID();
 const responses=await Promise.all([POST(req(actorId,receive,ticket)),POST(req(actorId,receive,ticket))]);
 const picked=await json(responses[0]);assert.deepEqual((await json(responses[1])).result,picked.result);
 assert.equal(picked.result.ids.length,2);
 await json(await POST(req(actorId,{...receive,purchaseIds:[second.id]},ticket)),409);
 await json(await POST(req(actorId,{...receive,revision:2})),400);
 const afterPick=await readStore(actorId);
 assert.deepEqual(afterPick.state.purchases.slice(0,6).map(p=>p.receiptIds.length),[2,0,1,0,0,0]);
 assert.equal(afterPick.state.kegs.length,3);assert.equal(afterPick.revision,2);
 const all={...receive,actorId:'owner',mode:'all',purchaseIds:[second.id],revision:2,arrived:'2026-01-01'};
 const allResult=await json(await POST(req('owner',all)));
 assert.equal(allResult.result.ids.length,3);
 const end=await readStore('owner');
 assert.equal(end.state.kegs.length,6);
 assert.equal(new Set(end.state.kegs.map(k=>k.id)).size,6);
 assert(end.state.kegs.slice(-3).every(k=>k.purchasePrice==='333.33'&&k.liters===10&&k.purchaseId===second.id&&k.arrived===all.arrived));
 assert.equal(end.state.purchases[1].arrived,'');
 assert.equal(end.state.purchases[1].booking?.sourceLogistics?.status,'已订货');
 assert(end.state.purchases.every(p=>p.paymentStatus==='unpaid'));
 assert.equal(await db.collection('permission_audit').countDocuments({action:'purchaseOrder.receive',target:orderId}),2);
 await json(await POST(req('owner',{...all,revision:3})),400);
 assert.deepEqual(await readStore('owner'),end);
 console.log('PASS selected / remaining receipts, cancelled and partial rows, later failure rolls back, no duplicates or payments');
 if(process.env.ORDERS_UI==='1'){
  const {checkOrders}=await import('./order-actions-ui.test.mjs');
  await checkOrders(cookies,samples);
 }else{
  // A two-keg order was entered at the price of one. Correct it after
  // receipt via the whole-order API, and re-open the saved result.
  const valuation=await import('../app/api/inventory/valuation/route');
  const pairOrder=samples[0].orderId;
  const basePath=host+'/api/procurement/order-base';
  const draft=async()=> (await json(await base.GET(new Request(basePath+'?orderId='+pairOrder,{headers:req(actorId).headers})))).draft;
  const initial=await draft(),pairLine={...initial.lines[1],lineAmountCents:98000};
  assert.equal(pairLine.count,2);
  await json(await POST(req(actorId,{...edit,orderId:pairOrder,revision:initial.revision,line:pairLine})));
  const received=await json(await POST(req(actorId,{...receive,orderId:pairOrder,revision:initial.revision+1,purchaseIds:[pairLine.purchaseId]})));
  const ids:string[]=received.result.ids;
  assert.equal(ids.length,2);
  const beforeFix=await readStore(actorId);
  const checkValue=async(expected:number)=>{
   const data=await json(await valuation.GET(new Request(host+'/api/inventory/valuation',{headers:req(actorId).headers})));
   const rows=data.rows.filter((r:{kegId:string})=>ids.includes(r.kegId));
   assert.deepEqual(rows.map((r:{fullCents:number})=>r.fullCents),[expected/2,expected/2]);
   assert.equal(data.totals.full.knownCents,100000+expected);
   assert.equal(data.totals.different,expected===98000?0:2);
  };
  await checkValue(98000);
  for(const amount of [196000,98000,196000]){
   const change=await draft(),key=randomUUID();
   change.orderDate='2026-01-01';change.lines[1].lineAmountCents=amount;
   for(let attempt=0;attempt<2;attempt++)await json(await base.POST(new Request(basePath,{
    method:'POST',headers:req(actorId,change,key).headers,body:JSON.stringify(change)
   })));
   assert.equal((await draft()).lines[1].lineAmountCents,amount);
   const next=await readStore(actorId);
   assert.equal(next.revision,change.revision+1);
   assert.deepEqual(next.state.kegs,beforeFix.state.kegs);
   assert.equal(next.state.purchases.find(p=>p.id===pairLine.purchaseId)?.purchasePrice,'490.00');
   assert(next.state.purchases.every(p=>p.paymentStatus==='unpaid'));
   await checkValue(amount);
  }
  console.log('PASS received pair: corrected total, undo, reapply, replay and inventory API agree, frozen costs and payments unchanged');
 }
}finally{assert.equal(db.databaseName,database);await db.dropDatabase();await client.close();}
