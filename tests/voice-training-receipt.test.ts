import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {prepareAssistantReceipt,type ReceiptDraft} from '../lib/system-assistant-receipt';

const now='2026-11-03T08:00:00.000Z',actor={id:'training-owner',name:'合成训练账号',permissions:allPermissions};
function context(purchase=true){
 let state=initial(actor.id,now);
 if(purchase)state=command(state,'purchaseCreate',{beerId:'fixed-east',supplierId:'training-supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:8,liters:30,logistics:'transit'},actor,now).state;
 return {state,permissions:allPermissions,now:Date.parse(now)};
}
function prepare(turns:string[],args:Record<string,unknown>={},prior?:ReceiptDraft,purchase=true){return prepareAssistantReceipt({tool:'prepare_receipt',args},prior,context(purchase),{turns});}

test('common arrival statements retain the exact actual count without model defaults',()=>{
 for(const text of ['跳东湖到了2桶','跳东湖到了两桶','跳东湖到货了两桶']){
  const result=prepare([text],{count:8});assert.equal(result.draft.count,2,text);assert.equal(result.intent?.args.count,2,text);
 }
});
test('explicit not-X-but-Y corrections replace only the corrected quantity',()=>{
 for(const text of ['不是五桶，是三桶','不是五桶是三桶','不是5桶，而是3桶']){
  const result=prepare(['收到五桶跳东湖',text]);assert.equal(result.draft.count,3,text);assert.equal(result.intent?.args.count,3,text);
 }
 for(const text of ['不是五桶，是三桶还是四桶','是三桶吗？','可能是三桶'])assert.equal(prepare(['收到五桶跳东湖',text]).intent,undefined,text);
});
test('invalid or withdrawn latest measures cannot reuse the prior quantity',()=>{
 for(const text of ['跳东湖实收2.5桶','跳东湖实收二点五桶','跳东湖未收到五桶','没有收到五桶']){
  const result=prepare(['收到五桶跳东湖',text]);assert.equal(result.draft.count,undefined,text);assert.equal(result.intent,undefined,text);
  assert.equal(prepare(['收到五桶跳东湖',text,'继续核对'],{},result.draft).intent,undefined,text);
 }
 const sameTurn=prepare(['收到五桶跳东湖，跳东湖没有收到五桶']);assert.equal(sameTurn.draft.count,undefined);assert.equal(sameTurn.intent,undefined);
 assert.equal(prepare(['跳东湖没有收到五桶，实际收到了三桶']).draft.count,3);
});
test('a newly stated cost accepts the correction and withdraws an unmatched stale model cost',()=>{
 const original='跳东湖直接入库五桶，每桶20升，进货价650元';
 const first=prepare([original],{purchasePrice:'650'},undefined,false);assert.equal(first.draft.purchasePrice,'650');
 const turns=[original,'进货价更正为700元'];
 assert.equal(prepare(turns,{purchasePrice:'700'},first.draft,false).draft.purchasePrice,'700');
 const stale=prepare(turns,{purchasePrice:'650'},first.draft,false);assert.equal(stale.draft.purchasePrice,undefined);
 assert.equal(prepare([...turns,'继续核对'],{purchasePrice:'650'},stale.draft,false).draft.purchasePrice,undefined);
});
test('unrelated updates preserve known fields while a withdrawn field stays absent',()=>{
 const original='跳东湖直接入库五桶，每桶20升，进货价650元，批次A01';
 const first=prepare([original],{purchasePrice:'650',batch:'A01'},undefined,false);
 const changed=prepare([original,'批次更正为A02'],{batch:'A02'},first.draft,false);
 assert.equal(changed.draft.purchasePrice,'650');assert.equal(changed.draft.batch,'A02');
 const withdrawn=prepare([original,'进货价不确定'],{purchasePrice:'650'},first.draft,false);
 assert.equal(withdrawn.draft.purchasePrice,undefined);assert.equal(withdrawn.draft.batch,'A01');
});
test('another named beer denial cannot withdraw the current receipt quantity',()=>{
 const first='跳东湖实际到了5桶，每桶30升';
 for(const turns of [[first+'，正常人没有收到5桶'],[first,'正常人没有收到5桶']])assert.equal(prepare(turns).draft.count,5);
 assert.equal(prepare([first,'跳东湖没有收到5桶']).draft.count,undefined);
 assert.equal(prepare([first,'跳东湖实际收到3桶，实际收到4桶，正常人没有收到5桶']).draft.count,undefined,'an unrelated denial must not hide conflicting counts for the current beer');
});
test('unpunctuated questions and hypothetical corrections remain unconfirmed',()=>{
 for(const text of ['不是五桶是三桶吗','不是五桶是三桶么','要是到了3桶','假设到了3桶']){
  const result=prepare(['收到五桶跳东湖',text]);assert.equal(result.draft.count,undefined,text);assert.equal(result.intent,undefined,text);
 }
 assert.equal(prepare(['跳东湖到了2桶吗']).draft.count,undefined);
 const original='跳东湖直接入库五桶，每桶20升，进货价650元';
 const first=prepare([original],{purchasePrice:'650'},undefined,false);
 assert.equal(prepare([original,'进货价改成700元吗'],{purchasePrice:'700'},first.draft,false).draft.purchasePrice,undefined);
});
test('signed and malformed numbers cannot become positive receipt facts',()=>{
 for(const text of ['跳东湖实际到了-5桶','跳东湖实际到了负五桶','跳东湖实际到了2.5.5桶','跳东湖实际到了二五桶'])assert.equal(prepare(['收到五桶跳东湖',text]).draft.count,undefined,text);
 assert.equal(prepare(['收到五桶跳东湖，每桶30升','每桶-30升']).draft.liters,undefined);
});
