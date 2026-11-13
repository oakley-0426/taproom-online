import './mock-publisher-transport.mjs';
import assert from 'node:assert/strict';
import {validateEvidence,researchBeerWithSearchPro} from '../lib/catalog-research';
import {chat} from '../lib/tokenhub-chat';
const modelProbe=(_name:string,_hints?:unknown,signal?:AbortSignal)=>chat('https://tokenhub.tencentmaas.com/v1/chat/completions','',{model:'hy3',max_tokens:100,messages:[]},signal);
const url='https://brewery.example/beer';
const source=[{url,snippet:'ABV 5.2%'}];
const e={field:1,value:'5.2',url,quote:'ABV 5.2%'};
const description={field:2,value:'使用苹果与肉桂酿造。',url,quote:'ABV 5.2%',quoteZh:'酒精度为5.2%。',citations:[{url:'https://brewery.example/recipe',quote:'Apples and cinnamon.',quoteZh:'苹果与肉桂。'}]};
const descriptionSources=[{url,snippet:'ABV 5.2%'},{url:'https://brewery.example/recipe',snippet:'Apples and cinnamon.'}];
assert.equal(validateEvidence([description],descriptionSources,[2],true)[0].state,'needs_review');
assert.equal(validateEvidence([{...description,citations:[{url:'https://fake.example/',quote:'Invented'}]}],descriptionSources,[2],true)[0].state,'rejected');
assert.equal(validateEvidence([{...description,value:'Apples and cinnamon.'}],descriptionSources,[2],true)[0].state,'rejected');
assert.equal(validateEvidence([e],source,[1])[0].state,'needs_review');
assert.equal(validateEvidence([{...e,value:'7.1'}],source,[1])[0].state,'rejected','An approved model result cannot invent a numeric value absent from its citation');
for(const invalid of [{...e,value:'101'},{...e,quote:'invented'},{...e,url:'https://invented.example/'},{...e,field:28}])assert.equal(validateEvidence([invalid],source,[1,28])[0].state,'rejected');
assert.equal(validateEvidence([e],source,[])[0].state,'rejected');
assert.equal(validateEvidence([e,{...e,value:'6'}],source,[1])[0].state,'conflict');
const original=globalThis.fetch;
let calls=0;
const envKeys=['TENCENT_SEARCHPRO_API_KEY','TENCENT_TOKENHUB_API_KEY'] as const,envBefore=envKeys.map(k=>process.env[k]);
process.env.TENCENT_SEARCHPRO_API_KEY='mock-search';process.env.TENCENT_TOKENHUB_API_KEY='mock-model';
globalThis.fetch=async(input,options)=>{
 if(String(input).includes('api.wsa.cloud.tencent.com'))return Response.json({Response:{Pages:[{url,title:'Test',passage:'ABV 5.2%',pics:[]}]}});
 calls++;const body=JSON.parse(String(options?.body));assert.equal(body.reasoning_effort,'none');assert.equal(body.web_search_options,undefined);
 return Response.json({choices:[{message:{content:JSON.stringify(calls===1?{identity:'matched',brewery:'Test',name:'Test',fields:[e]}:{identity:'matched',approvedFields:[1]})}}]});
};
try{const result=await researchBeerWithSearchPro('Test');assert.equal(calls,2);assert.equal(result.values[1],'5.2');assert.equal(result.evidence?.[0].state,'needs_review');assert.equal(result.values[28],'');}finally{globalThis.fetch=original;envKeys.forEach((key,i)=>{if(envBefore[i]===undefined)delete process.env[key];else process.env[key]=envBefore[i];});}
console.log('SearchPro research evidence and two-stage mock checks passed');
// Provider failures must be actionable and must never echo upstream secrets or submitted data.
for(const [status,code,expected] of [[400,'401006',/服务 ID 不存在或与模型不匹配/],[403,'403005',/出口 IP.*白名单/],[403,'403002',/未获准访问/],[401,'401002',/Key 无效/],[402,'403004',/余额不足/],[429,429001,/频率或额度/],[400,'400004',/模型或服务 ID/],[400,'400002',/参数未被接受/],[504,'504001',/响应超时/],[503,'503001',/暂不可用/]] as const){
 let attempts=0;
 globalThis.fetch=async()=>{attempts++;return Response.json({error:{code,message:'test-secret credential private source IP',message_zh:'test-secret'}},{status});};
 try{await assert.rejects(()=>modelProbe('Test'),(error:unknown)=>error instanceof Error&&expected.test(error.message)&&!error.message.includes('test-secret')&&!error.message.includes('private source'));assert.equal(attempts,1);}finally{globalThis.fetch=original;}
}
for(const [response,expected] of [[new Response('private test-secret',{status:403}),/访问被拒绝/],[new Response('private test-secret'),/有效 JSON/],[new Response('x'.repeat(1000001)),/大小限制/]] as const){
 globalThis.fetch=async()=>response;
 try{await assert.rejects(()=>modelProbe('Test'),(error:unknown)=>error instanceof Error&&expected.test(error.message)&&!error.message.includes('test-secret'));}finally{globalThis.fetch=original;}
}
for(const [error,expected] of [[new TypeError('fetch failed test-secret'),/无法连接/],[new DOMException('test-secret','TimeoutError'),/请求超时/]] as const){
 globalThis.fetch=async()=>{throw error;};
 try{await assert.rejects(()=>modelProbe('Test'),expected);}finally{globalThis.fetch=original;}
}
const aborted=new AbortController();aborted.abort();let abortedCalls=0;
globalThis.fetch=async()=>{abortedCalls++;throw Error('should not run');};
try{await assert.rejects(()=>modelProbe('Test',undefined,aborted.signal),{name:'AbortError'});assert.equal(abortedCalls,0);}finally{globalThis.fetch=original;}
console.log('PASS: actionable TokenHub errors, redaction, bounded responses, cancellation and no paid retries.');
const {discoverMedia}=await import('../lib/catalog-media');
const {collectMedia}=await import('../lib/catalog-product-collection');
const html='<img src="/active.webp" alt="Active Low"><img src="/vary.webp" alt="Vary"><img src="/footer.webp" alt="hc_illo_07"><img src="https://127.0.0.1/logo.png" alt="Halfway Crooks logo">';
const media=discoverMedia(html,'https://halfwaycrooks.beer/beer/active-low/','Active Low');
assert.equal(media.length,1);assert.equal(media[0].field,7);assert.equal(media[0].url,'https://halfwaycrooks.beer/active.webp');
assert.equal(discoverMedia(html,'https://halfwaycrooks.beer/beer/var/','Var').length,0);
assert.equal(discoverMedia('<img alt="Fest Märzen" src="/fest.webp">','https://halfwaycrooks.beer/','Fest Märzen').length,1);
globalThis.fetch=async()=>{throw Error('unapproved fetch must not happen');};
try{assert.deepEqual(await collectMedia(['https://127.0.0.1/private','https://unknown.example/beer'],'Test'),[]);}finally{globalThis.fetch=original;}
console.log('PASS: product media matching, footer/version rejection and fetch allowlist.');
const rating={field:3,value:'4.2',url:'https://untappd.com/b/example/123',quote:'4.2 from 100 ratings',platform:'Untappd',ratingCount:100};
assert.equal(validateEvidence([rating],[{url:rating.url,snippet:rating.quote}],[3])[0].state,'needs_review');
assert.equal(validateEvidence([{...rating,platform:'BeerAdvocate'}],[{url:rating.url,snippet:rating.quote}],[3])[0].state,'rejected');
assert.equal(validateEvidence([{...rating,ratingCount:0}],[{url:rating.url,snippet:rating.quote}],[3])[0].state,'rejected');
assert.equal(validateEvidence([{...rating,ratingCount:999}],[{url:rating.url,snippet:rating.quote}],[3])[0].state,'rejected');
assert.equal(validateEvidence([{...rating,value:'3.77'}],[{url:rating.url,snippet:rating.quote}],[3])[0].state,'rejected');
const grouped={...rating,ratingCount:1285,quote:'4.2 from 1,285 ratings'};
assert.equal(validateEvidence([grouped],[{url:grouped.url,snippet:grouped.quote}],[3])[0].state,'needs_review');
const venue='https://untappd.com/v/unrelated-venue/456/photos';
assert.equal(validateEvidence([{...rating,url:venue}],[{url:venue,snippet:rating.quote}],[3])[0].state,'rejected');
assert.equal(validateEvidence([{field:4,value:'美国',url:venue,quote:'country_name:United States'}],[{url:venue,snippet:'country_name:United States'}],[4])[0].state,'rejected');

