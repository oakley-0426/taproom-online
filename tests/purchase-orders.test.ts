import assert from 'node:assert/strict';
import {initial,command,validate} from '../lib/domain';
import {arrivalRangeLabel,purchaseOrders} from '../lib/purchase-orders';
assert.equal(arrivalRangeLabel('2027-02~2027-03'),'2027年2月至3月（具体日期待定）');
assert.equal(arrivalRangeLabel('2026-12~2027-01'),'2026年12月至2027年1月（具体日期待定）');
for(const invalid of [undefined,null,{},'','2027-00~2027-03','2027-02~2027-13','2027-03~2027-02','2027-02~2027-02','0000-02~2027-03','2027-2~2027-3','2027-02~2027-03\n'])assert.equal(arrivalRangeLabel(invalid),'');
import {purchaseOrderReference} from '../lib/procurement';
const actor={id:'admin',name:'合成管理员'},input={beerId:'fixed-normal',supplierId:'s',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'reserved',liters:20,count:2,purchasePrice:'1000'};
let state=initial('admin');
state=command(state,'purchaseCreate',{...input,orderRef:{id:'order-one',number:'订购单一',lineId:'1'}},actor).state;
state=command(state,'purchaseCreate',{...input,beerId:'fixed-chat',liters:30,purchasePrice:'1500',orderRef:{id:'order-one',number:'订购单一',lineId:'2'}},actor).state;
state=command(state,'purchaseCreate',input,actor).state;
let orders=purchaseOrders(state);assert.equal(orders.length,2);assert.equal(orders[0].lines.length,2);assert.deepEqual(orders[0].lines.map(line=>[line.beerId,line.liters,line.purchaseCost]),[['fixed-normal',20,'1000'],['fixed-chat',30,'1500']]);assert.equal(orders[1].source,'legacy-single');
const duplicate=structuredClone(state);duplicate.purchases[1].orderRef!.lineId='1';assert.throws(()=>validate(duplicate),/明细编号冲突/);
const inconsistent=structuredClone(state);inconsistent.purchases[1].orderRef!.number='另一订购单';assert.throws(()=>validate(inconsistent),/订购单头/);
assert.throws(()=>command(state,'purchaseUpdate',{...input,purchaseId:state.purchases[0].id,orderRef:{id:'different',number:'订购单一',lineId:'1'}},actor),/不可通过编辑重绑/);
const changed=command(state,'purchaseUpdate',{...input,purchaseId:state.purchases[0].id,purchasePrice:'1100'},actor).state;assert.deepEqual(changed.purchases[0].orderRef,state.purchases[0].orderRef);
const old=initial('admin');for(let index=0;index<2;index++)Object.assign(old,command(old,'purchaseCreate',input,actor).state);
orders=purchaseOrders(old);assert.equal(orders.length,2,'matching beer/cost/date does not establish a common order');
orders=purchaseOrders(old,{imports:[{id:'file-digest',name:'原单图片',registered:{purchaseIds:old.purchases.map(item=>item.id)}}]});assert.equal(orders.length,1);assert.equal(orders[0].source,'image-import');assert(!orders[0].id.includes('file-digest'),'image hash is not an order identity');
assert.throws(()=>purchaseOrders(old,{imports:[{id:'a',registered:{purchaseIds:[old.purchases[0].id]}},{id:'b',registered:{purchaseIds:[old.purchases[0].id]}}]}),/冲突的来源关联/);
assert.throws(()=>purchaseOrderReference({id:'x',number:'n',lineId:'1',approval:'fake'}),/引用无效/);
console.log('PASS: explicit order headers, independent beer lines, immutable membership, duplicate rejection, legacy reference grouping and no guessed order identity.');

const {newBooking,bookingProjection,amendBooking}=await import('../lib/booking-lines');
const planned=structuredClone(state.purchases[0]);
planned.booking=newBooking({orderDate:'2026-11-13',orderNote:''},{count:2,purchasePrice:'1000',labelPrice:'1080',expectedArrival:'2026-12'});
assert.equal(bookingProjection(planned).originalEstimateCents,200000);
assert.equal(planned.booking.labelPrice,'1000');
const {paidUnitPrice,usesOriginalPrice}=await import('../lib/paid-unit-price');
const {purchasePaymentProgress}=await import('../lib/procurement');
const oldPlan={...planned,purchasePrice:'',orderRef:{id:'order-557498e9-afae-4049-9cdd-be94abd18056',number:'旧预订',lineId:'1'},
 booking:{...planned.booking,labelPrice:'1450.50'}};
