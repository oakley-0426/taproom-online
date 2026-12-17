import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,type Beer} from '../lib/domain';
import {parseManualBeerImage} from '../lib/manual-beer-image';
import {imageBeerMatch,recognizedLine,suggestedImageBeers} from '../lib/preorder-recognition';
import {validOrderAction,type OrderAction} from '../lib/order-actions';
import {correctSourceLine} from '../lib/order-base-edit';
import {purchaseOrders} from '../lib/purchase-orders';
import {orderDelivery} from '../lib/order-delivery';
import {purchasePaymentProgress,type Purchase} from '../lib/procurement';

const row=(name:string,count='')=>({name,count,packaging:'keg',brewery:'',liters:'',labelPrice:'',purchasePrice:''});
test('聊天简写按原文还原漏行、错量、数字版本和重复明细，空值不猜测',()=>{
 const chatLines=['山谷1桶','清泉 两桶','黑啤一桶','金色 1984 × 3桶','FOX2桶','山谷十五桶'];
 const parsed=parseManualBeerImage({rows:[row('山谷','2'),row('黑啤','1')],chatLines});
 assert.deepEqual(parsed.rows.map(r=>[r.name,r.count]),[['山谷','1'],['清泉','2'],['黑啤','1'],['金色 1984','3'],['FOX','2'],['山谷','15']]);
 assert.deepEqual(parsed.rows.map(r=>r.chatText),chatLines);
 for(const r of parsed.rows){
  const mapped=recognizedLine(r,[],true);
  assert.equal(mapped.lineAmount+mapped.liters+mapped.beerId,'');assert.equal(mapped.newBeer,undefined);
  assert.equal(mapped.recognizedBeer?.name,r.name);
 }
});
test('询价、撤销、混合单位、转账和异常输入不能覆盖结构化订单',()=>{
 for(const text of ['山谷2.5桶','山谷0桶','山谷101桶','山谷2桶改成1桶','山谷1桶？','取消山谷1桶','共计合计5桶','山谷20L 1桶','山谷￥50元 1桶','山谷两瓶1桶','库存山谷1桶','山谷19842桶']){
  assert.deepEqual(parseManualBeerImage({rows:[],chatLines:[text]}).rows,[],text);
 }
 const order={supplierName:'供货方',orderAmount:'30.02',rows:[{...row('山谷','2'),liters:'10',purchasePrice:'15.01'}]};
 assert.deepEqual(parseManualBeerImage({...order,chatLines:['山谷3桶']}),parseManualBeerImage(order));
 const other={rows:[{...row('山谷','2'),packaging:'other'}]};
 assert.deepEqual(parseManualBeerImage({...other,chatLines:['山谷3桶']}),parseManualBeerImage(other));
 assert.equal(parseManualBeerImage({rows:[row('新酒','1')],chatLines:['另一款2桶']}).rows[0].name,'新酒');
 for(const bad of [true,['山谷1桶\n'],Array(21).fill('山谷1桶'),['山'.repeat(281)]]){
  assert.throws(()=>parseManualBeerImage({rows:[],chatLines:bad}));
 }
});
test('简称及风格只推荐，供应商历史提升排序，相同名字不同酒厂需人工选择',()=>{
 const beers=[['a','春风 黑拉格','春风'],['b','月亮黑生','月亮'],['c','黑麦啤酒','山谷'],['d','山谷 1984 金色','山谷'],['e','山谷 1984 金色','河流']]
  .map(([id,name,brewery])=>({id,name,brewery,style:'待分类'} as Beer));
 const dark=row('黑啤'),linked=new Set(['b']);
 assert.deepEqual(suggestedImageBeers(dark,beers,linked).map(c=>c.beer.id),['b','a']);
 assert.equal(imageBeerMatch(dark,beers,true).newBeer,undefined);
 assert.equal(imageBeerMatch(dark,[{...beers[0],name:'黑啤'}],true).beerId,'');
 assert.equal(imageBeerMatch(row('山谷 1984 金色'),beers,true).beerId,'');
 assert.equal(imageBeerMatch({...row('山谷 1984 金色'),brewery:'河流'},beers,true).beerId,'e');
 assert.equal(suggestedImageBeers({...dark,brewery:'其他厂'},beers,linked).length,0);
});
test('快捷入库只接收本单明细标识，不能带入修改桶数、无效金额或重复行',()=>{
 const common={orderId:'o',actorId:'u',revision:1};
 const receive={...common,action:'receive',mode:'all',purchaseIds:['p1','p2']};
 const edit={...common,action:'editLine',line:{purchaseId:'p1',beerId:'b',liters:20,count:2,lineAmountCents:300}};
 const valid=(value:unknown)=>validOrderAction(value as OrderAction);
 assert(valid(receive)&&valid(edit));
 for(const bad of [null,{}, {...receive,count:1},{...receive,arrived:1},{...receive,purchaseIds:[]},{...receive,purchaseIds:['p1','p1']},{...receive,revision:1.5},
   ...[{count:0},{count:101},{count:1.1},{liters:0},{lineAmountCents:0},{lineAmountCents:1.3},{remove:true}].map(extra=>({...edit,line:{...edit.line,...extra}}))]){
  assert(!valid(bad));
 }
});
test('更正已收、已付明细保留实际成本和付款记录，禁止压低已收数量或修改规格',()=>{
 const state=initial('owner'),at='2026-12-01T07:00:00Z';
 const p:Purchase={id:'p',supplierId:'s',supplierName:'供应商',supplierVersion:1,defaultSettlementTerms:'cash',settlementTerms:'cash',
  beerId:state.beers[0].id,count:2,liters:20,purchasePrice:'10',paymentStatus:'paid',logistics:'arrived',futures:false,produced:'',expires:'',
  arrived:'',batch:'',notes:'',receiptIds:['k1','k2'],createdBy:'owner',createdAt:at,updatedAt:at,receivedAt:at};
 state.purchases.push(p);
 const apply=(count=2,liters=20,amount:number|null=3000)=>correctSourceLine(state,purchaseOrders(state)[0],
  {purchaseId:p.id,beerId:p.beerId,liters,count,lineAmountCents:amount},at);
 assert.throws(()=>apply(1),/桶数/);assert.throws(()=>apply(2,30),/容量/);assert.throws(()=>apply(2,20,null),/进价/);
 apply();assert.equal(purchasePaymentProgress(p).paidCents,2000);
 assert.equal(purchasePaymentProgress(p).outstandingCents,1000);assert.deepEqual(p.receiptIds,['k1','k2']);assert.equal(state.kegs.length,0);
});
test('实物到货按原订单和桶号汇总，多批次分开显示，登记时间不能充当到货日',()=>{
 const p={id:'p',beerId:'b',liters:20,receiptIds:['1','2','3'],receivedAt:'2026-12-17T14:00:00Z',arrived:'2026-12-16',
  booking:{sourceKind:'seasonal-workbook',sourceLogistics:{recordId:'r',status:'到店',name:'清泉',beerId:'b',checkedAt:'2026-12-17T14:00:00Z'}}} as Purchase;
 const kegs=new Map(p.receiptIds.map(id=>[id,{id,beerId:'b',purchaseId:p.id,liters:20,arrived:'2026-12-13'}]));
 assert.equal(orderDelivery(p,kegs).actual,'2026-12-13');
 assert.equal(orderDelivery(p,kegs).checked?.status,'到店');
 kegs.get('2')!.arrived='2026-12-12';
 assert.equal(orderDelivery(p,kegs).actual,'2026-12-12 × 1 桶、2026-12-13 × 2 桶');
 kegs.get('3')!.purchaseId='other';kegs.get('2')!.arrived='2026-02-31';
 assert.equal(orderDelivery(p,kegs).actual,'2026-12-13 × 1 桶、2 桶日期待补');
 assert.equal(orderDelivery({...p,beerId:'b2'},kegs).checked,undefined);
 assert.equal(orderDelivery(p,new Map()).actual,'3 桶日期待补');
});
