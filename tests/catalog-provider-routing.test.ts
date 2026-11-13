import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {searchBeer,searchConfiguration} from '../lib/catalog-search';
import {catalogSearchProvider} from '../lib/catalog-web-search';

const keys=['BEER_SEARCH_PROVIDER','SERPAPI_API_KEY','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','UNTAPPD_CLIENT_ID','UNTAPPD_CLIENT_SECRET'] as const;
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),originalFetch=globalThis.fetch;
try{
 for(const key of keys)delete process.env[key];
 process.env.SERPAPI_API_KEY='unused-google-key';process.env.UNTAPPD_CLIENT_ID='unused';process.env.UNTAPPD_CLIENT_SECRET='unused';
 assert.equal(searchConfiguration().provider,'腾讯SearchPro');assert.equal(searchConfiguration().configured,false);
 process.env.TENCENT_SEARCHPRO_API_KEY='search-only-key';
 for(const provider of [undefined,'searchpro','serpapi','searchpro-serpapi','tencent','untappd']){
  if(provider===undefined)delete process.env.BEER_SEARCH_PROVIDER;else process.env.BEER_SEARCH_PROVIDER=provider;
  assert.equal(catalogSearchProvider('text'),'searchpro');assert.equal(catalogSearchProvider('images'),'searchpro');
  assert.equal(searchConfiguration().imageConfigured,true);
  const queries:string[]=[];
  globalThis.fetch=async(input,options)=>{
   assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro','No Google, SerpApi, Untappd API or model search requests');
   assert.equal((options?.headers as Record<string,string>).Authorization,'Bearer search-only-key');
   queries.push(JSON.parse(String(options?.body)).Query);
   return Response.json({Response:{Pages:[],Version:'standard',RequestId:'search-'+queries.length}});
  };
  const result=await searchBeer({name:'ET Stay(ed) Home 12',hints:{brewery:'Evil Twin NYC'}},[]);
  assert.equal(result.mode,'searchpro');assert.equal(queries.length,5);
  assert.equal(queries.filter(q=>q.includes('label logo artwork image')).length,1);
  assert.equal(queries.filter(q=>q.includes('can bottle product photo')).length,1);
  assert(result.searchPro?.runs?.every(r=>r.provider==='searchpro'));
 }
 delete process.env.TENCENT_SEARCHPRO_API_KEY;process.env.BEER_SEARCH_PROVIDER='searchpro-serpapi';
 globalThis.fetch=async()=>{throw Error('Old Google key must not be used');};
 await assert.rejects(()=>searchBeer({name:'Test'},[]),/尚未配置服务API Key/);
 console.log('PASS: all automatic text/image requests use SearchPro, including absent and obsolete provider settings; Google/Untappd credentials cannot enable other APIs.');
}finally{globalThis.fetch=originalFetch;for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
