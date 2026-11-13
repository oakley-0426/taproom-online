import assert from 'node:assert/strict';
import {researchBeerImages} from '../lib/catalog-image-research';
import {createProductDataCollector} from '../lib/catalog-product-collection';
import type {SearchProResult} from '../lib/tencent-searchpro';
const keys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY'] as const;
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),originalFetch=globalThis.fetch;
const name='CHILE TEPACHE SELTZER',brewery='Cellador Ales';
const source={url:'https://www.celladorales.com/product/chile-tepache-seltzer-16oz-4-pack/',label:brewery+' '+name,snippet:name+' by '+brewery,date:'',site:'',images:[]};
async function run(pages:SearchProResult['pages']=[],reader?:Parameters<typeof createProductDataCollector>[0],signal?:AbortSignal){const runs:NonNullable<SearchProResult['runs']>=[];return {...await researchBeerImages(name,brewery,pages,runs,createProductDataCollector(reader,pages),[],signal),runs};}
try{
 process.env.BEER_SEARCH_PROVIDER='searchpro-serpapi';process.env.TENCENT_SEARCHPRO_API_KEY='fake-search-key';
 let calls=0;globalThis.fetch=async(input)=>{calls++;assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro');return Response.json({Response:{Pages:[]}});};
 const empty=await run();assert.equal(calls,2);assert.equal(empty.mediaCandidates.length,0);assert(empty.runs.every(r=>r.provider==='searchpro'));
 await run();assert.equal(calls,4,'A new search performs fresh queries');
 calls=0;let reads=0;
 const official=await run([{...source,images:[]}],async url=>{reads++;return {url,html:'<script type="application/ld+json">'+JSON.stringify({'@type':'Product',name,image:'https://images.celladorales.com/product.jpg'})+'</script>'};});
 assert.equal(calls,2);assert.equal(reads,1);assert.equal(official.mediaCandidates.length,1);assert.equal(official.mediaCandidates[0].field,7);assert(official.mediaCandidates[0].manualConfirmation);
 const failure=await run([{...source,images:[]}],async()=>{throw Error('来源网站限制访问');});assert(failure.mediaSearch.failures.some(f=>f.message.includes('限制访问')));
 calls=0;globalThis.fetch=async(_input,options)=>{calls++;const query=JSON.parse(String(options?.body)).Query;return query.includes('label logo')?new Response('',{status:429}):Response.json({Response:{Pages:[{url:source.url,title:source.label,passage:source.snippet,pics:[{caption:name+' can',origin_url:'https://images.celladorales.com/can.jpg'}]}]}});};
 const partial=await run();assert.equal(calls,2);assert.equal(partial.mediaSearch.details.queries[0].failed,true);assert.equal(partial.mediaSearch.details.queries[1].failed,false);assert(partial.mediaCandidates.some(m=>m.field===7));
 for(const mode of ['quota','timeout','invalid']){calls=0;globalThis.fetch=async()=>{calls++;if(mode==='timeout')throw new DOMException('timeout','TimeoutError');return mode==='quota'?new Response('',{status:429}):new Response('invalid');};const failed=await run();assert.equal(calls,2);assert.equal(failed.mediaSearch.details.queries.filter(q=>q.failed).length,2);}
 const abort=new AbortController();calls=0;globalThis.fetch=async()=>{calls++;abort.abort();throw abort.signal.reason;};await assert.rejects(()=>run([],undefined,abort.signal),{name:'AbortError'});assert.equal(calls,1);
 console.log('PASS: SearchPro-only images, fixed two-query budget, product-page supplement, failure isolation and cancellation without Google requests.');
}finally{globalThis.fetch=originalFetch;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
