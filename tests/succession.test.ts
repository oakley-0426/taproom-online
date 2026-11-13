import assert from 'node:assert/strict';
import {initial,command,slots,reserves,type Beer} from '../lib/domain';
import {checkedPlanInput,successionRows,kegEligibility,claimKeys,type SuccessionPlan} from '../lib/succession';
const at='2026-10-30T08:00:00.000Z',today='2026-10-30',admin={id:'admin',name:'合成管理员'};
let state=initial('admin',at);const hazy:Beer={id:'hazy',name:'合成浑浊',brewery:'合成酒厂',style:'浑浊IPA',origin:'欧洲',abv:'6',tags:[]};state.beers.push(hazy,{...hazy,id:'sour',style:'酸啤',tags:[]});
const input=(slotId='C3',nextBeerId='hazy')=>({action:'save',revision:0,version:0,slotId,nextBeerId,expectedOn:'',liters:null,preparationDays:null,supply:null,confirmed:true,ruleConfirmed:true});
assert.equal(successionRows(state,[]).length,20);assert.equal(successionRows(state,[]).filter(r=>r.nextBeer).length,4);assert.equal(checkedPlanInput(input(),state,[],today,true).nextBeerId,'hazy');assert.equal(state.kegs.length,0);
assert.throws(()=>checkedPlanInput(input('A1'),state,[],today,true),/不符合/);assert.throws(()=>checkedPlanInput(input('D2','sour'),state,[],today,true),/不符合/);assert.throws(()=>checkedPlanInput({...input('A4'),ruleConfirmed:false},state,[],today,true),/人工确认/);
state=command(state,'receive',{beerId:'hazy',count:3,liters:20,produced:'2026-01-01',expires:'2027-01-01',arrived:today},admin,at).state;const k=state.kegs[0],slot=slots.find(s=>s.id==='C3')!;
assert.equal(kegEligibility(k,slot,'hazy',20,today),'');assert.equal(kegEligibility({...k,expires:''},slot,'hazy',20,today),'');assert.match(kegEligibility({...k,expires:'2026-01-01'},slot,'hazy',20,today),/过期/);assert.match(kegEligibility({...k,status:'hold'},slot,'hazy',20,today),/状态/);assert.match(kegEligibility({...k,status:'partial'},slot,'hazy',20,today),/余酒/);assert.equal(kegEligibility({...k,status:'partial',remaining:'未知'},slot,'hazy',20,today,true),'');
const plan:SuccessionPlan={_id:'C3',id:'succession-test',slotId:'C3',version:1,nextBeerId:'hazy',expectedOn:'',liters:20,preparationDays:null,supply:{kind:'keg',kegId:k.id,adoptPartial:false,reason:''},reviewReason:'',createdAt:at,createdBy:'admin',updatedAt:at,updatedBy:'admin',history:[],mutations:[]};
assert.throws(()=>checkedPlanInput({...input('C4'),supply:plan.supply,liters:20},state,[plan],today,true),/已保障/);assert.deepEqual(claimKeys(plan,state),['keg:'+k.id]);
const partialState={...state,kegs:state.kegs.map((item,i)=>i===0?{...item,status:'partial' as const,remaining:'未知'}:item)},partialInput={...input(),supply:{kind:'keg',kegId:k.id,adoptPartial:true,reason:'管理员明确采用余酒，余量未知'}};assert.throws(()=>checkedPlanInput(partialInput,partialState,[],today,false),/管理员/);assert.equal(checkedPlanInput(partialInput,partialState,[],today,true).supply?.kind,'keg');
const oldReserves=reserves({...state,kegs:[{...k,status:'partial',slot:'C3'}]},'C3',today).length;assert.equal(oldReserves,1,'original partial-stock metric stays unchanged');
let rows=successionRows(state,[plan],[],[],[],[],today);assert.equal(rows.find(r=>r.slot.id==='C3')!.supplyStatus,'实物待明确分配至本位');assert.equal(rows.find(r=>r.slot.id==='C3')!.status,'待准备');
const purchase=command(state,'purchaseCreate',{beerId:'hazy',supplierId:'supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',logistics:'transit',liters:20,count:5,purchasePrice:'100'},admin,at);state=purchase.state;const p=state.purchases[0];state.kegs[0].purchaseId=p.id;p.receiptIds=[k.id];p.receivedAt=at;
const source={_id:'source',realm:'supplier',supplierId:'supplier',items:[{id:'line',status:'confirmed',purchaseId:p.id}],shipments:[{id:'batch',items:[{itemId:'line',count:2}]}]};
rows=successionRows(state,[{...plan,supply:{kind:'purchase',purchaseId:p.id,unit:2}}],[source],[],[],[],today);const r=rows.find(r=>r.slot.id==='C3')!;assert.deepEqual([r.purchases[0].reservedOutside,r.purchases[0].transitOutstanding,r.purchases[0].received],[3,1,1]);assert.equal(r.status,'待到货');assert.equal(r.timing.label,'接续日期待定');
rows=successionRows(state,[{...plan,supply:{kind:'purchase',purchaseId:p.id,unit:1}}],[source],[],[],[],today);assert.equal(rows.find(r=>r.slot.id==='C3')!.supplyStatus,'本采购已实收，待指定实物桶');assert.equal(claimKeys({...plan,supply:{kind:'purchase',purchaseId:p.id,unit:1}},state).some(key=>key.startsWith('keg:')),false,'quantity reservation never guesses a receipt keg');
console.log('PASS succession: 20 fixed slots, master-only selection, original match/manual/tag rules, independent unopened/partial/expiry eligibility, exclusive supply, 5/2/1 accounting, uncertain dates and explicit actual-keg adoption');

