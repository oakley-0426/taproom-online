import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {command,initial,validate,type Store,type Keg} from '../lib/domain';
import {inventoryValuation} from '../lib/inventory-valuation';
import type {ImportedPrices} from '../lib/inventory-import-cost';
import {matchesValue,valueTotals,canReadInventoryValue} from '../lib/inventory-value';
import {matchingStock} from '../lib/inventory-display';
import {measuredMl,inventoryCountReview} from '../lib/inventory-count-review';

const actor={id:'owner',name:'核查测试'};
const at=(n:number)=>new Date(Date.UTC(2026,2,13,10,n)).toISOString();
const receive=(n:number,price='')=>command(initial(actor.id,at(0)),'receive',
  {beerId:'fixed-normal',liters:20,count:n,purchasePrice:price},actor,at(1)).state;
const run=(s:Store)=>inventoryValuation(s,null,Date.parse(at(45)));
const existing=receive(4,'5.00');
function linked(s:Store){
 const [a,b,c]=s.kegs;
 s.purchases=[{
  id:'p',beerId:a.beerId,count:3,liters:20,supplierId:'s',supplierName:'测试',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',
  paymentStatus:'unpaid',logistics:'arrived',futures:false,purchasePrice:'5.00',produced:'',arrived:'',expires:'',batch:'',notes:'',
  createdAt:at(0),createdBy:'owner',updatedAt:at(1),receivedAt:at(1),receiptIds:[a.id,b.id,c.id],
  booking:{lineAmountCents:1000,originalQuantity:3,labelPrice:'3.33',cancelled:0,settled:0,history:[],
    orderDate:'2026-03-13',orderNote:'',originalArrival:'',expectedArrival:''}
 }];
 for(const k of [a,b,c])k.purchaseId='p';
 return s;
}
const orders=linked(existing);
orders.kegs[3].status='empty';
const before=structuredClone(orders),value=run(orders);
assert.deepEqual(value.rows.map(x=>x.fullCents),[333,334,333]);
assert.equal(value.totals.full.cents,1000);
assert.equal(value.totals.different,3);
assert.equal(value.totals.remaining.cents,1000);
assert.deepEqual(before,orders);
const partial=structuredClone(orders);
partial.purchases[0].receiptIds.pop();partial.kegs.splice(2,1);partial.purchases[0].booking!.cancelled=1;
assert.equal(run(partial).totals.full.cents,667,'only two received units charged');
const corrected=structuredClone(partial);
corrected.purchases[0].count=2;
Object.assign(corrected.purchases[0].booking!,{originalQuantity:2,cancelled:0,lineAmountCents:196000});
assert.deepEqual(run(corrected).rows.map(x=>x.fullCents),[98000,98000]);
assert(run(corrected).rows.every(x=>x.previousCents===500&&x.source==='order'));
const pair=structuredClone(corrected);
pair.beers[0].name='合成厂 晚风 浑浊IPA';
pair.beers.push({...pair.beers[0],id:'opening-beer',name:'合成厂-晚风 双倍IPA（20L）'});
pair.kegs[0].arrived='2026-03-13';pair.kegs[1].arrived='2026-03-14';
pair.kegs.push({...pair.kegs[0],id:'K-000099',beerId:'opening-beer',purchaseId:undefined,
  openingInventory:true,openingInventoryAt:at(0),purchasePrice:'980.00'});
