import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {parseNames,mapCandidate,searchBeer} from '../lib/catalog-search';
assert.deepEqual(parseNames('龙脊*1\n三重生×2'),[{name:'龙脊',quantity:1},{name:'三重生',quantity:2}]);
assert.throws(()=>parseNames(''),/1—20/);assert.throws(()=>parseNames('龙脊*0'),/数量/);assert.throws(()=>parseNames(Array(21).fill('酒').join('\n')),/20/);
assert.equal(mapCandidate({bid:0,beer_name:'invalid'}),null);
const candidate={bid:123,beer_name:'Dragon Back',beer_abv:5.3,beer_style:'Pale Ale',beer_label:'https://example.com/label.png',beer_description:'Citrus notes',rating_score:4.1,rating_count:80,brewery:{brewery_name:'HK Beer',country_name:'Hong Kong'}};
assert.equal(mapCandidate(candidate)?.abv,'5.3');
const keys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','UNTAPPD_CLIENT_ID','UNTAPPD_CLIENT_SECRET'] as const;
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),oldFetch=globalThis.fetch;
try{
 for(const key of keys)delete process.env[key];
 const local=Array(30).fill('');local[0]='龙脊';local[2]='已有介绍';local[15]='采购价不复制';local[28]='99';
 const reference=await searchBeer({name:'龙脊'},[{values:local}]);assert.equal(reference.mode,'local');assert.equal(reference.values[2],'已有介绍');assert.equal(reference.values[15],'');assert.equal(reference.values[28],'');
 assert.equal((await searchBeer({name:'另一款'},[])).mode,'unconfigured');
 process.env.UNTAPPD_CLIENT_ID='unused';process.env.UNTAPPD_CLIENT_SECRET='unused';
 globalThis.fetch=async()=>{throw Error('Legacy credentials cannot trigger requests');};assert.equal((await searchBeer({name:'Dragon Back'},[])).mode,'unconfigured');
 process.env.TENCENT_SEARCHPRO_API_KEY='test-search-key';
 const calls:string[]=[];globalThis.fetch=async(input)=>{calls.push(String(input));assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro');return Response.json({Response:{Pages:[]}});};
 const result=await searchBeer({name:'Dragon Back'},[]);assert.equal(result.mode,'searchpro');assert.equal(calls.length,5);assert.equal(result.values[1],'');
 globalThis.fetch=async()=>new Response('rate limited',{status:429});await assert.rejects(()=>searchBeer({name:'Dragon Back'},[]),/频率或额度/);
 const fallback=await searchBeer({name:'龙脊'},[{values:local}]);assert.equal(fallback.execution?.kind,'failed');assert.equal(fallback.values[2],'已有介绍');assert.equal(fallback.values[15],'');
 globalThis.fetch=async()=>{throw Error('sensitive URL test-search-key');};await assert.rejects(()=>searchBeer({name:'Dragon Back'},[]),e=>e instanceof Error&&!e.message.includes('test-search-key'));
}finally{globalThis.fetch=oldFetch;for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
console.log('PASS: name input, historical candidate parsing, offline shared-field isolation, SearchPro routing, rate limits and credential-safe errors.');
