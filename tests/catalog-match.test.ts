import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {approximateResearchCandidates,researchCandidateOutcome,withApproximateCandidates,researchSourceUrl,type ResearchMatchCandidate} from '../lib/catalog-match';
import {researchCandidateFingerprint,researchMatchScope} from '../lib/catalog-match-db';
import {researchedBeerInfoResults} from '../lib/preparation-beer-search';
import {catalogTextEvidence,recommendedKeys} from '../lib/catalog-adoption';
import CatalogMatchCandidates from '../app/catalog-match-candidates';
import {initial} from '../lib/domain';
import type {SearchOutcome} from '../lib/catalog-search';

const sources=[{url:'https://brewery.example/2024',label:'2024年产品页'},{url:'https://brewery.example/2025',label:'2025年产品页'}];
const values=Array(30).fill('');values[0]='中文近似酒名';
const evidence=sources.flatMap((source,index)=>[{field:2,value:`${2024+index}年有来源的中文介绍`,url:source.url,quote:`Version ${2024+index}`,state:'rejected' as const},{field:1,value:String(5+index),url:source.url,quote:`ABV ${5+index}%`,state:'rejected' as const}]);
const outcome:SearchOutcome={values,sources,candidates:[],mode:'searchpro',status:'待核对',message:'',candidateIdentity:{name:'Original Beer',brewery:'Original Brewery'},review:{testedAt:'2026-10-23',identity:'ambiguous',warning:'译名及版本待核对',evidence}};
const normalized=withApproximateCandidates(outcome),candidates=approximateResearchCandidates(normalized);
assert.equal(candidates.length,2);assert(candidates.every(candidate=>candidate.decision==='pending'&&candidate.name==='Original Beer'&&candidate.brewery==='Original Brewery'));
assert(candidates[0].differences.some(value=>value.includes('中文介绍')));assert(candidates[0].differences.some(value=>value.includes('规格未知')));assert(candidates[0].differences.some(value=>value.includes('来源不同')));
assert.notEqual(candidates[0].evidence[0].value,candidates[1].evidence[0].value,'Sources stay separate rather than combining different years');
const results=researchedBeerInfoResults(outcome);assert.equal(results.length,2);assert(results.every(result=>result.matchCandidate?.decision==='pending'&&result.choices.every(choice=>choice.manualReview)));
const mediaCandidates=sources.map((source,i)=>({url:'https://brewery.example/'+(2024+i)+'.jpg',sourceUrl:source.url,label:'Original Beer '+(2024+i),field:7 as const,kind:'product-photo' as const,productScoped:true,status:'needs_review' as const}));
const pictured={...outcome,mediaCandidates,review:{...outcome.review!,images:mediaCandidates}};
for(const [index,candidate] of candidates.entries()){
 const own=researchCandidateOutcome(pictured,candidate);
 assert.deepEqual(own.mediaCandidates,[mediaCandidates[index]]);
 assert.deepEqual(own.review?.images,own.mediaCandidates);
 assert.equal(researchCandidateOutcome(pictured,{...candidate,version:String(2025-index)}).mediaCandidates?.length,0);
}
const extra={...mediaCandidates[0],sourceUrl:'https://brewery.example/gallery',url:'https://brewery.example/gallery-original.jpg'};
const unassigned=researchedBeerInfoResults({...pictured,mediaCandidates:[extra]});
assert.equal(unassigned[0].id,'online:images');assert.equal(unassigned[0].mediaCandidates?.[0].url,extra.url);
assert.equal(unassigned.filter(result=>result.matchCandidate&&result.mediaCandidates?.length).length,0);
{
// An original saved search can have text and product media on different sites.
const ownPhoto={...extra,label:'Original Beer product photo',manualConfirmation:true};
const one={...outcome,sources:[...sources,{url:ownPhoto.sourceUrl,label:'Original Beer'}],identity:outcome.candidateIdentity,review:{...outcome.review!,identity:'missing' as const,evidence:[evidence[0]]},mediaCandidates:[ownPhoto]};
const review=researchedBeerInfoResults(one);
assert.equal(review.length,1);
assert.equal(review[0].mediaCandidates?.[0].url,ownPhoto.url);
assert(review[0].choices.some(c=>c.field==='description'&&c.manualReview));
assert.equal(review[0].matchCandidate?.decision,'pending');
for(const invalid of ['Unrelated beer','Original Beer 2025','Double Original Beer','Original Beer Gluten Free']){
 const split=researchedBeerInfoResults({...one,mediaCandidates:[{...ownPhoto,label:invalid}]});
 assert(!split.some(r=>r.matchCandidate&&r.mediaCandidates?.length));
}
for(const other of [{name:'Different Beer'},{brewery:'Other Brewery'},{version:'2024'},{specification:'330ml'},{decision:'different' as const}]){
 const split=researchedBeerInfoResults({...one,review:{...one.review,approximateCandidates:[{...candidates[0],...other}]}});
 assert(!split.some(r=>r.matchCandidate&&r.mediaCandidates?.length));
}
}
assert.equal(researchCandidateOutcome(outcome,candidates[0]).review?.identity,'ambiguous','Remembered matching never changes automatic identity verification');
const row={id:'research',version:1,values,review:{...normalized.review!,evidence:[]}};
assert.equal(catalogTextEvidence(row).length,4,'Alternative evidence is available through existing single-field adoption');assert.deepEqual(recommendedKeys(row),[],'Approximate candidates are never automatically selected');
const markup=renderToStaticMarkup(createElement(CatalogMatchCandidates,{candidates}));
assert(markup.includes('来源资料与已知规格'));assert(markup.includes(sources[0].url)&&markup.includes(sources[1].url),'All original sources remain accessible');
for(const removed of ['匹配，保存判定','不匹配','对照此候选','待核对','<article'])assert(!markup.includes(removed),'Source references have no version matching cards or gates');
const one=renderToStaticMarkup(createElement(CatalogMatchCandidates,{candidates:candidates.slice(0,1)}));
assert(one.includes(candidates[0].name)&&one.includes(candidates[0].brewery)&&one.includes(sources[0].url));assert(!one.includes(sources[1].url));
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,identity:'matched',evidence:evidence.map(item=>({...item,state:'needs_review'}))}}).length,0);
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,evidence:[]}}).length,0,'Do not invent alternatives without evidence');
assert.equal(researchSourceUrl('https://user:secret@brewery.example/source'),'');assert.equal(researchSourceUrl('javascript:alert(1)'),'');
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[candidates[0],{...candidates[0],key:'candidate:1',chineseName:'仅编号不同'}]}}).length,1,'Duplicating one source does not manufacture a second candidate');
const fingerprint=researchCandidateFingerprint(candidates[0]);assert.equal(fingerprint,researchCandidateFingerprint({...candidates[0],decision:'matched',decisionVersion:3,reusedDecision:true}));assert.notEqual(fingerprint,researchCandidateFingerprint({...candidates[0],specification:'20 L'}));assert.notEqual(fingerprint,researchCandidateFingerprint({...candidates[0],evidence:[{...candidates[0].evidence[0],value:'来源内容更新'}]}));
const query={name:'中文近似酒名',hints:{brewery:'酒厂',notes:'2024 20 L'}},beer=initial('admin').beers[0],permissions=['catalog.view','catalog.edit'];
const scope=researchMatchScope(query,permissions,'library-v1',beer);
assert.equal(scope,researchMatchScope({hints:{notes:'2024 20 L',brewery:'酒厂'},name:query.name},[...permissions].reverse(),'library-v1',beer));
assert.equal(scope,researchMatchScope(query,permissions,'library-v1',{...beer,catalogCupId:'different-cup',catalog:{...beer.catalog,'2':'已采用的新介绍','7':'new-image','11':'new-price'}}),'Adopting descriptions or changing cup/image/price does not discard an identity judgment');
assert.notEqual(scope,researchMatchScope(query,permissions,'library-v1',{...beer,catalog:{...beer.catalog,'5':'Different Original Version'}}),'Changed original name requires another decision');
for(const changed of [researchMatchScope({...query,name:'另一中文名'},permissions,'library-v1',beer),researchMatchScope({...query,hints:{...query.hints,notes:'2025 30 L'}},permissions,'library-v1',beer),researchMatchScope(query,['catalog.view'],'library-v1',beer),researchMatchScope(query,permissions,'library-v2',beer),researchMatchScope(query,permissions,'library-v1',{...beer,id:'another-master'}),researchMatchScope(query,permissions,'library-v1',{...beer,abv:'6'})])assert.notEqual(scope,changed);
console.log('PASS: two source-specific Chinese candidates, visible original identity/differences, pending manual adoption, no fabricated fallback and exact-context invalidation.');

