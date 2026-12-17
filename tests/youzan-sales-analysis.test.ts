import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeYouzanSales, type SalesAnalysisInput, type SalesKeg, type SalesLine, type SupplyInterval} from '../lib/youzan-sales-analysis';

const day = '2026-11-10';
const H = 3600000;
const line = (beerId: string, lineId: string, atMs: number, qty: number, ml: number, changes: Partial<SalesLine> = {}): SalesLine => ({
  orderId:'table-7', lineId, revisionMs:1, day, beerId, beerName:beerId, quantity:qty,
  cupMl:ml, cupName: ml+'mL', atMs, precisionMs:1000, netFen: 1000*qty, ...changes,
});
const keg = (kegId: string, beerId: string, soldOutAtMs: number | null, changes: Partial<SalesKeg> = {}): SalesKeg => ({
  kegId, beerId, beerName:beerId, soldOutAtMs, capacityL:20, costFen:60000, historyComplete:true,...changes,
});
const span = (beerId:string,kegId:string,startMs:number,endMs:number):SupplyInterval => ({beerId,kegId,startMs,endMs,complete:true});
function input(lines:SalesLine[],intervals:SupplyInterval[],kegs:SalesKeg[],extra:Partial<SalesAnalysisInput>={}):SalesAnalysisInput {
  return {day,startMs:0,endMs:24*H,coverage:{daily:true,kegs:kegs.map(k=>k.kegId)},lines,intervals,kegs,...extra};
}