// Timing uses the supplier-wide reference and keeps supplier promises separate.
const {supplierDeliveryAnalysis}=await import('../lib/supplier-delivery');
const {successionHistoricalReference,successionShipmentTiming}=await import('../lib/succession-db');
const referenceSources:any[]=[],referencePurchases:any[]=[],referenceKegs:any[]=[];
for(let i=0;i<5;i++){
 const id='reference-'+i,shipmentId='reference-shipment-'+i,kegId='reference-keg-'+i;
 referencePurchases.push({id,createdAt:'2026-10-01T00:00:00Z',receiptIds:[kegId],count:1});referenceKegs.push({id:kegId,arrived:'2026-10-08'});
 referenceSources.push({_id:'reference-source-'+i,supplierId:'reference-supplier',items:[{id,purchaseId:id,fields:{}}],shipments:[{id:shipmentId,shippedOn:'2026-10-03',items:[{itemId:id,count:1}]}],receiptLinks:[{purchaseId:id,itemId:id,shipmentId,kegIds:[kegId]}]});
}
const four=successionHistoricalReference(supplierDeliveryAnalysis(referenceSources.slice(0,4),referencePurchases,referenceKegs,today)),five=successionHistoricalReference(supplierDeliveryAnalysis(referenceSources,referencePurchases,referenceKegs,today));
assert.equal(four.selectedReference,null);assert.equal(five.selectedWindow,'recent90');assert.deepEqual([five.all.samples,five.all.independentBatches,five.selectedReference?.min,five.selectedReference?.max],[5,5,5,5]);
const timingBatch={shippedOn:today,latestExpectedMinOn:'2026-11-01',latestExpectedMaxOn:'2026-11-02',fullOn:'',canceled:false,overdue:false,issues:[]};
assert.equal(successionShipmentTiming('2026-11-03',1,timingBatch,four,today).label,'预计来得及','insufficient history keeps the existing supplier estimate judgment');
assert.match(successionShipmentTiming('2026-11-03',1,timingBatch,four,today).basis,/样本不足.*4个有效样本/);
const historicalLate=successionShipmentTiming('2026-11-03',1,timingBatch,five,today);assert.equal(historicalLate.label,'预计赶不上');assert.match(historicalLate.basis,/供应商本批最新预计.*历史整批运输.*实际发货日.*人工准备1天/);
const variable=structuredClone(five);variable.recent90.reference={min:3,max:5,method:'test'};variable.selectedReference=variable.recent90.reference;assert.equal(successionShipmentTiming('2026-11-03',1,timingBatch,variable,today).label,'时间偏紧');
const noPreparation=successionShipmentTiming('2026-11-03',null,timingBatch,five,today);assert.equal(noPreparation.label,'交期待核实');assert.equal(successionShipmentTiming('2026-11-03',1,{...timingBatch,overdue:true},five,today).label,'交期待核实');assert.equal(successionShipmentTiming('2026-11-03',1,timingBatch,five,today,true).label,'交期待核实');
const old=supplierDeliveryAnalysis(referenceSources,referencePurchases,referenceKegs,'2027-03-01'),oldReference=successionHistoricalReference(old);assert.equal(oldReference.recent90.samples,0);assert.equal(oldReference.selectedWindow,'all');assert.equal(oldReference.all.samples,5);
console.log('PASS succession timing: supplier-wide all/90-day independent-batch reference, 4/5 threshold, honest insufficient-data fallback, historical lateness/tightness, missing preparation/overdue guards and no promise overwrite');

// An elapsed manual date is a fact even when today's physical preparation is ready.
const {lifecycleBeerVersion,lifecyclePurchaseVersion}=await import('../lib/lifecycle');
const preparedState=structuredClone(state);preparedState.kegs[0].slot='C3';const cup={id:'ready-cup',name:'合成杯型'},preparedBeer=preparedState.beers.find(b=>b.id==='hazy')!,preparedPurchase=preparedState.purchases[0];
const life:any={id:'ready-lifecycle',version:1,pricingVersion:1,purchaseId:preparedPurchase.id,beerId:'hazy',purchaseVersion:lifecyclePurchaseVersion(preparedPurchase),supplierVersion:1,pricing:{storePrice:'45'},cup:{catalogCupId:cup.id,catalogCupName:cup.name},beerConfirmation:{snapshotHash:lifecycleBeerVersion(preparedBeer)},poster:{archiveId:'ready-poster',beerSnapshotHash:lifecycleBeerVersion(preparedBeer),pricingVersion:1,assets:{}}};
const pastReady=successionRows(preparedState,[{...plan,expectedOn:'2026-10-29'}],[],[life],[cup],[{_id:'supplier',name:'合成供应商',version:1}],today).find(row=>row.slot.id==='C3')!;assert.equal(pastReady.status,'可以接续');assert.equal(pastReady.timing.label,'时间偏紧');assert.match(pastReady.timing.basis,/^原预计接续日期已过，仍以实际接续为准/);
const pastUnknown=successionRows(preparedState,[{...plan,expectedOn:'2026-10-29'}],[],[],[cup],[],today).find(row=>row.slot.id==='C3')!;assert.equal(pastUnknown.timing.label,'交期待核实');assert.match(pastUnknown.timing.basis,/^原预计接续日期已过，仍以实际接续为准/);
const {successionPastTiming}=await import('../lib/succession');assert.equal(successionPastTiming({label:'预计来得及',basis:'历史参考新判断'},'2026-10-29',today).label,'时间偏紧');assert.equal(successionPastTiming(pastUnknown.timing,'2026-10-29',today).basis,pastUnknown.timing.basis,'past-date prefix is idempotent after the API timing calculation');
console.log('PASS past succession date: ready is tight, missing evidence stays uncertain, date fact survives later timing calculations without duplicate prefixes');
