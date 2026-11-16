import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {MongoClient} from 'mongodb';
assert(['127.0.0.1','localhost'].includes(new URL(process.env.MONGODB_URI??'').hostname));
process.env.MONGODB_DB='taproom_youzan_mapping_test_'+randomUUID().replaceAll('-','');
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {createSession,sessionCookie}=await import('../lib/auth');
const {GET,POST}=await import('../app/api/reports/youzan/mappings/route');
const {salesMappingKey,mappingOnDay}=await import('../lib/youzan-sales-mappings');
const db=await getDb(),client:MongoClient=await getClient();
const origin='http://localhost:3000', day='2026-11-10', tomorrow='2026-11-11', third='2026-11-12';
const route=(d:string)=>origin+'/api/reports/youzan/mappings?day='+d;
const request=(d:string,cookie:string)=>new Request(route(d),{headers:{Cookie:cookie,Host:'localhost:3000'}});
const write=(d:string,body:unknown,who:string,source=origin)=>POST(new Request(route(d),{method:'POST',
  headers:{Cookie:who,Host:'localhost:3000',Origin:source,'Content-Type':'application/json'},body:JSON.stringify(body)}));
function order(d:string,tid:string,shopId='45713492'){
  return {tid,shopId,refundState:0,paidAt:d+' 21:00:00',createdAt:d+' 18:00:00',updatedAt:d+' 21:00:00',
    items:[{oid:'12',title:'同名产品',itemId:'101',skuId:'301',skuName:'标准杯',quantity:2},{oid:'13',title:'同名产品',itemId:'101',skuId:'302',skuName:'罐',quantity:1},
       {oid:'14',title:'同名产品',itemId:'101',skuId:null,skuName:'无稳定规格',quantity:1}]};
}
try{
  await db.collection('store_meta').insertOne({_id:'main',owner:'admin',businessDay:third});
  await db.collection('users').insertMany([{_id:'admin',username:'owner',role:'admin',passwordHash:'synthetic'},
    {_id:'clerk',username:'staff',role:'staff',passwordHash:'synthetic',allow:['report.view'],deny:['report.update']}]);
  await db.collection('beers').insertOne({_id:'beer-stable',name:'桶装主档',costFen:60000});
  const rows=db.collection('youzan_sales_records'), snapshots=db.collection('youzan_report_orders');
  for (const d of [day,tomorrow,third]){
    const o=order(d,'o'+d);
    await rows.insertOne({_id:'order/'+o.tid,kind:'order',order:o});
    await snapshots.insertOne({_id:d+'/'+o.tid,day:d,order:o});
  }
  const foreign=order(day,'other','666'); foreign.items[0].itemId='12345';
  await rows.insertOne({_id:'order/foreign',kind:'order',order:foreign});
  const owner=sessionCookie(await createSession('admin')).split(';')[0], clerk=sessionCookie(await createSession('clerk')).split(';')[0];
  assert.equal((await GET(request(day,''))).status,401); assert.equal((await GET(request(day,clerk))).status,403);
  const listing=await (await GET(request(day,owner))).json();
  assert.equal(listing.products.length,2); assert.deepEqual(listing.beers,[{id:'beer-stable',name:'桶装主档'}]);
  const key=salesMappingKey('101','301')!, second=salesMappingKey('101','302')!;
  assert.notEqual(key,second); assert.equal(listing.products.find((p:{key:string})=>p.key===key).quantity,2);
  const first={day,key,kind:'beer',beerId:'beer-stable',cupMl:330,version:0};
  assert.equal((await write(day,first,clerk)).status,403);
  assert.equal((await write(day,first,owner,'https://another.invalid')).status,403);
  assert.equal((await write(day,{...first,key:salesMappingKey('12345','301')},owner)).status,409);
  assert.equal((await write(day,{...first,beerId:'not-real'},owner)).status,400);
  assert.equal((await write(day,{...first,kind:'nonBeer'},owner)).status,400);
  for(const cupMl of [0,-270,270.5,5001,'270']) {
    assert.equal((await write(day,{...first,cupMl},owner)).status,400);
  }
  const concurrent=await Promise.all([write(day,first,owner),write(day,first,owner)]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  const next={...first,day:third,cupMl:400,version:1};
  assert.equal((await write(third,next,owner)).status,200);
  assert.equal((await write(tomorrow,{...first,day:tomorrow,cupMl:270,version:2},owner)).status,200);
  const read=await rows.findOne({_id:'mapping/'+key});
  assert.equal(mappingOnDay(read,'2026-11-09'),null);
  assert.equal(mappingOnDay(read,day)?.cupMl,330);assert.equal(mappingOnDay(read,tomorrow)?.cupMl,270);assert.equal(mappingOnDay(read,third)?.cupMl,400);
  const can={day,key:second,kind:'packaged',beerId:'beer-stable',version:0};
  assert.equal((await write(day,can,owner)).status,200);
  assert.equal((await write(tomorrow,{...can,day:tomorrow,version:1,kind:'nonBeer',beerId:null},owner)).status,200);
  const final=await (await GET(request(day,owner))).json();
  assert.equal(final.products.find((p:{key:string})=>p.key===second).mapping.kind,'packaged');
  assert.equal(await db.collection('kegs').countDocuments(),0);
  assert.equal(await db.collection('permission_audit').countDocuments({action:'youzan.sales.mapping'}),5);
  const evidence=await import('../app/api/reports/youzan/evidence/route');
  const evidenceUrl=origin+'/api/reports/youzan/evidence?day='+day;
  const getEvidence=async(who:string)=>evidence.GET(new Request(evidenceUrl,{headers:{Cookie:who,Host:'localhost:3000'}}));
  const putEvidence=(body:unknown,who=owner,source=origin)=>evidence.POST(new Request(evidenceUrl,{method:'POST',headers:{Cookie:who,
    Host:'localhost:3000',Origin:source,'Content-Type':'application/json'},body:JSON.stringify(body)}));
  const readLine=async()=>{
    const data=await (await getEvidence(owner)).json();
    return data.lines.find((l:{orderId:string;lineId:string})=>l.orderId==='o'+day&&l.lineId==='12');
  };
  assert.equal((await getEvidence('')).status,401); assert.equal((await getEvidence(clerk)).status,403);
  assert.equal(await readLine(),undefined,'缺少逐杯时间不单独生成核对任务');
  await rows.updateOne({_id:'order/o'+day},{$set:{'order.refundState':2}});
  const refund={refundId:'r-1',tid:'o'+day,status:'SUCCESS',updatedAt:day+' 21:01:00',complete:true,
    lines:[{oid:'12',refundFen:200,quantity:1,pourEffect:'unknown'}]};
  await rows.insertOne({_id:'refund/r-1',kind:'refund',refund});
  const pending=await readLine();
  assert(pending.needsTime && pending.needsPoured);
  const fact={day,key:pending.key,orderedAt:day+' 20:15:00',precision:'minute',poured:2,
    version:pending.version,fingerprint:pending.fingerprint,basis:'已核对原始出杯小票',singleEvent:true};
  assert.equal((await putEvidence(fact,clerk)).status,403);
  assert.equal((await putEvidence(fact,owner,'https://another.invalid')).status,403);
  assert.equal((await putEvidence({...fact,singleEvent:false})).status,400);
  assert.equal((await putEvidence({...fact,poured:3})).status,400);
  assert.equal((await putEvidence({...fact,orderedAt:day+' 13:00:00'})).status,400);
  assert.equal((await putEvidence(fact)).status,200);
  assert.equal((await putEvidence(fact)).status,409);
  assert.equal((await readLine()).existing.poured,2);
  await rows.updateOne({_id:'refund/r-1'},{$set:{'refund.lines.0.refundFen':300}});
  const stale=await readLine();
  assert(stale.stale); assert.equal(stale.existing.orderedAt,fact.orderedAt);assert.equal(stale.existing.poured,null);
  assert.equal((await putEvidence({...fact,version:stale.version})).status,409);
  const corrected={day,key:pending.key,version:stale.version,fingerprint:stale.fingerprint,poured:1,basis:'核对最新退款和出杯凭据'};
  assert.equal((await putEvidence(corrected)).status,200);
  const current=await readLine();assert.equal(current.existing.poured,1);assert.equal(current.existing.orderedAt,fact.orderedAt);
  assert.equal((await putEvidence({day,key:pending.key,version:current.version,fingerprint:current.fingerprint,clear:true,basis:'现场撤回待重新核对'})).status,200);
  assert.equal((await readLine()).existing,null);
  assert.equal(await db.collection('permission_audit').countDocuments({action:'youzan.sales.lineEvidence'}),3);
  // A later explicit correction applies from its business day. Reading older
  // matched rows still resolves them without adding a persistent period.
  const automaticSku='401';
  const automaticKey=salesMappingKey('101',automaticSku)!;
  for(const selected of [day,tomorrow]){
    const sale=order(selected,'autocup-'+selected);
    sale.items=[{...sale.items[0],skuId:automaticSku,title:'桶装主档',skuName:'特酷杯（375）'}];
    await rows.insertOne({_id:'order/'+sale.tid,kind:'order',order:sale});
  }
  async function matchingProduct(selected:string){
    const response=await GET(request(selected,owner));
    assert.equal(response.status,200);
    const body=await response.json();
    const product=body.products.find((p:{key:string})=>p.key===automaticKey);
    assert(product);
    return product;
  }
  const auto={kind:'beer',beerId:'beer-stable',cupMl:375};
  const inferred=await matchingProduct(day);
  assert.equal(inferred.mapping,null);
  assert.deepEqual(inferred.automatic,auto);
  assert.equal(inferred.version,0);
  assert.equal(await rows.countDocuments({_id:'mapping/'+automaticKey}),0);
  const correction={day:tomorrow,key:automaticKey,kind:'packaged',beerId:'beer-stable',cupMl:null,version:0};
  assert.equal((await write(tomorrow,correction,owner)).status,200);
  const explicit=await matchingProduct(tomorrow);
  assert.equal(explicit.mapping.kind,'packaged');
  assert.equal(explicit.automatic,null);
  assert.deepEqual((await matchingProduct(day)).automatic,auto);
  const stored=await rows.findOne({_id:'mapping/'+automaticKey});
  assert.deepEqual(stored?.periods,[{fromDay:tomorrow,kind:'packaged',beerId:'beer-stable',cupMl:null}]);
  const conflict=order(day,'changed-label');
  conflict.items=[{...conflict.items[0],skuId:automaticSku,title:'桶装主档',skuName:'瓶装'}];
  await rows.insertOne({_id:'order/'+conflict.tid,kind:'order',order:conflict});
  assert.equal((await matchingProduct(day)).automatic,null,'同日规格文字冲突时保留待对应');
  console.log('订单实际点酒及出杯依据、独立失效、权限版本冲突与撤回回归通过');
  console.log('商品与规格去重、门店和读写权限、同源、版本竞争、历史杯型、非杯装与非酒映射回归通过');
}finally{await db.dropDatabase();await client.close();}