const {discoverProductFacts}=await import('../lib/catalog-media');
const page=JSON.stringify({'@type':'Product',sku:123,name:'Test Brewery Test',brand:{name:'Test Brewery'},aggregateRating:{'@type':'AggregateRating',ratingValue:4.126,bestRating:5,reviewCount:80}});
const productHtml=`<script type="application/ld+json">${page}</script><meta name="keywords" content="Test, Test Brewery, IPA, United States, Georgia"><img alt="Test label" src="https://assets.untappd.com/site/beer_logos/beer-123_ab_sm.jpeg"><img alt="Test label" src="https://assets.untappd.com/site/beer_logos/beer-999_ab_sm.jpeg"><link rel="icon" href="https://halfwaycrooks.beer/cropped-hc.png">`;
const productUrl='https://untappd.com/b/test-brewery-test/123';
assert.deepEqual(discoverProductFacts(productHtml,productUrl,'Test','Test Brewery').map(f=>f.value),['4.126','美国']);
assert.equal(discoverProductFacts(productHtml,productUrl,'Test','Different Brewery').length,0);
assert.equal(discoverProductFacts(productHtml,'https://untappd.com/b/test/999','Test','Test Brewery').length,0);
assert.equal(discoverMedia(productHtml,productUrl,'Test').length,1);assert.equal(discoverMedia(productHtml,productUrl,'Test')[0].field,6);
assert.equal(discoverMedia('<link rel="icon" href="https://halfwaycrooks.beer/cropped-hc.png"><img alt="Halfway Crooks logo" src="/logo.png">','https://halfwaycrooks.beer/','Test').length,0);
console.log('PASS: publisher product identity, aggregate rating/count, country and product-label routing.');
const originalMedia=discoverMedia('<img width="300" src="https://cdn.halfwaycrooks.beer/beer-300x300.webp" alt="Active Low" srcset="https://cdn.halfwaycrooks.beer/beer-300x300.webp 300w, https://cdn.halfwaycrooks.beer/beer-jpg.webp 2000w, https://evil.example/mismatch.webp 4000w">','https://halfwaycrooks.beer/beer/active-low/','Active Low');
assert.equal(originalMedia[0].url,'https://cdn.halfwaycrooks.beer/beer-jpg.webp');
const smallLabel='https://assets.untappd.com/site/beer_logos/beer-123_ab_sm.jpeg',largeLabel='https://assets.untappd.com/site/beer_logos_hd/beer-123_differenthash_hd.jpeg';
const lightbox=(large:string,small=smallLabel)=>`<a class="label image-big" data-image="${large}"> <img src="${small}" alt="Test label"> </a>`;
assert.equal(discoverMedia(lightbox(largeLabel),productUrl,'Test')[0].url,largeLabel);
for(const rejected of ['https://evil.example/site/beer_logos_hd/beer-123_a_hd.jpeg','https://assets.untappd.com/site/beer_logos_hd/beer-999_a_hd.jpeg','https://assets.untappd.com/site/brewery_logos/brewery-123.jpeg','https://assets.untappd.com:444/site/beer_logos_hd/beer-123_a_hd.jpeg'])assert.equal(discoverMedia(lightbox(rejected),productUrl,'Test')[0].url,smallLabel);
assert.equal(discoverMedia(lightbox(largeLabel,'https://assets.untappd.com/site/brewery_logos/brewery-123.jpeg'),productUrl,'Test').length,0);
const unrelated=`<a data-image="${largeLabel}"><img src="/other.jpg" alt="Other"></a><img src="${smallLabel}" alt="Test label">`;
assert.equal(discoverMedia(unrelated,productUrl,'Test')[0].url,smallLabel);
console.log('PASS: product lightbox original, different hash, wrong product/host/port/brewery and unrelated lightbox rejection.');

