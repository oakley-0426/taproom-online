import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {prepareAssistantReceipt,type ReceiptDraft} from '../lib/system-assistant-receipt';
import {parseAssistantIntent,resolveAssistantIntent,type AssistantContext} from '../lib/system-assistant-tools';

const now='2026-11-03T04:00:00.000Z',actor={id:'continuity-synthetic-owner',name:'合成连续性测试',permissions:allPermissions};
function fixture():AssistantContext{
 let state=initial(actor.id,now);
 for(const [id,beerId,liters] of [['order-a','fixed-east',20],['order-b','fixed-east',30],['order-c','fixed-normal',20]] as const){
  state=command(state,'purchaseCreate',{beerId,supplierId:'synthetic-supplier',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:8,liters,logistics:'transit'},actor,now).state;
  state.purchases.at(-1)!.id=id;
 }
 return {state,permissions:allPermissions,now:Date.parse(now)};
}
function prepare(context:AssistantContext,turns:string[],args:Record<string,unknown>={},prior?:ReceiptDraft){
 const before=structuredClone(context.state),result=prepareAssistantReceipt({tool:'prepare_receipt',args},prior,context,{turns});
 assert.deepEqual(context.state,before,'receipt preparation cannot write business state');return result;
}
function batch(context:AssistantContext,turns:string[],count=5){
 const before=structuredClone(context.state),intent=parseAssistantIntent({tool:'plan_operations',args:{operations:[{action:'receive',beer:'跳东湖',count,liters:20,source:'direct'}]}});
 const result=resolveAssistantIntent(intent,{...context,turns});assert.deepEqual(context.state,before,'batch planning cannot write business state');return result;
}