test('两款酒逐杯换算，按日内正常供应时长比较销量和速度', () => {
  const r=analyzeYouzanSales(input([line('A','a',H,30,400),line('B','b',2*H,20,375)],
    [span('A','1',0,10*H),span('B','2',0,4*H)], [keg('1','A',null),keg('2','B',null)]));
  assert.deepEqual([r.totals.cups,r.totals.litres,r.totals.netFen],[50,19.5,50000]);
  assert.deepEqual(r.beers.map(b=>[b.beerName,b.hours,b.cupsPerHour,b.litresPerHour]),[['A',10,3,1.2],['B',4,5,1.875]]);
  assert.equal(r.settlements.length,0);
});
test('单内加酒跨两桶、分秒边界、旧版本晚到和重复快照', () => {
  const times=[span('A','1',0,20.25*H),span('A','2',20.25*H,22*H)];
  const kegs=[keg('1','A',20.25*H),keg('2','A',22*H)];
  const fresh=line('A','a',20*H,2,330,{revisionMs:2});
  const r=analyzeYouzanSales(input([fresh,line('A','a',20*H,10,330),fresh,line('A','b',20.25*H,1,355)],times,kegs));
  assert.equal(r.totals.cups,3);
  assert.equal(r.totals.litres,1.015);
  assert.deepEqual(r.settlements.map(k=>[k.kegId,k.cups]),[['2',1],['1',2]]);
});
test('跨日临时下枪后接回，暂停时间不计；同一实物桶一次结算', () => {
  const times=[span('A','7',18*H,20*H),span('A','7',21*H,22*H),span('A','7',42*H,44*H)];
  const all=[line('A','a',19*H,2,375),line('A','b',43*H,1,375,{day:'2026-11-11'})], kegs=[keg('7','A',44*H)];
  const d1=analyzeYouzanSales(input(all,times,kegs)), d2=analyzeYouzanSales(input(all,times,kegs,{day:'2026-11-11',startMs:24*H,endMs:48*H}));
  assert.equal(d1.beers[0].hours,3); assert.equal(d1.settlements.length,0);
  assert.equal(d2.beers[0].hours,2); assert.equal(d2.settlements[0].cups,3);
});
test('已售罄桶的损耗和毛利，退款回溯、去重，确认已出杯时杯数保持', () => {
  const original=line('A','a',3*H,48,375,{netFen:150000}), times=[span('A','7',0,10*H)], kegs=[keg('7','A',10*H)];
  let row=analyzeYouzanSales(input([original],times,kegs)).settlements[0];
  assert.deepEqual([row.litres,row.lossL,row.lossPercent,row.netFen,row.grossFen,row.marginPercent],[18,2,10,150000,90000,60]);
  const refunds=[{id:'refund-1',revisionMs:1,fen:10000},{id:'refund-1',revisionMs:1,fen:10000}];
  row=analyzeYouzanSales(input([original,{...original,netFen:null,grossFen:150000,refunds,revisionMs:2}],times,kegs)).settlements[0];
  assert.deepEqual([row.cups,row.netFen,row.grossFen],[48,140000,80000]);
  assert.equal(row.marginPercent,100*80000/140000);
  assert.deepEqual(row.cupSizes,[{name:'375mL',ml:375,cups:48}]);
  row=analyzeYouzanSales(input([{...original,netFen:140000,grossFen:150000,refunds}],times,kegs)).settlements[0];
  assert.equal(row.netFen,140000);
});
test('同一分钟换桶与缺乏点酒时间只计可核实日报，桶结算提示待核对', () => {
  const times=[span('A','1',0,20*H+30000),span('A','2',20*H+30000,22*H)];
  const kegs=[keg('1','A',20*H+30000),keg('2','A',22*H)];
  const r=analyzeYouzanSales(input([line('A','split',20*H,2,375,{precisionMs:60000}),line('A','no-time',0,1,375,{atMs:null})],times,kegs));
  assert.equal(r.totals.cups,3); assert.equal(r.totals.litres,1.125);
  assert.deepEqual(r.issues.map(i=>i.kegIds.sort()),[['1','2'],['1','2']]);
  assert(r.settlements.every(k=>k.litres===null && k.lossL===null && k.netFen===null));
});
test('未知杯型及未知出杯与退款金额独立处理；空数据和覆盖缺口分开', () => {
  const times=[span('A','1',0,6*H)], kegs=[keg('1','A',6*H)];
  let r=analyzeYouzanSales(input([line('A','known',H,20,375),line('A','missing',H,2,0,{cupMl:null})],times,kegs));
  assert.equal(r.totals.cups,22);assert.equal(r.totals.litres,null);assert.equal(r.totals.knownLitres,7.5);assert.equal(r.settlements[0].lossL,null);
  r=analyzeYouzanSales(input([line('A','refund',H,1,375,{quantity:null,netFen:0})],times,kegs));
  assert.equal(r.totals.netFen,0);assert.equal(r.settlements[0].marginPercent,null);assert.equal(r.settlements[0].grossFen,-60000);
  assert.equal(r.settlements[0].lossL,null);
  r=analyzeYouzanSales(input([],times,kegs,{coverage:{daily:false,kegs:[]}}));
  assert.equal(r.totals.cups,null);assert.equal(r.settlements[0].lossL,null);
  r=analyzeYouzanSales(input([],times,kegs));assert.equal(r.totals.cups,0);assert.equal(r.totals.litres,0);
});
test('超容保留负酒损，成本缺失或金额为零不误报百分比',()=>{
  const r=analyzeYouzanSales(input([line('A','a',H,60,375)],[span('A','1',0,4*H)],[keg('1','A',4*H,{costFen:null})]));
  const s=r.settlements[0];assert.equal(s.lossL,-2.5);assert.equal(s.lossPercent,-12.5);assert.equal(s.grossFen,null);assert(s.reasons.some(v=>v.includes('超过')));
});
test('同桶重复供应区间不重复计算，区间冲突与无营业日不能产出精确速度或合计',()=>{
  const times=[span('A','1',0,10*H),span('A','1',2*H,8*H)], kegs=[keg('1','A',10*H)];
  assert.equal(analyzeYouzanSales(input([],times,kegs)).beers[0].hours,10);
  const r=analyzeYouzanSales(input([line('A','a',H,1,375,{day:null,atMs:null})],[...times,span('A','2',2*H,4*H)],[...kegs,keg('2','A',4*H)]));
  assert.equal(r.beers[0].hours,null);assert.equal(r.totals.netFen,null);assert.equal(r.totals.cups,null);
});


