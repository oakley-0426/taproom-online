import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {AssistantToolError,assistantToolDefinitions,parseAssistantIntent,resolveAssistantIntent,type AssistantContext} from '../lib/system-assistant-tools';
import {prepareAssistantReceipt,type ReceiptDraft,type ReceiptSelection} from '../lib/system-assistant-receipt';
const now='2026-10-18T10:00:00.000Z',owner={id:'owner',name:'合成所有者',permissions:allPermissions};
function fixture(count=8,liters=30){let state=initial(owner.id,now);state=command(state,'purchaseCreate',{beerId:'fixed-east',supplierId:'synthetic-supplier',supplierName:'欧赐',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count,liters,logistics:'transit',paymentStatus:'unpaid'},owner,now).state;return {state,permissions:allPermissions} satisfies AssistantContext;}
function prepare(args:Record<string,unknown>,turns:string[],prior?:ReceiptDraft,context:AssistantContext=fixture(),selection?:ReceiptSelection){return prepareAssistantReceipt({tool:'prepare_receipt',args},prior,context,{turns,...(selection?{selection}:{})});}
function multiple(){const context=fixture();context.state.purchases[0].id='order-a';context.state.purchases.push({...context.state.purchases[0],id:'order-b',supplierId:'other-supplier',supplierName:'另一供应商'});return context;}
test('closed preparation schema accepts supplier and partial slots; unknown/accessor fields remain rejected',()=>{
 assert.deepEqual(parseAssistantIntent({tool:'prepare_receipt',args:{beer:'跳东湖',supplier:'欧赐',count:5}}).args,{beer:'跳东湖',supplier:'欧赐',count:5});
 assert(assistantToolDefinitions(['inventory.receive']).some(item=>item.function.name==='prepare_receipt'));
 assert.equal(resolveAssistantIntent({tool:'prepare_receipt',args:{}},fixture()).status,'needs_clarification');
 assert.throws(()=>parseAssistantIntent({tool:'receive_stock',args:{beer:'跳东湖',count:5}}),/liters/);
 for(const args of [{source:'guess'},{count:NaN},{liters:0},{count:1.5},{confirmed:true},{supplierId:'x'}])assert.throws(()=>prepare(args,['收到五桶跳东湖']),AssistantToolError);
 let evaluated=false;assert.throws(()=>prepareAssistantReceipt({tool:'prepare_receipt',get args(){evaluated=true;return {};}},undefined,fixture(),{turns:[]}));assert.equal(evaluated,false);
});
test('unique authorized order immediately previews actual five of eight, inherits stored spec and never writes',()=>{
 const context=fixture(),before=structuredClone(context.state),result=prepare({count:8,liters:20},['收到五桶跳东湖'],undefined,context);
 assert.deepEqual(result.intent,{tool:'receive_purchase',args:{purchase:context.state.purchases[0].id,count:5}});assert.equal(result.draft.liters,30);assert.equal(result.receipt?.actualCount,5);assert.equal(result.receipt?.orderedCount,8);assert.equal(result.receipt?.remainingCount,8);assert.deepEqual(context.state,before);
});
test('zero matching orders offer direct intake and require an explicit capacity without default20',()=>{
 const context=fixture();context.state.purchases=[];const first=prepare({beer:'fixed-east',count:5,liters:20,source:'direct'},['收到五桶跳东湖'],undefined,context);assert.equal(first.intent,undefined);assert.equal(first.draft.liters,undefined);assert(first.choices?.some(choice=>choice.selection.source==='direct'));
 const direct=prepare({},['收到五桶跳东湖','已选择候选对象'],first.draft,context,{turn:1,source:'direct'});assert.equal(direct.intent,undefined);assert(direct.receipt?.missingFields.includes('liters'));assert.match(direct.questions.join(''),/每桶多少升/);
 const complete=prepare({},['收到五桶跳东湖','已选择候选对象','每桶容量29.3升'],direct.draft,context,{turn:1,source:'direct'});assert.deepEqual(complete.intent,{tool:'receive_stock',args:{beer:'fixed-east',count:5,liters:29.3}});
});
test('multiple orders expose progress and permission-visible labels; model ID cannot resolve ambiguity',()=>{
 const context=multiple(),first=prepare({purchase:'order-b',source:'purchase'},['收到五桶跳东湖'],undefined,context);assert.equal(first.intent,undefined);assert.equal(first.draft.purchase,undefined);assert.equal(first.choices?.length,3);assert.match(first.choices![0].label,/order-a.*欧赐.*30L.*订购8\/已收0\/未收8/);
 const chosen=prepare({},['收到五桶跳东湖','已选择候选对象'],first.draft,context,{turn:1,source:'purchase',purchaseId:'order-b'});assert.deepEqual(chosen.intent,{tool:'receive_purchase',args:{purchase:'order-b',count:5}});
});
test('signed object choices never provide quantity, date or source facts through labels or beer names',()=>{
 const context=multiple();context.state.beers.find(beer=>beer.id==='fixed-east')!.name='收到八桶';const first=prepare({},['本次实际收到五桶'],undefined,context);assert.equal(first.draft.count,5);
 const chosen=prepare({},['本次实际收到五桶','已选择候选对象'],first.draft,context,{turn:1,source:'purchase',purchaseId:'order-a'});assert.equal(chosen.intent?.args.count,5);assert.equal(chosen.draft.count,5);
});
test('order quantities are not actual receipts; actual clause wins independently of ordered quantities',()=>{
 for(const text of ['跳东湖订购5桶','跳东湖订单5桶','跳东湖采购单五桶']){const result=prepare({count:5},[text]);assert.equal(result.draft.count,undefined,text);assert.equal(result.intent,undefined);assert(result.receipt?.missingFields.includes('count'));}
 for(const text of ['跳东湖订单5桶，实际到了2桶','跳东湖订单5桶实际到了2桶'])assert.equal(prepare({count:5},[text]).intent?.args.count,2,text);
 assert.equal(prepare({},['跳东湖采购收货']).draft.count,undefined);
});
test('partial progress bounds actual receipts and only valid pending logistics are selected',()=>{
 const context=fixture();context.state.purchases[0].receiptIds=['K-1','K-2','K-3','K-4','K-5'];let result=prepare({},['收到三桶跳东湖'],undefined,context);assert.equal(result.intent?.args.count,3);assert.equal(result.receipt?.receivedCount,5);assert.equal(result.receipt?.remainingCount,3);
 result=prepare({},['收到五桶跳东湖'],undefined,context);assert.equal(result.intent,undefined);assert.match(result.questions.join(''),/超过订单未收3/);
 for(const logistics of ['cancelled','unapproved','unknown']){context.state.purchases[0].logistics=logistics as any;result=prepare({},['收到三桶跳东湖'],undefined,context);assert.equal(result.intent,undefined);assert(!result.choices?.some(choice=>choice.selection.purchaseId));}
});
test('supplier and exact order references filter real candidates, with no supplier use or disclosure without permission',()=>{
 const context=multiple();assert.equal(prepare({supplier:'欧赐'},['收到五桶跳东湖，供应商欧赐'],undefined,context).intent?.args.purchase,'order-a');assert.equal(prepare({},['采购 order-b 收货，实际收到五桶'],undefined,context).intent?.args.purchase,'order-b');
 const restricted={...context,permissions:context.permissions.filter(permission=>permission!=='supplier.view')};assert.throws(()=>prepare({supplier:'欧赐'},['收到五桶跳东湖，供应商欧赐'],undefined,restricted),(error:unknown)=>error instanceof AssistantToolError&&error.code==='FORBIDDEN');const result=prepare({},['收到五桶跳东湖，供应商欧赐'],undefined,restricted);assert.equal(result.intent,undefined);assert(!JSON.stringify(result).includes('欧赐'));assert(!JSON.stringify(result).includes('另一供应商'));
});
test('supplier withdrawal clears selected order and a neutral reply cannot resurrect it',()=>{
 const context=fixture(),turns=['收到五桶跳东湖，供应商欧赐'],first=prepare({},turns,undefined,context);assert(first.intent);
 const second=prepare({},[...turns,'不是欧赐'],first.draft,context);assert.equal(second.draft.supplier,undefined);assert.equal(second.draft.purchase,undefined);assert.equal(second.intent,undefined);
 const third=prepare({},[...turns,'不是欧赐','继续核对'],second.draft,context);assert.equal(third.intent,undefined);assert.equal(third.draft.purchase,undefined);
 const reselect=prepare({},[...turns,'不是欧赐','继续核对','已选择候选对象'],third.draft,context,{turn:3,source:'purchase',purchaseId:context.state.purchases[0].id});assert.equal(reselect.intent?.args.count,5);
});
test('same-name beers need a unique brewery, and a signed beer choice cannot derive quantities from its name',()=>{
 const context=fixture();context.state.beers.push({...context.state.beers.find(beer=>beer.id==='fixed-east')!,id:'other-east',brewery:'另一酒厂'});const first=prepare({beer:'other-east'},['收到五桶跳东湖'],undefined,context);assert.equal(first.intent,undefined);assert.match(first.questions.join(''),/多个酒款/);
 const chosen=prepare({},['收到五桶跳东湖','已选择候选对象'],first.draft,context,{turn:1,beerId:'fixed-east'});assert.equal(chosen.intent?.args.count,5);assert.equal(chosen.draft.beer,'fixed-east');
});
test('an explicit capacity mismatch pauses receipt and explicit latest correction wins',()=>{
 const context=fixture(),first=prepare({},['收到五桶跳东湖，每桶20升'],undefined,context);assert.equal(first.intent,undefined);assert.match(first.questions.join(''),/20升.*30升/);const corrected=prepare({},['收到五桶跳东湖，每桶20升','每桶容量更正为三十升'],first.draft,context);assert.equal(corrected.intent?.args.count,5);assert.equal(corrected.draft.liters,30);
});
test('uncertain quantity, volume and purchase selection stay withdrawn through neutral replies',()=>{
 const context=fixture(),original='采购 '+context.state.purchases[0].id+' 收货，实际收到五桶',first=prepare({},[original],undefined,context);assert(first.intent);
 for(const [text,key] of [['并没有收到五桶','count'],['改成三桶还是五桶','count'],['每桶可能30升','liters'],['不是这笔采购','purchase']] as const){const result=prepare({},[original,text],first.draft,context);assert.equal(result.intent,undefined,text);assert.equal(result.draft[key],undefined,text);const neutral=prepare({},[original,text,'继续核对'],result.draft,context);assert.equal(neutral.intent,undefined,text);}
});
test('optional model claims require exact labeled user evidence and cannot use decimal substrings',()=>{
 const context=fixture();context.state.purchases=[];const text='跳东湖直接入库五桶，每桶20升';const hallucinated=prepare({purchasePrice:'20.5',produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-18',batch:'X'},[text],undefined,context);for(const key of ['purchasePrice','produced','expires','arrived','batch'] as const)assert.equal(hallucinated.draft[key],undefined);
 assert.equal(prepare({purchasePrice:'120.5'},[text+'，实付价120.5元'],undefined,context).draft.purchasePrice,'120.5');
 assert.equal(prepare({purchasePrice:'120.5'},[text+'，整单实付金额120.5元'],undefined,context).draft.purchasePrice,undefined);
 assert.equal(prepare({purchasePrice:'20.5'},[text+'，进货价120.5元'],undefined,context).draft.purchasePrice,undefined);assert.equal(prepare({purchasePrice:'120.5'},[text+'，进货价120.5元'],undefined,context).draft.purchasePrice,'120.5');
 const all=prepare({produced:'2026-01-01',expires:'2027-01-01',arrived:'2026-10-18',batch:'ABC'},[text+'，生产日期2026-01-01，到期日期2027-01-01，到货日期2026-10-18，批次ABC'],undefined,context);assert.equal(all.draft.produced,'2026-01-01');assert.equal(all.draft.expires,'2027-01-01');
 const one=prepare({},[text,'生产日期留空'],all.draft,context);assert.equal(one.draft.produced,'');assert.equal(one.draft.expires,'2027-01-01');assert.equal(one.draft.arrived,'2026-10-18');assert.equal(one.draft.batch,'ABC');
 const clear=prepare({},[text,'日期/进货价/批次都不填'],all.draft,context);for(const key of ['purchasePrice','produced','expires','arrived','batch'] as const)assert.equal(clear.draft[key],'');
});
test('draft and state are immutable, selected source change retains actual count but requires direct volume',()=>{
 const context=fixture(),before=structuredClone(context.state),first=prepare({},['收到五桶跳东湖'],undefined,context),prior=structuredClone(first.draft);const direct=prepare({},['收到五桶跳东湖','已选择候选对象'],first.draft,context,{turn:1,source:'direct'});assert.equal(direct.draft.count,5);assert.equal(direct.draft.liters,undefined);assert.equal(direct.intent,undefined);assert.deepEqual(first.draft,prior);assert.deepEqual(context.state,before);
});
