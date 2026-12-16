import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {MongoClient,Db} from 'mongodb';

assert(['127.0.0.1','localhost'].includes(new URL(process.env.MONGODB_URI??'').hostname));
process.env.MONGODB_DB='taproom_youzan_test_'+randomUUID().replaceAll('-','');
const home=await mkdtemp(join(tmpdir(),'youzan-regression-'));
process.env.YOUZAN_CREDENTIAL_FILE=join(home,'config');
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {actor,createSession,sessionCookie}=await import('../lib/auth');
const {GET,POST}=await import('../app/api/reports/youzan/route');
const {backupCollections}=await import('../scripts/backup-store.mjs');
const db=await getDb(),client:MongoClient=await getClient();
const original=globalThis.fetch;
const day='2026-11-12',origin='http://localhost:3000';
const req=(method:string,cookie='',site=origin)=>new Request(origin+'/api/reports/youzan?day='+day,{method,headers:{Cookie:cookie,Origin:site,Host:'localhost:3000'}});
const {syncYouzanSalesDay,syncYouzanChanges,hasFinalSalesWindow}=await import('../lib/youzan-sales-sync');
const {salesSourceWindow}=await import('../lib/youzan-sales-window');
let bad=false,refundOutage=false,offOutage=false,version='2026-11-12 20:30:00',orderAmount='17.15',refundState=0,orderQuantity=1;
const saleTime=day+' 20:30:00';
const ref={refund_id:'fixture-refund',tid:'synthetic-order',status:'SUCCESS',modified:'2026-11-13 01:00:00'};
const range={start:day+' 00:00:00',end:day+' 23:59:59'};
globalThis.fetch=async (input,init)=>{
  const url=new URL(String(input));
  assert.equal(url.origin,'https://open.youzanyun.com');
  if(url.pathname==='/auth/token') return Response.json({code:200,success:true,data:{authority_id:'45713492',access_token:'synthetic',expires:Date.now()+86400_000}});
  const params=JSON.parse(String(init?.body));
  const ok=(data:unknown)=>Response.json({code:200,success:true,data});
  const asTime=(value:number)=>new Date(value*1000+8*3600_000).toISOString().slice(0,19).replace('T',' ');
  if (url.pathname.includes('refund.')) {
    if(refundOutage || bad) return Response.json({code:500,success:false});
    if(url.pathname.includes('.get/')) return ok({...ref,refund_fee:'2.15',refund_postage:'0.00',
      refund_fund_list:[{status:2}],refund_order_item:[{oid:'1',item_num:1,refund_fee:215}]});
    const include=refundState!==0 && (params.tid===ref.tid ||
      (ref.modified>=asTime(params.update_time_start) && ref.modified<=asTime(params.update_time_end)));
    return ok({refunds:include?[ref]:[],total:include?1:0});
  }
  if(!bad && params.start_pay===day+' 02:00:00') {
    if(offOutage) return Response.json({code:500,success:false});
    const t=day+' 12:00:00';
    return ok({total_results:1,full_order_info_list:[{full_order_info:{
      order_info:{tid:'synthetic-daytime',status:'TRADE_SUCCESS',pay_time:t,created:t,update_time:t,refund_state:0},
      pay_info:{payment:'4.00'},orders:[{oid:'2',title:'白天对账',num:1,payment:'4.00'}]}}]});
  }
  if(!bad && ((params.start_pay && (saleTime<params.start_pay || saleTime>params.end_pay)) ||
    (params.start_update && (version<params.start_update || version>params.end_update)) ||
    (params.start_created && (saleTime<params.start_created || saleTime>params.end_created))))
    return ok({total_results:0,full_order_info_list:[]});
  return Response.json(bad?{code:500,success:false}:{code:200,success:true,data:{total_results:1,full_order_info_list:[{full_order_info:{
    order_info:{tid:'synthetic-order',status:'TRADE_SUCCESS',pay_time:saleTime,created:saleTime,update_time:version,refund_state:refundState},pay_info:{payment:orderAmount},
    orders:[{oid:'1',title:'合成商品',num:orderQuantity,payment:orderAmount}],buyer_info:{buyer_phone:'private-fixture'}}}]}});
};
try {
  assert(backupCollections.includes('youzan_report_days')&&backupCollections.includes('youzan_report_orders'));
  await db.collection('store_meta').insertOne({_id:'main',owner:'admin',businessDay:day});
  await db.collection('users').insertMany([{_id:'admin',username:'owner',role:'admin',passwordHash:'synthetic'},
    {_id:'staff',username:'clerk',passwordHash:'synthetic',role:'staff',deny:['report.update'],allow:['report.view']}]);
  const cookie=(await createSession('admin')),admin=sessionCookie(cookie).split(';')[0],clerk=sessionCookie(await createSession('staff')).split(';')[0];
  assert(await actor(req('GET',admin)));
  assert.equal((await GET(req('GET'))).status,401);
  assert.equal((await POST(req('POST',clerk))).status,403);
  assert.equal((await POST(req('POST',admin,'https://example.invalid'))).status,403);
  assert.equal((await (await GET(req('GET',admin))).json()).configured,false);
  assert.equal((await POST(req('POST',admin))).status,409);
  await writeFile(process.env.YOUZAN_CREDENTIAL_FILE!,JSON.stringify({grant_id:'45713492',client_id:'fixture',client_secret:'synthetic'}),{mode:0o600});
  for(let i=0;i<2;i++){
    const r=await POST(req('POST',admin)),b=await r.json();
    assert.equal(r.status,200,JSON.stringify(b));
    assert.equal(b.report.paymentFen,1715); assert.equal(b.report.orderCount,1); assert(!JSON.stringify(b).includes('private-fixture'));
  }
  const {readYouzanOffHours}=await import('../lib/youzan-sync');
  const outside1=await readYouzanOffHours(db,day);
  assert.equal(outside1?.report?.paymentFen,400);
  assert.equal(outside1?.report?.orders[0].tid,'synthetic-daytime');
  offOutage=true;
  const mixed=await (await POST(req('POST',admin))).json();
  assert.equal(mixed.salesSync.offhours,'failed');
  assert.equal(mixed.report.paymentFen,1715);
  assert.equal((await readYouzanOffHours(db,day))?.report?.syncedAt,outside1?.report?.syncedAt);
  offOutage=false;
  bad=true;
  assert.equal((await POST(req('POST',admin))).status,502);
  const prior=await (await GET(req('GET',clerk))).json();
  assert.equal(prior.report.paymentFen,1715);
  assert.equal(await db.collection('youzan_report_orders').countDocuments({day}),1);
  assert.equal(await db.collection('youzan_sync_locks').countDocuments(),0);
  bad=false;
  const facts=(db as Db).collection<{_id:string;order?:{paymentFen:number};refund?:{complete:boolean};
    refundCoverage?:{complete:boolean;refundIds:string[]};lineSeen?:{oid:string;quantity:number;latestAt:string}[];through?:string;ordersAt?:string;refundsAt?:string}>('youzan_sales_records');
  // Start the separate replay fixture with its own synthetic clock.
  await facts.deleteMany({});
  const first=new Date('2026-11-13T00:01:00+08:00');
  assert.deepEqual(await syncYouzanSalesDay(db,day,range,first),{orders:'ok',refunds:'ok'});
  assert(await hasFinalSalesWindow(db,day,range));
  assert.equal((await facts.findOne({_id:'order/synthetic-order'}))?.order?.paymentFen,1715);
  // Later modification to a previous day's order plus successful refund; only the refund source is unavailable.
  version='2026-11-13 01:00:01';orderAmount='21.20';refundState=2;refundOutage=true;
  const later=new Date('2026-11-13T01:30:00+08:00');
  assert.deepEqual(await syncYouzanChanges(db,range.start,later),{orders:'ok',refunds:'failed'});
  assert.equal((await facts.findOne({_id:'order/synthetic-order'}))?.order?.paymentFen,2120);
  assert((await facts.findOne({_id:'changes/orders'}))?.through);
  assert(!(await facts.findOne({_id:'changes/refunds'}))?.through);
  refundOutage=false;
  assert.deepEqual(await syncYouzanChanges(db,range.start,new Date(later.getTime()+300_000)),{orders:'ok',refunds:'ok'});
  assert((await facts.findOne({_id:'refund/fixture-refund'}))?.refund?.complete);
  const proved=await facts.findOne({_id:'order/synthetic-order'});
  assert.deepEqual(proved?.refundCoverage?.refundIds,['fixture-refund']);
  assert.equal(proved?.refundCoverage?.complete,true);
  assert.deepEqual(proved?.lineSeen,[{oid:'1',quantity:1,latestAt:saleTime}]);
  assert.equal(await facts.countDocuments({_id:'refund/fixture-refund'}),1);
  // A stale creation-day read cannot replace a newer correction or reopen duplicate line refunds.
  version=saleTime;orderAmount='12.11';refundState=0;
  assert.deepEqual(await syncYouzanSalesDay(db,day,range,new Date(later.getTime()+600_000)),{orders:'ok',refunds:'ok'});
  assert.equal((await facts.findOne({_id:'order/synthetic-order'}))?.order?.paymentFen,2120);
  assert.equal((await facts.findOne({_id:'order/synthetic-order'}))?.refundCoverage?.complete,true);
  version='2026-11-13 02:00:00';orderAmount='22.11';orderQuantity=2;
  assert.deepEqual(await syncYouzanSalesDay(db,day,range,new Date('2026-11-13T02:15:00+08:00')),{orders:'ok',refunds:'ok'});
  assert.deepEqual((await facts.findOne({_id:'order/synthetic-order'}))?.lineSeen,[{oid:'1',quantity:2,latestAt:version}]);
  refundOutage=true;
  const shifted={...range,start:day+' 01:00:00'};
  assert.deepEqual(await syncYouzanSalesDay(db,day,shifted,new Date()),{orders:'ok',refunds:'failed'});
  assert(!(await hasFinalSalesWindow(db,day,shifted)));
  const separate=await facts.findOne({_id:'window/'+day});
  assert(separate);
  assert(!separate.refundsAt);
  assert.equal(salesSourceWindow(separate as unknown as Parameters<typeof salesSourceWindow>[0],'refunds')?.start,range.start,
    '更新订单时间窗时保留上次退款窗口');
  assert.equal(salesSourceWindow(separate as unknown as Parameters<typeof salesSourceWindow>[0],'orders')?.start,shifted.start);
  assert.equal(await db.collection('youzan_report_orders').countDocuments({day}),1);
  console.log('有赞凭据缺失、权限、同源保护、幂等存储、脱敏及失败保留历史回归通过');
} finally {
  globalThis.fetch=original;
  await db.dropDatabase();
  await client.close();
  await rm(home,{recursive:true,force:true});
}
