import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,type Keg,type Session} from '../lib/domain';
import {allocateKeg,projectKegs,saleProgress,type Source} from '../lib/overview-kegs';
import {buildOverview, InvalidRange, overviewRange} from '../lib/overview';
import {lineEvidenceFingerprint,lineEvidenceKey} from '../lib/youzan-line-evidence';
import {asTime} from '../lib/youzan-sales-projection';
import {fixedYouzanWindow} from '../lib/store-business-hours';

const d1='2026-12-14',d2='2026-12-15',d3='2026-12-16';
const at=(day:string,h='18:00')=>day+' '+h+':00';
const iso=(day:string,h='18:00')=>new Date(asTime(at(day,h))).toISOString();
const beerId='fixed-chat';
function fixture(closed=false):Source {
  const now=asTime(at(d3,'23:00')), state=initial('test',iso(d1));
  const keg:Keg={id:'K-000001',beerId,status:closed?'empty':'active',liters:20,slot:'A2',
    purchasePrice:'720',purchaseId:'item',arrived:d1,produced:'',expires:'',batch:'',remaining:'',firstAt:iso(d1)};
  const session:Session={id:'s',kegId:keg.id,tap:1,slot:'A2',start:iso(d1),
    end:closed?iso(d3,'22:00'):null,...(closed?{endKind:'finish'}:{}),paused:false};
  state.kegs=[keg];state.sessions=[session];
  const windows=[d1,d2,d3].map(day=>({day,...fixedYouzanWindow(day,now),dataStart:at(day,'02:00'),
    ordersAt:iso(day,'23:00'),refundsAt:iso(day,'23:00')}));
  const orders=[d1,d2,d3].map((day,i)=>{
    const paidAt=at(day,'20:00'),paymentFen=[60000,72000,48000][i];
    return {order:{tid:'sale-'+i,shopId:'45713492',paidAt,updatedAt:paidAt,status:'TRADE_SUCCESS',refundState:0,paymentFen,
      items:[{oid:'cup',title:state.beers.find(x=>x.id===beerId)!.name,quantity:[15,20,10][i],paymentFen,
        orderedAt:at(day,'19:30'),timePrecision:'second' as const}]}};
  });
  return {state,now,windows,orders,refunds:[],mappings:[],
    cupHistory:[{at:asTime(at(d1,'15:00')),purchaseId:'item',beerId,cupId:'C400'}],
    paymentEnds:new Map(windows.map(w=>[w.day,w.end]))};
}
const view=(s:Source,day=d1)=>buildOverview(s,overviewRange(new URLSearchParams({range:'custom',start:day,end:day}),s.now));
const slot=(s:Source,id='A2')=>view(s).boards.flatMap(b=>b.rows).find(r=>r.slot===id)!;

