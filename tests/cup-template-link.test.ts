import assert from 'node:assert/strict';
import {catalogCupPricingId,posterTemplateFitsCup,pricingCupTemplateGroup,resolvePricingCup} from '../lib/cup-template-link';
import {lifecycleCup,lifecycleValidity} from '../lib/lifecycle';
import {lifecyclePosterPriceText} from '../lib/lifecycle-poster';
import {pricingConfiguration,previewPricing} from '../lib/pricing';
import type {LifecyclePlan} from '../lib/lifecycle-types';
const cups=[{id:'stable-stout',name:'世涛杯 330mL'},{id:'stable-stem',name:'直筒高脚杯 355mL'},{id:'stable-teku',name:'特酷杯 375mL'},{id:'stable-straight',name:'标准杯 400mL'}];
const expected=[['C330','stable-stout','大肚杯'],['C355','stable-stem','高脚杯'],['C375','stable-teku','特酷杯'],['C400','stable-straight','直杯']] as const;
for(const [id,catalogId,group] of expected){
 const link=resolvePricingCup(id,cups);assert.equal(link.status,'linked');if(link.status!=='linked')throw Error('expected linked');
 assert.equal(link.cup.id,catalogId);assert.equal(link.group,group);assert.equal(pricingCupTemplateGroup(id),group);
 const cup=lifecycleCup(id,link.cup.id,cups);assert(posterTemplateFitsCup(cup,{group}));
 for(const other of expected.filter(item=>item[0]!==id))assert(!posterTemplateFitsCup(cup,{group:other[2]}));
 assert(!posterTemplateFitsCup(cup,{group:'合酿'}));assert(posterTemplateFitsCup(cup,{group:'合酿'},true));
}
assert.equal(resolvePricingCup('C355',[{id:'same-capacity',name:'品脱杯 355mL'}]).status,'missing');
assert.equal(resolvePricingCup('C375',[{id:'same-capacity',name:'笛形杯 375mL'}]).status,'missing');
assert.equal(resolvePricingCup('C330',[{id:'unknown',name:'330mL杯'}]).status,'missing');
assert.equal(resolvePricingCup('C330',[{id:'old-name',name:'郁金香杯 330mL'}]).status,'missing');
assert.equal(resolvePricingCup('C400',[]).status,'missing');
assert.equal(resolvePricingCup('C440',cups).status,'missing');
assert.equal(resolvePricingCup('C400',[...cups,{id:'second-straight',name:'直身杯 400mL'}]).status,'ambiguous');
assert.equal(catalogCupPricingId({id:'stable-stout',name:'世涛杯 400mL'}),null);
assert.throws(()=>lifecycleCup('C400','stable-stout',cups),/不对应/);
assert.equal(lifecycleCup('C400','stable-straight',[...cups,{id:'duplicate',name:'直杯 400mL'}]).catalogCupId,'stable-straight','Explicit stable choice resolves ambiguous shape aliases');
// An old manually paired snapshot can still be read; stricter rules apply on a new save.
const historical={purchaseId:'old',beerId:'old-beer',cup:{pricingCupId:'C330',catalogCupId:'legacy',catalogCupName:'旧人工杯'}} as LifecyclePlan;
assert(lifecycleValidity(historical,undefined,undefined,[{id:'legacy',name:'旧人工杯'}]).cupCurrent);
const pricing=previewPricing({pricingMode:'standard',ruleSetVersion:pricingConfiguration().version,purchaseCost:'680',containerId:'20L',selectedCupId:'C400'});
assert.equal(lifecyclePosterPriceText({pricing,cup:{pricingCupId:'C400',catalogCupId:'stable-straight',catalogCupName:'标准杯 400mL'}}),'标准杯 400mL ¥48');
assert.equal(lifecyclePosterPriceText({pricing,cup:{pricingCupId:'C400',catalogCupId:'stable-straight',catalogCupName:'标准杯'}}),'标准杯 400mL ¥48');
console.log('PASS: explicit price-to-catalog-to-template links, wrong shape/capacity and ambiguity rejection, manual-only collaboration theme, legacy read compatibility, and one printed capacity.');
