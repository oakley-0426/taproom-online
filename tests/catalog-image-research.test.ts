import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {searchBeer} from '../lib/catalog-search';
import {discoverMedia} from '../lib/catalog-media';
import {createProductDataCollector} from '../lib/catalog-product-collection';

const keys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENT_TOKENHUB_API_KEY','HUNYUAN_LOCAL_URL','BEER_IMAGE_VISION_ENABLED'] as const;
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),originalFetch=globalThis.fetch;
const labelPage='https://untappd.com/b/beachwood-brewing-lbc-ipa/1017866',label='https://assets.untappd.com/site/beer_logos/beer-1017866_test_sm.jpeg';
const photoPage='https://shop.beachwoodbrewing.com/products/lbc-ipa-case-6-x-4pk-16oz-cans',photo='https://cdn.shopify.com/s/files/1/1728/5205/products/LBC12.jpg';
// Real Shopify layout: empty gallery alt, insecure og:image, explicitly published secure_url.
const photoHtml=`<meta property="og:title" content="LBC IPA Case - 4 x 6pk 12oz cans"><meta property="og:image" content="http://cdn.shopify.com/LBC12.jpg"><meta property="og:image:secure_url" content="${photo}"><meta property="og:image:width" content="1500"><meta property="og:image:height" content="1500"><img alt="" src="${photo}"><img alt="Beachwood brewery logo" src="/logo.png">`;
const photoMedia=discoverMedia(photoHtml,photoPage,'LBC IPA',true);
assert.equal(photoMedia.length,1);assert.equal(photoMedia[0].url,photo);assert.equal(photoMedia[0].width,1500);
assert.equal(discoverMedia(photoHtml.replaceAll('LBC IPA','Other Beer'),photoPage,'LBC IPA',true).length,0);
try{
 for(const k of keys)delete process.env[k];
 process.env.BEER_SEARCH_PROVIDER='searchpro';process.env.TENCENT_SEARCHPRO_API_KEY='fake-search';process.env.BEER_IMAGE_VISION_ENABLED='true';
 for(const model of [false,true])for(const failing of ['', 'label','photo']){
  if(model)process.env.TENCENT_TOKENHUB_API_KEY='fake-model';else delete process.env.TENCENT_TOKENHUB_API_KEY;
  const queries:string[]=[],reads=new Map<string,number>();let modelCalls=0;
  globalThis.fetch=async(input,options)=>{
   const url=String(input);
   if(url.includes('api.wsa.cloud.tencent.com')){
    const query=JSON.parse(String(options?.body)).Query;queries.push(query);
    const category=query.includes('can bottle product photo')?'photo':query.includes('label logo artwork image')?'label':'text';
    if(category===failing)return new Response('',{status:429});
    const pages=category==='photo'?[{url:photoPage,title:'Beachwood Brewing LBC IPA cans',passage:'Beachwood Brewing LBC IPA 7.1% ABV',pics:[]}]:[{url:labelPage,title:'LBC IPA - Beachwood Brewing',passage:'Beachwood Brewing LBC IPA 7.1% ABV',pics:[{caption:'LBC IPA label',origin_url:label}]}];
    return Response.json({Response:{Pages:pages,RequestId:'mock-'+queries.length}});
   }
   if(url.includes('tokenhub.tencentmaas.com')){
    modelCalls++;return Response.json({choices:[{message:{content:JSON.stringify(modelCalls===1?{identity:'matched',name:'LBC IPA',brewery:'Beachwood Brewing',fields:[]}:{identity:'matched',approvedFields:[]})}}]});
   }
   reads.set(url,(reads.get(url)||0)+1);
   assert([labelPage,photoPage].includes(url),'Only published product sources should be read');
   return new Response(url===photoPage?photoHtml:`<img alt="LBC IPA label" src="${label}">`,{headers:{'Content-Type':'text/html'}});
  };
  const progress:any[]=[];
  const result=await searchBeer({name:'LBC IPA',hints:{brewery:'Beachwood Brewing'}},[],undefined,event=>progress.push(event));
  const expectedQueries=['"LBC IPA" Beachwood Brewing beer ABV IBU bitterness ingredients description country','LBC IPA Beachwood Brewing rating ratings site:untappd.com/b/','LBC IPA Beachwood Brewing site:shop.beachwoodbrewing.com ingredients tasting notes IBU 苦度 can bottle',...(model?['LBC IPA "Beachwood Brewing" site:untappd.com/b/ rating ratings']:[]),'"LBC IPA" Beachwood Brewing beer label logo artwork image official brewery shop.beachwoodbrewing.com','"LBC IPA" Beachwood Brewing beer can bottle product photo official brewery shop.beachwoodbrewing.com'];
  assert.deepEqual(queries.map(query=>query.trim().replace(/\s+/g,' ')),expectedQueries.map(q=>q+' -site:jiuhuar.com'),'Three planned text queries, one source-backed rating supplement only with the model, and two independent image queries; no retries');
  assert.deepEqual(result.searchPro?.runs?.map(run=>run.purpose),['酒款、版本与产地','Untappd 评分','官网介绍与包装',...(model?['原文身份评分补查']:[]),'酒标／Logo及原图','罐瓶实拍与产品原图']);
  assert.equal(result.mediaCandidates?.filter(m=>m.field===6).length,1,'Text/label candidates survive either image query failure');
  assert.equal(result.mediaCandidates?.filter(m=>m.field===7).length,failing==='photo'?0:1,'Photo discovery is independent of label success');
  assert.equal(modelCalls,model?2:0,'Image search never invokes a text or vision model');
  assert.equal(reads.get(labelPage),1,'Preliminary and final image stages share their page read');
  assert.equal(result.searchPro?.runs?.length,model?6:5);
  assert(result.review?.mediaSearch?.message.includes('酒体图 '+(failing==='photo'?0:1)+' 张'));
  if(failing)assert(result.review?.mediaSearch?.failures.some(f=>f.message.includes('检索暂时失败')));
  assert.equal(result.review?.mediaSearch?.details?.queries.length,2);
  assert.equal(result.review?.mediaSearch?.details?.queries.filter(q=>q.failed).length,failing?1:0);
  assert(progress.at(-1)?.mediaCandidates?.some((m:any)=>m.field===6));
 }
 delete process.env.TENCENT_TOKENHUB_API_KEY;
 globalThis.fetch=async(_input,options)=>{
  const query=JSON.parse(String(options?.body)).Query;
  const pics=query.includes('can bottle product photo')?[{caption:'LBC IPA can',origin_url:'https://images.example/lbc-can.jpg'}]:Array.from({length:10},(_,i)=>({caption:'LBC IPA label',origin_url:`https://images.example/label-${query.includes('label logo')?'extra-':''}${i}.jpg`}));
  return Response.json({Response:{Pages:[{url:'https://brewery.example/products/lbc-ipa',title:'Beachwood Brewing LBC IPA',passage:'Beachwood Brewing LBC IPA',pics}]}});
 };
 const crowded=await searchBeer({name:'LBC IPA',hints:{brewery:'Beachwood Brewing'}},[]);
 assert.equal(crowded.mediaCandidates?.filter(m=>m.field===6).length,10);
 assert.equal(crowded.mediaCandidates?.filter(m=>m.field===7).length,1,'Twenty labels from the shared page must not crowd out its later photo');
 assert.equal(crowded.review?.mediaSearch?.details?.unsupportedSources.length,1,'Unsupported source pages must be reported instead of silently skipped');
 globalThis.fetch=async()=>Response.json({Response:{Pages:[]}});
 const empty=await searchBeer({name:'No Images'},[]);
 assert.equal(empty.mediaCandidates?.length,0);assert(!empty.review?.mediaSearch?.message.includes('请查看原图后确认'));
 assert(empty.review?.mediaSearch?.message.includes('查看原因'));
 let reads=0;globalThis.fetch=async()=>{reads++;return new Response(photoHtml,{headers:{'Content-Type':'text/html'}});};
 const collect=createProductDataCollector();
 await collect([photoPage],'LBC IPA','Beachwood Brewing',undefined,true);
 await collect([photoPage],'LBC IPA','Beachwood Brewing',undefined,true);
 assert.equal(reads,1);
 await createProductDataCollector()([photoPage],'LBC IPA','Beachwood Brewing',undefined,true);
 assert.equal(reads,2,'A new search gets fresh source pages');
 // Exercise the real orchestrator: model output must not replace a supplied English name,
 // and a verified English source name can improve a Chinese-only search.
 for(const scenario of [
  {model:false,name:'享受者',hints:{english:'Enjoyer',brewery:'哈德逊河谷 Hudson Valley Brewery'},draft:{name:'错误名称',brewery:'错误酒厂'},expected:'"Enjoyer" Hudson Valley Brewery'},
  {model:true,name:'享受者',hints:{english:'Enjoyer',brewery:'哈德逊河谷 Hudson Valley Brewery'},draft:{name:'错误名称',brewery:'错误酒厂'},expected:'"Enjoyer" Hudson Valley Brewery'},
  {model:true,name:'享受者',hints:{brewery:'哈德逊河谷'},draft:{name:'Enjoyer',brewery:'Hudson Valley Brewery'},expected:'"Enjoyer" Hudson Valley Brewery'},
  {model:false,name:'中文酒名',hints:{brewery:'中文酒厂'},draft:{name:'',brewery:''},expected:'"中文酒名" 中文酒厂'},
 ]){
  if(scenario.model)process.env.TENCENT_TOKENHUB_API_KEY='fake-model';else delete process.env.TENCENT_TOKENHUB_API_KEY;
  const imageQueries:string[]=[];let calls=0;
  globalThis.fetch=async(input,options)=>{
   const url=String(input);
   if(url.includes('api.wsa.cloud.tencent.com')){
    const query=JSON.parse(String(options?.body)).Query;
    if(query.includes('label logo artwork image')||query.includes('can bottle product photo'))imageQueries.push(query);
    return Response.json({Response:{Pages:[{url:labelPage,title:'LBC IPA',passage:'LBC IPA Beachwood Brewing',pics:[]}]}});
   }
   if(url.includes('tokenhub.tencentmaas.com'))return Response.json({choices:[{message:{content:JSON.stringify(++calls===1?{identity:'matched',...scenario.draft,fields:[]}:{identity:'matched',approvedFields:[]})}}]});
   return new Response('<h1>LBC IPA</h1>',{headers:{'Content-Type':'text/html'}});
  };
  await searchBeer({name:scenario.name,hints:scenario.hints},[]);
  assert.equal(imageQueries.length,2);
  assert(imageQueries.every(q=>q.startsWith(scenario.expected+' beer ')),imageQueries.join('\n'));
 }
 console.log('PASS: unified label/photo flow with and without text model, either-category failure isolation, retained candidates, request-local page reuse and LBC Shopify secure metadata.');
}finally{
 globalThis.fetch=originalFetch;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
}
