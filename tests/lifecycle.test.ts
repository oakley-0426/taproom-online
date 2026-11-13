import assert from 'node:assert/strict';
import {lifecycleContainer,lifecycleCup,lifecyclePosterDraft,lifecyclePricing,lifecyclePurchaseVersion,lifecycleValidity} from '../lib/lifecycle';
import type {Purchase} from '../lib/procurement';
const purchase={id:'order-exact',beerId:'fixed-normal',supplierId:'supplier',supplierVersion:2,liters:20,count:3,purchasePrice:'1000',createdAt:'2026-10-19T00:00:00Z'} as Purchase;
assert.equal(lifecycleContainer(20),'20L');assert.equal(lifecycleContainer(29.3),'29.3L');assert.equal(lifecycleContainer(10),null);
assert.equal(lifecyclePricing(purchase,'C330','none').storePrice,'53');
for(const [liters,purchasePrice] of [[20,'630'],[30,'945'],[29.3,'945']] as const){
 const lowPurchase={...purchase,liters,purchasePrice},result=lifecyclePricing(lowPurchase,'C330','none',{C330:'46.50',C375:'47',C440:'48',CAN:'49'});
 assert.equal(result.standardPriceSource,'low-cost');assert.equal(result.storePrice,'46.5');assert.equal(result.expiredMemberPrice,'47');assert.equal(result.canPrice,'49');assert.equal(result.prices!.C355,'45');
 assert.equal(lifecyclePricing(lowPurchase,'C375','none',{C440:'48'}).expiredMemberPrice,'48');
 assert.equal(lifecyclePricing(lowPurchase,'C330','none',null).storePrice,'45');
}
assert.equal(lifecyclePricing({...purchase,purchasePrice:'700'},'C330','85-percent',{C330:'46'}).storePrice,'46','source cost conversion happens before low-cost eligibility');
assert.throws(()=>lifecyclePricing(purchase,'C330','none',{C330:'46'}),/人工|修改|覆盖/);
for(const manualPrices of [{C330:'0'},{C330:0},{unknown:'45'},['45'],'45'])assert.throws(()=>lifecyclePricing({...purchase,purchasePrice:'630'},'C330','none',manualPrices));

assert.throws(()=>lifecyclePricing({...purchase,purchasePrice:''},'C330','none'),/进货价/);
assert.throws(()=>lifecyclePricing({...purchase,liters:10},'C330','none'),/规格/);
assert.throws(()=>lifecyclePricing({...purchase,purchasePrice:'1000.1'},'C330','none'),/档位/);
const version=lifecyclePurchaseVersion(purchase);
assert.equal(lifecyclePurchaseVersion({...purchase,paymentStatus:'paid',logistics:'arrived',receiptIds:['K-000001'],updatedAt:'later',receivedAt:'later'}),version);
for(const change of [{purchasePrice:'1001'},{liters:30},{count:4},{beerId:'fixed-chat'},{supplierVersion:3}])assert.notEqual(lifecyclePurchaseVersion({...purchase,...change}),version);
assert.deepEqual(lifecycleCup('C330','existing-id',[{id:'existing-id',name:'世涛杯'}]),{pricingCupId:'C330',catalogCupId:'existing-id',catalogCupName:'世涛杯'});
assert.throws(()=>lifecycleCup('C330','existing-id',[{id:'existing-id',name:'人工杯'}]),/尚无明确对应/);
assert.throws(()=>lifecycleCup('C330','世涛杯',[{id:'existing-id',name:'世涛杯'}]),/现有资料杯型/);
assert.throws(()=>lifecycleCup('C440','existing-id',[{id:'existing-id',name:'杯'}]),/人工选择/);
assert.throws(()=>lifecyclePosterDraft({templateConfirmed:false}),/人工核对/);
assert.throws(()=>lifecyclePosterDraft({templateConfirmed:true,artwork:'data:image/png;base64,abc'}),/原件引用/);
assert.equal(lifecyclePosterDraft({templateConfirmed:true,artwork:''}).templateConfirmed,true);
console.log('PASS: low-cost source prices and manual validation, exact order source, unsupported capacity, explicit cup ID mapping, receipt/payment independence, and restorable poster reference validation.');
