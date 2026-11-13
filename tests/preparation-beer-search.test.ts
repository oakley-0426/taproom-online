import assert from 'node:assert/strict';
import {localBeerInfoResults,researchedBeerInfoResult,researchedBeerInfoResults} from '../lib/preparation-beer-search';
import {preparationPayload,preparationBeerInfoAdoptions} from '../lib/preparation-validation';
import type {CatalogRow} from '../lib/catalog';
import type {SearchOutcome} from '../lib/catalog-search';
import type {BeerInfoAdoption} from '../lib/preparation-types';
import {preparationBeerForm,preparationBeerSave} from '../lib/preparation-beer';
import {initial,command} from '../lib/domain';

const values=Array(30).fill('');values[0]='合成酒';values[1]='5.2';values[2]='有来源的介绍';values[5]='Synthetic Beer';values[10]='不应写入的杯型';values[15]='999';values[29]='100';
const rows:CatalogRow[]=[{id:'reference-1',version:3,beerId:'stable-beer',brewery:'合成酒厂甲',style:'待分类',origin:'未知',values},{id:'reference-2',version:0,brewery:'合成酒厂乙',values:values.map((value,index)=>index===0?'合成酒 新版':value)},{id:'other-beer',version:1,values:values.map((value,index)=>index===0?'另一款':index===5?'Other':value)}];
const local=localBeerInfoResults(rows,'合成酒');
assert.equal(local.length,2,'Same-name/version candidates stay separate for human review');
assert.equal(local[0].version,3);assert.equal(local[0].brewery,'合成酒厂甲');assert.equal(local[1].brewery,'合成酒厂乙');
assert.equal(localBeerInfoResults(rows,'synthetic beer').length,2);assert.equal(localBeerInfoResults(rows,'').length,0);
assert(!local[0].choices.some(choice=>choice.field==='style'||choice.field==='origin'),'Unknown classifications cannot fill the draft');
assert.deepEqual(local[0].choices.map(choice=>choice.field),['beerName','beerEnglishName','brewery','abv','description']);
assert(local.every(result=>result.choices.every(choice=>Object.keys(choice.patch).every(field=>['beerName','beerEnglishName','brewery','breweryEnglishName','rating','style','styleLabel','origin','originLabel','abv','description'].includes(field)))),'No master ID, cups, prices, orders or inventory may be adopted');
assert.equal(local[0].choices.find(choice=>choice.field==='description')!.patch.description,'有来源的介绍');

const outcome:SearchOutcome={values,sources:[{url:'https://brewery.example/beer',label:'酒厂产品页'}],status:'待核对',candidates:[],mode:'searchpro',message:'完成',review:{testedAt:'2026-10-21',identity:'matched',warning:'',evidence:[{field:1,value:'5.5',url:'https://brewery.example/beer',quote:'ABV: 5.5%',state:'needs_review'},{field:4,value:'美国',url:'https://brewery.example/beer',quote:'United States',state:'needs_review'},{field:2,value:'缺少引用的介绍',url:'javascript:alert(1)',quote:'',state:'rejected'},{field:1,value:'200',url:'https://brewery.example/beer',quote:'ABV: 200%',state:'rejected'},{field:5,value:'Synthetic Beer',url:'https://brewery.example/beer',quote:'Synthetic Beer',state:'needs_review'}]}};
const online=researchedBeerInfoResult(outcome);
assert.equal(online.choices.length,4,'Only supported, valid beer fields become draft choices');
assert.equal(online.choices.find(choice=>choice.field==='origin')!.value,'美洲','Reuse catalog canonical origin mapping');
assert.equal(online.choices.find(choice=>choice.field==='description')!.sourceUrl,undefined,'Unsafe links never reach the UI');
assert.equal(online.choices.find(choice=>choice.field==='description')!.manualReview,true);
assert.equal(online.choices.find(choice=>choice.field==='abv')!.sourceLabel,'酒厂产品页');
const uncertain=researchedBeerInfoResult({...outcome,review:{...outcome.review!,identity:'missing'}});
assert(uncertain.choices.every(choice=>choice.manualReview),'Unmatched identities require explicit acknowledgement');
assert.equal(online.sources?.length,1);assert.equal(online.unavailable?.find(item=>item.label==='酒精度')?.reason,'酒精度格式无效');
const withoutReview=researchedBeerInfoResult({...outcome,review:undefined,evidence:outcome.review!.evidence});
assert.equal(withoutReview.choices.length,4,'Top-level evidence must not disappear when review metadata is missing');
assert(withoutReview.choices.every(choice=>choice.manualReview));
const savedFallback=researchedBeerInfoResult({...outcome,review:undefined,evidence:undefined,mode:'local'});
assert(savedFallback.choices.some(choice=>choice.field==='description'&&choice.value===values[2]&&choice.manualReview),'Existing returned text stays reviewable without inventing citations');
assert.match(savedFallback.label,/本地参考/);
const empty=researchedBeerInfoResult({...outcome,values:Array(30).fill(''),review:{...outcome.review!,warning:'配方年份待核对',evidence:[]},sources:[...outcome.sources,{label:'unsafe',url:'javascript:alert(1)'}]});
assert.equal(empty.choices.length,0);assert.deepEqual(empty.sources,outcome.sources);assert.match(empty.message!,/已找到来源/);assert.equal(empty.warning,'配方年份待核对');
const absent=researchedBeerInfoResult({...outcome,values:Array(30).fill(''),sources:[],review:undefined});assert.match(absent.message!,/暂无有效匹配/);
assert.match(researchedBeerInfoResult({...outcome,mode:'unconfigured'}).diagnostics!,/未启用/);