const check=run(pair);
assert.equal(check.totals.overlap,2);
assert.deepEqual(check.rows[0].checkAgainst,['K-000099']);
assert.deepEqual(check.rows[2].checkAgainst,[pair.kegs[0].id]);
assert.equal(check.totals.full.cents,294000,'a possible overlap must not be auto-deducted');
pair.beers.at(-1)!.name='合成厂-不同酒款 双倍IPA';
assert.equal(run(pair).totals.overlap,0);
pair.beers.at(-1)!.name=pair.beers[0].name;
const opening=pair.kegs.find(k=>k.id==='K-000099')!;
opening.liters=10;
assert.equal(run(pair).totals.overlap,0);
opening.liters=20;opening.purchasePrice='978.00';
assert.equal(run(pair).totals.overlap,0);
for(const harm of [
 (s:Store)=>s.purchases[0].beerId='different',
 (s:Store)=>s.purchases[0].liters=10,
 (s:Store)=>s.purchases[0].receiptIds=[],
 (s:Store)=>s.purchases[0].receiptIds.push(s.kegs[0].id),
 (s:Store)=>s.purchases[0].booking!.lineAmountCents=null,
 (s:Store)=>s.purchases[0].booking!.lineAmountCents=NaN,
 (s:Store)=>s.purchases[0].booking!.originalQuantity=9,
 (s:Store)=>s.purchases.push({...s.purchases[0],id:'orphan'}),
 (s:Store)=>delete s.kegs[0].purchaseId,
]){
 const copy=structuredClone(orders);harm(copy);
 assert.equal(run(copy).rows[0].fullCents,null);
 assert.equal(run(copy).totals.full.cents,null);
}
const mixed=receive(8);
(['ready','active','partial','hold','empty','returned','voided','discarded'] as Keg['status'][]).forEach((status,i)=>{
 Object.assign(mixed.kegs[i],{status,purchasePrice:i===0?'0':i===3?'':'100.00',remaining:'12.75 L（人工估计）'});
});
const r=run(mixed);assert.equal(r.rows.length,4);
assert.equal(r.rows[0].fullCents,0);assert.equal(r.rows[1].remainingCents,null);
assert.equal(r.rows[2].remainingCents,6375);assert.equal(r.rows[3].basis,'held');
assert.equal(r.totals.full.knownCents,20000);assert.equal(r.totals.full.cents,null);
assert.equal(r.totals.remaining.cents,null);assert.equal(r.totals.remaining.knownCents,6375);
assert.equal(valueTotals(r.rows.filter(x=>matchesValue(x,'unmeasured'))).full.count,1);
assert.equal(matchingStock(mixed.kegs,mixed.beers,'undated','',at(0).slice(0,10)).length,2);
mixed.kegs[0].expires='2025-02-20';mixed.kegs[2].remaining='25 L（人工估计）';
assert.equal(matchingStock(mixed.kegs,mixed.beers,'undated','',at(0).slice(0,10)).length,1);
assert.equal(run(mixed).rows.length,4);
assert.equal(run(mixed).rows[2].remainingCents,null);
assert.throws(()=>run({...mixed,kegs:[...mixed.kegs,mixed.kegs[0]]}),/桶号/);
assert(!canReadInventoryValue({permissions:['inventory.view']}));
assert(!canReadInventoryValue({permissions:['purchase.view']}));
assert(!canReadInventoryValue({permissions:['inventory.view','purchase.view'],mustChangePassword:true}));
assert(canReadInventoryValue({permissions:['inventory.view','purchase.view']}));
console.log('PASS inventory: stable penny allocations, corrected receipts, partial/cancelled orders, invalid links, blank vs zero, held and historic stock');

function imported():ImportedPrices {
 const record=(record_id:string,price:number)=>({record_id,fields:{酒名:[{text:'测试厂 样品 拉格'}],采购价格:price,订货规格:'20L',整桶库存:1}});
 return {kind:'feishu.bitable.records.search',sourceTime:at(0),importedToLedger:true,rowCount:3,source:{at:at(0),table:'tbl',views:[
  {viewId:'a',name:'到店酒款',rows:[record('ra',125.5)]},
  {viewId:'o',name:'上枪酒款',rows:[record('ro',32)]},
  {viewId:'b',name:'预订酒款',rows:[record('rb',439.5)]}
 ]}};
}
const hash=(v:string,id:string)=>createHash('sha256').update(['tbl',v,id].join('|')).digest('hex').slice(0,32);
const history=receive(2);
Object.assign(history.kegs[0],{openingInventory:true,openingInventoryAt:at(0),feishuArrivalRecordId:'ra'});
history.kegs[1].beerId='feishu-opening-beer-'+hash('o','ro');
history.events.push({...history.events[0],type:'feishuBoardOpening',recordedAt:at(0),kegId:history.kegs[1].id});
const hist=inventoryValuation(history,imported());
assert.deepEqual(hist.rows.map(r=>r.source),['arrival','opening']);
assert.equal(hist.totals.estimated.cents,15750);
assert.equal(run(history).totals.full.missing,2);
for(const harm of [
 (q:ImportedPrices)=>q.importedToLedger=false,
 (q:ImportedPrices)=>q.sourceTime=at(1),
 (q:ImportedPrices)=>q.source.views[0].rows[0].fields.订货规格='30L',
 (q:ImportedPrices)=>q.source.views[0].rows[0].fields.采购价格=0,
 (q:ImportedPrices)=>q.source.views[0].rows[0].fields.整桶库存=0,
 (q:ImportedPrices)=>{q.source.views[0].rows.push(q.source.views[0].rows[0]);q.rowCount++;},
]){
 const doc=imported();harm(doc);assert.equal(inventoryValuation(history,doc).rows[0].fullCents,null);
}
const seasonal=structuredClone(orders),p=seasonal.purchases[0];
p.purchasePrice='';p.orderRef={id:'seasonal-'+hash('b','rb'),lineId:'1',number:'test'};
Object.assign(p.booking!,{lineAmountCents:undefined,sourceKind:'seasonal-workbook',sourceQuotedPrice:'439.50',sourceRow:1});
for(const k of seasonal.kegs)k.purchasePrice='';
assert.equal(inventoryValuation(seasonal,imported()).rows[0].source,'reserved');
p.booking!.sourceQuotedPrice='438.50';
assert.equal(inventoryValuation(seasonal,imported()).rows[0].fullCents,null);
p.booking!.sourceQuotedPrice='439.50';p.orderRef.id='seasonal-wrong';
assert.equal(inventoryValuation(seasonal,imported()).rows[0].fullCents,null);
console.log('PASS inventory: ledger-only dated quote links, strict specification, quantity, import, record and quote checks');

