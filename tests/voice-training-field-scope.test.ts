import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {AssistantToolError,type AssistantContext} from '../lib/system-assistant-tools';
import {prepareAssistantReceipt,type ReceiptDraft} from '../lib/system-assistant-receipt';

const now='2026-11-04T06:00:00.000Z',actor={id:'field-scope-synthetic-owner',name:'合成字段作用域',permissions:allPermissions};
function fixture(duplicate=false):AssistantContext{
 let state=initial(actor.id,now);
 const beer=state.beers.find(item=>item.id==='fixed-east')!;beer.name='合成松风IPA';beer.brewery='合成甲厂';
 state.beers.find(item=>item.id==='fixed-normal')!.name='合成月光世涛';
 if(duplicate)state.beers.push({...beer,id:'synthetic-other-brewery',brewery:'合成乙厂'});
 const orders:[string,string,number][]=[['order-a','fixed-east',20],['order-other','fixed-normal',30]];if(duplicate)orders.push(['order-b','synthetic-other-brewery',30]);
 for(const [id,beerId,liters] of orders){
  state=command(state,'purchaseCreate',{beerId,supplierId:'scope-supplier',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:5,liters,logistics:'transit'},actor,now).state;
  state.purchases.at(-1)!.id=id;
 }
 return {state,permissions:allPermissions,now:Date.parse(now)};
}
function prepare(context:AssistantContext,turns:string[],args:Record<string,unknown>={},prior?:ReceiptDraft){
 const before=structuredClone(context.state),priorBefore=prior&&structuredClone(prior),result=prepareAssistantReceipt({tool:'prepare_receipt',args},prior,context,{turns});
 assert.deepEqual(context.state,before);assert.deepEqual(prior,priorBefore);return result;
}
const actualQuestion=(questions:string[])=>{assert.match(questions.join(' '),/本次实际收到多少桶/);assert.doesNotMatch(questions.join(' '),/选择.*采购|酒款选择尚未明确|多个酒款/);};

