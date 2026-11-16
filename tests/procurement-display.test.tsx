import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {initial} from '../lib/domain';
import type {Purchase} from '../lib/procurement';
import {allPermissions} from '../lib/permissions';
import {PurchasePaymentDetails,PurchaseReceiptSummary,PurchaseStatusTags} from '../app/procurement-display';

const require=createRequire(import.meta.url),originalCss=require.extensions['.css'];
require.extensions['.css']=()=>{};
const {default:ProcurementPanel}=require('../app/procurement-panel.tsx') as typeof import('../app/procurement-panel');
const {default:SuppliersPanel}=require('../app/suppliers-panel.tsx') as typeof import('../app/suppliers-panel');
const now='2026-10-21T08:00:00.000Z',state=initial('synthetic-display-owner',now);
const first:Purchase={id:'synthetic-line-one',beerId:state.beers[0].id,supplierId:'supplier-one',supplierName:'合成供应商甲',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',paymentStatus:'unpaid',logistics:'transit',futures:false,liters:20,count:5,purchasePrice:'',produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:['K-000001','K-000002'],createdAt:now,createdBy:'synthetic-display-owner',updatedAt:now,receivedAt:now,orderRef:{id:'synthetic-order',number:'合成多酒款订购单',lineId:'one'}};
const second:Purchase={...first,id:'synthetic-line-two',beerId:state.beers[1].id,supplierId:'supplier-two',supplierName:'合成供应商乙',paymentStatus:'paid',liters:30,count:1,receiptIds:[],receivedAt:null,orderRef:{...first.orderRef!,lineId:'two'}};
state.purchases=[first,second];
const before=structuredClone(state),originalFetch=globalThis.fetch;
let requests=0,commands=0;
globalThis.fetch=async()=>{requests++;throw Error('Display checks must not contact any API or service.');};
try{
 const firstPayment=renderToStaticMarkup(<PurchasePaymentDetails item={first} beer={state.beers[0]}/>);
 const secondPayment=renderToStaticMarkup(<PurchasePaymentDetails item={second} beer={state.beers[1]}/>);
 for(const html of [firstPayment,secondPayment]){
  assert.match(html,/合成多酒款订购单/);
  assert.match(html,/只修改本条明细；物流与收货进度不变/);
 }
 assert(firstPayment.includes(state.beers[0].name));
 assert.match(firstPayment,/合成供应商甲/);assert.match(firstPayment,/synthetic-line-one/);
 assert.match(firstPayment,/5 桶 × 20 L/);assert.match(firstPayment,/未付 → 已付/);
 assert(secondPayment.includes(state.beers[1].name));
 assert.match(secondPayment,/合成供应商乙/);assert.match(secondPayment,/synthetic-line-two/);
 assert.match(secondPayment,/1 桶 × 30 L/);assert.match(secondPayment,/已付 → 未付/);
 assert.doesNotMatch(firstPayment,/synthetic-line-two|合成供应商乙/,'same order number must not hide which purchase line is being changed');
 const {orderRef:_,...legacy}=first;
 const legacyPayment=renderToStaticMarkup(<PurchasePaymentDetails item={legacy}/>);
 assert.match(legacyPayment,/<dt>订购单号<\/dt><dd>未提供<\/dd>/,'a legacy line ID is not presented as a verified external order number');
 assert.match(legacyPayment,/<dt>采购明细号<\/dt><dd>synthetic-line-one<\/dd>/);

 const statuses=renderToStaticMarkup(<PurchaseStatusTags item={first}/>);
 assert.match(statuses,/<small>收货<\/small><span[^>]*>部分到货<\/span>/);
 assert.match(statuses,/<small>物流<\/small><span[^>]*>在途（店外）<\/span>/);
 assert.match(statuses,/<small>付款<\/small><span[^>]*>未付<\/span>/,'unpaid is independent of a partial transit delivery');
 const dates={produced:'',expires:'',arrived:'',batch:''};
 const partial=renderToStaticMarkup(<PurchaseReceiptSummary item={first} count={1} dates={dates}/>);
 assert.match(partial,/<dt>本次新增桶号<\/dt><dd>1 个<\/dd>/);
 assert.match(partial,/<dt>确认后累计已收<\/dt><dd>3 桶<\/dd>/);
 assert.match(partial,/<dt>确认后剩余未收<\/dt><dd>2 桶<\/dd>/);
 assert.match(partial,/余量仍在店外，原物流状态不变/);
 assert.match(partial,/<dt>本次实际到货日期<\/dt><dd>未填写<\/dd>/,'unknown actual dates are not replaced by the order date or today');
 assert.match(partial,/付款仍为未付，收货不改变付款状态/);
 assert.match(partial,/效期未知保持未填写，已知过期不能上枪/);
 const complete=renderToStaticMarkup(<PurchaseReceiptSummary item={first} count={3} dates={dates}/>);
 assert.match(complete,/本次收齐，本条明细标记为已到店/);
 assert.match(complete,/<dt>确认后剩余未收<\/dt><dd>0 桶<\/dd>/);

 const panel=renderToStaticMarkup(<ProcurementPanel state={state} revision={1} me={{id:'synthetic-display-owner',permissions:allPermissions}} busy={false} act={async()=>{commands++;return null;}} onImportCommitted={()=>false}/>);
 assert.doesNotMatch(panel,/class="purchase-list"/,'full-access workspace must not duplicate all purchases below the order list');
 assert.match(panel,/导入 \/ 补录/,'registration remains accessible separately from the order list');
 assert.match(panel,/aria-controls="orders-import-tools"/);
 const fallback=renderToStaticMarkup(<ProcurementPanel state={state} revision={1} me={{id:'synthetic-limited-owner',permissions:['purchase.view']}} busy={false} act={async()=>{commands++;return null;}} onImportCommitted={()=>false}/>);
 assert.match(fallback,/显示 2 \/ 2 条订购明细/,'restricted users retain the existing permission-filtered purchase view');
 assert.match(fallback,/已收齐明细/);assert.match(fallback,/未付明细/);
 const tabs=fallback.match(/role="tablist"[\s\S]*?<\/div>/)?.[0]||'';
 assert.doesNotMatch(tabs,/登记|补录|单据信息核对/,'registration is separate from receiving-status filters');
 assert.match(fallback,/id="procurement-register"[^>]*aria-expanded="false"/);
 const suppliers=renderToStaticMarkup(<SuppliersPanel beers={state.beers}/>);
 assert(suppliers.indexOf('aria-label="搜索供应商"')<suppliers.indexOf('aria-label="供应商标签字典"'));
 assert.match(suppliers,/<details aria-label="供应商标签字典" class="supplier-label-dictionary">/,'the dictionary starts collapsed');
 assert.doesNotMatch(suppliers,/每12秒|原version/);
 assert.deepEqual(state,before,'displaying payment and receipt summaries must not mutate purchase or stock data');
 assert.equal(requests,0);assert.equal(commands,0);
 console.log('PASS procurement display: line-scoped payment, independent statuses, partial/complete receipt consequences, line counts and inert supplier dictionary');
}finally{
 globalThis.fetch=originalFetch;
 if(originalCss)require.extensions['.css']=originalCss;else delete require.extensions['.css'];
}