test('整单范围由同一桶完整供应才自动归桶', () => {
  const spans=[span('A','old',-8*H,-6*H),span('A','today',H,3*H),span('A','next',25*H,27*H)];
  const kegs=[keg('old','A',-6*H),keg('today','A',3*H),keg('next','A',27*H)];
  let r=analyzeYouzanSales(input([line('A','x',H,2,330,{day:null,atMs:null,earliestMs:-7*H,latestMs:-6.5*H})],spans,kegs));
  assert.equal(r.totals.cups,0);assert.equal(r.settlements[0].cups,0);assert.equal(r.issues.length,0);
  r=analyzeYouzanSales(input([line('A','x',H,2,330,{atMs:null,earliestMs:H,latestMs:2*H})],spans,kegs));
  assert.equal(r.totals.cups,2);assert.equal(r.settlements[0].cups,2);assert.equal(r.issues.length,0);
  r=analyzeYouzanSales(input([line('A','gap',H,2,330,{atMs:null,earliestMs:H-1,latestMs:2*H})],spans,kegs));
  assert.equal(r.totals.cups,2);assert.equal(r.settlements[0].cups,null);
});


test('零出杯的退款归属待核对只影响金额', () => {
  const r=analyzeYouzanSales(input([line('A','adjust',0,0,375,{atMs:null,netFen:-500})],
    [span('A','1',0,2*H)], [keg('1','A',2*H)]));
  assert.equal(r.settlements[0].netFen,null);assert.equal(r.settlements[0].cups,0);assert.equal(r.settlements[0].lossL,20);
});


test('瓶罐与非酒商品计入营业日金额，不计杯、酒款排名或单桶归属', () => {
  const r=analyzeYouzanSales(input([
    line('A','p',3600000,2,375),
    line('罐装','c',0,3,500,{nonDraft:true,atMs:null,netFen:5000}),
    line('小食','s',0,1,0,{nonDraft:true,beerId:null,cupMl:null,atMs:null,netFen:1000})
  ],[span('A','1',0,2*H)],[keg('1','A',2*H)]));
  assert.deepEqual([r.totals.cups,r.totals.litres,r.totals.netFen],[2,.75,8000]);
  assert.deepEqual(r.beers.map(b=>b.beerName),['A']);assert.equal(r.settlements[0].netFen,2000);
  assert.deepEqual(r.issues,[]);
});

test('单款待核对项目指向具体商品规格和原订单行', () => {
  const row = line('A','line-2',H,2,0,{cupMl:null, productKey:'a-spec', atMs:null});
  const report = analyzeYouzanSales(input([row],[span('A','1',0,6*H)],[keg('1','A',6*H)]));
  assert.deepEqual(report.issues.map(i=>[i.review,i.beerId,i.productKey,i.orderId,i.lineId]), [
    ['source','A','a-spec','table-7','line-2'],
    ['product','A','a-spec','table-7','line-2'],
  ]);
});


test('自动识别只采用酒款唯一匹配和明确的单杯规格', async () => {
  const {saleCupSpec,uniqueBeerMatch}=await import('../lib/youzan-product-match');
  const beer={id:'beer-one',name:'立吞 紫苏桃子 酸艾尔'};
  assert.equal(uniqueBeerMatch([beer],'立吞  紫苏桃子 酸艾尔')?.id,beer.id);
  assert.equal(uniqueBeerMatch([beer,{id:'beer-two',name:beer.name}],beer.name),null);
  for(const [sku,ml] of [['特酷杯（375）',375],['直筒高脚杯355',355],['收腰拉格杯 440 毫升',440]] as const)
    assert.equal(saleCupSpec(sku)?.cupMl,ml,sku);
  for(const sku of ['375mL','罐装 375mL','特酷杯 / 罐装','440mL×4'])
    assert.equal(saleCupSpec(sku),null,sku);
});