test('20 L、35 杯、400 ml，跨营业日进度保持 70%，剩余 15 整杯',()=>{
  const s=fixture();s.orders.pop();
  const data=view(s),live=slot(s).live!;
  assert.equal(data.boards.length,4);
  assert.deepEqual(data.boards.map(b=>b.rows.length),[5,5,5,5]);
  assert.equal(live.remaining,15);assert.equal(live.progress,70);
  assert.equal(live.cups,35);assert.equal(live.ml,14000);assert.equal(live.uncertain,false);
  assert.equal(slot(s,'B3').live,null);
  assert.deepEqual([data.summary.net,data.summary.cost,data.summary.gross,data.summary.margin],[60000,21600,38400,64]);
  assert.equal(data.summary.estimated,true);
  assert.equal(view(s,d2).summary.gross,43200);
  assert.equal(view(s,d3).summary.gross,0);
  assert.equal(view(s,d3).summary.margin,null);
  assert.deepEqual(slot(s).live,view(s,d2).boards[0].rows[1].live);
});
test('正常售罄后按天回摊整桶成本，2 L 酒损 ¥72 只扣一次',()=>{
  const s=fixture(true),b=projectKegs(s,d1).batches.get('K-000001')!;
  assert.deepEqual([...b.issues],[]);assert(b.calibrated);
  assert.equal(b.lossMl,2000);assert.equal(b.lossCost,7200);
  assert.deepEqual(b.byDay.map(r=>r.cost),[24000,32000,16000]);
  assert.deepEqual([d1,d2,d3].map(d=>view(s,d).summary.gross),[36000,40000,32000]);
  assert.equal(view(s).summary.estimated,false);
  assert.equal(view(s).summary.adjustment,2400);
  assert.equal(view(s).ranking[0].average,108000);
  assert.equal(slot(s).live,null);
});
test('切换杯型只影响生效后的销售，剩余按当前杯型向下取整',()=>{
  const s=fixture();
  s.cupHistory.push({...s.cupHistory[0],cupId:'C355',at:asTime(at(d2,'12:00'))});
  const live=slot(s).live!;
  assert.equal(live.ml,15*400+30*355);assert.equal(live.remaining,9);
  assert.equal(live.progress,83.2);
  assert.deepEqual(saleProgress(29300,29250,375),{remaining:0,progress:99.8,over:false});
});
test('临时下枪再换位，同一桶跨两个销售位累计，暂停保留记录',()=>{
  const s=fixture(),first=s.state.sessions[0];
  first.end=iso(d1,'22:00');first.endKind='temporary';
  s.state.sessions.push({...first,id:'s2',slot:'C3',start:iso(d2),end:null,endKind:undefined,paused:true});
  s.state.events.push({id:'e',actor:'test',type:'pause',day:d3,kegId:first.kegId,slot:'C3',summary:'',reason:'',
    recordedAt:iso(d3,'21:00'),occurredAt:iso(d3,'21:00')});
  assert.equal(slot(s).live,null);
  const row=slot(s,'C3');assert.equal(row.status,'暂停');
  assert.equal(row.live!.cups,45);assert.equal(row.live!.remaining,5);
});
test('同款换桶、不同进价，按点酒时刻归属，不能随结账时间跨桶',()=>{
  const s=fixture(),first=s.state.sessions[0],keg=s.state.kegs[0];
  first.end=iso(d2,'19:40');first.endKind='finish';keg.status='empty';
  s.state.kegs.push({...keg,id:'k2',status:'active',purchasePrice:'900',firstAt:iso(d2,'19:41')});
  s.state.sessions.push({...first,id:'s2',kegId:'k2',start:iso(d2,'19:41'),end:null,endKind:undefined});
  assert.equal(slot(s).live!.cups,10);assert.equal(slot(s).live!.remaining,40);
  assert.equal(view(s,d3).summary.cost,18000);
  s.orders[1].order.items[0].orderedAt=null;
  assert.equal(view(s,d2).summary.gross,null);assert(slot(s).live!.uncertain);
});
test('缺杯型、进价、超标、未同步均不会虚构零成本或负余量',()=>{
  const a=fixture();a.cupHistory=[];assert.equal(slot(a).live!.remaining,null);
  assert.equal(view(a).summary.gross,null);
  const b=fixture();b.state.kegs[0].purchasePrice='';assert.equal(view(b).summary.gross,null);
  assert.equal(slot(b).live!.remaining,5);
  const c=fixture();c.orders[2].order.items[0].quantity=16;
  assert.equal(slot(c).live!.over,true);assert.equal(slot(c).live!.remaining,0);
  assert.equal(view(c).summary.gross,null);
  const d=fixture();d.paymentEnds.clear();d.windows=[];d.orders=[];
  assert.equal(view(d).summary.net,null);assert.equal(slot(d).live!.remaining,null);
  const e=fixture(true);e.windows.splice(1,1);
  assert.equal(view(e).summary.gross,null);assert(!view(e).ranking.length);
});
test('瓶罐只计全店，重复版本仅取最新，零元已出杯计成本',()=>{
  const s=fixture(),o=s.orders[0].order;
  o.items.push({oid:'can',title:'罐装 IPA',quantity:4,paymentFen:10000});o.paymentFen+=10000;
  s.orders.push(structuredClone(s.orders[0]));
  const a=view(s).summary;
  assert.equal(a.net,70000);assert.equal(a.matched,60000);assert.equal(a.margin,64);assert.equal(a.orders,1);
  s.orders.at(-1)!.order.items[0].paymentFen=0;
  s.orders.at(-1)!.order.paymentFen=10000;
  const b=view(s).summary;
  assert.equal(b.gross,-21600);assert.equal(b.margin,null);
});
test('分摊到分，计入尾差，累计不超采购成本',()=>{
  assert.deepEqual(allocateKeg(100,3,[1,1,1]),[33,34,33]);
  assert.deepEqual(allocateKeg(123,10,[3,5,7,1]),[37,61,25,0]);
  assert.throws(()=>allocateKeg(10,0,[]));
  for(const price of [0,1,71999,72567,9999999999]) {
    const values=[355,330,400,375,330,440];
    assert.equal(allocateKeg(price,2230,values).reduce((x,y)=>x+y),price);
  }
});
test('日期按北京时间归属，排除未来日期、非法参数和超长跨度',()=>{
  const s=fixture();s.orders[0].order.paidAt=at(d2,'00:30');
  assert.equal(view(s).summary.orders,1);
  for(const q of ['range=custom&start=2026-02-31&end=2026-03-03','range=custom&start=2026-01-01&end=2026-12-15','range=last&range=week','userId=a','range=custom&start=2026-12-30&end=2026-12-30'])
    assert.throws(()=>overviewRange(new URLSearchParams(q),s.now),InvalidRange);
});

