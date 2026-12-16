import assert from 'node:assert/strict';
import {adoptionChoices,recommendedKeys} from '../lib/catalog-adoption';
import type {CatalogRow} from '../lib/catalog';
const row:CatalogRow={id:'test',version:0,values:Array(30).fill(''),review:{testedAt:'2026-10-10',identity:'matched',warning:'',evidence:[{field:1,value:'5',url:'https://brewery.example/beer',quote:'ABV 5%',state:'needs_review'},{field:3,value:'4.01',url:'https://untappd.com/b/exact/123',quote:'4.01 · 500 Ratings',platform:'Untappd',ratingCount:500,state:'needs_review'},{field:4,value:'美国',url:'https://example.com/venue',quote:'United States',state:'rejected'}],images:[{field:7,url:'/api/beer-images/11111111-1111-1111-1111-111111111111',sourceUrl:'https://brewery.example/beer',label:'Beer',kind:'product-photo',status:'needs_review',width:1500,height:1500,size:100000},{field:7,url:'/api/beer-images/22222222-2222-2222-2222-222222222222',sourceUrl:'https://brewery.example/whole-cone-beer',label:'Whole Cone Beer',kind:'product-photo',status:'needs_review',width:2500,height:2500,size:200000}]}};
assert.deepEqual(recommendedKeys(row),['field:0','field:1','image:0']);
const historical=structuredClone(row);
historical.review!.images![0].sourceUrl='https://www.jiuhuar.com/craftbeer/123';
const historicalImages=adoptionChoices(historical).filter(item=>item.image);
assert.deepEqual(historicalImages.map(item=>item.key),['image:1'],'Hiding an excluded image must not shift persisted indexes');
assert(!recommendedKeys(historical).includes('image:0'));
row.values[1]='4.9';row.values[3]='4';row.values[7]='/api/beer-images/33333333-3333-3333-3333-333333333333';row.imageInfo={7:{width:1000,height:1400,size:200000}};
assert.deepEqual(recommendedKeys(row),[]);assert.deepEqual(recommendedKeys(row,'refresh'),['field:1','image:0']);
row.imageInfo[7]={width:1600,height:1600,size:200000};assert.deepEqual(recommendedKeys(row,'refresh'),['field:1']);
assert(adoptionChoices(row).find(c=>c.key==='image:1')!.blocked);
row.review!.images![0].label='历史包装，请与实物核对';assert(adoptionChoices(row).find(c=>c.key==='image:0')!.blocked);
row.review!.evidence.push({field:1,value:'6',url:'https://example.com/beer',quote:'6%',state:'needs_review'});assert(adoptionChoices(row).find(c=>c.key==='field:0')!.blocked);
row.review!.identity='missing';assert(adoptionChoices(row).every(c=>c.blocked));
console.log('PASS: conservative fill, score refresh, real resolution comparison, identity/conflict and packaging exclusions.');

const manual:CatalogRow={id:'manual',version:0,values:Array(30).fill(''),review:{testedAt:'2026-10-11',identity:'matched',warning:'',evidence:[{field:2,value:'人工核对的介绍',url:'https://brewery.example/beer',quote:'Official description',state:'rejected'},{field:2,value:'缺少原文',url:'https://brewery.example/beer',quote:'',state:'rejected'},{field:1,value:'200',url:'https://brewery.example/beer',quote:'200%',state:'rejected'}]}};
assert.equal(adoptionChoices(manual)[0].manualReview,true);
assert.equal(adoptionChoices(manual)[1].manualReview,true);
assert.equal(adoptionChoices(manual)[2].manualReview,false);
assert.deepEqual(recommendedKeys(manual),[]);
manual.review!.evidence.push({field:5,value:'Chapter & Verse',url:'',quote:'',state:'rejected'});assert.equal(adoptionChoices(manual)[3].manualReview,true);assert.deepEqual(recommendedKeys(manual),[]);
manual.review!.identity='missing';assert.equal(adoptionChoices(manual)[0].manualReview,true);assert.equal(adoptionChoices(manual)[2].manualReview,false);
console.log('PASS: unverified identity and missing source/quote allow explicit manual confirmation; invalid formats stay blocked and manual choices are never auto-recommended.');

const unknownRating=structuredClone(row);unknownRating.review!.evidence=[{field:3,value:'4.01',url:'https://untappd.com/b/exact/123',quote:'4.01',state:'rejected'}];assert(adoptionChoices(unknownRating)[0].blocked);assert.equal(adoptionChoices(unknownRating)[0].manualReview,false,'Missing platform/rating count cannot be relabeled as verified Untappd data');
