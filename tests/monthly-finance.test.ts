import assert from 'node:assert/strict';
import type { Keg, Store, Event, Session } from '../lib/domain';
import type { Purchase, PurchasePaymentRecord } from '../lib/procurement';
import { monthlyFinance } from '../lib/monthly-finance';
import type { MonthlyPeriod } from '../lib/monthly-period';

const when = (day: string) => '2026-' + day + 'T12:00:00+08:00';
const ts = (v: string) => Date.parse(v);
const start = ts('2026-11-01T02:00:00+08:00');
const end = ts('2026-12-01T02:00:00+08:00');
const period: MonthlyPeriod = {month:'2026-11',start,end,cutoff:end,now:ts(when('12-15')),startVerified:true,endVerified:true,notes:[]};
const state: Pick<Store,'beers'|'purchases'|'kegs'|'sessions'|'events'> = {beers:[],purchases:[],kegs:[],sessions:[],events:[]};
const purchase: Purchase = {
  id:'p1',beerId:'beer-a',supplierId:'s1',supplierName:'测试供应商',supplierVersion:1,
  defaultSettlementTerms:'cash',settlementTerms:'cash',paymentStatus:'unpaid',logistics:'arrived',futures:false,
  liters:20,count:2,purchasePrice:'600',produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:['k1','k2'],
  createdAt:when('11-01'),createdBy:'tester',updatedAt:when('11-25'),receivedAt:when('11-07')
};
const keg: Keg = {
  id:'k1',beerId:'beer-a',purchaseId:'p1',liters:20,slot:'',status:'ready',firstAt:null,remaining:'未知',
  produced:'',expires:'',arrived:'2026-11-07',batch:'',purchasePrice:'600'
};
const opened: Keg = {...keg,id:'k2',firstAt:when('11-10'),status:'partial',remaining:'5 L（人工估计）'};
const session: Session = { id:'x',kegId:'k2',tap:3,slot:'B3',start:when('11-10'),end:when('11-18'),endKind:'temporary',paused:false };
const event = (type:string,time:string,kegId?:string,day = time.slice(0,10)): Event => ({
  type,day,kegId,id:type+time+kegId,actor:'测试',summary:'',reason:'',occurredAt:time,recordedAt:time
});
const paid = (id: string, amountCents: number, at = when('11-15')): PurchasePaymentRecord => ({
  id,amountCents,kind:amountCents >= 0 ? 'payment':'reversal',occurredAt:at,recordedAt:at,recordedBy:'test',note:''
});
const events = [event('receive',when('11-07'),'k1'),event('receive',when('11-07'),'k2')];
const evaluate = (purchases:Purchase[], kegs:Keg[]=[], sessions:Session[]=[], history:Event[]=[]) => monthlyFinance({...state,purchases,kegs,sessions,events:history},period);
{
  const order = {...purchase,paymentRecords:[paid('a',90000),paid('b',-10000)],paymentOpeningBalanceCents:0};
  const report = evaluate([order],[keg,opened],[session],events);
  const {summary:s} = report;
  assert.deepEqual([s.orderedCents,s.paidCents,s.reversedCents,s.netPaidCents,s.outstandingCents],[120000,90000,10000,80000,40000]);
  assert.deepEqual([s.unopenedCostCents,s.openedEstimateCents,s.unopenedKnownKegs,s.openedEstimatedKegs],[60000,15000,1,1]);
  assert.equal(report.suppliers[0].outstandingCents,40000);
  assert.deepEqual([s.receivedKegs,s.reserveKegs,s.orderedPendingKegs],[2,2,0]);
  assert.deepEqual(report.replenishment[0].waitingDays,[3]);
  assert.deepEqual(report.replenishment[0].leadDays,[6,6]);
}
{
  const order = {...purchase,count:1,receiptIds:[],paymentRecords:[paid('allocation-a',40000)]};
  const second = {...order,id:'p2',paymentRecords:[paid('allocation-b',30000)]};
  const zero = {...order,id:'free',purchasePrice:'0',paymentRecords:[]};
  const missing = {...order,id:'no-price',purchasePrice:'',paymentRecords:[]};
  const s = evaluate([order,second,zero,missing]).summary;
  assert.deepEqual([s.paidCents,s.missingPriceLines,s.orderedCents,s.unknownBalanceLines,s.outstandingCents],[70000,1,120000,1,50000]);
}
{
  const legacy = {...purchase,paymentStatus:'paid' as const};
  const opening = {...purchase,id:'opening',paymentRecords:[],paymentOpeningBalanceCents:70000};
  const changed = {...legacy,id:'edited-after',updatedAt:when('12-04'),receiptIds:[]};
  const report = evaluate([legacy,opening,changed]);
  assert.deepEqual([report.summary.paidCents,report.summary.outstandingCents,report.summary.unknownBalanceLines],[0,50000,1]);
  assert.equal(report.orders.find(r=>r.id===changed.id)?.outstandingCents,null);
}
{
  const later = '2026-12-01T01:30:00+08:00';
  const order = {...purchase,createdAt:later,updatedAt:later,receiptIds:[],paymentRecords:[paid('late',10000,later),paid('after',5000,when('12-02'))]};
  const report = evaluate([order],[],[],[event('purchaseCreate',later,undefined,'2026-11-30'),event('purchasePaymentRecord',later,undefined,'2026-11-30')]);
  assert.deepEqual([report.summary.orderedCents,report.summary.paidCents,report.summary.outstandingCents],[120000,10000,110000]);
}
{
  const after = {...session,id:'later',start:when('12-04'),end:null};
  const future = {...keg,id:'later-keg',arrived:'2026-12-09'};
  const current = {...opened,status:'active' as const};
  const r = evaluate([], [keg,current,future],[session,after],events);
  assert.deepEqual([r.summary.unopenedCostCents,r.summary.openedEstimateCents,r.summary.missingRemainingKegs],[60000,0,1]);
  assert.deepEqual(r.stock.map(s=>s.id),['k1','k2']);
  const now = ts(when('12-16'));
  const live = monthlyFinance({...state,kegs:[current],sessions:[session,after]}, {...period,month:'2026-12',now,cutoff:now,end:now});
  assert.equal(live.summary.openedEstimateCents,0);
}
{
  const r = monthlyFinance({...state,purchases:[purchase],kegs:[keg,opened],events},
    period,[{purchaseId:'p1',cancelCount:1,decision:'cancel',at:when('11-20')}]);
  assert.equal(r.summary.orderedPendingKegs,0);
  const order = {...purchase,count:3,receiptIds:[]};
  const pending = monthlyFinance({...state,purchases:[order]},period,[{purchaseId:'p1',decision:'cancel',cancelCount:1,at:when('11-04')},
    {purchaseId:'p1',decision:'cancel',cancelCount:1,at:when('12-04')}]);
  assert.equal(pending.summary.orderedPendingKegs,2);
}
{
  const holdTime = when('11-19'), held = {...opened,status:'hold' as const,purchasePrice:''};
  const matches = evaluate([purchase],[held],[session],[...events,event('inventoryHold',holdTime,'k2')]);
  assert.equal(matches.summary.openedEstimateCents,15000);
  const mismatch = evaluate([{...purchase,beerId:'other'}],[held],[session],[...events,event('inventoryHold',holdTime,'k2')]);
  assert.equal(mismatch.summary.missingCostKegs,1);
  assert.equal(mismatch.summary.openedEstimateCents,0);
  const approximate = monthlyFinance({...state}, {...period,endVerified:false});
  assert.match(approximate.notes[0],/历史月末边界待核对/);
}
{
  const registered = when('12-02');
  const backfilled = evaluate([purchase],[{...keg,arrived:'2026-11-27'}],[],[event('receive',registered,'k1')]);
  assert.equal(backfilled.summary.receivedKegs,1);
  const previousArrival = evaluate([purchase],[{...keg,arrived:'2026-10-20'}],[],[event('receive',when('11-02'),'k1')]);
  assert.equal(previousArrival.summary.receivedKegs,0);
  assert.equal(previousArrival.orders[0].receivedByCutoff,1);
}
console.log('月报财务通过：营业日、到货、分摊、冲回、缺价与零价、期初付款、历史库存及供货周期');