const {sourceExcerpts,resolveExcerptFields}=await import("../lib/catalog-research");
const {semanticVerificationInput}=await import('../lib/catalog-research');
const verification=semanticVerificationInput({identity:'matched',name:'Test',brewery:'Test Brewery',fields:[e,{...e,field:3,value:'3.77',platform:'Untappd',ratingCount:100,url:rating.url,quote:rating.quote},{field:2,value:'不存在的介绍',url,quote:'invented'}]},[...source,{url:rating.url,label:'Rating',snippet:rating.quote},{url:'https://unrelated.example/',label:'Unrelated',snippet:'Unrelated text '.repeat(1000)}].map(s=>({...s,label:'label' in s?s.label:''})));
assert.equal(verification.draft.fields.length,1,'Rules reject invalid values and quotes before the semantic model sees them');
assert.equal(verification.sources.length,1,'Uncited, unrelated sources are excluded from the checker payload');
assert(verification.sources[0].snippet.includes(e.quote));
for(const unsafe of ['https://169.254.169.254/beer','https://brewery.example:8443/beer','https://0.0.0.0/beer'])assert.equal(validateEvidence([{...e,url:unsafe}],[{url:unsafe,snippet:e.quote}],[1])[0].state,'rejected');
const excerpts=sourceExcerpts([{url,snippet:"ABV 5.2%"},{url:"https://brewery.example/recipe",snippet:"Apples and cinnamon."}]);
assert.equal(resolveExcerptFields([{url,quoteId:"s0q0"}],excerpts)[0].quote,"ABV 5.2%");
assert.equal(resolveExcerptFields([{url,quoteId:"s1q0",quote:"Invented"}],excerpts)[0].quote,"");
assert.equal(resolveExcerptFields([{url,quoteId:"missing"}],excerpts)[0].quote,"");
assert.equal(resolveExcerptFields([{url,quoteId:"s0q0",citations:[{url:"https://brewery.example/recipe",quoteId:"s1q0"}]}],excerpts)[0].citations[0].quote,"Apples and cinnamon.");