test('direct intake plus refusal to associate a purchase establishes only direct source',()=>{
 const context=fixture(),text='跳东湖本次实际收到两桶，每桶20升，直接入库，不关联采购';
 const result=prepare(context,[text],{beer:'fixed-east',count:2,liters:20,source:'direct'});
 assert.equal(result.draft.source,'direct');assert.equal(result.draft.purchase,undefined);assert.equal(result.intent?.tool,'receive_stock');assert.equal(result.intent?.args.count,2);
 const first=prepare(context,['按采购 order-a 收货，本次实际收到两桶']);
 const switched=prepare(context,['按采购 order-a 收货，本次实际收到两桶','改为直接入库，不关联采购，每桶20升'],{source:'direct',liters:20},first.draft);
 assert.equal(switched.draft.source,'direct');assert.equal(switched.draft.purchase,undefined);assert.equal(switched.intent?.tool,'receive_stock');
 assert.equal(prepare(context,['按采购 order-a 收货，本次实际收到两桶','改为直接入库，不关联采购'],{source:'direct'},first.draft).draft.liters,undefined,'changing source must not carry the old order capacity into direct intake');
});
test('affirmative purchase association still conflicts with direct intake and questions remain uncertain',()=>{
 const context=fixture();
 for(const text of ['跳东湖实收两桶，每桶20升，直接入库，同时按采购收货','跳东湖实收两桶，每桶20升，直接入库，不关联采购，但同时按采购收货','跳东湖实收两桶，每桶20升，直接入库还是关联采购？']){
  const result=prepare(context,[text],{beer:'fixed-east',count:2,liters:20,source:'direct'});assert.equal(result.intent,undefined,text);assert.equal(result.draft.source,undefined,text);
 }
});
test('same-order continuation is not an alternative quantity',()=>{
 const context=fixture(),original='按采购 order-a 收货，本次实际收到四桶',first=prepare(context,[original]);
 for(const correction of ['刚才数量说错了，不是四桶，是三桶，还是原来这一笔','不是四桶，是三桶，还是原来这笔']){
  const result=prepare(context,[original,correction],{count:3},first.draft);assert.equal(result.intent?.args.count,3,correction);assert.equal(result.intent?.args.purchase,'order-a',correction);
 }
 for(const correction of ['三桶还是四桶','不是四桶，是三桶还是两桶','还是原来这一笔，但是三桶还是四桶'])assert.equal(prepare(context,[original,correction],{count:3},first.draft).intent,undefined,correction);
});
test('quantity denial keeps the known purchase selected through neutral follow-up',()=>{
 const context=fixture(),original='按采购 order-a 收货，本次实际收到两桶',first=prepare(context,[original]);
 for(const denial of ['这笔并没有收到两桶，具体实收数量还待核对','这笔采购并没有收到两桶','这笔订单没有收到两桶']){
  const turns=[original,denial],result=prepare(context,turns,{count:2},first.draft);
  assert.equal(result.draft.purchase,'order-a',denial);assert.equal(result.draft.count,undefined,denial);assert.equal(result.intent,undefined,denial);
  assert(!/选择.*采购|多笔.*采购/.test(result.questions.join(' ')),denial);
  const continued=prepare(context,[...turns,'继续核对'],{},result.draft);assert.equal(continued.draft.purchase,'order-a');assert.equal(continued.draft.count,undefined);
 }
});
test('explicit rejection of the purchase still withdraws its selection',()=>{
 const context=fixture(),original='按采购 order-a 收货，本次实际收到两桶',first=prepare(context,[original]);
 for(const rejection of ['不是这笔采购','不要这笔订单','取消关联这笔采购']){
  const result=prepare(context,[original,rejection],{},first.draft);assert.equal(result.draft.purchase,undefined,rejection);assert.equal(result.intent,undefined,rejection);
  assert.equal(prepare(context,[original,rejection,'继续核对'],{},result.draft).draft.purchase,undefined,rejection);
 }
});
test('order totals cannot borrow arrival words from a later clause or revive an unconfirmed arrival',()=>{
 const context=fixture();
 for(const text of ['跳东湖订单上订了5桶，当前并没有确认到货，别收货','跳东湖采购订了5桶，每桶20升，实收还未确认','订单上订了5桶，当前并没有确认到货，别收货']){
  assert.equal(batch(context,[text]).status,'needs_clarification',text);
  assert.equal(batch(context,['跳东湖实际到了5桶，每桶20升',text]).status,'needs_clarification','a latest withdrawal must also invalidate earlier receipt evidence');
 }
 assert.equal(batch(context,['跳东湖实际到了5桶，每桶20升']).status,'ready');
 assert.equal(batch(context,['跳东湖实际到了5桶，每桶20升','正常人当前并没有确认到货，别收正常人']).status,'ready','another named beer cannot withdraw this receipt');
});
test('trusted current purchase focus resolves a fresh same-name multi-order receipt',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}};
 const result=prepare(context,['当前这单实际到了2桶'],{purchase:'order-a',count:2});
 assert.equal(result.intent?.tool,'receive_purchase');assert.equal(result.intent?.args.purchase,'order-a');assert.equal(result.intent?.args.count,2);assert.equal(result.draft.liters,20);
});
test('explicit target, direct source, withdrawal and another beer take precedence over focus',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}};
 assert.equal(prepare(context,['改办采购 order-b 收货，本次实际收到2桶'],{purchase:'order-b',count:2}).intent?.args.purchase,'order-b');
 const direct=prepare(context,['跳东湖本次实际收到2桶，每桶20升，直接入库，不关联采购'],{purchase:'order-a',source:'direct',count:2,liters:20});assert.equal(direct.intent?.tool,'receive_stock');assert.equal(direct.draft.purchase,undefined);
 const cancelled=prepare(context,['取消关联这笔采购，本次实际收到2桶'],{purchase:'order-a',count:2});assert.equal(cancelled.draft.purchase,undefined);assert.equal(cancelled.intent,undefined);
 const other=prepare(context,['正常人本次实际收到2桶'],{beer:'fixed-normal',purchase:'order-a',count:2});assert.equal(other.intent?.args.purchase,'order-c');assert.notEqual(other.draft.purchase,'order-a');
});


