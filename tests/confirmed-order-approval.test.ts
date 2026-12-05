import assert from 'node:assert/strict';
import {test} from 'node:test';
import {submitConfirmedOrder} from '../lib/confirmed-order-approval';

test('confirmed order forwards the original once and never submits changed, blocked or stale orders',async()=>{
 const original=globalThis.fetch;
 const input={receipt:{orderId:'order-a',revision:13,purchaseIds:['second','first']},lines:[{purchasePrice:'123.45',count:2,liters:20},{purchasePrice:'300',count:1,liters:30}],
 paymentDate:'2026-12-04',settlementTerms:'cash' as const,file:new File(['test'],'original.png',{type:'image/png'}),orderKey:'test-key'};
 try{
  for(const mode of ['ready','unbound','changed','version','unconfirmed','blocked','lost']){
   const calls:string[]=[];
   globalThis.fetch=async(url,init)=>{
    assert.equal(url,'/api/procurement/order-approvals');
    const data={order:{id:'order-a',paid:false,totalCents:54690,lines:[{purchaseId:'first',amountCents:30000,quantity:1,liters:30},{purchaseId:'second',amountCents:mode==='changed'?24691:24690,quantity:2,liters:20}]},
     invoice:{id:'inv',version:mode==='version'?2:1,status:mode==='unconfirmed'?'submitting':'matched',orderPayment:{orderId:'order-a',paymentDate:input.paymentDate,settlementTerms:input.settlementTerms}},capability:{ready:mode!=='unbound'},blockingReasons:mode==='blocked'?['订单已变化']:[]};
    if(init?.body instanceof FormData){
     calls.push('save');assert.equal(init.body.get('revision'),'13');assert.equal(init.body.get('confirmed'),'true');
     assert.equal((init.body.get('file') as File).name,'original.png');
     assert.equal(new Headers(init.headers).get('Idempotency-Key'),'test-key-save');
     if(mode==='lost')throw Error('network');
    }else{
     assert.equal(mode,'ready');calls.push('submit');
     assert.deepEqual(JSON.parse(String(init?.body)),{action:'submit',orderId:'order-a',id:'inv',version:1,confirmed:true});
     data.invoice.status='submitted';
    }
    return Response.json(data);
   };
   if(['changed','version','unconfirmed','lost'].includes(mode))await assert.rejects(submitConfirmedOrder(input));
   else await submitConfirmedOrder(input);
   assert.deepEqual(calls,mode==='ready'?['save','submit']:['save']);
  }
 }finally{globalThis.fetch=original;}
});