test('a named beer remains certain when the number is a question, never taking the model count',()=>{
 for(const text of ['合成松风IPA是不是到了2桶？我还没核实，不要提交。','合成松风IPA实收是不是2桶？']){
  const result=prepare(fixture(),[text],{beer:'fixed-normal',purchase:'order-other',count:2});
  assert.equal(result.draft.beer,'fixed-east');assert.equal(result.draft.purchase,'order-a');assert.equal(result.draft.count,undefined);assert.equal(result.intent,undefined);actualQuestion(result.questions);
 }
});
test('partial-arrival negation identifies the beer while only the explicit actual count is used',()=>{
 for(const status of ['这单还没到齐','未全到','这笔尚未全部到齐']){
  const result=prepare(fixture(),[`合成松风IPA${status}，只实际到了2桶，先核对部分收货，不提交。`],{beer:'fixed-normal',count:5});
  assert.equal(result.draft.beer,'fixed-east');assert.equal(result.intent?.args.purchase,'order-a');assert.equal(result.intent?.args.count,2);assert.equal(result.draft.liters,20);
 }
});
test('complete absence withdraws earlier actual quantity without confusing it with not-yet-complete arrival',()=>{
 const context=fixture(),original='合成松风IPA本次实际收到3桶',first=prepare(context,[original]);
 for(const status of ['完全没到','完全未到，一桶也没有','根本没有收到','根本没有实际收到','还未实际到店','这单完全没有收到过','实际到货数量未核实','本次未确认到货','本次实收数量还没核实']){
  const result=prepare(context,[original,`合成松风IPA${status}`],{count:3},first.draft);
  assert.equal(result.draft.beer,'fixed-east');assert.equal(result.draft.purchase,'order-a');assert.equal(result.draft.count,undefined);assert.equal(result.intent,undefined);actualQuestion(result.questions);
 }
 const partial=prepare(context,[original,'合成松风IPA这单还没到齐'],{},first.draft);assert.equal(partial.draft.count,3,'Incomplete order progress does not deny the already stated partial receipt');
});
test('quantity refusal preserves the object while object rejection and uncertainty still block receipt',()=>{
 const context=fixture(),original='合成松风IPA本次实际收到3桶',first=prepare(context,[original]);
 const countRefused=prepare(context,[original,'合成松风IPA数量不是2桶'],{count:2},first.draft);
 assert.equal(countRefused.draft.beer,'fixed-east');assert.equal(countRefused.draft.purchase,'order-a');assert.equal(countRefused.draft.count,undefined);assert.equal(countRefused.intent,undefined);
 for(const text of ['是不是合成松风IPA到了2桶','合成松风IPA是不是这次要收的酒，实际到了2桶','合成松风IPA还是合成月光世涛到了2桶','不收合成松风IPA','合成松风IPA不是我要收的那款','合成松风IPA不确定是不是这款']){
  const result=prepare(context,[original,text],{beer:'fixed-east',count:3},first.draft);assert.equal(result.intent,undefined,text);assert(result.questions.length,text);
 }
});
test('same-name breweries remain ambiguous until the user names the brewery, not the model ID',()=>{
 const context=fixture(true),ambiguous=prepare(context,['合成松风IPA是不是到了2桶？'],{beer:'synthetic-other-brewery',purchase:'order-b',count:2});
 assert.equal(ambiguous.intent,undefined);assert.equal(ambiguous.draft.count,undefined);assert.match(ambiguous.questions.join(' '),/酒厂|多个酒款/);
 const question=prepare(context,['合成甲厂的合成松风IPA是不是到了2桶？'],{beer:'synthetic-other-brewery',purchase:'order-b',count:2});
 assert.equal(question.draft.beer,'fixed-east');assert.equal(question.draft.purchase,'order-a');assert.equal(question.draft.count,undefined);actualQuestion(question.questions);
 const other=prepare(context,['合成乙厂的合成松风IPA本次实际到了2桶'],{beer:'fixed-east',purchase:'order-a',count:5});assert.equal(other.intent?.args.purchase,'order-b');assert.equal(other.intent?.args.count,2);
});
test('explicit order IDs can precede uncertain quantities but an unknown or questioned object cannot reuse focus',()=>{
 const context={...fixture(),lifecycle:{plans:[],cups:[],selectedPurchaseId:'order-other'}};
 const known=prepare(context,['采购 order-a 是不是到了2桶？'],{purchase:'order-other',count:2});assert.equal(known.draft.purchase,'order-a');assert.equal(known.draft.count,undefined);actualQuestion(known.questions);
 for(const text of ['采购 order-unknown 是不是到了2桶？','是不是采购 order-a','不是采购 order-a','是否按采购 order-a 收货，本次实际到了2桶','采购 order-a 是本单吗，本次实际到了2桶']){
  const result=prepare(context,[text],{purchase:'order-a',count:2});assert.equal(result.intent,undefined,text);assert.equal(result.draft.purchase,undefined,text);
 }
});
test('an explicit remaining count immediately followed by confirmed actual completion is a real fact',()=>{
 for(const text of ['合成松风IPA这笔采购剩下的5桶已经实际全部到齐，按原单核对收货，不提交。','合成松风IPA剩余5桶已实际全都收齐了']){
  const result=prepare(fixture(),[text],{count:1});assert.equal(result.intent?.args.purchase,'order-a');assert.equal(result.intent?.args.count,5,text);
 }
 const context=fixture();context.state.purchases[0].count=8;context.state.purchases[0].receiptIds=['K-SCOPE-1','K-SCOPE-2','K-SCOPE-3'];
 assert.equal(prepare(context,['合成松风IPA剩下5桶已经实际全部到齐'],{count:8}).intent?.args.count,5,'Ordered total and remaining actual arrival are distinct');
});
test('remaining or ordered quantities without confirmed actual completion never become receipts',()=>{
 for(const suffix of ['假定剩下5桶已经实际全部到齐','预计剩下5桶已实际全部到齐','预期剩下5桶已实际全部到齐','剩下5桶如果实际全部到齐','剩下5桶假如实际全部到齐','剩下5桶还没有实际全部到齐','剩下5桶已经全部到齐了吗','计划5桶全部到齐','订单上订了5桶，实际到货还没核实','剩下5桶半已经实际全部到齐','这单已经实际全部到齐']){
  const result=prepare(fixture(),['合成松风IPA'+suffix],{count:5});assert.equal(result.draft.count,undefined,suffix);assert.equal(result.intent,undefined,suffix);
 }
 const conflict=prepare(fixture(),['合成松风IPA剩下5桶已经实际全部到齐，但本次只实际收2桶'],{count:5});assert.equal(conflict.draft.count,undefined);assert.equal(conflict.intent,undefined);
});
test('another beer arrival denial cannot transfer the current quantity to that beer',()=>{
 const context=fixture(),original='合成松风IPA本次实际收到3桶',first=prepare(context,[original]);
 const result=prepare(context,[original,'合成月光世涛完全没到'],{beer:'fixed-normal',count:3},first.draft);assert.equal(result.draft.count,3);assert.equal(result.intent,undefined);assert.notEqual(result.draft.purchase,'order-other');
});
test('field scoping retains the existing permission fence and does not borrow the model quantity',()=>{
 const context=fixture(),text='合成松风IPA是不是到了2桶？';
 assert.throws(()=>prepare({...context,permissions:context.permissions.filter(permission=>permission!=='inventory.receive')},[text]),error=>error instanceof AssistantToolError&&error.code==='FORBIDDEN');
 const noPurchase=prepare({...context,permissions:context.permissions.filter(permission=>permission!=='purchase.receive')},[text],{purchase:'order-a',count:2});assert.equal(noPurchase.intent,undefined);assert.equal(noPurchase.draft.purchase,undefined);assert.equal(noPurchase.draft.count,undefined);
});

