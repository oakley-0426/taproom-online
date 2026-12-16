import assert from 'node:assert/strict';
import {initial,command} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {parseAssistantIntent,resolveAssistantIntent,type AssistantContext} from '../lib/system-assistant-tools';
import {assistantLifecycleModelFacts,assistantWorkOrders,assistantKegOperation} from '../lib/system-assistant-lifecycle';
import {lifecycleBeerVersion,lifecyclePricing,lifecyclePurchaseVersion} from '../lib/lifecycle';
import type {LifecyclePlan} from '../lib/lifecycle-types';
import {legacyPosterTemplates} from '../lib/poster-template-versions';
import {posterBeerContent,posterBeerOptions} from '../lib/poster-beers';
const user={id:'admin',name:'合成管理员',permissions:allPermissions},now='2026-10-20T00:00:00Z';let state=initial('admin',now);
const supplier={id:'supplier',name:'合成供应商',status:'active',version:1,settlementTerms:'',phone:'PRIVATE_PHONE'};
for(const [beerId,cost,liters] of [['fixed-normal','1000',30],['fixed-chat','1200',20]] as const)state=command(state,'purchaseCreate',{beerId,supplierId:supplier.id,supplierName:supplier.name,supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',logistics:'transit',count:2,liters,purchasePrice:cost,orderRef:{id:'order-explicit',number:'合成单头A',lineId:beerId}},user,now).state;
const context:AssistantContext={state,permissions:allPermissions,suppliers:[supplier],lifecycle:{plans:[],cups:[{id:'dict-330',name:'世涛杯'},{id:'dict-400',name:'标准杯'}],selectedPurchaseId:state.purchases[0].id}};
const resolve=(tool:string,args:Record<string,unknown>,selected=context)=>resolveAssistantIntent({tool,args},selected);
const before=structuredClone(state),facts=assistantLifecycleModelFacts(context)!;
assert.equal(facts.orderGroups[0].number,'合成单头A');assert.deepEqual(facts.orderGroups[0].lines.map(line=>[line.cost,line.liters]),[['1000',30],['1200',20]]);assert(!JSON.stringify(facts).includes('PRIVATE_PHONE'));assert.equal(assistantLifecycleModelFacts({...context,permissions:['beer.view']}),undefined);
const header=resolve('query_lifecycle',{order:'合成单头A'});assert.equal(header.status,'ready');if(header.status==='ready')assert.equal((header.query!.result as any).workOrders.length,2);
const chosen=resolve('save_pricing_plan',{selectedCupId:'C330',catalogCup:'dict-330'});assert.equal(chosen.status,'ready');if(chosen.status==='ready'){assert.equal(chosen.command!.payload.purchaseId,state.purchases[0].id);assert.equal(chosen.command!.payload.catalogCupId,'dict-330');}
const lowState=structuredClone(state);lowState.purchases[0].purchasePrice='945';
const lowContext={...context,state:lowState},lowSaved=resolve('save_pricing_plan',{selectedCupId:'C330',catalogCup:'dict-330',manualPrices:{C330:'46.50',C440:'48',CAN:'49'}},lowContext);
assert.equal(lowSaved.status,'ready');if(lowSaved.status==='ready'){assert.deepEqual(lowSaved.command!.payload.manualPrices,{C330:'46.5',C440:'48',CAN:'49'});assert.equal(lowSaved.command!.payload.purchaseId,lowState.purchases[0].id);}
const rejectedFormula=resolve('save_pricing_plan',{selectedCupId:'C330',catalogCup:'dict-330',manualPrices:{C330:'46'}},context);assert.equal(rejectedFormula.status,'needs_clarification');assert.equal('command' in rejectedFormula,false);
assert.throws(()=>parseAssistantIntent({tool:'save_pricing_plan',args:{selectedCupId:'C330',catalogCup:'dict-330',manualPrices:{UNKNOWN:'45'}}}));
assert.equal(lowState.purchases[0].purchasePrice,'945');assert.equal(lowState.kegs.length,0,'assistant price planning never creates stock');
const different=resolve('save_pricing_plan',{purchase:state.purchases[1].id,selectedCupId:'C400',catalogCup:'dict-400'});assert.equal(different.status,'ready');if(different.status==='ready')assert.equal(different.command!.payload.purchaseId,state.purchases[1].id);
const missing=resolve('save_pricing_plan',{purchase:state.purchases[0].id,selectedCupId:'C330'});assert.equal(missing.status,'needs_clarification');
const empty=resolve('plan_lifecycle_lines',{order:'合成单头A'});assert.equal(empty.status,'ready');if(empty.status==='ready'){const rows=(empty.query!.result as any).lines;assert.equal(rows.length,2);assert(rows.every((row:any)=>row.status==='needs_clarification'));}
const partial=resolve('plan_lifecycle_lines',{order:'合成单头A',lines:[{action:'save-pricing',purchase:state.purchases[0].id,selectedCupId:'C330',catalogCup:'dict-330'}]});assert.equal(partial.status,'ready');if(partial.status==='ready'){const rows=(partial.query!.result as any).lines;assert.equal(rows.length,2);assert.equal(rows[0].status,'ready');assert.equal(rows[1].status,'needs_clarification');assert.equal(rows[1].proposal,undefined);}
const duplicateState=structuredClone(state);duplicateState.purchases[1].beerId=duplicateState.purchases[0].beerId;
const duplicateContext={...context,state:duplicateState};
const duplicatePartial=resolve('plan_lifecycle_lines',{order:'合成单头A',lines:[{action:'save-pricing',purchase:duplicateState.purchases[0].id,beer:duplicateState.purchases[0].beerId,selectedCupId:'C330',catalogCup:'dict-330'}]},duplicateContext);
assert.equal(duplicatePartial.status,'ready');if(duplicatePartial.status==='ready'){const rows=(duplicatePartial.query!.result as any).lines;assert.equal(rows.length,2);assert.equal(rows[0].status,'ready');assert.equal(rows[1].purchaseId,duplicateState.purchases[1].id);assert.equal(rows[1].status,'needs_clarification');}
const ambiguousBeer=resolve('plan_lifecycle_lines',{order:'合成单头A',lines:[{action:'save-pricing',beer:duplicateState.purchases[0].beerId,selectedCupId:'C330',catalogCup:'dict-330'}]},duplicateContext);
assert.equal(ambiguousBeer.status,'ready');if(ambiguousBeer.status==='ready'){const rows=(ambiguousBeer.query!.result as any).lines;assert.equal(rows.length,3);assert(rows.every((row:any)=>row.status==='needs_clarification'));assert.deepEqual(rows.slice(1).map((row:any)=>row.purchaseId),duplicateState.purchases.map(p=>p.id));}
for(const input of [{tool:'save_pricing_plan',args:{purchase:state.purchases[0].id,selectedCupId:'C330',catalogCup:'dict-330',confirmed:true}},{tool:'record_purchase_payment',args:{purchase:state.purchases[0].id,paymentStatus:'paid',actualFactConfirmed:true}},{tool:'prepare_poster',args:{plan:'unknown',textEdits:{__unknown:'bad'}}}])assert.throws(()=>parseAssistantIntent(input));
const posterPurchase=state.purchases[1],posterBeer=state.beers.find(beer=>beer.id===posterPurchase.beerId)!;
const posterPlan:LifecyclePlan={id:'confirmed-c400-plan',version:2,pricingVersion:1,purchaseId:posterPurchase.id,beerId:posterBeer.id,purchaseVersion:lifecyclePurchaseVersion(posterPurchase),supplierVersion:1,purchaseSnapshot:posterPurchase,pricing:lifecyclePricing(posterPurchase,'C400','none'),cup:{pricingCupId:'C400',catalogCupId:'dict-400',catalogCupName:'标准杯'},beerConfirmation:{beerId:posterBeer.id,snapshot:posterBeer,snapshotHash:lifecycleBeerVersion(posterBeer),confirmedAt:now,confirmedBy:user.id},poster:null,createdAt:now,createdBy:user.id,updatedAt:now,updatedBy:user.id};
const lowPlan:LifecyclePlan={...posterPlan,beerId:lowState.purchases[0].beerId,purchaseId:lowState.purchases[0].id,purchaseVersion:lifecyclePurchaseVersion(lowState.purchases[0]),purchaseSnapshot:lowState.purchases[0],pricing:lifecyclePricing(lowState.purchases[0],'C330','none',{C330:'46.5',C440:'48',CAN:'49'}),cup:{pricingCupId:'C330',catalogCupId:'dict-330',catalogCupName:'世涛杯'}};
const retainedContext:AssistantContext={...lowContext,lifecycle:{...lowContext.lifecycle!,plans:[lowPlan]}};
for(const [manualPrices,expected] of [[undefined,{C330:'46.5',C440:'48',CAN:'49'}],[{CAN:'50'},{C330:'46.5',C440:'48',CAN:'50'}],[{},null]] as const){
 const result=resolve('save_pricing_plan',{selectedCupId:'C400',catalogCup:'dict-400',...(manualPrices===undefined?{}:{manualPrices})},retainedContext);
 assert.equal(result.status,'ready');if(result.status==='ready')assert.deepEqual(result.command!.payload.manualPrices,expected,'cup change retains this exact calculation, a partial change affects its own price, and empty object explicitly clears');
}
for(const tool of ['save_pricing_plan','pricing_from_purchase'])assert.throws(()=>resolve(tool,{...(tool==='save_pricing_plan'?{selectedCupId:'C330',catalogCup:'dict-330'}:{}),costAdjustment:'85-percent'},retainedContext),/costAdjustment/);
assert.throws(()=>parseAssistantIntent({tool:'plan_lifecycle_lines',args:{lines:[{action:'pricing-preview',costAdjustment:'85-percent'}]}}),/costAdjustment/);
const original=structuredClone(state),legacy=original.purchases[0];
legacy.purchasePrice='';
legacy.orderRef={id:'order-17387b4e-3df2-49e9-b570-5ba8525fe502',number:'合成历史订购单',lineId:'1'};
legacy.booking={labelPrice:'1600',originalQuantity:legacy.count,orderDate:'2026-10-20',orderNote:'',originalArrival:'2026-11',expectedArrival:'2026-11',cancelled:0,settled:0,history:[]};
const originalContext={...context,state:original};
const comparison=resolve('pricing_from_purchase',{},originalContext);
assert.equal(comparison.status,'ready');if(comparison.status==='ready')assert.equal((comparison.query!.result as any).preview.effectivePurchaseCost,'1600');
const preview=resolve('save_pricing_plan',{selectedCupId:'C330',catalogCup:'dict-330'},originalContext);
assert.equal(preview.status,'ready');if(preview.status==='ready'){assert.equal(preview.command!.payload.costAdjustment,'none');assert.match(preview.impact.join(' '),/实付价1600元/);}
const orderList=resolve('query_purchases',{purchase:legacy.id},originalContext);
assert.equal(orderList.status,'ready');if(orderList.status==='ready')assert.equal((orderList.query!.result as any).rows[0].purchasePrice,'1600');
assert.equal(legacy.purchasePrice,'','price reads leave the original historical fields unchanged');
const posterContext:AssistantContext={...context,lifecycle:{...context.lifecycle!,plans:[posterPlan]}};
const automatic=resolve('prepare_poster',{plan:posterPlan.id},posterContext);assert.equal(automatic.status,'ready');
if(automatic.status==='ready'){
 assert.equal(automatic.posterPreparation?.template.group,'直杯');assert.notEqual(automatic.posterPreparation?.template.id,'0');assert.equal(automatic.posterPreparation?.draft.specialTemplateSelected,undefined);assert.equal(automatic.posterPreparation?.draft.priceField,'price');assert.notEqual((automatic.posterPreparation?.draft.edits as any).attributes.text,(automatic.posterPreparation?.draft.edits as any).price.text,'Assistant keeps beer attributes independent of its confirmed cup price');
 const signed=resolve('prepare_poster',{plan:posterPlan.id,template:automatic.posterPreparation!.template.id},{...posterContext,lifecycle:{...posterContext.lifecycle!,posterBaseline:automatic.posterPreparation}});
 assert.equal(signed.status,'ready');if(signed.status==='ready')assert.deepEqual(signed.command,automatic.command,'Revalidation of an automatically selected template must preserve the signed command');
 const wrong=resolve('prepare_poster',{plan:posterPlan.id,template:'1'},posterContext);assert.equal(wrong.status,'needs_clarification');
 const manual=resolve('prepare_poster',{plan:posterPlan.id,template:'0'},posterContext);assert.equal(manual.status,'ready',JSON.stringify(manual));
 if(manual.status==='ready'){
  assert.equal(manual.posterPreparation?.template.group,'合酿');assert.equal(manual.posterPreparation?.draft.specialTemplateSelected,true);assert.equal(manual.posterPreparation?.draft.priceField,'price');
  const manualSigned=resolve('prepare_poster',{plan:posterPlan.id,template:'0'},{...posterContext,lifecycle:{...posterContext.lifecycle!,posterBaseline:manual.posterPreparation}});
  assert.equal(manualSigned.status,'ready');if(manualSigned.status==='ready')assert.deepEqual(manualSigned.command,manual.command);
  const continuation=resolve('prepare_poster',{plan:posterPlan.id,textEdits:{headline:'保留手选合酿'}},{...posterContext,lifecycle:{...posterContext.lifecycle!,posterBaseline:manual.posterPreparation}});
  assert.equal(continuation.status,'ready');if(continuation.status==='ready')assert.equal(continuation.posterPreparation?.draft.specialTemplateSelected,true);
  const historical={...posterPlan,poster:{templateId:'0',draft:manual.posterPreparation!.draft,templateSnapshot:manual.posterPreparation!.template}} as LifecyclePlan;
  const fresh=resolve('prepare_poster',{plan:posterPlan.id},{...posterContext,lifecycle:{...posterContext.lifecycle!,plans:[historical]}});
  assert.equal(fresh.status,'ready');if(fresh.status==='ready')assert.equal(fresh.posterPreparation?.template.group,'直杯','A saved collaboration poster must not become an implicit default for a new preparation');
 }
}
// A page archive and assistant signed continuation share the exact versioned template.
if(automatic.status==='ready'){
 const candidate=automatic.posterPreparation!,draft=structuredClone(candidate.draft) as any;draft.edits.headline={text:'页面手写标题',scale:1,color:'#123456',offsetX:27};draft.manualKeys=['headline'];draft.layers={[candidate.template.id]:{'0':{opacity:.4}}};
 const archive={templateId:candidate.template.id,templateSnapshot:candidate.template,draft} as any,archivedContext={...posterContext,lifecycle:{...posterContext.lifecycle!,plans:[{...posterPlan,poster:archive}]}};
 const continued=resolve('prepare_poster',{plan:posterPlan.id,textEdits:{tagline:'助手续编'}},archivedContext);assert.equal(continued.status,'ready');if(continued.status==='ready'){
  const next=continued.posterPreparation!;assert.equal((next.draft.edits as any).headline.text,'页面手写标题');assert.equal((next.draft.edits as any).headline.offsetX,27);assert.equal((next.draft.edits as any).tagline.text,'助手续编');assert.deepEqual(next.draft.manualKeys,['headline','tagline']);assert.deepEqual(next.draft.layers,draft.layers);assert.equal(next.template.id,candidate.template.id);
 }
 const legacy=legacyPosterTemplates.find(item=>item.id===candidate.template.sourceTemplateId)!,oldDraft={...draft,templateId:legacy.id,priceField:'attributes',edits:{...draft.edits,attributes:{text:draft.priceText,scale:1,color:'#000000'}},layers:{[legacy.id]:{'0':{opacity:.4}}}},oldBaseline={...candidate,template:legacy,draft:oldDraft},legacyContext={...posterContext,lifecycle:{...posterContext.lifecycle!,posterBaseline:oldBaseline}};
 assert.equal(resolve('prepare_poster',{plan:posterPlan.id},legacyContext).status,'needs_clarification','Historical active drafts cannot silently change layout identity');
 const upgraded=resolve('prepare_poster',{plan:posterPlan.id,template:candidate.template.id},legacyContext);assert.equal(upgraded.status,'ready');if(upgraded.status==='ready'){const next=upgraded.posterPreparation!;assert.equal((next.draft.edits as any).headline.text,'页面手写标题');assert.match((next.draft.edits as any).attributes.text,/ABV:/);assert.equal((next.draft.edits as any).price.text,draft.priceText);assert.deepEqual((next.draft.layers as any)[candidate.template.id],oldDraft.layers[legacy.id]);}
 assert.equal(oldDraft.edits.attributes.text,draft.priceText,'Explicit migration must not mutate the old source');
 const laterLegacy=legacyPosterTemplates.find(item=>item.id==='12')!,laterDraft={...oldDraft,templateId:laterLegacy.id,layers:{[laterLegacy.id]:{'0':{hidden:true,offsetX:17}}}},legacyArchiveContext={...posterContext,lifecycle:{...posterContext.lifecycle!,plans:[{...posterPlan,poster:{templateId:laterLegacy.id,templateSnapshot:laterLegacy,draft:laterDraft} as any}]}};
 const legacyContinuation=resolve('prepare_poster',{plan:posterPlan.id,textEdits:{title:'只改酒名'}},legacyArchiveContext);assert.equal(legacyContinuation.status,'needs_clarification','A later historical template cannot silently reset to the first template of its group');
 const legacyUpgrade=resolve('prepare_poster',{plan:posterPlan.id,template:'12-cup-price-v1',textEdits:{title:'明确升级后改酒名'}},legacyArchiveContext);assert.equal(legacyUpgrade.status,'ready');if(legacyUpgrade.status==='ready'){const next=legacyUpgrade.posterPreparation!;assert.equal(next.template.id,'12-cup-price-v1');assert.equal((next.draft.edits as any).headline.text,'页面手写标题');assert.deepEqual((next.draft.layers as any)['12-cup-price-v1'],laterDraft.layers['12']);assert.equal((next.draft.edits as any).title.text,'明确升级后改酒名');}

}
assert.deepEqual(state,before);console.log('PASS: explicit order heads expand every beer line, current-line context is overridable, per-line missing fields never inherit another cup/cost, and model authority/metadata is closed.');

// Receipt completion is not an operation permit. Rehearsal shares domain checks,
// including paused bindings, and leaves both physical state and order untouched.
let received=command(state,'purchaseReceive',{purchaseId:state.purchases[0].id,count:2,confirmed:true,produced:'2026-10-01',expires:'2027-01-01',arrived:'2026-10-20'},user,now).state;
const receivedContext:AssistantContext={...context,state:received,now:Date.parse(now)};
assert.equal(assistantWorkOrders(receivedContext)[0].kegs?.length,2);
for(const item of assistantWorkOrders(receivedContext)[0].kegs!){assert.equal(item.canMount,true);assert.equal(item.slot,'');assert.equal(item.mountBlocker,undefined,'receipt can be mounted with a real unarranged position');}
received=command(received,'assign',{kegId:received.kegs[0].id,slot:'A1'},user,now).state;
const allocated={...receivedContext,state:received},beforeRehearsal=structuredClone(received),eligible=assistantKegOperation(allocated,received.kegs[0]);assert.equal(eligible.canMount,true);assert.equal(eligible.availableTaps.length,20);assert.deepEqual(received,beforeRehearsal);
const noMount={...allocated,permissions:allocated.permissions.filter(permission=>permission!=='tap.mount')};assert.equal(assistantKegOperation(noMount,received.kegs[0]).canMount,false);
const expired=structuredClone(received);expired.kegs[0].expires='2026-10-19';assert.match(assistantKegOperation({...allocated,state:expired},expired.kegs[0]).mountBlocker!,/到期/);
const unknown=structuredClone(received);unknown.kegs[0].expires='';assert.equal(assistantKegOperation({...allocated,state:unknown},unknown.kegs[0]).canMount,true);
received=command(received,'mount',{kegId:received.kegs[0].id,tap:7,scannedCode:received.kegs[0].id,connectionConfirmed:true},user,now).state;
received=command(received,'pause',{kegId:received.kegs[0].id,sessionId:received.sessions[0].id,reason:'合成暂停'},user,now).state;
const paused=assistantKegOperation({...allocated,state:received},received.kegs[0]);assert.equal(paused.canMount,false);assert.equal(paused.tap,7);assert.equal(paused.paused,true);assert.match(paused.mountBlocker!,/暂停.*占用/);
received=command(received,'assign',{kegId:received.kegs[1].id,slot:'A1'},user,now).state;assert.match(assistantKegOperation({...allocated,state:received},received.kegs[1]).mountBlocker!,/销售位已有|同款酒/);
const restricted=assistantWorkOrders({...allocated,permissions:allocated.permissions.filter(permission=>permission!=='inventory.view')})[0];assert.equal(restricted.kegs,undefined,'No physical operation metadata without inventory.view');
console.log('PASS: fully received orders retain per-keg expiry/allocation/permission checks, paused occupation, and read-only rehearsal.');

const receiptPurchase=received.purchases[0],receiptBeer=received.beers.find(item=>item.id===receiptPurchase.beerId)!;
const receiptPlan={...posterPlan,purchaseId:receiptPurchase.id,beerId:receiptBeer.id,purchaseVersion:lifecyclePurchaseVersion(receiptPurchase),purchaseSnapshot:receiptPurchase,beerConfirmation:{beerId:receiptBeer.id,snapshot:receiptBeer,snapshotHash:lifecycleBeerVersion(receiptBeer),confirmedAt:now,confirmedBy:user.id},poster:{archiveId:'synthetic-archive'}} as LifecyclePlan;
assert.equal(assistantWorkOrders({...allocated,state:received,lifecycle:{...context.lifecycle!,plans:[receiptPlan]}})[0].stage,'已实收，查看酒桶');

const missingInformation=resolve('confirm_plan_beer',{plan:posterPlan.id},posterContext);assert.equal(missingInformation.status,'needs_clarification');assert.match(JSON.stringify(missingInformation),/酒精度/);assert.equal('command' in missingInformation,false);
const zeroState=structuredClone(state);zeroState.beers.find(beer=>beer.id===posterBeer.id)!.abv='0';const zeroInformation=resolve('confirm_plan_beer',{plan:posterPlan.id},{...posterContext,state:zeroState});assert.equal(zeroInformation.status,'ready');if(zeroInformation.status==='ready')assert.equal(zeroInformation.command!.payload.expectedBeerVersion,lifecycleBeerVersion(zeroState.beers.find(beer=>beer.id===posterBeer.id)!));
console.log('PASS: incomplete plan beer confirmation clarifies before any proposal, and explicit zero ABV remains valid.');
