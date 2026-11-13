import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {discoverProductFacts} from '../lib/catalog-media';
import {researchBeerWithSearchPro,validateEvidence} from '../lib/catalog-research';
import {ratingResearchSources,untappdRatingEvidence,untappdBeerUrl} from '../lib/catalog-rating';
import {localBeerInfoResults,preparationRatingIdentity,preparationRatingReference,researchedBeerInfoResult} from '../lib/preparation-beer-search';
import {preparationBeerInfoAdoptions,preparationPayload} from '../lib/preparation-validation';
import {initial,command} from '../lib/domain';
import {preparationBeerForm,preparationBeerSave} from '../lib/preparation-beer';

const url='https://untappd.com/b/synthetic-brewery-bright-day-2026/123';
const product={'@type':'Product',sku:123,name:'Synthetic Brewery Bright Day 2026',brand:{name:'Synthetic Brewery'},aggregateRating:{'@type':'AggregateRating',ratingValue:4.126,bestRating:5,reviewCount:80}};
const html=(data:unknown)=>'<script type="application/ld+json">'+JSON.stringify(data)+'</script>';
const fact=discoverProductFacts(html(product),url,'Bright Day 2026','Synthetic Brewery')[0];
assert.equal(fact.value,'4.126','Do not round a rating away from its literal source before evidence validation');
assert(untappdRatingEvidence({...fact,state:'needs_review'}));
assert.equal(discoverProductFacts(html({...product,aggregateRating:{...product.aggregateRating,ratingCount:'90',reviewCount:undefined}}),url,'Bright Day 2026','Synthetic Brewery')[0].ratingCount,90);
for(const invalid of [undefined,null,'',false,'not-rated'])assert.equal(discoverProductFacts(html({...product,aggregateRating:{...product.aggregateRating,ratingValue:invalid}}),url,'Bright Day 2026','Synthetic Brewery').length,0,'Missing ratings must not turn into zero');
for(const [name,brewery] of [['Bright Day 2025','Synthetic Brewery'],['Bright Day 2026','Other Brewery']])assert.equal(discoverProductFacts(html(product),url,name,brewery).length,0);
for(const invalid of [undefined,0,-1,'unknown',1.5])assert.equal(discoverProductFacts(html({...product,aggregateRating:{...product.aggregateRating,reviewCount:invalid}}),url,'Bright Day 2026','Synthetic Brewery').length,0);
for(const bad of ['https://untappd.com/v/pub/123','https://example.com/b/beer/123','https://user:pass@untappd.com/b/beer/123','https://untappd.com:444/b/beer/123'])assert(!untappdBeerUrl(bad));
assert(validateEvidence([{...fact,url:'https://untappd.com/beer/123'}],[{url:'https://untappd.com/beer/123',snippet:fact.quote}],[3])[0].sourceValidated,'Canonical beer ID pages share the same source validation');
const sources=[...Array.from({length:30},(_,i)=>({url:'https://brewery.example/beer-'+i})),{url}];
for(const limit of [8,24]){const selected=ratingResearchSources(sources,limit);assert.equal(selected.length,limit);assert(selected.some(item=>item.url===url),'Untappd source is retained in the existing bounded source budget');}