test('整单收款与成功退款不依赖商品行，退款 ID 去重并保留金额凭据', async () => {
  const {projectYouzanSales}=await import('../lib/youzan-sales-projection');
  const start=day+' 18:00:00', end='2026-11-11 01:59:59', paidAt=day+' 20:00:00';
  const order={tid:'trade',shopId:'45713492',paidAt,createdAt:paidAt,updatedAt:paidAt,status:'TRADE_SUCCESS',
    paymentFen:8800,refundState:0,items:[]};
  const base={day,start,end,now:Date.parse('2026-11-11T10:00:00+08:00'),
    inventory:{beers:[],kegs:[],sessions:[],events:[]},windows:[{day,start,end,ordersAt:'synced'}],
    refunds:[],orders:[{order}],mappings:[],cupHistory:[],canViewCosts:false,changeAt:null};
  const paid=projectYouzanSales(base);
  assert.equal(paid.reconciliation.netFen,8800);
  assert.deepEqual(paid.reconciliation.orders[0].issues,['缺商品明细']);
  const refund={refundId:'refund',tid:order.tid,status:'SUCCESS',updatedAt:paidAt,complete:false,orderRefundFen:800,lines:[]};
  const refunded={order:{...order,refundState:2},refundCoverage:{orderUpdatedAt:paidAt,complete:true,refundIds:['refund']}};
  const net=projectYouzanSales({...base,orders:[{order},refunded],refunds:[refund,refund]});
  assert.deepEqual([net.reconciliation.orderCount,net.reconciliation.paymentFen,net.reconciliation.refundFen,net.reconciliation.netFen],
    [1,8800,800,8000]);
  const incomplete=projectYouzanSales({...base,orders:[refunded],refunds:[{...refund,orderRefundFen:null}]});
  assert.deepEqual([incomplete.reconciliation.paymentFen,incomplete.reconciliation.netFen],[8800,null]);
  const pending={...order,tid:'pending',paidAt:null,status:'WAIT_BUYER_PAY'};
  const boundary=projectYouzanSales({...base,orders:[{order:{...order,paidAt:end}},{order:pending},
    {order:{...order,tid:'outside',paidAt:'2026-11-11 02:00:00'}}]});
  assert.equal(boundary.reconciliation.orderCount,1);
  assert.deepEqual(boundary.reconciliation.unpaid.map(row=>row.tid),['pending']);
});

test('78 元直接显示；杯型待核对只影响该酒款销量，瓶罐计件', async () => {
  const {projectYouzanSales}=await import('../lib/youzan-sales-projection');
  const day='2026-12-09',start=day+' 18:00:00',end=day+' 22:00:00',itemsEnd=day+' 21:59:00';
  const beer=(id:string,name:string)=>({id,name,brewery:'合成',style:'其他',origin:'未知',abv:'',tags:[]});
  const item=(oid:string,title:string,skuName:string,quantity:number,paymentFen:number)=>
    ({oid,title,skuName,quantity,paymentFen,orderedAt:day+' 20:00:00',timePrecision:'second' as const});
  const order=(tid:string,paymentFen:number,items:ReturnType<typeof item>[])=>({tid,paymentFen,items,shopId:'45713492',
    paidAt:day+' 20:00:01',updatedAt:day+' 20:00:01',status:'TRADE_SUCCESS',refundState:0});
  const r=projectYouzanSales({day,start,end,now:Date.parse('2026-12-09T22:00:00+08:00'),
    inventory:{beers:[beer('A','淡艾尔'),beer('B','世涛')],kegs:[],sessions:[],events:[]},
    windows:[{day,start,end:itemsEnd,ordersAt:'synced',refundsAt:'synced'}],
    cutoffs:{payments:end,items:itemsEnd,refunds:itemsEnd},refunds:[],mappings:[],cupHistory:[],
    orders:[{order:order('a',7800,[item('1','淡艾尔','单杯',1,7800)])},
      {order:order('b',4400,[item('1','世涛','瓶装 330mL',2,2400),item('2','世涛','500 mL',1,2000)])}],
    canViewCosts:false,changeAt:null});
  const a=r.analysis.beers.find(row=>row.beerId==='A'),b=r.analysis.beers.find(row=>row.beerId==='B');
  assert.deepEqual([a?.netFen,a?.litres,b?.netFen,b?.litres],[7800,null,2000,0.5]);
  assert.equal(r.reconciliation.orders[0].netFen,7800);
  assert.equal(r.reconciliation.netFen,12200);
  assert.equal(r.packagedUnits,2);
  assert(!b?.reasons.some(reason=>reason.includes('同步')||reason.includes('杯型')));
});

