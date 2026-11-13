import type {LifecyclePlan} from './lifecycle-types';
export function preparationPosterBinding(plan:LifecyclePlan){return {purchaseId:plan.purchaseId,beerId:plan.beerId,purchaseVersion:plan.purchaseVersion,pricingVersion:plan.pricingVersion,beerSnapshotHash:plan.beerConfirmation?.snapshotHash||''};}
/** A personal poster draft is usable only for the exact confirmed preparation. */
export function preparationPosterMatches(value:unknown,plan:LifecyclePlan){if(!value||typeof value!=='object'||Array.isArray(value))return false;const expected=preparationPosterBinding(plan),actual=value as Record<string,unknown>;return Object.entries(expected).every(([key,item])=>actual[key]===item)&&!!expected.beerSnapshotHash;}
/** Updates to the same order and stable beer ID retain manual work. The caller
 * refreshes an inexact binding with confirmed source fields before rearchiving. */
export function preparationPosterKeepsEdits(value:unknown,plan:LifecyclePlan){if(!value||typeof value!=='object'||Array.isArray(value))return false;const context=value as Record<string,unknown>;return context.purchaseId===plan.purchaseId&&context.beerId===plan.beerId&&!!plan.beerConfirmation?.snapshotHash&&typeof context.beerSnapshotHash==='string'&&!!context.beerSnapshotHash;}

/** Compare only editor content, independently of JSON key order and draft binding. */
export function preparationPosterDraftSignature(value:Record<string,unknown>){
 const sorted=(item:unknown):unknown=>Array.isArray(item)?item.map(sorted):item&&typeof item==='object'?Object.fromEntries(Object.entries(item).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,sorted(v)])):item;
 return JSON.stringify(sorted({templateId:value.templateId,edits:value.edits,artwork:value.artwork,beer:value.beer,brief:value.brief,manualKeys:value.manualKeys??[],copyDraft:value.copyDraft,layers:value.layers??{},templateConfirmed:value.templateConfirmed===true,specialTemplateSelected:value.specialTemplateSelected===true,priceField:value.priceField??'attributes',priceText:value.priceText??''}));
}

/** Echoing a personal draft must preserve the source actually imported by the
 * editor. A newer plan is only a fallback for the first confirmed import. */
export function preparationPosterParentDraft(draft:Record<string,unknown>,editorBinding:ReturnType<typeof preparationPosterBinding>|undefined,plan:LifecyclePlan){return {...draft,preparationContext:editorBinding??preparationPosterBinding(plan)};}
