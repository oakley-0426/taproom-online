import assert from 'node:assert/strict';
import {preparationPosterBinding,preparationPosterMatches,preparationPosterKeepsEdits,preparationPosterDraftSignature,preparationPosterParentDraft} from '../lib/preparation-poster';
import {mergePreparationPosterSource,type Draft} from '../lib/preparation-poster-source';
import {currentPosterTemplates} from '../lib/poster-template-versions';
import {initial} from '../lib/domain';
import type {LifecyclePlan} from '../lib/lifecycle-types';
const plan={purchaseId:'purchase-a',beerId:'fixed-normal',purchaseVersion:'purchase-v1',pricingVersion:2,beerConfirmation:{snapshotHash:'beer-v1'}} as LifecyclePlan;
const binding=preparationPosterBinding(plan);assert.equal(preparationPosterMatches(binding,plan),true);
for(const changed of [{purchaseId:'purchase-b'},{beerId:'fixed-chat'},{purchaseVersion:'purchase-v2'},{pricingVersion:3},{beerConfirmation:{snapshotHash:'beer-v2'}}])assert.equal(preparationPosterMatches(binding,{...plan,...changed} as LifecyclePlan),false);
assert.equal(preparationPosterMatches(undefined,plan),false);assert.equal(preparationPosterMatches({beerId:plan.beerId},plan),false);
assert(preparationPosterKeepsEdits(binding,{...plan,pricingVersion:3}));
assert(preparationPosterKeepsEdits(binding,{...plan,purchaseVersion:'purchase-v2'}));
assert(!preparationPosterKeepsEdits(binding,{...plan,purchaseId:'another'}));
assert(preparationPosterKeepsEdits(binding,{...plan,beerConfirmation:{snapshotHash:'different'}} as LifecyclePlan),'Same order and stable beer ID retain manual drafts after a master-data change, with exact matching still invalidated');
assert(!preparationPosterMatches(binding,{...plan,beerConfirmation:{snapshotHash:'different'}} as LifecyclePlan));
assert(!preparationPosterKeepsEdits(binding,{...plan,beerId:'another'} as LifecyclePlan));
assert(!preparationPosterKeepsEdits(undefined,plan));
console.log('PASS preparation poster: draft bound to exact order, pricing version and confirmed beer snapshot; unchanged price text cannot revive stale content.');

const draft={templateId:'1',edits:{title:{text:'最新酒名',scale:1,color:'#000000'}},artwork:'',beer:{masterId:'fixed-normal',id:'beer:fixed-normal',name:'最新酒名',status:'已核对'},priceText:'特酷杯 375mL ¥48'};
assert.equal(preparationPosterDraftSignature(draft),preparationPosterDraftSignature({...draft,edits:{title:{color:'#000000',scale:1,text:'最新酒名'}},layers:{},manualKeys:[],templateConfirmed:false,specialTemplateSelected:false,preparationContext:binding}),'Restored JSON order and binding metadata cannot manufacture unsaved edits');
for(const changed of [{priceText:'特酷杯 375mL ¥50'},{artwork:'/api/beer-images/new'},{edits:{title:{text:'未保存修改',scale:1,color:'#000000'}}}])assert.notEqual(preparationPosterDraftSignature(draft),preparationPosterDraftSignature({...draft,...changed}),'Any printed content change invalidates the saved signature');

// A parent autosave is an echo of the editor, not a source reimport. Retaining
// the original binding is what makes leaving/re-entering a stale draft safe.
const updatedPlan={...plan,pricingVersion:3,beerConfirmation:{snapshotHash:'beer-v2'}} as LifecyclePlan;
let editorBinding=preparationPosterBinding(plan);
const staleDraft={...draft,preparationContext:editorBinding};
assert(preparationPosterKeepsEdits(staleDraft.preparationContext,updatedPlan));
assert(!preparationPosterMatches(staleDraft.preparationContext,updatedPlan));
const parentAutosave=JSON.parse(JSON.stringify(preparationPosterParentDraft(staleDraft,editorBinding,updatedPlan)));
assert(!preparationPosterMatches(parentAutosave.preparationContext,updatedPlan),'Autosaving a restored stale draft must not stamp the latest plan binding onto old objective text');
editorBinding=preparationPosterBinding(updatedPlan); // a confirmed import advances this binding
const reimportedDraft=preparationPosterParentDraft(parentAutosave,editorBinding,updatedPlan);
assert(preparationPosterMatches(reimportedDraft.preparationContext,updatedPlan));


const template=currentPosterTemplates.find(item=>item.group==='特酷杯')!;
const beer=initial('poster-check','2026-11-12T08:00:00Z').beers[0];
const source={...plan,beerId:beer.id,cup:{pricingCupId:'C375',catalogCupId:'cup',catalogCupName:'特酷杯'},
 pricing:{ruleSnapshot:{cups:{C375:{nominalMl:375}}},storePrice:'48',selectedCupId:'C375'},
 beerConfirmation:{snapshotHash:'beer-v1',snapshot:beer}} as LifecyclePlan;
const fresh=mergePreparationPosterSource(source,template);
assert.equal(fresh.edits.price.text,'特酷杯 375mL ¥48');
assert(preparationPosterMatches(fresh.preparationContext,source));
const personal:Draft={...fresh,manualKeys:['headline' as const],edits:{...fresh.edits,
 headline:{...fresh.edits.headline,text:'手写推荐',fontSize:60,offsetX:3},
 title:{...fresh.edits.title,color:'#123456'}},layers:{[template.id]:{'layer-1':{opacity:0.7}}}};
const changed={...source,pricingVersion:3,pricing:{...source.pricing,storePrice:'58'},
 beerConfirmation:{...source.beerConfirmation!,snapshotHash:'beer-v2',snapshot:{...beer,name:'更新酒款',imageUrl:'/api/beer-images/ae4f416f-93db-4620-8e06-bb33387f13f6'}}};
const refreshed=mergePreparationPosterSource(changed,template,personal);
assert.equal(refreshed.edits.price.text,'特酷杯 375mL ¥58');
assert.match(refreshed.edits.title.text,/更新酒款/);
assert.equal(refreshed.edits.title.color,'#123456');
assert.deepEqual(refreshed.edits.headline,personal.edits.headline);
assert.deepEqual(refreshed.layers,personal.layers);
assert.deepEqual(refreshed.manualKeys,['headline']);
assert.equal(refreshed.artwork,changed.beerConfirmation.snapshot.imageUrl);
assert.equal(personal.edits.price.text,'特酷杯 375mL ¥48');
assert(preparationPosterMatches(refreshed.preparationContext,changed));
console.log('PASS preparation poster: refreshed price, label and name preserve handwritten copy, formatting, layers and the archived original.');
