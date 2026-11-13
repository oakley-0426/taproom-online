import assert from 'node:assert/strict';
import {serpApiQuery} from '../lib/serpapi';
import {searchConfiguration,searchBeer} from '../lib/catalog-search';
const originalFetch=globalThis.fetch,keys=['SERPAPI_API_KEY','BEER_SEARCH_PROVIDER','TENCENT_TOKENHUB_API_KEY','TENCENT_SEARCHPRO_API_KEY'] as const,saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
try{
 process.env.SERPAPI_API_KEY='test-private-key';process.env.BEER_SEARCH_PROVIDER='serpapi';delete process.env.TENCENT_TOKENHUB_API_KEY;
 assert.equal(searchConfiguration().provider,'SerpApi · Google');let calls=0;
 globalThis.fetch=async(input)=>{
  const url=new URL(String(input));assert.equal(url.hostname,'serpapi.com');assert.equal(url.searchParams.get('api_key'),'test-private-key');calls++;
  return Response.json({search_metadata:{id:'test-'+calls},organic_results:[],images_results:[{title:'ET Stay(ed) Home 12 Evil Twin NYC can',link:'https://www.tavour.com/b/et-stay-home-12-royal-treatment-b251097',original:'https://images.example/stay12.jpg'},{title:'unsafe',link:'https://127.0.0.1/private',original:'https://images.example/private.jpg'}]});
 };
 const image=await serpApiQuery('"ET Stay(ed) Home 12" Evil Twin NYC beer can bottle product photo');
 assert.equal(image.query,'"ET Stay(ed) Home 12" Evil Twin NYC');assert.equal(image.pages.length,1);assert.equal(image.pages[0].images[0].url,'https://images.example/stay12.jpg');
 const result=await searchBeer({name:'ET Stay(ed) Home 12',hints:{brewery:'Evil Twin NYC'}},[]);
 assert.equal(result.mode,'serpapi');assert.equal(result.searchPro?.version,'serpapi-google');assert.equal(calls,6);assert(result.mediaCandidates?.some(m=>m.url==='https://images.example/stay12.jpg'));
 globalThis.fetch=async()=>Response.json({error:'Google hasn\'t returned any results for this query.'});assert.equal((await serpApiQuery('No Results')).pages.length,0);
 globalThis.fetch=async()=>{throw Error('https://serpapi.com/search?api_key=test-private-key');};await assert.rejects(()=>serpApiQuery('Test'),e=>e instanceof Error&&e.message==='SerpApi：网络连接失败或响应中断，请稍后重新搜索');
 globalThis.fetch=async()=>{throw new DOMException('private query','TimeoutError');};await assert.rejects(()=>serpApiQuery('Test'),/超过90秒/);
 globalThis.fetch=async()=>new Response('<html>private error</html>');await assert.rejects(()=>serpApiQuery('Test'),/不是有效JSON/);
 globalThis.fetch=async()=>Response.json(null);await assert.rejects(()=>serpApiQuery('Test'),/结构无效/);
 process.env.BEER_SEARCH_PROVIDER='searchpro-serpapi';process.env.TENCENT_SEARCHPRO_API_KEY='test-text-key';
 assert.equal(searchConfiguration().provider,'元宝搜索文字 · SerpApi图片');
 for(const imageFails of [false,true]){
  let textCalls=0,imageCalls=0;const progress:any[]=[];
  globalThis.fetch=async(input)=>{
   const url=new URL(String(input));
   if(url.hostname==='api.wsa.cloud.tencent.com'){textCalls++;return Response.json({Response:{Pages:[{url:'https://brewery.example/products/stay-12',title:'ET Stay(ed) Home 12 Evil Twin NYC',passage:'ET Stay(ed) Home 12 Evil Twin NYC',pics:[]}],RequestId:'text-test'}});}
   assert.equal(url.hostname,'serpapi.com','Direct image results must not require product-page fetching');assert.equal(url.searchParams.get('engine'),'google_images');imageCalls++;
   if(imageFails)throw new DOMException('timeout','TimeoutError');
   return Response.json({search_metadata:{id:'image-test'},images_results:[{title:'ET Stay(ed) Home 12 Evil Twin NYC can',link:'https://brewery.example/products/stay-12',original:'https://images.example/stay12.jpg'}]});
  };
  const hybrid=await searchBeer({name:'ET Stay(ed) Home 12',hints:{brewery:'Evil Twin NYC'}},[],undefined,p=>progress.push(p));
  assert.equal(textCalls,3);assert.equal(imageCalls,2);assert.equal(hybrid.mode,'searchpro');assert(hybrid.sources.length>0);
  assert.equal(hybrid.searchPro?.runs?.filter(r=>r.provider==='serpapi').length,2);
  assert.equal(hybrid.review?.mediaSearch?.failures.length,imageFails?2:0);
  if(!imageFails)assert(progress.some(p=>p.mediaCandidates?.some((m:any)=>m.url==='https://images.example/stay12.jpg')));
 }
 console.log('PASS: SerpApi configuration, real provider routing, image normalization, private source rejection, empty results and credential-safe errors.');
}finally{globalThis.fetch=originalFetch;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