{
  // The procurement-cost and actual-payment columns keep their own bases.
  // Explicitly settled kegs release the per-keg cost in the effective business month.
  const booking = {orderDate:'2026-11-01',orderNote:'',originalArrival:'2026-11',expectedArrival:'2026-12',
    originalQuantity:3,labelPrice:'1080',cancelled:1,settled:2,history:[
      {kind:'cancel' as const,at:when('11-29'),quantity:1,by:'test',reason:'少配'},
      {kind:'payment' as const,at:when('12-02'),quantity:1,by:'test',reason:'补录',amountCents:91800},
      {kind:'payment' as const,at:when('12-04'),quantity:1,by:'test',reason:'尾款',amountCents:91800}
    ]};
  const records=[{...paid('a',91800,when('11-30')),recordedAt:when('12-02')},paid('b',91800,when('12-04'))];
  const order={...purchase,count:3,booking,purchasePrice:'918',updatedAt:when('12-04'),paymentRecords:records};
  const nov=evaluate([order],[keg,opened],[],events);
  assert.deepEqual([nov.summary.orderedCents,nov.summary.paidCents,nov.summary.outstandingCents,nov.summary.orderedPendingKegs],[275400,91800,91800,0]);
  assert.equal(nov.suppliers[0].outstandingCents,91800);
  const december=monthlyFinance({...state,purchases:[order],kegs:[keg,opened],events},
    {...period,month:'2026-12',start:end,cutoff:period.now,end:period.now});
  assert.equal(december.summary.outstandingCents,0);assert.equal(december.summary.paidCents,91800);
  const deposit={...order,count:2,purchasePrice:'',receiptIds:[],booking:{...booking,originalQuantity:2,cancelled:0,settled:0,
    history:[{...booking.history[1],at:when('11-21'),amountCents:30000,quantity:0}]},paymentRecords:[paid('deposit',30000,when('11-21'))]};
  const s=evaluate([deposit]).summary;
  assert.deepEqual([s.missingPriceLines,s.unknownBalanceLines,s.orderedPendingKegs,s.paidCents],[1,1,2,30000]);
  const postponed={...order,receiptIds:[],booking:{...booking,history:[{...booking.history[0],at:when('12-02')}]}};
  assert.equal(evaluate([postponed]).summary.orderedPendingKegs,3);
}