const evidence:BeerInfoAdoption={field:'description',value:'已采用介绍',sourceUrl:'https://brewery.example/beer',sourceLabel:'酒厂产品页',referenceId:'online',referenceName:'合成酒',referenceBrewery:'合成酒厂',searchDraftKey:'personal-preview-key',quote:'公开页面短引用',adoptedAt:'2026-10-21T08:00:00.000Z',manualReview:true};
assert.deepEqual(preparationBeerInfoAdoptions(JSON.stringify([evidence])),[evidence]);
assert.equal(preparationPayload({activeStage:'information',forms:{beerInfoAdoptions:JSON.stringify([evidence])}}).forms.beerInfoAdoptions,JSON.stringify([evidence]));
for(const invalid of [
 {...evidence,beerId:'replacement-id'},
 {...evidence,field:'catalogCupId'},
 {...evidence,sourceUrl:'javascript:alert(1)'},
 {...evidence,sourceUrl:'https://user:secret@brewery.example/beer'},
 {...evidence,sourceUrl:'/private-file/source'},
 {...evidence,quote:'x'.repeat(301)},
 {...evidence,value:'x'.repeat(4001)},
 {...evidence,referenceVersion:-1},
 {...evidence,manualReview:'true'},
 {...evidence,adoptedAt:'unknown'},
])assert.throws(()=>preparationBeerInfoAdoptions(JSON.stringify([invalid])));
assert.throws(()=>preparationBeerInfoAdoptions(JSON.stringify(Array(31).fill(evidence))));
assert.throws(()=>preparationBeerInfoAdoptions('{"__proto__":{"field":"description"}}'));
const remote='https://synthetic.example/catalog-beer.png',state=initial('admin'),master={...state.beers[0],abv:'5.2',catalog:{'2':'原介绍','7':remote,'11':'原已发布售价'}};state.beers[0]=master;
assert.equal(preparationBeerForm(master).imageUrl,remote,'Preparation reads the canonical saved catalog image');
const savedPayload=preparationBeerSave(master,{...preparationBeerForm(master),description:'只修改介绍'});assert(!('imageUrl' in savedPayload),'An unchanged HTTPS image is omitted from the upload-only command');
const savedMaster=command(state,'beerSave',savedPayload,{id:'admin',name:'合成管理员'}).state.beers[0];assert.equal(savedMaster.catalog?.['7'],remote);assert.equal(savedMaster.catalog?.['2'],'只修改介绍');assert.equal(savedMaster.catalog?.['11'],'原已发布售价');
const legacyPayload=preparationBeerSave(master,{...preparationBeerForm(master),imageUrl:'',description:'旧草稿只改介绍'});assert.equal(command(state,'beerSave',legacyPayload,{id:'admin',name:'合成管理员'}).state.beers[0].catalog?.['7'],remote,'An untouched empty legacy draft cannot erase the current image');
const uploaded='/api/beer-images/11111111-1111-4111-8111-111111111111',uploadedPayload=preparationBeerSave(master,{...preparationBeerForm(master),imageUrl:uploaded});assert.equal(command(state,'beerSave',uploadedPayload,{id:'admin',name:'合成管理员'}).state.beers[0].catalog?.['7'],uploaded,'An explicit new upload still updates through the original image validation');
assert.throws(()=>command(state,'beerSave',preparationBeerSave(master,{...preparationBeerForm(master),imageUrl:'https://synthetic.example/replacement.png'}),{id:'admin',name:'合成管理员'}),/图片地址无效/,'The upload-only imageUrl boundary is not widened');
console.log('PASS: separate local versions, shared-field-only draft adoption, safe sources, canonical origins, manual review and bounded personal provenance.');

