import assert from 'node:assert/strict';
import {test} from 'node:test';
import {builtInTemplates} from '../lib/permissions';
import {initial} from '../lib/domain';
import {baseEditPermissions,canEditOrderBase,correctOrderBase,type BaseChange} from '../lib/order-base-edit';
import {purchaseOrders} from '../lib/purchase-orders';
import {purchasePaymentProgress,type Purchase} from '../lib/procurement';

const supplier={supplierId:'s',supplierName:'Supplier',supplierVersion:1,defaultSettlementTerms:'cash' as const};
function fixture(){
 const state=initial('owner'),at='2026-12-05T08:00:00Z';
 const p:Purchase={id:'p',...supplier,settlementTerms:'cash',beerId:state.beers[0].id,count:3,liters:20,purchasePrice:'10',paymentStatus:'paid',logistics:'arrived',futures:false,produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:['a','b','c'],orderRef:{id:'order',number:'A001',lineId:'1'},createdBy:'owner',createdAt:at,updatedAt:at,receivedAt:at};
 state.purchases.push(p);
 const change:BaseChange={orderId:'order',revision:1,orderDate:'2026-12-05',expectedArrival:'2026-12',orderNote:'备注',supplierId:'s',supplierVersion:1,lines:[{purchaseId:'p',beerId:p.beerId,count:3,liters:20,lineAmountCents:2801}]};
 return {state,p,change,apply:()=>correctOrderBase(state,purchaseOrders(state)[0],change,supplier,'owner',at,()=>'new')};
}
test('更正已付且已收货底单金额，保留真实付款与收货记录',()=>{
 const {p,apply}=fixture(),result=apply();
 assert.deepEqual(p.receiptIds,['a','b','c']);assert.equal(p.orderRef?.number,'A001');
 assert.equal(result.before[0].paidCents,3000);assert.equal(result.after[0].lineAmountCents,2801);
 assert.equal(purchasePaymentProgress(p).outstandingCents,-199);
});
test('底单拒绝少于实收桶数的更正',()=>{
 const {change,apply}=fixture();change.lines[0].count=2;assert.throws(apply,/桶数/);
});
test('底单允许开发人员、店主和有权限的店长，普通员工不能凭模板名或单项授权提权',()=>{
 const employee={permissions:baseEditPermissions,templateId:'employee'};
 assert.equal(canEditOrderBase(employee),false);assert.equal(canEditOrderBase({...employee,templateId:'manager'}),true);
 assert.equal(canEditOrderBase({...employee,isOwner:true}),true);
 assert.equal(canEditOrderBase({...employee,templateId:'developer'}),false);
 assert.equal(canEditOrderBase({templateId:'manager',permissions:['purchase.view']}),false);
 const developer={templateId:'developer',isOwner:false,isDeveloper:true,permissions:builtInTemplates.developer.permissions};
 assert.equal(canEditOrderBase(developer),true);
 assert.equal(canEditOrderBase({...developer,mustChangePassword:true}),false);
});
test('部分已付更正为小于已付时记录抵扣，历次实付记录保持不变',()=>{
 const {p,apply,change}=fixture();p.paymentStatus='unpaid';
 p.paymentRecords=[{id:'payment-00000000-0000-4000-8000-000000000001',kind:'payment',amountCents:1800,occurredAt:p.createdAt,recordedAt:p.createdAt,recordedBy:'owner',note:''}];
 const ledger=structuredClone(p.paymentRecords);change.lines[0].lineAmountCents=1500;apply();
 assert.deepEqual(p.paymentRecords,ledger);assert.equal(purchasePaymentProgress(p).outstandingCents,-300);assert.equal(p.purchasePrice,'10');
});
test('新增与移除未收明细保留原编号并保留取消凭据',()=>{
 const {p,change,state,apply}=fixture();p.paymentStatus='unpaid';p.receiptIds=[];p.logistics='reserved';p.receivedAt=null;
 change.lines[0].remove=true;change.lines.push({purchaseId:'',beerId:state.beers[1].id,count:2,liters:30,lineAmountCents:null});apply();
 assert.equal(p.booking?.cancelled,3);assert.equal(p.booking?.history.at(-1)?.kind,'cancel');
 assert.equal(state.purchases[1].orderRef?.number,'A001');assert.notEqual(state.purchases[1].orderRef?.lineId,p.orderRef?.lineId);
 assert.equal(purchasePaymentProgress(state.purchases[1]).totalCents,null);assert.equal(state.kegs.length,0);
});