// Exercise provider search -> extraction -> literal page facts -> preparation mapping
// with all transports replaced; no provider key or network is accessed.
const original=globalThis.fetch,envKeys=['TENCENT_SEARCHPRO_API_KEY','TENCENT_TOKENHUB_API_KEY'] as const,previous=envKeys.map(key=>process.env[key]);
let modelCalls=0,pageCalls=0;
try{
 process.env.TENCENT_SEARCHPRO_API_KEY='synthetic-search-only';process.env.TENCENT_TOKENHUB_API_KEY='synthetic-model-only';
 globalThis.fetch=async(input,options)=>{
  if(String(input).includes('api.wsa.cloud.tencent.com'))return Response.json({Response:{Pages:[{url,title:'Synthetic Brewery Bright Day 2026',passage:'Bright Day 2026 by Synthetic Brewery',pics:[]}]}});
  if(String(input).startsWith('https://untappd.com/')){pageCalls++;return new Response(html(product),{headers:{'Content-Type':'text/html'}});}
  assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');modelCalls++;
  return Response.json({choices:[{message:{content:JSON.stringify(modelCalls===1?{identity:'matched',name:'Bright Day 2026',brewery:'Synthetic Brewery',fields:[{field:3,value:'4.13',url,quote:'Missing rating count',platform:'Untappd'}]}:{identity:'matched',approvedFields:[]})}}]});
 };
 const outcome=await researchBeerWithSearchPro('Bright Day 2026');assert.equal(modelCalls,2);assert.equal(pageCalls,1);
 const result=researchedBeerInfoResult(outcome),choice=result.choices.find(item=>item.field==='rating')!;
 assert(choice,'A rejected model field cannot suppress independently identity-checked publisher rating facts');assert.equal(choice.value,'4.126');assert.equal(choice.ratingCount,80);assert.equal(choice.sourceUrl,url);
 const identity={beerName:'合成晴日 2026',beerEnglishName:'Bright Day 2026',brewery:'合成酒厂',breweryEnglishName:'Synthetic Brewery'};
 const adopted={ratingIdentity:preparationRatingIdentity(identity),field:'rating' as const,value:choice.value,ratingCount:choice.ratingCount,sourceUrl:url,sourceLabel:'Untappd',referenceId:result.id,referenceName:result.name,referenceBrewery:result.brewery,quote:choice.quote,adoptedAt:'2026-10-26T00:00:00.000Z',manualReview:false};
 const forms={...identity,...choice.patch,beerInfoAdoptions:JSON.stringify([adopted])};
 assert.equal(preparationBeerInfoAdoptions(forms.beerInfoAdoptions)[0].ratingCount,80);
 const restored=preparationPayload({activeStage:'information',forms}).forms;assert.equal(preparationRatingReference(restored)?.ratingCount,80);
 assert.equal(preparationRatingReference({...restored,rating:'3.5'}),undefined,'Manual rating edits cannot inherit the prior score reference');
 for(const field of ['beerName','beerEnglishName','brewery','breweryEnglishName'] as const)assert.equal(preparationRatingReference({...restored,[field]:'Different identity or 2025 version'}),undefined,'Changing '+field+' cannot keep the old rating reference current');
 assert.equal(preparationRatingReference({...restored,description:'Edited description',abv:'6.5'})?.ratingCount,80,'Unrelated edits keep the same beer rating reference');
 const legacy={...adopted};delete (legacy as Partial<typeof adopted>).ratingIdentity;
 const legacyForms={...restored,beerInfoAdoptions:JSON.stringify([legacy])};assert.equal(preparationRatingReference(legacyForms),undefined,'Legacy references without captured identity remain historical until reviewed again');
 assert.deepEqual(preparationBeerInfoAdoptions(legacyForms.beerInfoAdoptions),[legacy],'Historical references are retained for review');
 assert.equal(JSON.parse(restored.beerInfoAdoptions!)[0].ratingIdentity,adopted.ratingIdentity);

 for(const bad of [{...adopted,ratingCount:0},{...adopted,ratingCount:1.1},{...adopted,ratingCount:Number.MAX_SAFE_INTEGER+1},{...adopted,field:'description'}])assert.throws(()=>preparationBeerInfoAdoptions(JSON.stringify([bad])));
 const state=initial('admin'),beer={...state.beers[0],abv:'5',catalog:{'3':'3.1','11':'38'}};state.beers[0]=beer;
 const saved=command(state,'beerSave',preparationBeerSave(beer,{...preparationBeerForm(beer),...forms}),{id:'admin',name:'Synthetic'}).state;
 assert.equal(saved.beers[0].catalog?.['3'],'4.126');assert.equal(preparationBeerForm(saved.beers[0]).rating,'4.126');assert.equal(saved.beers[0].catalog?.['11'],'38');assert.deepEqual(saved.kegs,state.kegs);
 const local=localBeerInfoResults([{id:'saved',version:1,values:outcome.values,sources:outcome.sources,review:outcome.review}],'Bright Day 2026')[0].choices.find(item=>item.field==='rating')!;assert.equal(local.ratingCount,80);assert.equal(local.sourceUrl,url);
 assert(researchedBeerInfoResult({...outcome,review:{...outcome.review!,evidence:[]},values:Array(30).fill('')}).unavailable?.some(item=>item.label==='Untappd 评分'));
}finally{globalThis.fetch=original;envKeys.forEach((key,i)=>previous[i]===undefined?delete process.env[key]:process.env[key]=previous[i]);}
console.log('PASS: exact Untappd rating/count/source through synthetic provider, source budgets, identity/version rejection, draft adoption recovery and shared score save without inventory changes.');