test('a newly named brewery cannot be hidden by the prior same-name beer or carry its old measures',()=>{
 const context=fixture(true),original='采购 order-a 本次实际收到3桶',first=prepare(context,[original]);
 const switched=prepare(context,[original,'合成乙厂的合成松风IPA这单还没到齐，只实际到了2桶'],{beer:'fixed-east',purchase:'order-a',count:3},first.draft);
 assert.notEqual(switched.draft.purchase,'order-a');assert.equal(switched.draft.beer,'synthetic-other-brewery');assert.equal(switched.draft.count,2);assert.notEqual(switched.draft.liters,20);assert.equal(switched.intent,undefined);assert(switched.questions.length);
 const uncertain=prepare(context,[original,'合成乙厂的合成松风IPA这单还没到齐'],{beer:'fixed-east',purchase:'order-a',count:3},first.draft);
 assert.notEqual(uncertain.draft.purchase,'order-a');assert.equal(uncertain.draft.beer,'synthetic-other-brewery');assert.equal(uncertain.draft.count,undefined);assert.equal(uncertain.intent,undefined);
});
test('long ambiguous-looking receipt suffixes remain bounded in an independent parser process',()=>{
 const script=`import {initial} from './lib/domain.ts';import {allPermissions} from './lib/permissions.ts';import {prepareAssistantReceipt} from './lib/system-assistant-receipt.ts';const state=initial('synthetic-parser-bound','2026-11-04T06:00:00Z');state.beers.find(b=>b.id==='fixed-east').name='合成松风IPA';for(const repeat of [26,300]){const text='合成松风IPA是不是'+'全都'.repeat(repeat)+'x？';const result=prepareAssistantReceipt({tool:'prepare_receipt',args:{}},undefined,{state,permissions:allPermissions},{turns:[text]});if(result.intent)throw Error('Uncertain suffix must not prepare a receipt');}console.log('bounded');`;
 const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','--eval',script],{cwd:fileURLToPath(new URL('..',import.meta.url)),env:{PATH:process.env.PATH||'',NODE_ENV:'test'},encoding:'utf8',timeout:5000});
 assert.equal(child.error,undefined,'Parser subprocess exceeded its bounded timeout');assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'bounded');
});