const recipeUrl="https://brewery.example/2024/recipe",recipeQuote="Sour IPA with apples; hopped with Citra.";
const recipeEvidence={field:2,value:"2024年酸IPA，使用Citra啤酒花。",url:recipeUrl,quote:recipeQuote};
assert.equal(validateEvidence([recipeEvidence],[{url:recipeUrl,snippet:recipeQuote}],[2],true)[0].state,"needs_review");
assert.equal(validateEvidence([{...recipeEvidence,value:"2025年酸IPA，使用Citra与Mosaic。"}],[{url:recipeUrl,snippet:recipeQuote}],[2],true)[0].state,"rejected");

// Both extraction and independent verification must use the same selected model,
// with DeepSeek's supported thinking switch rather than Hunyuan reasoning_effort.
const {researchModelParameters}=await import('../lib/tokenhub-chat');
assert.deepEqual(researchModelParameters('hy4-preview'),{reasoning_effort:'none'});
assert.deepEqual(researchModelParameters('hy3'),{reasoning_effort:'none'});
assert.deepEqual(researchModelParameters('deepseek/deepseek-v4-flash-vision-exp'),{thinking:{type:'disabled'}});
assert.deepEqual(researchModelParameters('deepseek-v4-flash'),{thinking:{type:'disabled'}});
const previousModel=process.env.TENCENT_RESEARCH_MODEL,previousSearchKey=process.env.TENCENT_SEARCHPRO_API_KEY,previousTokenKey=process.env.TENCENT_TOKENHUB_API_KEY;
try{
 process.env.TENCENT_RESEARCH_MODEL='deepseek/deepseek-v4-flash-vision-exp';process.env.TENCENT_SEARCHPRO_API_KEY='search-test';process.env.TENCENT_TOKENHUB_API_KEY='model-test';
 let modelCalls=0,searchCalls=0;
 globalThis.fetch=async(input,options)=>{
  if(String(input).includes('api.wsa.cloud.tencent.com')){searchCalls++;return Response.json({Response:{Pages:[{url,title:'Test Brewery Test',passage:'ABV 5.2%'}],RequestId:'model-switch-test',Version:'standard'}});}
  assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');
  const body=JSON.parse(String(options?.body));assert.equal(body.model,process.env.TENCENT_RESEARCH_MODEL);assert.deepEqual(body.thinking,{type:'disabled'});assert.equal(body.reasoning_effort,undefined);assert.equal(body.web_search_options,undefined);
  modelCalls++;return Response.json({choices:[{message:{content:JSON.stringify(modelCalls===1?{identity:'matched',brewery:'Test Brewery',name:'Test',fields:[e]}:{identity:'matched',approvedFields:[1]})}}]});
 };
 const result=await researchBeerWithSearchPro('Test');assert.equal(searchCalls,1);assert.equal(modelCalls,2);assert.equal(result.values[1],'5.2');assert.equal(result.evidence?.[0].state,'needs_review');assert.ok(result.values[27].includes('搜索模型：deepseek/deepseek-v4-flash-vision-exp；校验模型：deepseek/deepseek-v4-flash-vision-exp'));
}finally{
 globalThis.fetch=original;
 for(const [key,value] of [['TENCENT_RESEARCH_MODEL',previousModel],['TENCENT_SEARCHPRO_API_KEY',previousSearchKey],['TENCENT_TOKENHUB_API_KEY',previousTokenKey]] as const)if(value===undefined)delete process.env[key];else process.env[key]=value;
}
console.log('PASS: DeepSeek extraction and verification use provider-specific thinking control; Hy3/Hy4 parameters and evidence rules preserved.');
