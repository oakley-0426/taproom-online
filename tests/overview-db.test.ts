import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {initial,command,slots} from '../lib/domain';
import {defaultReportDay,fixedYouzanWindow} from '../lib/store-business-hours';
import {moveDay} from '../lib/overview-kegs';
import type {Overview} from '../lib/overview';

assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI??'').hostname));
const name='taproom_overview_test_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=name;
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {saveStore,readStore}=await import('../db/store');
const {createSession,cookieName}=await import('../lib/auth');
const {GET}=await import('../app/api/overview/route');
const db=await getDb(),client=await getClient();
assert.equal(db.databaseName,name);
const now=Date.now(),today=defaultReportDay(now),day=moveDay(today,-1),previous=moveDay(day,-1);
const local=(d:string,t:string)=>d+' '+t+':00';
const iso=(d:string,t:string)=>new Date(d+'T'+t+':00+08:00').toISOString();
const at=iso(moveDay(today,-11),'17:00');
const cookies:Record<string,string>={};
const actor={id:'admin',name:'门店老板'};
const get=(user='admin',query='')=>GET(new Request('http://localhost/api/overview'+query,
  {headers:{cookie:cookies[user]??''}}));
try {
  await createIndexes(db);
  let s=initial(actor.id,at);
  const beerNames=['聊天记录','正常人','跳东湖','麦田日落','青柠小麦','马傲五星拉格','白桃乌龙','夏日微风','德式小麦','柚子海盐',
    '西海岸日落','云端漫步','热带风暴','松林小径','橘子海','黑森林','莓果派对','桂花酿','樱桃之夜','咖啡与可可'];
  s.beers=beerNames.map((name,i)=>({...s.beers[0],name,id:'beer-'+i,brewery:'合成酒厂',style:i%2?'拉格':'双倍IPA'}));
  await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:s.businessDay,closedDays:[],nextKeg:1,revision:0});
  await db.collection('beers').insertMany(s.beers.map((b,i)=>({...b,_id:b.id,order:i})));
  for(const id of ['admin','manager','staff','developer','supplier']){
    await db.collection('users').insertOne({_id:id as any,username:id,name:id==='admin'?'门店老板':id,
      role:['admin','manager'].includes(id)?'admin':'staff',...(id==='developer'?{accountType:'developer'}:{}),
      ...(id==='supplier'?{realm:'supplier'}:{}),permissionVersion:0,passwordVersion:0});
    cookies[id]=cookieName+'='+await createSession(id);
  }
  for(const [id,code] of [['admin',200],['developer',200],['manager',403],['staff',403],['supplier',401],['anonymous',401]] as const){
    const r=await get(id);
    assert.equal(r.status,code,id+' '+await r.clone().text().then(s=>s.slice(0,120)));
    assert.match(r.headers.get('cache-control')!,/private, no-store/);
    if(code!==200) assert.deepEqual(Object.keys(await r.json()),['message']);
    else assert.equal((await r.json()).summary.gross,null);
  }
  assert.equal((await get('developer','?range=bad')).status,400);
  console.log('PASS overview owner/developer only, empty source, private no-store, invalid range');
  const seed=(type:string,p:object,time=at)=>{s=command(s,type,p,actor,time).state;};
  const records=db.collection('youzan_sales_records');
  for (const [i,beer] of s.beers.slice(0,3).entries()) {
    seed('receive',{beerId:beer.id,count:1,liters:20,slot:slots[i].id,expires:'2099-12-31',purchasePrice:String(755-i*65)});
    const kegId=s.kegs.at(-1)!.id;
    seed('mount',{kegId,tap:i+1,connectionConfirmed:true},iso(moveDay(today,-8),'17:00'));
    seed('finish',{kegId,sessionId:s.sessions.at(-1)!.id},iso(moveDay(today,-7),'23:15'));
  }
  const times=[29,35,42,17,24,38,21,16,26,11,45,23,32,28,12,37,20,17,0,30];
  for(const [i,beer] of s.beers.entries()){
    const supplier={supplierId:'test',supplierName:'合成供应商',supplierVersion:1};
    seed('purchaseCreate',{beerId:beer.id,...supplier,defaultSettlementTerms:'',settlementTerms:'',
      logistics:'reserved',count:i%3?1:2,liters:20,purchasePrice:String(690+i*10)});
    const purchaseId=s.purchases.at(-1)!.id;
    seed('purchaseReceive',{purchaseId,confirmed:true,slot:slots[i].id,expires:i===3?moveDay(today,4):'2099-12-31'});
    const kegId=s.purchases.at(-1)!.receiptIds[0];
    if(i!==18)seed('mount',{kegId,tap:i+1,connectionConfirmed:true},iso(previous,'17:45'));
    if(i===9)seed('pause',{kegId,sessionId:s.sessions.at(-1)!.id,reason:'合成暂停'},iso(day,'23:15'));
    await db.collection('lifecycle_versions').insertOne({action:'save-pricing',version:1,planId:'test'+i,
      plan:{purchaseId,beerId:beer.id,cup:{pricingCupId:'C400'}},createdAt:new Date(at)});
  }
  seed('purchaseCreate',{beerId:s.beers[2].id,supplierId:'test',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',
    logistics:'transit',count:3,liters:20,purchasePrice:'760'});
  assert(await saveStore(s,0));
  const before=await readStore('admin');
  for(let n=-29;n<=0;n++){
    const d=moveDay(today,n),win=fixedYouzanWindow(d,now);
    await records.insertOne({_id:('window/'+d) as any,kind:'window',day:d,start:win.start,end:win.end,policy:win.policy,
      dataStart:local(d,'02:00'),ordersAt:at,refundsAt:at});
    await db.collection('youzan_report_days').insertOne({_id:d as any,window:win,syncedAt:at});
    const put=async(id:number,title:string,quantity:number,paymentFen:number,skuName='')=>{
      const when=n===0?win.end:local(d,'20:00');
      const tid=d+'-sale-'+id;
      const order={tid,shopId:'45713492',paidAt:when,updatedAt:when,status:'TRADE_SUCCESS',refundState:0,paymentFen,
        items:[{oid:'line-'+id,title,skuName,quantity,paymentFen,orderedAt:when,timePrecision:'second'}]};
      await records.insertOne({_id:('order/'+tid) as any,kind:'order',order});
      await db.collection('youzan_report_orders').insertOne({_id:(d+'/'+tid) as any,order,day:d});
    };
    if(n>=-2) {
      for(let i=0;i<times.length;i++){
        if(i===18)continue;
        const quantity=n===-2?5:n===-1?(i===9?times[i]-5:Math.floor((times[i]-5)*.4)):(i===9?0:times[i]-5-Math.floor((times[i]-5)*.4));
        for(let j=0; j<quantity; j+=3) {
          const cups=Math.min(3,quantity-j);
          await put(100*i+j,beerNames[i],cups,cups*(3700+(i%6)*200));
        }
      }
    } else if(n===-7||n===-8) {
      for(let j=0;j<3;j++)for(let z=0;z<21+j;z++)await put(100*j+z,beerNames[j],1,4300+j*400,'标准杯 400ml');
      for(let j=0;j<18;j++)await put(350+j,'罐装小麦啤酒',4,27000);
    } else await put(30,'罐装小麦啤酒',1,Math.round(720000+320000*Math.cos(n*.94)+110000*Math.sin(n*2.23)));
    if(n===0)await put(32,'罐装小麦啤酒',1,68000);
  }
  const data:Overview=await (await get()).json();
  const rows=data.boards.flatMap(b=>b.rows);
  assert.equal(rows.length,20);
  const a2=rows.find(r=>r.slot==='A2')!;
  assert.equal(a2.live!.cups,35,JSON.stringify(a2));
  assert.equal(a2.live!.remaining,15);assert.equal(a2.live!.progress,70);
  assert.equal(rows.find(r=>r.slot==='B5')!.status,'暂停');
  assert.equal(rows.find(r=>r.slot==='D4')!.live,null);
  assert.equal(data.summary.net!-data.summary.matched,68000);
  assert(data.summary.gross!>0);assert.equal(data.summary.partial,false);
  assert(data.summary.orders!>50);
  assert.equal(data.ranking.length,3,JSON.stringify({r:data.ranking,skipped:data.skipped}));
  assert.equal(data.trend.length,28);
  const older:Overview=await (await get('developer','?range=last')).json();
  assert.deepEqual(older.boards,data.boards);
  assert.notEqual(older.summary.net,data.summary.net);
  assert(!JSON.stringify(data).includes('sale-'));
  assert.deepEqual(await readStore('admin'),before);
  console.log('PASS 20 sales positions, A2 35 x 400 ml, 15 cups left, 70%, daily financial scope, switches, zero writes');
  const {readSalesAnalysis}=await import('../lib/youzan-sales-view');
  const {groupSalesIssues}=await import('../lib/youzan-review');
  const {readYouzanDay}=await import('../lib/youzan-sync');
  const {GET:reports}=await import('../app/api/reports/youzan/route');
  const {GET:analysis}=await import('../app/api/reports/youzan/analysis/route');
  // A finished service window before the first mount, with real-world mixed
  // cup sizes, a retired SKU, a split operator and no invented supply interval.
  const mixed=moveDay(today,-9);
  const paidAt=local(mixed,'21:00');
  const item=(title:string,skuName:string,quantity:number,paymentFen:number,skuId:string,oid=skuId)=>
    ({oid,title,skuName,skuId,itemId:'1000'+skuId,quantity,paymentFen,orderedAt:paidAt,timePrecision:'second'});
  const items=[
    item(beerNames[0],'标准杯 400ml',5,22500,'10'),
    item(beerNames[0],'会员折扣440',2,9300,'11'),
    item(beerNames[1],'330 mL',3,30600,'12'),
    item(beerNames[1],'会员折扣440',2,24599,'13'),
    item(beerNames[2],'收腰拉格杯270',3,16500,'14'),
    item(beerNames[3],'小收腰杯小250',2,8800,'15'),
    item(beerNames[3],'小收腰杯小250',2,8800,'15','16'),
    item('石头','',1,1,'17'),item('小郭-分项','',1,0,'18'),item('补单-不打','',1,0,'19'),item('餐具','',1,100,'20'),
    item('小郭-收桌','',1,0,'21'),item('小郭-500款','',1,0,'22'),
  ];
  const order={tid:'synthetic-pours',shopId:'45713492',paidAt,updatedAt:paidAt,status:'TRADE_SUCCESS',refundState:0,
    paymentFen:items.reduce((n,i)=>n+i.paymentFen,0),items};
  await db.collection('users').insertMany(['liushaotong','guoying'].map((username,i)=>({_id:('staff-test-'+i) as any,role:'staff',username})));
  await db.collection('youzan_report_orders').insertOne({_id:(mixed+'/'+order.tid) as any,order,day:mixed});
  const all=await db.collection('youzan_report_orders').find({day:mixed}).toArray();
  const paymentFen=all.reduce((n:number,r:{order:{paymentFen:number}})=>n+r.order.paymentFen,0);
  await db.collection('youzan_report_days').updateOne({_id:mixed as any},{$set:{paymentFen,orderCount:all.length}});
  await records.insertOne({_id:('order/'+order.tid) as any,kind:'order',order});
  const request=(user:string,path='')=>new Request('http://localhost/api/reports/youzan'+path+'?day='+mixed,{headers:{cookie:cookies[user]}});
  for(const user of ['admin','developer','staff']){
    const orderResponse=await reports(request(user));
    assert.equal(orderResponse.status,200,user);
    const body=await orderResponse.json();
    const operators=body.report.orders.find((o:{tid:string})=>o.tid===order.tid).operators;
    if(user==='staff')assert.equal(operators,undefined);
    else {
      assert.deepEqual(operators.map((o:{username:string})=>o.username),['liushaotong','guoying']);
      assert.deepEqual(operators[1].markers,['小郭-分项','小郭-收桌','小郭-500款']);
    }
    const ar=await analysis(request(user,'/analysis'));
    assert.equal(ar.status,200);
    const v=await ar.json();
    if(user==='staff')assert(!('profit' in v));
    else assert(v.profit);
  }
  assert(!JSON.stringify(await readYouzanDay(db,mixed)).includes('employeeId'));
  assert(!JSON.stringify(await readSalesAnalysis(mixed,false)).includes('"profit"'));
  for(const d of [mixed,day,today,moveDay(today,-7)]){
    const report=await readSalesAnalysis(d,true);
    const ov:Overview=await (await get('admin','?range=custom&start='+d+'&end='+d)).json();
    assert.deepEqual('profit' in report?report.profit:null,ov.summary,'date agreement '+d);
    assert.equal(report.reconciliation.netFen,ov.summary.net);
    assert.equal(report.analysis.totals.knownCups,ov.summary.cups);
    assert.equal(Math.round(report.analysis.totals.knownLitres*1000),ov.summary.ml);
  }
  const m=await readSalesAnalysis(mixed,true);
  assert.deepEqual(m.analysis.beers.map(b=>[b.cups,b.litres,b.hours]),[[7,2.88,null],[5,1.87,null],[4,null,null],[3,0.81,null]]);
  assert.equal(groupSalesIssues(m.analysis.issues).day.length,1);
  assert.equal(m.analysis.totals.knownLitres,5.56);
  assert.equal(m.analysis.totals.cups,19);
  assert.equal(m.reconciliation.netFen,paymentFen);
  assert(!JSON.stringify(await db.collection('youzan_report_orders').findOne({day:mixed,'order.tid':order.tid})).includes('operators'));
  console.log('PASS shared daily/overview amounts and pour volumes across four dates, alias access, operator zero mutation');
  if(process.env.OVERVIEW_UI==='1'){
    const {checkOverview}=await import('./overview-ui.test.mjs');
    await checkOverview(cookies,mixed);
  }
} finally {
  if(db.databaseName===name) await db.dropDatabase();
  await client.close();
}
