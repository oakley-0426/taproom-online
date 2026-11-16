import assert from 'node:assert/strict';
import test from 'node:test';
import {parseOrderPaymentForm,paymentDateValue,paymentAppFingerprint,orderPaymentValues} from '../lib/order-payment-form';
import {bookingApprovalProvider,SubmissionRejected} from '../lib/booking-approval-client';
import type {BookingInvoice} from '../lib/booking-invoice';
const definition=()=>({status:'ACTIVE',node_list:[{node_id:'n',name:'审批',node_type:'SEQUENTIAL',need_approver:false}],form:JSON.stringify([
 {id:'date',name:'支付日期',type:'date',required:true},
 {id:'terms',name:'结算方式',type:'radioV2',required:true,option:[{value:'cash',text:'现结'},{value:'monthly',text:'月结'}]},
 {id:'supplier',name:'常规供应商',type:'radioV2',required:true,option:[{value:'supplier-a',text:'合成供应商'}]},
 {id:'new',name:'新供应商信息',type:'input',required:false},
 {id:'image',name:'供应商出具的付款明细',type:'image',required:true},
 {id:'amount',name:'付款总额',type:'amount',required:true}])});
test('payment form preserves exact supplier, terms, RFC3339 date, currency and integer-cent amount',()=>{
 const form=parseOrderPaymentForm(definition());
 assert.deepEqual(orderPaymentValues(form,{paymentDate:'2026-11-15',settlementTerms:'cash',supplierName:'合成供应商',amountCents:12345},'file-a'),[
  {id:'date',type:'date',value:'2026-11-15T00:00:00+08:00'},
  {id:'terms',type:'radioV2',value:'cash'},
  {id:'supplier',type:'radioV2',value:'supplier-a'},
  {id:'image',type:'image',value:['file-a']},
  {id:'amount',type:'amount',currency:'CNY',value:123.45}]);
 assert.throws(()=>orderPaymentValues(form,{paymentDate:'2026-11-15',settlementTerms:'cash',supplierName:'相似供应商',amountCents:1},'file-a'),/唯一对应/);
 for(const date of ['2026-02-29','2026-13-01','2026-1-1','x'])assert.throws(()=>paymentDateValue(date));
 assert.equal(paymentDateValue('2024-02-29'),'2024-02-29T00:00:00+08:00');
});
test('definition changes, duplicate names, unsupported fields, inactive and selectable approvers are blocked',()=>{
 const change=(mutate:(fields:any[])=>void)=>{const d=definition(),f=JSON.parse(d.form);mutate(f);d.form=JSON.stringify(f);return d;};
 assert.throws(()=>parseOrderPaymentForm({...definition(),status:'INACTIVE'}),/未启用/);
 assert.throws(()=>parseOrderPaymentForm({...definition(),node_list:[{need_approver:true}]}),/自选/);
 assert.throws(()=>parseOrderPaymentForm(change(f=>f.push({id:'bank',name:'账号',type:'account',required:true}))),/字段/);
 assert.throws(()=>parseOrderPaymentForm(change(f=>f[1].name='支付日期')),/名称/);
 assert.throws(()=>parseOrderPaymentForm(change(f=>f[1].option.push({value:'cash',text:'现结'}))),/重复/);
 assert.throws(()=>parseOrderPaymentForm(change(f=>f[3].required=true)),/新供应商/);
 assert.notEqual(parseOrderPaymentForm(definition()).fingerprint,parseOrderPaymentForm(change(f=>f[4].id='changed-image')).fingerprint);
});
let serial=0;
const fixture=(scope='approval:instance approval:approval:readonly')=>{
 const env={FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'synthetic-order-'+(++serial),FEISHU_APP_SECRET:'synthetic',FEISHU_TENANT_KEY:'synthetic',FEISHU_PURCHASE_APPROVAL_CODE:'purchase',FEISHU_PAYMENT_APPROVAL_CODE:'payment'};
 let def=definition(),uploadCount=0,createCount=0,payload:any;
 const transport:typeof fetch=async (url,init)=>{
  const u=String(url);
  if(u.includes('/oauth/v3/token'))return Response.json({code:0,access_token:'synthetic',expires_in:7200,scope});
  if(u.includes('/approvals/payment'))return Response.json({code:0,data:def});
  if(u.includes('/file/upload')){uploadCount++;assert(init?.body instanceof FormData);return Response.json({code:0,data:{code:'file-1'}});}
  if(u.endsWith('/instances')){createCount++;payload=JSON.parse(String(init?.body));return Response.json({code:0,data:{instance_code:'instance-1'}});}
  throw Error('Unexpected URL');
 };
 const binding={openId:'ou_employee',appFingerprint:paymentAppFingerprint(env.FEISHU_APP_ID,env.FEISHU_TENANT_KEY)};
 const doc={_id:'invoice',supplierId:'supplier',supplierName:'合成供应商',name:'order.png',mimeType:'image/png',sha256:'hash',rows:[{id:'row',name:'酒款',liters:20,quantity:2,amountCents:12345,allocations:[{purchaseId:'p',quantity:2,amountCents:12345}]}],version:1,status:'matched',createdAt:'now',createdBy:'actor',updatedAt:'now',requestId:'stable-request',orderPayment:{orderId:'order',orderNumber:'PO-1',snapshotHash:'snapshot',paymentDate:'2026-11-15',settlementTerms:'cash',applicantId:'actor',applicantOpenId:binding.openId,appFingerprint:binding.appFingerprint,definitionFingerprint:parseOrderPaymentForm(def).fingerprint}} as BookingInvoice;
 return {env,binding,doc,provider:bookingApprovalProvider('actor',env,transport),counts:()=>({uploadCount,createCount,payload}),change:(d:ReturnType<typeof definition>)=>{def=d;}};
};
test('missing create scope and unlinked actor block before attachment upload',async()=>{
 const f=fixture('approval:approval:readonly');
 const status=await f.provider.inspectOrderPayment(f.binding);
 assert.equal(status.ready,false);assert.match(status.message,/权限/);
 await assert.rejects(()=>f.provider.create(f.doc,Uint8Array.of(1),new Map()),SubmissionRejected);
 assert.equal(f.counts().uploadCount,0);
 const g=fixture();const unlinked=await g.provider.inspectOrderPayment();assert.equal(unlinked.applicantMapped,false);
});
test('new order provider submits all required controls with frozen identity and stable request id',async()=>{
 const f=fixture();assert.equal((await f.provider.inspectOrderPayment(f.binding,{id:'supplier',name:'合成供应商'})).ready,true);
 assert.equal(await f.provider.create(f.doc,Uint8Array.of(1),new Map()),'instance-1');
 const c=f.counts();assert.equal(c.uploadCount,1);assert.equal(c.createCount,1);assert.equal(c.payload.open_id,f.binding.openId);assert.equal(c.payload.uuid,'stable-request');
 const form=JSON.parse(c.payload.form);assert.equal(form.length,5);assert.equal(form.find((f:any)=>f.id==='date').value,'2026-11-15T00:00:00+08:00');
});
test('changed definition, foreign actor/app binding, and PDF cannot upload or create',async()=>{
 for(const mode of ['definition','actor','app','pdf']){
  const f=fixture();
  if(mode==='definition'){const d=definition(),fields=JSON.parse(d.form);fields[4].id='changed';d.form=JSON.stringify(fields);f.change(d);}
  if(mode==='actor')f.doc.orderPayment!.applicantId='another';
  if(mode==='app')f.doc.orderPayment!.appFingerprint='another';
  if(mode==='pdf')f.doc.mimeType='application/pdf';
  await assert.rejects(()=>f.provider.create(f.doc,Uint8Array.of(1),new Map()),SubmissionRejected);
  assert.equal(f.counts().uploadCount,0);assert.equal(f.counts().createCount,0);
 }
});