const before=structuredClone(oldPlan);
assert.equal(usesOriginalPrice(oldPlan),true);
assert.equal(paidUnitPrice(oldPlan),'1450.50');
assert.equal(bookingProjection({...oldPlan,purchasePrice:'629.123'}).estimateCents,null,'sub-cent prices cannot be silently rounded for payment');
assert.equal(purchasePaymentProgress(oldPlan).outstandingCents,290100);
const projected=purchaseOrders({beers:state.beers,purchases:[oldPlan]})[0].lines[0];
assert.deepEqual([projected.purchaseCost,projected.originalEstimateCents,projected.calendar[0].estimateCents],['1450.50',290100,290100]);
assert.deepEqual(oldPlan,before,'reading an older order must not rewrite it');
assert.equal(paidUnitPrice({...oldPlan,purchasePrice:'1200'}),'1200');
assert.equal(paidUnitPrice({...oldPlan,purchasePrice:'0'}),'0');
assert.equal(paidUnitPrice({...oldPlan,purchasePrice:'invalid'}),'');
const receiveState={...state,purchases:[oldPlan]};
const receipt=command(receiveState,'purchaseReceive',{purchaseId:oldPlan.id,count:1,confirmed:true},actor).state;
assert.equal(receipt.kegs.at(-1)?.purchasePrice,'1450.50');
assert.equal(receipt.purchases[0].purchasePrice,'');
assert.equal(paidUnitPrice(receipt.purchases[0]),'1450.50');
assert.throws(()=>command(receipt,'purchasePayment',{purchaseId:oldPlan.id,paymentStatus:'paid'},actor),/付款单/);
assert.equal(paidUnitPrice({...oldPlan,paymentStatus:'paid'}),'');
const checked={...oldPlan,booking:{...oldPlan.booking,checkedCents:290100,checkedQuantity:2,settled:2},paymentStatus:'paid' as const};
assert.equal(paidUnitPrice(checked),'1450.50');
assert.equal(purchasePaymentProgress(checked).outstandingCents,0);
assert.equal(paidUnitPrice({...checked,booking:{...checked.booking,checkedCents:290101}}),'');
for(const unknown of [{...oldPlan,orderRef:undefined},{...oldPlan,booking:{...oldPlan.booking,sourceKind:'seasonal-workbook' as const}},
 {...oldPlan,booking:{...oldPlan.booking,labelPrice:''}},{...oldPlan,booking:{...oldPlan.booking,labelPrice:'0'}}]){
 assert.equal(paidUnitPrice(unknown),'');
 assert.equal(bookingProjection(unknown).estimateCents,null);
 assert.equal(purchasePaymentProgress(unknown).outstandingCents,null);
}
assert.throws(()=>amendBooking(planned,{action:'cancel',count:2,reason:'缺货'},1,'admin',planned.createdAt),/取消量/);
amendBooking(planned,{action:'cancel',count:2,reason:'无货'},0,'admin',planned.createdAt);
assert.equal(bookingProjection(planned).complete,true);
assert.equal(bookingProjection(planned).received,0);
assert.deepEqual(bookingProjection(planned).calendar,[]);

const partialLedger={...oldPlan,booking:{...oldPlan.booking,checkedCents:71000,checkedQuantity:1,settled:1},
 paymentRecords:[{id:'payment-557498e9-afae-4049-9cdd-be94abd18056',kind:'payment' as const,amountCents:71000,recordedBy:'admin',
  note:'历史分摊',recordedAt:oldPlan.createdAt,occurredAt:oldPlan.createdAt}]};
validate({...state,purchases:[partialLedger]});
const partialMoney=purchasePaymentProgress(partialLedger);
assert.deepEqual([partialMoney.paidCents,partialMoney.totalCents,partialMoney.outstandingCents],[71000,null,null]);
assert.throws(()=>purchasePaymentProgress({...partialLedger,paymentOpeningBalanceCents:200000}),/累计付款/);

const precise={...planned,count:3,purchasePrice:'33.33',booking:{...planned.booking,originalQuantity:3,cancelled:0,settled:0,lineAmountCents:10000}};
assert.equal(purchasePaymentProgress(precise).totalCents,10000);
assert.equal(bookingProjection(precise).originalEstimateCents,10000);
const {orderPaymentSnapshot}=await import('../lib/order-payment');
assert.equal(orderPaymentSnapshot([precise],new Map([[precise.beerId,'正常人']])).lines[0].amountCents,10000);
const unknownAmount={...precise,purchasePrice:'',booking:{...precise.booking,lineAmountCents:null,labelPrice:''}};
assert.equal(purchasePaymentProgress(unknownAmount).totalCents,null);
assert.ok(orderPaymentSnapshot([unknownAmount],new Map([[precise.beerId,'正常人']])).blockers.length);
const {recognizedLine}=await import('../lib/preorder-recognition');
assert.equal(recognizedLine({name:'正常人',brewery:'',count:'3',liters:'20',purchasePrice:'',labelPrice:'',lineAmount:'100'},state.beers,false).lineAmount,'100');
const {imageBeerMatch}=await import('../lib/preorder-recognition');
for(const beer of state.beers){
 const match=imageBeerMatch({name:beer.name,brewery:beer.brewery},state.beers,true);
 assert.equal(match.beerId,beer.id);
}
const catalogBeer=state.beers[0],identity={name:catalogBeer.name,brewery:catalogBeer.brewery};
assert.deepEqual(imageBeerMatch(identity,[catalogBeer,{...catalogBeer,id:'duplicate-master'}],true).recognizedBeer,identity);
const newIdentity={name:'合成全新酒款',brewery:'合成新酒厂'};
assert.deepEqual(imageBeerMatch(newIdentity,state.beers,true).newBeer,newIdentity);
assert.equal(imageBeerMatch(newIdentity,state.beers,false).newBeer,undefined);