test('explicit order withdrawals do not reuse a known draft or UI focus',()=>{
 for(const focused of [false,true]){
  const context={...fixture(),...(focused?{lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}}:{})},original='按采购 order-a 收货，本次实际收到两桶',first=prepare(context,[original]);
  for(const rejection of ['不是这单','不要订单 order-a','不按采购 order-a 收货','不是这笔采购了','不要这笔采购收货了','这张采购先不要收货','不用 order-a','订单 order-a 选错了','别收货']){
   const turns=[original,rejection],result=prepare(context,turns,{},first.draft);assert.equal(result.intent,undefined,rejection);assert.equal(result.draft.purchase,undefined,rejection);assert.equal(result.draft.count,2,'Known actual count is retained without executing a rejected order');
   const continued=prepare(context,[...turns,'继续核对'],{},result.draft);assert.equal(continued.intent,undefined,rejection+' neutral follow-up');assert.equal(continued.draft.purchase,undefined);assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:continued.draft}));
  }
 }
});
test('a known new order overrides rejection, while same-order quantity correction retains selection',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}},original='按采购 order-a 收货，本次实际收到两桶',first=prepare(context,[original]);
 const switched=prepare(context,[original,'不是这笔采购，是按采购 order-b 收货，本次实际收到三桶'],{purchase:'order-b',count:3},first.draft);assert.equal(switched.intent?.args.purchase,'order-b');assert.equal(switched.intent?.args.count,3);assert.equal(switched.draft.liters,30);
 for(const correction of ['不是这笔采购的5桶，是实际3桶，还是原来这笔','这笔订购总数不是8桶，是5桶']){const result=prepare(context,[original,correction],{count:3},first.draft);assert.equal(result.draft.purchase,'order-a',correction);if(correction.includes('实际3桶'))assert.equal(result.intent?.args.count,3,correction);else assert.equal(result.draft.count,2,'Changing only an order total cannot overwrite the explicitly reported actual count');}
});
test('explicit unknown order references never silently reuse page focus, including neutral continuation',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}};
 for(const text of ['按采购 order-missing 收货，本次实际收到2桶','采购订单 order-missing 本次实际到了2桶','按采购单 SYN-NOT-FOUND 收货，跳东湖实际收到2桶','改办另一张采购，本次实际到了2桶','换一张订单，这次实收2桶']){
  const result=prepare(context,[text],{purchase:text.includes('SYN-NOT-FOUND')?'SYN-NOT-FOUND':'order-missing',count:2});assert.equal(result.intent,undefined,text);assert.equal(result.draft.purchase,undefined,text);assert.equal(result.draft.count,2);assert(result.questions.length);const next=prepare(context,[text,'继续核对'],{},result.draft);assert.equal(next.intent,undefined);assert.equal(next.draft.purchase,undefined);
 }
 for(const text of ['当前订单20升，本次实际到了2桶','订单上订了5桶，本次实际收到2桶']){const result=prepare(context,[text],{purchase:text.includes('20')?'20':'5',count:2});assert.equal(result.intent?.args.purchase,'order-a',text);assert.equal(result.intent?.args.count,2,text);}
});
test('unlinked focused orders retain parseable facts and require the dedicated preparation link',()=>{
 const context=fixture(),purchase=context.state.purchases[0];purchase.beerId='';purchase.sourceItem={submissionId:'synthetic-source',itemId:'synthetic-item',libraryId:'',libraryVersion:0,beerName:'未关联的供应商酒款',brewery:'供应商酒厂',productVersion:'2026',packageSpec:'钢桶'};purchase.orderRef={id:'synthetic-order',number:'SYNTHETIC-ORDER',lineId:'synthetic-item'};
 const focused={...context,lifecycle:{plans:[],cups:[],selectedPurchaseId:purchase.id}},text='当前这单实际到了2桶',result=prepare(focused,[text],{purchase:purchase.id,count:2});assert.equal(result.intent,undefined);assert.equal(result.draft.purchase,purchase.id);assert.equal(result.draft.count,2);assert.equal(result.draft.liters,20);assert.equal(result.draft.beer,undefined);assert.match(result.questions.join(' '),/酒款准备页.*关联/);assert.equal(result.receipt?.beerName,purchase.sourceItem.beerName);assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:result.draft}));
 const continued=prepare(focused,[text,'继续核对'],{},result.draft);assert.equal(continued.intent,undefined);assert.equal(continued.draft.count,2);assert.equal(continued.draft.purchase,purchase.id);assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:continued.draft}));
});