const identical={...candidates[0],evidence:[{field:1,value:'5',url:sources[0].url,quote:'ABV 5',state:'needs_review' as const}]};
const secondSource={...identical,key:'candidate:1',evidence:[{...identical.evidence[0],url:sources[1].url}],sources:[sources[1]]};
const consolidated=approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[identical,secondSource]}});
assert.equal(consolidated.length,1,'Different sources of identical fields are one interpretation');
assert.equal(consolidated[0].sources.length,2,'Both sources remain inspectable');
assert.equal(consolidated[0].evidence.length,2,'All source evidence survives merging');
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[identical,{...secondSource,version:'2026'}]}}).length,2,'Real versions stay separate');
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[identical,{...secondSource,brewery:'Other brewery'}]}}).length,2,'Different breweries stay separate');

// A source which contains two conflicting values cannot be treated as a duplicate
// of a source containing just one, regardless of their arrival order.
const mixed={...secondSource,evidence:[...secondSource.evidence,{...secondSource.evidence[0],value:'6'}]};
for(const alternatives of [[identical,mixed],[mixed,identical]])assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:alternatives}}).length,2);
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[{...identical,evidence:[{...identical.evidence[0],value:'5.2'}]},{...secondSource,evidence:[{...secondSource.evidence[0],value:'52'}]}]}}).length,2,'Decimal punctuation remains a real parameter difference');
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[{...identical,nameEvidence:[{field:'beerEnglishName',value:'Edition One',url:sources[0].url,quote:'Edition One'}]},{...secondSource,nameEvidence:[{field:'beerEnglishName',value:'Edition Two',url:sources[1].url,quote:'Edition Two'}]}]}}).length,2,'Conflicting original-name proofs stay separate');
assert.equal(approximateResearchCandidates({...outcome,review:{...outcome.review!,approximateCandidates:[{...identical,decision:'matched'},secondSource]}}).length,2,'A pending source cannot inherit another candidate judgment');
assert.notEqual(researchCandidateFingerprint(identical),researchCandidateFingerprint(consolidated[0]),'Adding a source requires a fresh exact-evidence decision');
const third={url:'https://brewery.example/third',label:'第三来源'},threeSourceEvidence=[...identical.evidence,{...identical.evidence[0],url:sources[1].url},{...identical.evidence[0],value:'6',url:third.url}];
const threeSource=approximateResearchCandidates({...outcome,sources:[...sources,third],review:{...outcome.review!,approximateCandidates:undefined,evidence:threeSourceEvidence}});
assert.equal(threeSource.length,2,'Merge duplicate sources before limiting interpretations, so the real third-source conflict remains visible');
assert.equal(threeSource[0].sources.length,2);assert.equal(threeSource[1].evidence[0].value,'6');
console.log('PASS: candidate consolidation preserves asymmetric field conflicts, numeric precision, original-name evidence and exact decision fingerprints.');

const manySources=Array.from({length:12},(_,index)=>({url:`https://brewery.example/source-${index}`,label:`来源${index}`}));
const boundedKeys=approximateResearchCandidates({...outcome,sources:manySources,review:{...outcome.review!,approximateCandidates:undefined,evidence:manySources.map((source,index)=>({...identical.evidence[0],url:source.url,value:index===11?'6':'5'}))}});
assert.deepEqual(boundedKeys.map(item=>item.key),['candidate:0','candidate:1'],'Consolidation keeps supported unique API keys even when duplicate sources precede the real alternative');
