import assert from 'node:assert/strict';
import {scopedPreparationBeer,scopedPreparationBeerDraft,scopedPreparationInput,scopedPreparationPlan,scopedPreparationPosterRefs} from '../lib/scoped-order-preparation';
import type {Beer} from '../lib/domain';
import type {LifecyclePlan} from '../lib/lifecycle-types';

const initial={action:'save-pricing',purchaseId:'order-line-1',beerId:'beer-1',selectedCupId:'C330',catalogCupId:'cup-c330',revision:9,expectedVersion:0,purchaseVersion:'version',supplierVersion:3};
assert.deepEqual(scopedPreparationInput(initial),initial);
for(const extra of [{rememberCup:true},{createCatalogCup:true},{manualPrices:{C330:'1'}},{costAdjustment:'85-percent'},{paymentStatus:'paid'},{supplierId:'another'},{purchaseSnapshot:{}},{memo:'x'}])assert.throws(()=>scopedPreparationInput({...initial,...extra}));
for(const action of ['purchaseCreate','purchaseUpdate','purchasePayment','purchaseReceive','beerSave','link-supplier','__proto__','toString'])assert.throws(()=>scopedPreparationInput({...initial,action}));
assert.throws(()=>scopedPreparationInput({action:'confirm-beer',details:{name:'新文案',board:'A'}}));
assert.throws(()=>scopedPreparationInput({action:'confirm-beer',details:{name:'新文案',imageUrl:'/api/beer-images/arbitrary'}}));

const label='/api/beer-images/'+ 'a'.repeat(8)+'-aaaa-aaaa-aaaa-'+ 'a'.repeat(12);
const beer:Beer={id:'beer-1',name:'共享名称',style:'IPA',brewery:'原厂',origin:'中国',abv:'7.3',ibu:'50',tags:['内部标签'],imageUrl:'https://images.example.com/tracker',catalog:{'5':'English','6':label,'10':'保留的杯型','99':'内部资料'}};
const original=structuredClone(beer);
const answer=scopedPreparationBeerDraft({name:'本单名称',englishName:'This order only',style:'淡色',brewery:'原厂',origin:'中国',abv:'0',ibu:''},beer);
assert.equal(answer.name,'本单名称');assert.equal(answer.abv,'0');assert.equal(answer.catalog?.['5'],'This order only');assert.equal(answer.catalog?.['6'],label);
assert.deepEqual(beer,original);
assert.equal(scopedPreparationBeer(beer).imageUrl,undefined);assert.equal(answer.catalog?.['99'],undefined);assert.deepEqual(answer.tags,[]);
assert.throws(()=>scopedPreparationBeerDraft({name:'本单名称',englishName:'x',style:'淡色',brewery:'原厂',origin:'中国',abv:'99.9999e4',ibu:''},beer));
assert.throws(()=>scopedPreparationBeerDraft({name:'',englishName:'x',style:'淡色',brewery:'原厂',origin:'中国',abv:'0',ibu:''},beer));
assert.throws(()=>scopedPreparationPosterRefs([label.replaceAll('a','b')],answer,{background:'/posters/template.webp'}));
scopedPreparationPosterRefs([label,'/posters/template.webp'],answer,{background:'/posters/template.webp'});

const plan={id:'lifecycle-1',version:1,pricingVersion:1,purchaseId:'order-line-1',beerId:'beer-1',purchaseVersion:'v',supplierVersion:3,createdBy:'manager-secret-user',updatedBy:'manager-secret-user',
 purchaseSnapshot:{supplierName:'private supplier',purchasePrice:'private cost',paymentStatus:'paid'},
 cup:{pricingCupId:'C330',catalogCupId:'cup-c330',catalogCupName:'测试杯'},pricing:{prices:{C330:'36'},selectedCupId:'C330',storePrice:'36',ruleSnapshot:{cups:{C330:{nominalMl:330}},privateRule:'should not show'},inputSnapshot:{purchaseCost:'private cost'},effectivePurchaseCost:'private cost'},
 beerConfirmation:{snapshot:beer,sourceHash:'master-ver',snapshotHash:'confirm-ver',confirmedBy:'manager-secret-user'},
 poster:{templateSnapshot:{background:'/posters/template.webp'},originalRefs:[label,'/posters/template.webp','/posters/else.webp'],draft:{templateId:'template',edits:{},artwork:label,beer:{id:'beer:beer-1',masterId:'beer-1',name:'本单名称',status:'ready',supplierName:'private supplier'},aliasedCost:'private cost'},archivedBy:'manager-secret-user',assets:{png:{id:'scoped-file-id',url:'/api/lifecycle/assets/scoped-file-id'}}},
} as unknown as LifecyclePlan;
const visible=scopedPreparationPlan(plan),serialized=JSON.stringify(visible);
for(const hidden of ['private supplier','private cost','manager-secret-user','purchaseSnapshot','purchaseCost','内部资料','should not show','/posters/else.webp'])assert(!serialized.includes(hidden),hidden);
assert.equal(visible.pricing.ruleSnapshot.cups.C330.nominalMl,330);
assert.equal(visible.poster?.assets.png?.url,'/api/lifecycle/assets/scoped-file-id?preparation=1');
console.log('PASS scoped preparation: allowlisted actions and fields; no shared writes, unlinked poster refs or procurement fields in projection');
