import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {MongoClient} from 'mongodb';

assert(['127.0.0.1','localhost'].includes(new URL(process.env.MONGODB_URI??'').hostname));
process.env.MONGODB_DB='taproom_youzan_view_test_'+randomUUID().replaceAll('-','');
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {createSession,sessionCookie}=await import('../lib/auth');
const {GET}=await import('../app/api/reports/youzan/analysis/route');
const mappingApi=await import('../app/api/reports/youzan/mappings/route');
const evidenceApi=await import('../app/api/reports/youzan/evidence/route');
const {salesMappingKey}=await import('../lib/youzan-sales-mappings');
const db=await getDb(),client:MongoClient=await getClient(),origin='http://localhost:3000';
const day='2026-11-08',tomorrow='2026-11-09',after='2026-11-10',empty='2026-11-11',noWindow='2026-11-12';
const addr=(route:string,d:string)=>origin+'/api/reports/youzan/'+route+'?day='+d;
function get(route:string,d:string,who:string){return new Request(addr(route,d),{headers:{Cookie:who,Host:'localhost:3000'}});}
function post(route:string,d:string,who:string,body:unknown){return new Request(addr(route,d),{method:'POST',headers:{Cookie:who,Host:'localhost:3000',Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});}
const at=(d:string,t:string)=>new Date(d+'T'+t+':00+08:00').toISOString();
const records=db.collection('youzan_sales_records');
const iso=(d:string,t:string)=>d+' '+t+':00';
const k='7', beer='archive-stout', tid='synthetic-day-1';
const item=(id:string,n:number,fen:number,when:string|null)=>({oid:id,title:'收银端名称',itemId:'9901',skuId:'311',skuName:'',quantity:n,paymentFen:fen,orderedAt:when,timePrecision:when?'second':'unknown'});
function order(id:string,created:string,updated:string,n:number,fen:number,when:string|null){
  return {tid:id,shopId:'45713492',status:'TRADE_SUCCESS',refundState:0,paidAt:updated,createdAt:created,updatedAt:updated,paymentFen:fen,items:[item('1',n,fen,when)]};
}
try{
  await db.collection('store_meta').insertOne({_id:'main',owner:'owner',businessDay:noWindow});
  await db.collection('users').insertMany([{_id:'owner',role:'admin',username:'owner',passwordHash:'synthetic'},
    {_id:'staff',role:'staff',username:'reader',passwordHash:'synthetic',allow:['report.view'],deny:['purchase.view']},
    {_id:'denied',role:'staff',username:'staff',passwordHash:'synthetic',deny:['report.view']}]);
  const cookie=async(id:string)=>sessionCookie(await createSession(id)).split(';')[0];
  const owner=await cookie('owner'),clerk=await cookie('staff'),denied=await cookie('denied');
  const view=async(d:string,who=owner)=>{const response=await GET(get('analysis',d,who));const body=await response.json();if(response.status===503){const {readSalesAnalysis}=await import('../lib/youzan-sales-view');await readSalesAnalysis(d,who===owner);}assert.equal(response.status,200,JSON.stringify(body));return body;};
  assert.equal((await GET(get('analysis',day,''))).status,401);assert.equal((await GET(get('analysis',day,denied))).status,403);
  await db.collection('beers').insertOne({_id:beer,id:beer,name:'历史桶装酒',style:'世涛',tags:[]});
  await db.collection('kegs').insertOne({_id:k,id:k,beerId:beer,purchaseId:'purchase-1',liters:20,purchasePrice:'600.00',status:'empty',arrived:day,firstAt:at(day,'18:00')});
  const sessions=[{_id:'s1',id:'s1',kegId:k,start:at(day,'18:00'),end:at(day,'22:00'),endKind:'temporary',tap:1,tapSource:'specified',slot:'C2',paused:false},
    {_id:'s2',id:'s2',kegId:k,start:at(tomorrow,'19:00'),end:at(tomorrow,'21:00'),endKind:'finish',tap:2,tapSource:'specified',slot:'C2',paused:false}];
  await db.collection('tap_sessions').insertMany(sessions);
  for(const [type,d,time] of [['pause',day,'20:00'],['resume',day,'21:00'],['temporary',day,'22:00'],['finish',tomorrow,'21:00']])
    await db.collection('keg_events').insertOne({_id:type,kegId:k,type,day:d,occurredAt:at(d,time),summary:type});
  await db.collection('lifecycle_versions').insertMany([
    {_id:'old',action:'save-pricing',createdAt:new Date(at(day,'17:00')),plan:{beerId:beer,purchaseId:'purchase-1',cup:{pricingCupId:'C375'}}},
    {_id:'later',action:'save-pricing',createdAt:new Date(at(after,'19:00')),plan:{beerId:beer,purchaseId:'purchase-1',cup:{pricingCupId:'C400'}}},
  ]);
  for(const [d,next] of [[day,tomorrow],[tomorrow,after],[empty,noWindow]]){
    await records.insertOne({_id:'window/'+d,kind:'window',policy:'fixed-18-02-v1',day:d,start:iso(d,'18:00'),end:next+' 01:59:59',dataStart:iso(d,'02:00'),dataEnd:next+' 01:59:59',
      ordersAt:at(next,'03:00'),refundsAt:at(next,'03:00')});
  }
  const one=order(tid,iso(day,'18:00'),iso(day,'19:00'),30,90000,iso(day,'18:00'));
  const two=order('synthetic-day-2',iso(tomorrow,'19:00'),iso(tomorrow,'21:00'),18,60000,iso(tomorrow,'20:00'));
  await records.insertMany([one,two].map(o=>({_id:'order/'+o.tid,kind:'order',order:o})));
  const key=salesMappingKey('9901','311');assert(key);
  // The provider title and SKU alone suffice before any staff mapping exists.
  await records.updateOne({_id:'order/'+tid},{$set:{'order.items.0.title':'历史桶装酒','order.items.0.skuName':'直筒高脚杯355'}});
  const automatic=await view(day);
  assert.deepEqual([automatic.analysis.totals.cups,automatic.analysis.totals.litres,automatic.source.unmatchedLines],[30,10.65,0]);
  assert.equal(await records.countDocuments({kind:'mapping'}),0);
  await records.updateOne({_id:'order/'+tid},{$set:{order:one}});
  const map={day,key,version:0,kind:'beer',beerId:beer,cupMl:null};
  assert.equal((await mappingApi.POST(post('mappings',day,owner,map))).status,200);
  const first=await view(day),second=await view(tomorrow);
  assert.equal(first.analysis.settlements.length,0);
  assert.deepEqual([first.analysis.totals.cups,first.analysis.totals.litres,first.analysis.totals.netFen,first.analysis.beers[0].hours],[30,11.25,90000,3]);
  const s=second.analysis.settlements[0];assert(s,JSON.stringify(second));
  assert.deepEqual([second.analysis.totals.cups,second.analysis.totals.litres,second.analysis.beers[0].hours],[18,6.75,2]);
  assert.deepEqual([s.kegId,s.cups,s.litres,s.lossL,s.lossPercent,s.netFen,s.costFen,s.grossFen,s.marginPercent],[k,48,18,2,10,150000,60000,90000,60]);
  const limited=await view(tomorrow,clerk),hidden=limited.analysis.settlements[0];
  assert.equal(limited.canViewCosts,false);assert.deepEqual([hidden.costFen,hidden.grossFen,hidden.marginPercent],[null,null,null]);
  // A verified per-SKU capacity is stored separately from the original order.
  const capacity=(cupMl:number|null,version:number)=>mappingApi.POST(post('mappings',day,owner,{...map,cupMl,version}));
  assert.equal((await capacity(270,1)).status,200);
  assert.equal((await view(day)).analysis.totals.litres,8.1);
  assert.deepEqual((await records.findOne({_id:'order/'+tid})).order,one);
  await records.updateOne({_id:'order/'+tid},{$set:{'order.items.0.skuName':'330 mL'}});
  assert.equal((await view(day)).analysis.totals.litres,9.9,'原始规格明确标注容量时优先采用原单');
  for(const sku of ['440mL','收腰拉格杯 440 毫升','会员折扣440']) {
    await records.updateOne({_id:'order/'+tid},{$set:{'order.items.0.skuName':sku}});
    assert.equal((await view(day)).analysis.totals.litres,13.2,sku);
  }
  for(const sku of ['收腰拉格杯440','4x440ml','2L/440ml','440ml×4','400毫升/440mL']) {
    await records.updateOne({_id:'order/'+tid},{$set:{'order.items.0.skuName':sku}});
    assert.equal((await view(day)).analysis.totals.litres,8.1,sku+' 仍采用人工核实容量');
  }
  await records.updateOne({_id:'order/'+tid},{$set:{'order.items.0.skuName':''}});
  assert.equal((await capacity(null,2)).status,200);
  assert.equal((await view(day)).analysis.totals.litres,11.25);
  const refund={refundId:'late',tid,status:'SUCCESS',updatedAt:iso(after,'19:00'),complete:true,lines:[{oid:'1',refundFen:10000,quantity:1,pourEffect:'unknown'}]};
  await records.insertOne({_id:'refund/late',kind:'refund',refund});
  await records.updateOne({_id:'order/'+tid},{$set:{'order.refundState':2,'order.updatedAt':iso(after,'19:00'),
    refundCoverage:{orderUpdatedAt:iso(after,'19:00'),complete:true,refundIds:['late']}}});
  const provisional=(await view(tomorrow)).analysis.settlements[0];
  assert.deepEqual([provisional.netFen,provisional.grossFen,provisional.litres,provisional.lossL],[140000,80000,null,null]);
  const pending=await (await evidenceApi.GET(get('evidence',day,owner))).json();
  const line=pending.lines.find((l:{orderId:string})=>l.orderId===tid);assert(line,JSON.stringify(pending));
  const body={day,key:line.key,version:line.version,fingerprint:line.fingerprint,poured:30,basis:'当班杯数核对：仅退金额'};
  assert.equal((await evidenceApi.POST(post('evidence',day,owner,body))).status,200);
  for(let i=0;i<2;i++){
    const corrected=(await view(tomorrow)).analysis.settlements[0];
    assert.deepEqual([corrected.cups,corrected.litres,corrected.lossL,corrected.netFen,corrected.grossFen],[48,18,2,140000,80000]);
    assert(Math.abs(corrected.marginPercent-80000/140000*100)<1e-8);
  }
  await records.updateOne({_id:'window/'+tomorrow},{$unset:{refundsAt:''}});
  const gap=await view(tomorrow), gapKeg=gap.analysis.settlements[0], gapBeer=gap.analysis.beers[0];
  assert.equal(gap.source.refundCoverage,false);
  assert.deepEqual([gap.analysis.totals.litres,gap.analysis.totals.knownNetFen,gap.analysis.totals.netFen],[6.75,60000,60000]);
  assert.deepEqual([gapBeer.knownNetFen,gapBeer.netFen],[60000,60000]);
  assert.deepEqual([gapKeg.litres,gapKeg.knownNetFen,gapKeg.netFen,gapKeg.grossFen,gapKeg.marginPercent],[18,140000,null,null,null]);
  await records.updateOne({_id:'window/'+tomorrow},{$set:{refundsAt:at(after,'03:00')}});
  await db.collection('kegs').updateOne({_id:k},{$set:{purchasePrice:'2000.00'}});
  const loss=(await view(tomorrow)).analysis.settlements[0];
  assert.equal(loss.grossFen,-60000);assert(Math.abs(loss.marginPercent-(-60000/140000*100))<1e-8);
  await db.collection('kegs').updateOne({_id:k},{$set:{purchasePrice:'600.00'}});
  // Items from 18:00 exactly and 01:59:59 belong to the day, 02:00 is excluded.
  const mystery=order('unknown-time',iso(day,'21:05'),iso(tomorrow,'02:10'),1,2500,null);
  mystery.paidAt=iso(day,'21:10'); // Later order updates do not move this sale.
  const last=order('last',iso(tomorrow,'01:59'),tomorrow+' 01:59:59',1,1000,tomorrow+' 01:59:59');
  const out=order('outside',iso(tomorrow,'02:00'),iso(tomorrow,'02:00'),1,1000,iso(tomorrow,'02:00'));
  await records.insertMany([mystery,last,out].map(o=>({_id:'order/'+o.tid,kind:'order',order:o})));
  let r=await view(day);assert.equal(r.analysis.totals.cups,32);assert.equal(r.analysis.totals.knownCups,32);
  assert(r.analysis.issues.some((x:{orderId:string})=>x.orderId==='unknown-time'));
  await records.updateOne({_id:'order/unknown-time'},{$set:{lineSeen:[{oid:'1',quantity:1,latestAt:iso(day,'21:10')}]}});
  r=await view(day);assert.equal(r.analysis.totals.cups,32);assert(r.analysis.issues.some((x:{orderId:string})=>x.orderId==='unknown-time'));
  assert.equal((await view(tomorrow)).analysis.settlements[0].cups,null,'交易行首次出现不能证明此前开台和点酒时间');
  // The same sale falls before the pause when the provider payment is earlier.
  await records.updateOne({_id:'order/unknown-time'},{$set:{'order.paidAt':iso(day,'19:45')}});
  r=await view(day);
  assert.equal(r.analysis.totals.cups,32);
  assert(!r.analysis.issues.some((x:{orderId:string})=>x.orderId==='unknown-time'),'付款后的暂停及下枪不影响已结订单');
  assert.deepEqual([(await view(empty)).analysis.totals.cups,(await view(noWindow)).analysis.totals.cups],[0,null]);
  assert.equal(await db.collection('kegs').countDocuments(),1);
  console.log('端到端营业日边界、跨日两段供酒及暂停、历史杯型、退款晚到及原桶毛利、待核对、权限与有无覆盖的空日验证通过');
}finally{await db.dropDatabase();await client.close();}