test('全额退款未出杯不扣成本，已出杯保留成本，缺凭据先待核对',()=>{
  for(const poured of [0,15,null]) {
    const s=fixture(), sale=s.orders[0],o=sale.order;
    o.refundState=2;
    s.refunds=[{tid:o.tid,refundId:'r',status:'SUCCESS',updatedAt:o.updatedAt,orderRefundFen:60000,
      complete:true,lines:[{oid:'cup',quantity:15,refundFen:60000,pourEffect:'unknown'}]}];
    sale.refundCoverage={refundIds:['r'],orderUpdatedAt:o.updatedAt,complete:true};
    if(poured!==null) {
      const f=lineEvidenceFingerprint(o,o.items[0],s.refunds,sale.refundCoverage);
      s.evidence=[{_id:'evidence/'+lineEvidenceKey(o.tid,'cup'),kind:'lineEvidence',orderId:o.tid,oid:'cup',time:null,
        version:1,pour:{fingerprint:f.pour,poured,basis:'test',recordedBy:'admin',recordedAt:iso(d1)}}];
    }
    const k=view(s).summary;
    assert.equal(k.net,0);
    assert.equal(k.cost,poured===null?null:poured*1440);
    assert.equal(k.gross,poured===null?null:poured?-(poured*1440):0);
    assert.equal(k.margin,null);
  }
});
test('只按相同口径的净额计算全店生啤毛利率，不平均两桶百分比',()=>{
  const s=fixture(),k=s.state.kegs[0],beer=s.state.beers.find(b=>b.id!==beerId)!;
  s.state.kegs.push({...k,id:'k2',beerId:beer.id,purchasePrice:'1000',slot:'B1'});
  s.state.sessions.push({...s.state.sessions[0],id:'b',kegId:'k2',slot:'B1',tap:2});
  s.orders[0].order.items.push({quantity:5,title:beer.name,oid:'more',orderedAt:at(d1,'19:00'),timePrecision:'second',paymentFen:20000});
  s.orders[0].order.paymentFen+=20000;
  s.cupHistory.push({...s.cupHistory[0],beerId:beer.id});
  const d=view(s).summary;
  assert.deepEqual([d.gross,d.margin,d.matched,d.coverage],[48400,60.5,80000,100]);
  delete s.state.kegs[1].purchasePrice;
  const partial=view(s).summary;
  assert.equal(partial.gross,38400);assert.equal(partial.margin,64);assert.equal(partial.coverage,75);
  assert(partial.partial);
});