for(const bad of [null,{},true,[],NaN,Infinity,-1,' 1','01','1.0001','1e1','20.001','0.0L','-0'])assert.throws(()=>measuredMl(bad,20));
assert.equal(measuredMl('10.005',20),10005);
assert.equal(measuredMl('',20),undefined);
assert.equal(measuredMl(0,20),0);
let stock=receive(2,'110.00');
const kegId=stock.kegs[0].id;
const act=(type:string,p:object,n:number)=>{
 const res=command(stock,type,p,actor,at(n));stock=res.state;return res.result;
};
act('mount',{kegId,tap:5,scannedCode:kegId,connectionConfirmed:true,slot:'A1'},2);
act('countStart',{},3);
const countId=stock.counts[0].id;
const observation={kegId,countId,tap:5};
const kegs=structuredClone(stock.kegs);
assert.throws(()=>act('countScan',{...observation,remaining:21},4),/容量/);
assert.throws(()=>act('countScan',{...observation,kegId:stock.kegs[1].id,remaining:0},4),/在枪/);
act('countScan',{...observation,remaining:0},5);
assert.equal(run(stock).rows[0].remainingCents,0);
act('countScan',{...observation,remaining:'7.123'},6);
act('countScan',observation,7);
assert.equal(stock.counts[0].seen.length,1);assert.equal(stock.counts[0].seen[0].measurement?.at,at(6));
assert.equal(run(stock).rows[0].remainingCents,3918);
assert.equal(run(stock).totals.remaining.cents,14918);
const damaged=structuredClone(stock);
damaged.counts[0].seen[0].measurement!.ml=20001;
assert.throws(()=>validate(damaged),/盘点余量/);
const incorrectPosition=structuredClone(stock);
incorrectPosition.counts[0].seen[0].tap=7;
assert.equal(run(incorrectPosition).totals.remaining.cents,null);
const remounted=structuredClone(stock);
remounted.sessions[0].id='another-session';
assert.equal(run(remounted).totals.remaining.cents,null);
assert.deepEqual(stock.kegs,kegs);
act('receive',{beerId:'fixed-normal',liters:20,count:1},8);
act('temporary',{kegId,sessionId:stock.sessions[0].id,reason:'更换'},9);
assert.equal(run(stock).rows[0].remainingCents,null,'previous mounting no longer priced from stale measurement');
for(const tap of [false,true,'0',' ',[], -1,21,1.5])assert.throws(()=>act('countScan',{...observation,tap},9),/酒头号/);
const cold=command(stock,'countScan',{...observation,tap:0,remaining:0},actor,at(10)).state;
const scan=cold.counts[0].seen[0];
assert.equal(scan.tap,null);
assert.equal(scan.measurement?.tap,null);
assert.equal(scan.measurement?.ml,0);
assert.equal(run(cold).rows[0].remainingCents,0);
assert.deepEqual(cold.kegs,stock.kegs);
assert.match(act('countScan',{...observation,tap:'',remaining:'2.5'},10).message,/位置差异/);
assert.equal(run(stock).rows[0].remainingCents,1375);
act('countEnd',{countId},11);
const review=inventoryCountReview(stock,stock.counts[0]);
assert.equal(review.mismatch,1);assert.deepEqual(review.receipts,[stock.kegs[2].id]);
assert.match(stock.counts[0].summary,/未核对1桶，位置差异1桶.*收货1桶/);
assert.equal(run(stock).rows[0].remainingCents,1375);
act('countStart',{},12);
assert.equal(run(stock).rows[0].remainingCents,null);
console.log('PASS inventory: measurements, explicit zero, rescan timestamps, interruption, new receipts and start-based saved differences');