test('negating selected-order fields never backtracks into cancelling the order identity',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}},original='按采购 order-a 收货，本次实际收到两桶，批次 old-batch，到货日期2026-11-01',first=prepare(context,[original],{batch:'old-batch',arrived:'2026-11-01'});
 for(const [correction,field] of [['不要这张订单的旧备注，只核对收货',''],['不用这张订单的批次，只核对收货','batch'],['不要这笔采购的旧到货日期，只核对收货','arrived'],['不要订单 order-a 的旧备注，只核对收货',''],['不用 order-a 的批次，只核对收货','batch'],['不要采购 order-a 的旧到货日期，只核对收货','arrived'],['先别提交，只核对这张订单',''],['不要这张订单的旧进货价，只核对收货',''],['不用 order-a 的成本，只核对收货','']] as const){
  const result=prepare(context,[original,correction],{},first.draft);assert.equal(result.draft.purchase,'order-a',correction);assert.equal(result.draft.count,2,correction);if(field)assert.equal(result.draft[field],undefined,correction);assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:result.draft}));
  const continued=prepare(context,[original,correction,'继续核对'],{},result.draft);assert.equal(continued.draft.purchase,'order-a',correction+' neutral follow-up');assert.equal(continued.draft.count,2);if(field)assert.equal(continued.draft[field],undefined);
 }
 for(const correction of ['不是这张订单的实收数量2桶','不是订单 order-a 的实收数量2桶','不是 order-a 的实收数量2桶']){const result=prepare(context,[original,correction],{},first.draft);assert.equal(result.draft.purchase,'order-a',correction);assert.equal(result.draft.count,undefined,correction);assert.equal(result.intent,undefined);assert(prepare(context,[original,correction,'继续核对'],{},result.draft).questions.length);}
 for(const rejection of ['这张订单不要了','这张订单选错了','取消关联这张订单','order-a 不要了','订单 order-a 选错了']){const result=prepare(context,[original,rejection],{},first.draft);assert.equal(result.draft.purchase,undefined,rejection);assert.equal(result.intent,undefined,rejection);}
});
test('unlinked orders retain an explicit differing actual capacity instead of silently adopting order capacity',()=>{
 const context=fixture(),purchase=context.state.purchases[0];purchase.beerId='';purchase.sourceItem={submissionId:'synthetic-source',itemId:'synthetic-item',libraryId:'',libraryVersion:0,beerName:'未关联供应商酒款',brewery:'合成酒厂',productVersion:'2026',packageSpec:'钢桶'};purchase.orderRef={id:'synthetic-order',number:'SYNTHETIC-ORDER',lineId:'synthetic-item'};
 const focused={...context,lifecycle:{plans:[],cups:[],selectedPurchaseId:purchase.id}},text='当前这单实际到了2桶，每桶30升',result=prepare(focused,[text],{purchase:purchase.id,count:2,liters:30});assert.equal(result.intent,undefined);assert.equal(result.draft.purchase,purchase.id);assert.equal(result.draft.count,2);assert.equal(result.draft.liters,30);assert.match(result.questions.join(' '),/30升.*20升/);assert.match(result.questions.join(' '),/酒款准备页.*关联/);assert.doesNotThrow(()=>parseAssistantIntent({tool:'prepare_receipt',args:result.draft}));
 const continued=prepare(focused,[text,'继续核对'],{},result.draft);assert.equal(continued.intent,undefined);assert.equal(continued.draft.liters,30);assert.equal(continued.draft.count,2);assert.equal(continued.draft.purchase,purchase.id);
});


test('explicit cancellation or unclear switch wins over a field-level refusal in the same clause',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}},original='按采购 order-a 收货，本次实际收到两桶',first=prepare(context,[original]);
 for(const text of ['不要这张订单的旧备注并取消关联这张订单','不用 order-a 的批次并取消关联 order-a','不要这张订单的旧备注并改办另一张采购','不用这张订单的批次并换一张订单','不用这张订单的批次并且这张订单不要了','不用 order-a 的批次并且 order-a 不要了','不要这张订单的旧备注但改按采购 order-b 收货']){const result=prepare(context,[original,text],{},first.draft);assert.equal(result.intent,undefined,text);assert.equal(result.draft.purchase,undefined,text);assert.equal(result.draft.count,2,text);const continued=prepare(context,[original,text,'继续核对'],{},result.draft);assert.equal(continued.intent,undefined);assert.equal(continued.draft.purchase,undefined);}
});
test('receipt quantity refusals keep order identity but withdraw the old actual count',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}},original='按采购 order-a 收货，本次实际收到两桶',first=prepare(context,[original]);
 for(const text of ['这张订单不收2桶','这张订单不要2桶了','order-a 不收2桶','订单 order-a 不要2桶了']){const result=prepare(context,[original,text],{},first.draft);assert.equal(result.draft.purchase,'order-a',text);assert.equal(result.draft.count,undefined,text);assert.equal(result.intent,undefined,text);const continued=prepare(context,[original,text,'继续核对'],{},result.draft);assert.equal(continued.draft.purchase,'order-a');assert.equal(continued.draft.count,undefined);assert.equal(continued.intent,undefined);}
 const total=prepare(context,[original,'这张订单的订购数量不是2桶，是5桶'],{},first.draft);assert.equal(total.draft.purchase,'order-a');assert.equal(total.draft.count,2,'A correction of ordered total is not a denial of actual receipt');
});
test('numeric order-number aliases cannot select an order from volume or ordered totals',()=>{
 const context=fixture();context.state.purchases[0].orderRef={id:'synthetic-a',number:'10',lineId:'a'};context.state.purchases[1].orderRef={id:'synthetic-b',number:'20',lineId:'b'};context.state.purchases[1].liters=20;const focused={...context,lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-a'}};
 for(const text of ['当前订单20升，本次实际到了2桶','订单上订了20桶，本次实际收到2桶','订单总数20桶，本次实际收到2桶']){const result=prepare(focused,[text],{purchase:'order-a',count:2});assert.equal(result.intent?.args.purchase,'order-a',text);assert.notEqual(result.draft.purchase,'order-b',text);assert.equal(result.draft.count,2,text);assert.equal(result.draft.liters,20,text);}
});