test('末晚 4 L 与售罄一桶归当晚，20 L 桶跨三晚销售共 18 L', () => {
  const spans=[span('A','barrel',H,4*H),span('A','barrel',25*H,28*H),span('A','barrel',49*H,52*H)];
  const kegs=[keg('barrel','A',52*H)];
  const lines=[line('A','first',2*H,16,500),line('A','second',26*H,12,500),line('A','last',50*H,8,500)]
    .map(row=>({...row,orderDayAtMs:row.atMs!}));
  const last=analyzeYouzanSales(input(lines,spans,kegs,{startMs:48*H,endMs:72*H}));
  assert.deepEqual([last.totals.litres,last.settlements.length,last.settlements[0].litres,last.settlements[0].lossL],[4,1,18,2]);
});

test('会员折扣440、收腰拉格杯270只匹配实际单杯，特殊品名不误判',async()=>{
  const {classifySale,storeServing,storeNonBeer,uniqueBeerMatch}=await import('../lib/youzan-product-match');
  for(const label of ['会员折扣440','会员折扣 440ml','规格：会员折扣（４４０毫升）'])
    assert.equal(storeServing(label)?.cupMl,440);
  for(const label of ['会员折扣440×2','组合会员折扣440','会员折扣440优惠','会员折扣400','440','小收腰杯小250','收腰拉格杯440'])
    assert.equal(storeServing(label),null,label);
  assert.equal(storeServing('收腰拉格杯270')?.cupMl,270);
  const beers=[{id:'beer',name:'金色回声',brewery:'勿幕',style:'捷克浅色拉格'}];
  assert.equal(uniqueBeerMatch(beers,'勿幕 金色回声 捷克浅色拉格')?.id,'beer');
  assert.equal(uniqueBeerMatch(beers,'勿幕 金色回声 德式拉格'),null);
  for(const [sale,catalog] of [
    ['艾根伯格堡 酒花 德式皮尔森','艾根伯格堡 酒花之王 德式皮尔森'],
    ['双桅船 索尔斯伯里船长 浑浊IPA','双桅船 索尔斯伯里船长 新英格兰IPA'],
    ['18号 菲林湖 巧克力奥利奥世涛','18号 菲林湖 牛奶世涛'],
  ]) {
    const result=classifySale([{id:'candidate',name:catalog}],sale,'会员折扣440');
    assert.equal(result.beer,null);
    assert.equal(result.cupMl,440);
  }
  assert.equal(uniqueBeerMatch([...beers,{id:'other',name:'勿幕 金色回声 捷克浅色拉格'}],'勿幕金色回声捷克浅色拉格'),null);
  const fixed={kind:'beer' as const,beerId:'beer',cupMl:375};
  assert.equal(classifySale(beers,'金色回声','会员折扣440',fixed).cupMl,440);
  assert.equal(classifySale(beers,'金色回声','收腰拉格杯270',fixed).cupMl,270);
  assert.equal(classifySale(beers,'罐装 金色回声','会员折扣440').nonDraft,true);
  assert.equal(classifySale(beers,'金色回声','小收腰杯小250').allowPrepared,false);
  assert.equal(classifySale(beers,'金色回声','小收腰杯小250').cupMl,null);
  assert.equal(classifySale(beers,'金色回声','会员折扣440',{kind:'packaged',beerId:null,cupMl:null}).cupMl,null);
  for(const name of ['石头','小郭-分项','补单-不打','香辣酥','餐具','炸鸡翅（小份）'])assert(storeNonBeer(name,''));
  assert.equal(storeNonBeer('石头','特酷杯'),null);
  assert.equal(storeNonBeer('石头 IPA',''),null);
  assert.equal(storeNonBeer('VIP会员身份证','VIP会员身份证'),'会员服务');
  assert.equal(storeNonBeer('临时商品',''),null);
  assert.equal(classifySale(beers,'金色回声','易拉罐（330）').packaged,true);
  assert.equal(classifySale(beers,'金色回声','易拉罐（330）').cupMl,null);
});

