import {beerAbvIssue,optionalBeerEnglishName,optionalBeerIbu} from './beer-information';
import type {Beer} from './domain';
import type {LifecycleAsset,LifecyclePlan,LifecyclePoster} from './lifecycle-types';

const common=['action','revision','expectedVersion','purchaseVersion','supplierVersion'];
const actionFields={
 'save-pricing':['purchaseId','beerId','selectedCupId','catalogCupId'],
 'confirm-beer':['planId','expectedBeerVersion','details'],
 'archive-poster':['planId','templateId','draft','originalRefs'],
} as const;
const details=['name','englishName','brewery','style','origin','abv','ibu'] as const;
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
function fields(value:unknown,allowed:readonly string[],label:string):asserts value is Record<string,unknown>{
 if(!record(value)||Object.keys(value).some(key=>!allowed.includes(key)))throw Error(label+'包含不支持的字段');
}
export function scopedPreparationInput(value:unknown):Record<string,unknown>&{action:keyof typeof actionFields}{
 if(!record(value)||typeof value.action!=='string'||!Object.hasOwn(actionFields,value.action))throw Error('只允许维护已有订单的准备资料、杯型和海报');
 const action=value.action as keyof typeof actionFields;
 fields(value,[...common,...actionFields[action]],'订单准备');
 if(action==='confirm-beer')fields(value.details,details,'本单酒款资料');
 return {...value,action};
}
function ownText(value:unknown,max=180,required=false){
 if(typeof value!=='string'||value.length>max||/[\r\n\u0000]/.test(value)||required&&!value.trim())throw Error('本单酒款资料包含无效文字');
 return value.trim();
}
const localImage=(value:unknown):value is string=>typeof value==='string'&&/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(value);
/** Explicit projection: no supplier, cost, internal catalog columns, or arbitrary external asset URLs. */
export function scopedPreparationBeer(beer:Beer):Beer{
 const catalog:Record<string,string>={};
 for(const key of ['2','3','5','6','7','8'])if(typeof beer.catalog?.[key]==='string'&&(!['6','7','8'].includes(key)||localImage(beer.catalog[key])))catalog[key]=beer.catalog[key];
 return {id:beer.id,name:beer.name,brewery:beer.brewery,style:beer.style,origin:beer.origin,abv:beer.abv,ibu:beer.ibu||'',tags:[],catalog,...(beer.styleLabel?{styleLabel:beer.styleLabel}:{}),...(beer.originLabel?{originLabel:beer.originLabel}:{}),...(localImage(beer.imageUrl)?{imageUrl:beer.imageUrl}:{})};
}
export function scopedPreparationBeerDraft(raw:unknown,source:Beer):Beer{
 fields(raw,details,'本单酒款资料');
 const abv=ownText(raw.abv,80,true),issue=beerAbvIssue(abv,{required:true});if(issue)throw Error(issue);
 const beer=scopedPreparationBeer(source);
 return {...beer,name:ownText(raw.name,300,true),brewery:ownText(raw.brewery),style:ownText(raw.style),origin:ownText(raw.origin),abv,ibu:optionalBeerIbu(ownText(raw.ibu,80)),styleLabel:'',originLabel:'',catalog:{...beer.catalog,'5':optionalBeerEnglishName(raw.englishName)}};
}
const scopedRefSet=(beer:Beer|undefined,template:{background:string;layerManifest?:string;sourceAudit?:string})=>new Set([template.background,template.layerManifest,template.sourceAudit,beer?.imageUrl,beer?.catalog?.['6'],beer?.catalog?.['7'],beer?.catalog?.['8']].filter(Boolean));
export function scopedPreparationPosterRefs(refs: string[],beer:Beer,template:{background:string;layerManifest?:string;sourceAudit?:string}){
 const allowed=scopedRefSet(beer,template);
 if(refs.some(ref=>!allowed.has(ref)))throw Error('仅可使用当前模板与本单酒款已有的图库图片');
}
const scopedAsset=(asset:LifecycleAsset):LifecycleAsset=>({...asset,url:'/api/lifecycle/assets/'+asset.id+'?preparation=1'});
function scopedPoster(poster:LifecyclePoster,beer?:Beer):LifecyclePoster{
 const {assets,originalRefs,draft,...visible}=poster,allowed=scopedRefSet(beer,poster.templateSnapshot),rawSelection=record(draft.beer)?draft.beer:{};
 const safeDraft=Object.fromEntries(['templateId','edits','manualKeys','layers','templateConfirmed','specialTemplateSelected','priceField','priceText'].filter(key=>Object.hasOwn(draft,key)).map(key=>[key,draft[key]]));
 const selection=Object.fromEntries(['id','name','status','masterId'].filter(key=>typeof rawSelection[key]==='string').map(key=>[key,rawSelection[key]]));
 return {...visible,archivedBy:'',draft:{...safeDraft,beer:selection,artwork:typeof draft.artwork==='string'&&allowed.has(draft.artwork)?draft.artwork:''},originalRefs:originalRefs.filter(ref=>allowed.has(ref)),assets:{...(assets.png?{png:scopedAsset(assets.png)}:{}),...(assets.psd?{psd:scopedAsset(assets.psd)}:{})}};
}
export function scopedPreparationPlan(plan:LifecyclePlan){
 const {id,version,pricingVersion,purchaseId,beerId,purchaseVersion,supplierVersion,cup,pricing,beerConfirmation,poster,validity,posterArchives}=plan;
 const {prices,selectedCupId,storePrice,expiredMemberPrice,expiredMemberCupId,canPrice,ruleSetVersion}=pricing;
 const ruleSnapshot={cups:{[cup.pricingCupId]:{nominalMl:pricing.ruleSnapshot.cups[cup.pricingCupId]?.nominalMl}}};
 const snapshot=beerConfirmation?scopedPreparationBeer(beerConfirmation.snapshot):undefined;
 return {id,version,pricingVersion,purchaseId,beerId,purchaseVersion,supplierVersion,cup,pricing:{prices,selectedCupId,storePrice,expiredMemberPrice,expiredMemberCupId,canPrice,ruleSetVersion,ruleSnapshot},beerConfirmation:beerConfirmation?{...beerConfirmation,snapshot,confirmedBy:''}:null,poster:poster?scopedPoster(poster,snapshot):null,validity,posterArchives:posterArchives?.map(archive=>scopedPoster(archive,snapshot))};
}
