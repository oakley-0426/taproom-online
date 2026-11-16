import assert from 'node:assert/strict';
import {test} from 'node:test';
import {purchaseOrderReceipt} from '../lib/purchase-order-receipt';
test('confirmed and replayed receipts preserve submitted line order',()=>{
 const body={result:{orderId:'order-1',purchaseIds:['purchase-b','purchase-a']},revision:4};
 assert.deepEqual(purchaseOrderReceipt(body,2),{orderId:'order-1',purchaseIds:['purchase-b','purchase-a'],revision:4});
 assert.deepEqual(purchaseOrderReceipt({...body,reused:true},2),purchaseOrderReceipt(body,2));
});
test('missing, malformed and partial receipts cannot advance or discard the frozen submission',()=>{
 const body={result:{orderId:'order-1',purchaseIds:['purchase-1']},revision:1};
 for(const value of [null,{}, {result:body.result}, {...body,revision:-1}, {...body,revision:1.5}, {...body,result:{...body.result,orderId:''}}, {...body,result:{...body.result,purchaseIds:[]}}, {...body,result:{...body.result,purchaseIds:[null]}}])assert.throws(()=>purchaseOrderReceipt(value,1),/完整保存回执/);
 assert.throws(()=>purchaseOrderReceipt(body,2),/完整保存回执/);
 assert.throws(()=>purchaseOrderReceipt({...body,result:{...body.result,purchaseIds:['same','same']}},2),/完整保存回执/);
});