test('有赞操作员按账户精确关联，分项去重，补单不指定操作员',async()=>{
  const {orderOperators}=await import('../lib/youzan-operators');
  const items=['石头','石头-分项','石头','小郭-分项','补单-不打'].map((title,i)=>({title,quantity:1,oid:String(i),paymentFen:0}));
  const employees=[{_id:'A',username:'liushaotong'},{_id:'B',username:'guoying'}];
  assert.deepEqual(orderOperators(items,employees),[
    {alias:'石头',username:'liushaotong',employeeId:'A',whole:true,part:true,markers:['石头','石头-分项']},
    {alias:'小郭',username:'guoying',employeeId:'B',whole:false,part:true,markers:['小郭-分项']},
  ]);
  assert.deepEqual(orderOperators(items.slice(-1),employees),[]);
  const closing=['小郭-收桌','小郭-500款','小郭-收桌','小郭-未知','石头-收桌'].map((title,i)=>({title,quantity:1,oid:String(i),paymentFen:0}));
  assert.deepEqual(orderOperators(closing,employees),[
    {alias:'小郭',username:'guoying',employeeId:'B',whole:false,part:false,markers:['小郭-收桌','小郭-500款']},
  ]);
  const {classifySale}=await import('../lib/youzan-product-match');
  for(const row of closing.slice(0,2))assert.equal(classifySale([],row.title,'').nonDraft,true);
  assert.equal(classifySale([],'小郭-未知','').nonDraft,false);
  assert.equal(orderOperators(items,[])[1].employeeId,null);
  assert.equal(orderOperators(items,[...employees,...employees])[0].employeeId,null);
});

test('2 L 与 0.99 L 小计补上会员杯，缺上枪时间不影响升数，历史核对单列',async()=>{
  const {groupSalesIssues}=await import('../lib/youzan-review');
  const lines=[line('金色回声','a',H,5,400),line('金色回声','b',2*H,2,440),
    line('偏航','a1',H,3,330),line('偏航','b1',2*H,2,440)];
  const r=analyzeYouzanSales(input(lines,[],[]));
  assert.deepEqual(r.beers.map(b=>[b.litres,b.hours,b.hoursStatus]),[[2.88,null,'missing'],[1.87,null,'missing']]);
  assert.equal(groupSalesIssues(r.issues).day.length,0);
  assert.equal(groupSalesIssues(r.issues).supply.length,2);
  const unknown=lines.map(l=>({...l,beerId:null,beerName:'未对应单杯',productKey:'same-sku'}));
  const second=analyzeYouzanSales(input(unknown,[span('A','k',0,3*H)],[keg('k','A',3*H)]));
  assert.equal(second.settlements[0].lossL,null);
  const groups=groupSalesIssues([...second.issues,{...r.issues[0],scope:'cycle'}]);
  assert.deepEqual([groups.day.length,groups.day[0].rows.length,groups.cycle.length,groups.supply.length],[1,4,1,0]);
  assert.equal(second.totals.litres,4.75);
});
