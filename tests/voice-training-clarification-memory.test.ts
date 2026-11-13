import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {receiptClarificationMemory,singleReceiptOperationMemory} from '../lib/assistant-receipt-continuity';
import {prepareAssistantReceipt} from '../lib/system-assistant-receipt';
const now='2026-11-03T04:00:00.000Z',actor={id:'memory-synthetic-owner',name:'合成保留测试',permissions:allPermissions};
function fixture(){let state=initial(actor.id,now);for(const liters of [20,30])state=command(state,'purchaseCreate',{beerId:'fixed-east',supplierId:'synthetic-supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:5,liters,logistics:'transit'},actor,now).state;return {state,permissions:allPermissions,now:Date.parse(now)};}
test('an order-selection clarification retains explicit receipt facts without executable intent',()=>{
 const context=fixture(),before=structuredClone(context.state),text='跳东湖实际到了2桶，先核对，不要提交';
 const memory=receiptClarificationMemory(text,[text],context);
 assert.equal(memory?.draft.count,2);assert.equal(memory?.draft.beer,'fixed-east');assert.equal(memory?.draft.purchase,undefined);assert.equal(memory?.choices?.length,3);
 assert(!Object.hasOwn(memory!,'intent'));assert(!Object.hasOwn(memory!,'proposal'));assert.deepEqual(context.state,before);
});
test('a uniquely known focus still produces draft memory only while the model is clarifying',()=>{
 const context=fixture(),purchaseId=context.state.purchases[0].id,text='当前这单实际到了2桶';
 const memory=receiptClarificationMemory(text,[text],{...context,lifecycle:{plans:[],cups:[],selectedPurchaseId:purchaseId}});
 assert.equal(memory?.draft.purchase,purchaseId);assert.equal(memory?.draft.count,2);assert(!Object.hasOwn(memory!,'intent'));
});
test('ordinary queries, unconfirmed quantities and read-only actors do not create receipt memory',()=>{
 const context=fixture();for(const text of ['只查询跳东湖库存','跳东湖到了两桶吗','跳东湖并没有收到两桶'])assert.equal(receiptClarificationMemory(text,[text],context),undefined,text);
 const text='跳东湖实际到了2桶';assert.equal(receiptClarificationMemory(text,[text],{...context,permissions:['purchase.view','beer.view']}),undefined);
});
test('a clarification withdraws denied quantity and keeps the order and hand-entered fields',()=>{
 const context=fixture(),purchaseId=context.state.purchases[0].id;
 const prior={beer:'fixed-east',source:'purchase' as const,purchase:purchaseId,count:2,liters:context.state.purchases[0].liters,produced:'2026-10-01',batch:'手填批次'};
 const original=structuredClone(prior),first=`采购 ${purchaseId} 本次实际收到2桶`,denied='其实没有收到2桶，数量还不能确定，不要提交。';
 const withdrawn=receiptClarificationMemory(denied,[first,denied],context,prior);
 assert.equal(withdrawn?.draft.count,undefined);assert.equal(withdrawn?.receipt?.actualCount,undefined);
 assert.equal(withdrawn?.draft.purchase,purchaseId);assert.equal(withdrawn?.draft.produced,'2026-10-01');assert.equal(withdrawn?.draft.batch,'手填批次');
 const continued=receiptClarificationMemory('继续核对',[first,denied,'继续核对'],context,withdrawn!.draft);
 assert.equal(continued?.draft.count,undefined);assert.equal(continued?.draft.purchase,purchaseId);assert(!Object.hasOwn(continued!,'intent'));assert.deepEqual(prior,original);
});
test('explicit corrections and object changes refresh clarification data without an executable suggestion',()=>{
 const context=fixture(),purchaseId=context.state.purchases[0].id,first=`采购 ${purchaseId} 本次实际收到2桶`;
 const prior={beer:'fixed-east',source:'purchase' as const,purchase:purchaseId,count:2,liters:context.state.purchases[0].liters};
 const text='不是2桶，是3桶，还是原来这一笔';
 const changed=receiptClarificationMemory(text,[first,text],context,prior);
 assert.equal(changed?.draft.count,3);assert.equal(changed?.draft.purchase,purchaseId);assert(!Object.hasOwn(changed!,'intent'));
 const other='换一张订单，本次实际到了3桶，先核对';
 const switched=receiptClarificationMemory(other,[first,other],context,prior);
 assert.equal(switched?.draft.purchase,undefined);assert.equal(switched?.draft.count,3);assert(!Object.hasOwn(switched!,'intent'));
});


test('one successful direct receipt plan preserves verified fields for a later capacity-only correction',()=>{
 const context=fixture(),before=structuredClone(context.state),first='跳东湖直接入库2桶，每桶20升，只核对不要提交';
 const intent={tool:'plan_operations',args:{operations:[{action:'receive',beer:'fixed-east',source:'direct',count:2,liters:20}]}};
 const memory=singleReceiptOperationMemory(intent,context,{turns:[first]});
 assert.equal(memory?.draft.beer,'fixed-east');assert.equal(memory?.draft.count,2);assert.equal(memory?.draft.liters,20);assert.equal(memory?.draft.source,'direct');
 assert(!Object.hasOwn(memory!,'intent'));assert(!Object.hasOwn(memory!,'command'));assert(!Object.hasOwn(memory!,'proposal'));
 const original=structuredClone(memory),second='每桶容量更正为30升，数量不变，不要提交';
 const continued=prepareAssistantReceipt({tool:'prepare_receipt',args:{liters:30}},memory!.draft,context,{turns:[first,second]});
 assert.equal(continued.intent?.tool,'receive_stock');assert.equal(continued.intent?.args.count,2);assert.equal(continued.intent?.args.liters,30);assert.deepEqual(context.state,before);assert.deepEqual(memory,original);
});
test('single-operation memory never collapses multiple actions or trusts unsupported model facts',()=>{
 const context=fixture(),first='跳东湖直接入库2桶，每桶20升，只核对';
 const receive={action:'receive',beer:'fixed-east',source:'direct',count:5,liters:30};
 const memory=singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[receive]}},context,{turns:[first]});
 assert.equal(memory?.draft.count,2);assert.equal(memory?.draft.liters,20);
 for(const operations of [[receive,{action:'mount',beer:'fixed-east',tap:2}],[receive,receive],[{action:'finish',tap:1}]])assert.equal(singleReceiptOperationMemory({tool:'plan_operations',args:{operations}},context,{turns:[first]}),undefined);
 assert.equal(singleReceiptOperationMemory({tool:'query_inventory',args:{}},context,{turns:[first]}),undefined);
 assert.equal(singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[receive]}},{...context,permissions:['inventory.view']},{turns:[first]}),undefined);
 assert.throws(()=>singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[{...receive,confirmed:true}]}},context,{turns:[first]}));
 const uncertain='跳东湖是不是到了2桶，尚未核实';
 assert.equal(singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[receive]}},context,{turns:[uncertain]})?.draft.count,undefined);
});
test('one linked receipt operation retains its authoritative purchase and rejects lossy plan-only fields',()=>{
 const context=fixture(),purchaseId=context.state.purchases[0].id,first=`采购 ${purchaseId} 本次实际收到2桶，先核对`;
 const memory=singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[{action:'receive',purchase:purchaseId,count:5}]}},context,{turns:[first]});
 assert.equal(memory?.draft.purchase,purchaseId);assert.equal(memory?.draft.source,'purchase');assert.equal(memory?.draft.count,2);assert.equal(memory?.draft.liters,20);assert(!Object.hasOwn(memory!,'intent'));
 const unknown=singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[{action:'receive',purchase:purchaseId,wholeOrder:true}]}},context,{turns:[`采购 ${purchaseId} 先核对收货，数量还没核实`]});
 assert.equal(unknown,undefined,'wholeOrder cannot be collapsed into a draft that loses its semantics');
 for(const extra of [{slot:'A1'},{sameBeer:true},{reason:'保留这一说明'},{tap:2},{target:'K-000001'}])assert.equal(singleReceiptOperationMemory({tool:'plan_operations',args:{operations:[{action:'receive',purchase:purchaseId,count:2,...extra}]}},context,{turns:[first]}),undefined,'Plan-only fields require a full plan continuation capability');
});