{
  const booking = {sourceKind:'seasonal-workbook' as const,sourcePaymentStatus:'已付款',
    orderDate:'2026-10-10',orderNote:'',originalArrival:'2026-12',expectedArrival:'2026-12',
    originalQuantity:1,labelPrice:'1780',cancelled:0,settled:1,history:[]};
  const imported = {...purchase,count:1,logistics:'reserved' as const,receiptIds:[],booking};
  const unpaid = {...imported,id:'unpaid',booking:{...booking,sourcePaymentStatus:'未付款',settled:0}};
  const future = {...unpaid,id:'later-import',createdAt:when('12-03')};
  const report = evaluate([imported,unpaid,future]);
  assert.deepEqual(report.orders.map(row=>[row.id,row.outstandingCents]),[[imported.id,0],[unpaid.id,60000]]);
  assert.equal(report.suppliers[0].outstandingCents,60000);
  assert.equal(report.summary.outstandingCents,60000);
  assert.equal(report.summary.paidCents,0);
  assert.equal(report.summary.orderedPendingKegs,2);
}

{
  const preordered:Purchase={...purchase,orderRef:{id:'order-557498e9-afae-4049-9cdd-be94abd18056',number:'历史预订',lineId:'1'},purchasePrice:'',
    booking:{orderDate:'2026-11-01',orderNote:'',originalArrival:'2026-11',expectedArrival:'2026-11',
      originalQuantity:2,labelPrice:'1450.50',cancelled:0,settled:0,history:[]}};
  const summary=evaluate([preordered],[{...keg,purchasePrice:''}],[],events).summary;
  assert.deepEqual([summary.orderedCents,summary.outstandingCents,summary.unopenedCostCents],[290100,290100,145050]);
  const imported={...preordered,booking:{...preordered.booking!,sourceKind:'seasonal-workbook' as const,sourceQuotedPrice:'1450.50'}};
  const missing=evaluate([imported]).summary;
  assert.deepEqual([missing.missingPriceLines,missing.unknownBalanceLines],[1,1]);
}