test('会员只影响价档，440 mL 混售与准备杯型分开，营业日报和概况逐分一致',async()=>{
  const {prepareYouzanSales,projectYouzanSales}=await import('../lib/youzan-sales-projection');
  const a=fixture();
  a.orders.splice(1);
  const order=a.orders[0].order;
  const item=order.items[0];
  order.items=[
    {...item,quantity:5,paymentFen:20000},
    {...item,quantity:5,paymentFen:19981,oid:'member',skuName:'会员折扣440'},
    {...item,quantity:1,paymentFen:5000,oid:'expired',skuName:'会员折扣440'},
    {...item,quantity:1,paymentFen:1,oid:'operator',title:'小郭-分项',skuName:''},
    {...item,quantity:1,paymentFen:2000,oid:'food',title:'红薯条',skuName:'件'},
  ];
  order.paymentFen=46982;
  const input={...a,...fixedYouzanWindow(d1,a.now),day:d1,inventory:a.state,canViewCosts:true,changeAt:null};
  const prepared=prepareYouzanSales(input);
  const {analysis,reconciliation}=projectYouzanSales(input,prepared);
  assert.deepEqual([analysis.beers.length,analysis.beers[0].netFen,analysis.totals.litres,analysis.totals.cups],[1,44981,4.64,11]);
  assert.equal(reconciliation.netFen,46982);
  assert.deepEqual(analysis.beers[0].cupSizes?.map(c=>[c.ml,c.cups]),[[400,5],[440,6]]);
  const {summary}=view(a);
  assert.deepEqual([summary.net,summary.cups,summary.ml,summary.draft,summary.matched,summary.cost,summary.gross],[46982,11,4640,44981,44981,16704,28277]);
  const live=slot(a).live!;
  assert.deepEqual([live.cupMl,live.cups,live.ml,live.remaining,live.progress],[400,11,4640,38,23.2]);
  const {summarize}=await import('../lib/overview-kegs');
  assert.deepEqual(summarize([projectKegs(a,d1,prepared).days.get(d1)!]),summary);
});

test('混售收腰拉格杯和旧规格时只累计可确定的升数，已出杯数量独立保留',async()=>{
  const {projectYouzanSales}=await import('../lib/youzan-sales-projection');
  const a=fixture();
  a.orders.splice(1);
  const o=a.orders[0].order,i=o.items[0];
  o.items=[{...i,quantity:3,skuName:'收腰拉格杯270',paymentFen:2500},
    {...i,quantity:4,skuName:'小收腰杯小250',oid:'old',itemId:'77',skuId:'99',paymentFen:3000}];
  o.paymentFen=5500;
  const {analysis:r}=projectYouzanSales({...a,...fixedYouzanWindow(d1,a.now),day:d1,inventory:a.state,canViewCosts:false,changeAt:null});
  assert.deepEqual([r.totals.cups,r.totals.litres,r.totals.knownLitres,r.totals.netFen],[7,null,0.81,5500]);
  assert.deepEqual(r.issues.map(i=>[i.area,i.skuName]),[['product','小收腰杯小250']]);
  const s=view(a).summary;
  assert.deepEqual([s.cups,s.cupsPartial,s.ml,s.volumePartial,s.gross],[7,false,810,true,null]);
  assert.equal(slot(a).live!.uncertain,true);
});

test('只缺退款金额时不清空已确认的出杯，整桶未匹配记录时不虚报酒损',()=>{
  const a=fixture(true);
  a.orders[0].order.refundState=1;
  const s=view(a).summary;
  assert.deepEqual([s.net,s.gross,s.cups,s.ml],[null,null,15,6000]);
  a.orders=[];
  assert.equal(projectKegs(a,d1).batches.get('K-000001')?.lossMl,null);
});

test('同步延迟超过正常轮询周期后仍保留已计出酒量，不将几天前的余量当作实时值',()=>{
  const a=fixture();
  const earlier=a.windows.at(-1)!;
  earlier.end=at(d3,'22:55');
  assert.equal(slot(a).live!.uncertain,false);
  earlier.end=at(d3,'21:00');
  const live=slot(a).live!;
  assert(live.uncertain);
  assert(live.issues.includes('明细未覆盖全桶'));
  const s=view(a,d3).summary;
  assert.deepEqual([s.cups,s.ml,s.volumePartial],[10,4000,true]);
});