const {deduplicateBeerInfoChoices}=await import('../lib/preparation-beer-search');
const shared={key:'english-a',field:'beerEnglishName' as const,label:'英文酒名',value:'Actual Beer',patch:{beerEnglishName:'Actual Beer'},sourceUrl:'https://brewery.example/beer',sourceLabel:'官网'};
const collapsed=deduplicateBeerInfoChoices([shared,{...shared,key:'english-b',sourceUrl:'https://source.example/beer',sourceLabel:'另一来源'}]);
assert.equal(collapsed.length,1);assert.equal(collapsed[0].references?.length,1);
assert.equal(deduplicateBeerInfoChoices([shared,{...shared,value:'Actual Beer 2025',patch:{beerEnglishName:'Actual Beer 2025'}}]).length,2);

const mainValues=Array(30).fill('');mainValues[0]='同一已核实产品';
const sameProduct={key:'candidate:0',chineseName:'来源说明',name:'Confirmed IPA',brewery:'Confirmed Brewery',version:'易拉罐',specification:'',evidence:[{field:2,value:'另一段介绍',url:'https://source.example/beer',quote:'Other text',state:'rejected' as const}],sources:[{url:'https://source.example/beer',label:'另一来源'}],differences:[],decision:'pending' as const,decisionVersion:0};
const verifiedProduct={values:mainValues,sources:[{url:'https://untappd.com/b/confirmed-beer/123',label:'Untappd'}],mode:'searchpro' as const,status:'',message:'',candidates:[],identity:{name:'Confirmed IPA',brewery:'Confirmed Brewery'},review:{testedAt:'',identity:'matched' as const,warning:'',evidence:[{field:3,value:'3.987',url:'https://untappd.com/b/confirmed-beer/123',quote:'(3.987) 1,234 Ratings',platform:'Untappd',ratingCount:1234,state:'needs_review' as const}],approximateCandidates:[sameProduct]}};
const verifiedResults=researchedBeerInfoResults(verifiedProduct);
assert.equal(verifiedResults.length,1);assert.equal(verifiedResults[0].matchCandidate,undefined);assert(verifiedResults[0].choices.some(choice=>choice.field==='rating'&&choice.ratingCount===1234),'Verified main rating is not lost behind partial same-product source interpretations');
const productAndVersion=researchedBeerInfoResults({...verifiedProduct,review:{...verifiedProduct.review,approximateCandidates:[{...sameProduct,version:'2026'}]}});
assert(productAndVersion[0].choices.some(choice=>choice.field==='rating'&&choice.ratingCount===1234));
assert(productAndVersion[1].matchCandidate,'An explicit version keeps its decision gate');

const {preparationSearchHints}=await import('../lib/preparation-beer-search');
const dossier={beerEnglishName:'Old Product',brewery:'原酒厂',originalBeerDescription:'原酒款 20L'};
assert.deepEqual(preparationSearchHints('改搜另一款','原酒款',dossier),{});
assert.equal(preparationSearchHints(' old product ','原酒款',dossier).brewery,'原酒厂');
assert.equal(preparationSearchHints('原酒款','原酒款',dossier).english,'Old Product');
