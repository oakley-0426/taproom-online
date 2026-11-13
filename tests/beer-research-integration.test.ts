import assert from 'node:assert/strict';
import {initial,command} from '../lib/domain';
import {beerIbuIssue} from '../lib/beer-information';
import {preparationBeerForm,preparationBeerSave,preparationBeerVersion} from '../lib/preparation-beer';
import {beerInformationForm,encodeBeerInformationDraft,decodeBeerInformationDraft} from '../lib/beer-information-draft';
import {searchDraftId,searchDraftReferenceId} from '../lib/catalog-search-draft-db';
import {restoredSearchEvidence} from '../lib/catalog-saved-evidence';
import {preparationBeerInfoAdoptions} from '../lib/preparation-validation';
import {posterBeerOptions,posterBeerContent} from '../lib/poster-beers';
import type {SearchOutcome} from '../lib/catalog-search';

const actor={id:'synthetic-owner',name:'Synthetic owner'},before=initial(actor.id),beer=before.beers[0];
const legacyVersion=JSON.stringify([beer.id,beer.catalogCupId,beer.name,beer.brewery,beer.breweryEnglishName||'',beer.style,beer.styleLabel||'',beer.origin,beer.originLabel||'',beer.abv,beer.tags,beer.imageUrl||'',Object.entries(beer.catalog||{}).sort(([a],[b])=>a.localeCompare(b))]);
assert.equal(preparationBeerVersion(beer),legacyVersion,'Adding the optional field must not invalidate every existing draft baseline');
for(const ibu of ['0','70','130.5']){
 const input=preparationBeerSave(beer,{...preparationBeerForm(beer),abv:'5.2',ibu});
 const saved=command(before,'beerSave',input,actor).state,shared=saved.beers[0];
 assert.equal(preparationBeerForm(shared).ibu,ibu);
 assert.notEqual(preparationBeerVersion(shared),legacyVersion);
 const poster=posterBeerOptions([shared],[])[0];assert.equal(poster.ibu,ibu);
 assert.ok(posterBeerContent(poster,{id:'synthetic',name:'Synthetic',group:'',background:'',thumbnail:'',fields:[]}).edits.attributes.text.includes('IBU: '+ibu));
 assert.deepEqual(saved.kegs,before.kegs);assert.deepEqual(saved.purchases,before.purchases);assert.deepEqual(saved.sessions,before.sessions);
 const {ibu:omitted,...unrelated}=shared;
 const preserved=command(saved,'beerSave',{...unrelated,catalog:{...shared.catalog,'2':'Edited description'}},actor).state;
 assert.equal(preserved.beers[0].ibu,ibu,'Other entry points omitting IBU must preserve it');
 const form=beerInformationForm(shared),encoded=encodeBeerInformationDraft(actor.id,form,JSON.stringify(form));
 assert.equal(decodeBeerInformationDraft(encoded,actor.id)?.form.ibu,ibu);
 const cleared=command(saved,'beerSave',{...shared,ibu:''},actor).state;
 assert.equal(cleared.beers[0].ibu,undefined);assert.equal(preparationBeerForm(cleared.beers[0]).ibu,'');
}
for(const ibu of ['-1','N/A','1e2','0x46',Infinity,{},[]]){
 assert.ok(beerIbuIssue(ibu));
 assert.throws(()=>command(before,'beerSave',{...beer,abv:'5.2',ibu},actor),/苦度/);
}
assert.equal(searchDraftReferenceId(actor.id,{draftKey:'live-key'}),searchDraftId(actor.id,'live-key'));
const savedId='ab'.repeat(32);assert.equal(searchDraftReferenceId(actor.id,{savedDraftId:savedId.toUpperCase()}),savedId);
assert.throws(()=>searchDraftReferenceId(actor.id,{draftKey:savedId,savedDraftId:savedId}));
assert.throws(()=>searchDraftReferenceId(actor.id,{}));
assert.throws(()=>searchDraftReferenceId(actor.id,{savedDraftId:'not-a-saved-id'}));
const outcome={status:'待核对',values:Array(30).fill(''),sources:[],candidates:[],mode:'searchpro',identity:{name:'Windows Up IPA',brewery:'Alpine Beer Company'},review:{testedAt:'',identity:'matched',warning:'',evidence:[]},searchPro:{pages:[{url:'https://www.jiuhuar.com/craftbeer/synthetic.html',label:'Alpine Beer Company Windows Up IPA',snippet:'Alpine Beer Company Windows Up IPA 苦度(IBU): 70 总体评分 4.05 分'}]}} as unknown as SearchOutcome;
const restored=restoredSearchEvidence(outcome);
assert.equal(restored.ibuEvidence?.[0]?.value,'70');assert.equal(restored.review?.ibuEvidence?.[0]?.value,'70');
assert.equal(outcome.ibuEvidence,undefined,'Reading old results must not mutate their stored evidence');
assert.equal(restored.values[3],'','A different platform score must never become an Untappd rating');
const provenance={field:'ibu',value:'70',sourceUrl:'https://www.jiuhuar.com/craftbeer/synthetic.html',sourceLabel:'Synthetic source',referenceId:'online',referenceName:'Windows Up IPA',referenceBrewery:'Alpine Beer Company',savedDraftId:savedId,adoptedAt:new Date().toISOString(),manualReview:false};
assert.equal(preparationBeerInfoAdoptions(JSON.stringify([provenance]))[0].field,'ibu');
assert.throws(()=>preparationBeerInfoAdoptions(JSON.stringify([{...provenance,searchDraftKey:'also-live'}])));
console.log('PASS: optional IBU save/preserve/clear, unchanged stock, old-draft fingerprints, draft restore, distinct saved/live IDs and offline original-source extraction.');
