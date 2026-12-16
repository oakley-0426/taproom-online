import assert from 'node:assert/strict';
import {normalizeSearchPro,searchPro} from '../lib/tencent-searchpro';
import {searchBeer,searchConfiguration} from '../lib/catalog-search';
const url='https://brewery.example/active-low',image='https://images.example/active-low-original.jpg';
const page={url,title:'Active Low — Test Brewery',passage:'Active Low ABV 5.2%',content:'Brewed in United States.',score:0.99,authority_level:5,favicon:'https://images.example/favicon.png',pics:[{caption:'Active Low label',origin_url:image},{caption:'icon',origin_url:'https://images.example/favicon.png'},{origin_url:'https://127.0.0.1/private'},{origin_url:image}]};
const payload={Response:{Pages:[JSON.stringify(page),'{broken',JSON.stringify({...page,url:'https://127.0.0.1/private'})],Version:'standard',RequestId:'search-test-id'}};
const normalized=normalizeSearchPro(payload,'query');
assert.equal(normalized.pages.length,1);assert.equal(normalized.pages[0].snippet,'Active Low ABV 5.2%\nBrewed in United States.');assert.deepEqual(normalized.pages[0].images,[{caption:'Active Low label',url:image}]);
assert.equal('score' in normalized.pages[0],false);assert.equal('favicon' in normalized.pages[0],false);
assert.deepEqual(normalizeSearchPro({Response:{Pages:[],Version:'lite'}},'q').pages,[]);
assert.throws(()=>normalizeSearchPro({Response:{Pages:['{bad']}},'q'),/响应无效/);
assert.throws(()=>normalizeSearchPro({Response:{Error:{Code:'ResourceNotFound',Message:'secret upstream'}}},'q'),/尚未开通/);
assert.equal(normalizeSearchPro({Response:{Pages:Array(25).fill(0).map((_,i)=>JSON.stringify({...page,url:`https://brewery.example/${i}`}))}},'q').pages.length,10);

const envKeys=['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','HUNYUAN_LOCAL_URL','TENCENT_RESEARCH_MODEL','UNTAPPD_CLIENT_ID','UNTAPPD_CLIENT_SECRET','BEER_IMAGE_VISION_ENABLED'] as const;
const originalEnv=Object.fromEntries(envKeys.map(k=>[k,process.env[k]])),originalFetch=globalThis.fetch;
try{
 for(const k of envKeys)delete process.env[k];
 process.env.BEER_SEARCH_PROVIDER='searchpro';process.env.UNTAPPD_CLIENT_ID='unused';process.env.UNTAPPD_CLIENT_SECRET='unused';
 assert.equal(searchConfiguration().configured,false);await assert.rejects(()=>searchBeer({name:'Active Low'},[]),/尚未配置服务API Key/);
 process.env.TENCENT_SEARCHPRO_API_KEY='test-secret';let calls=0;
 const normalizeQuery=(query:string)=>query.trim().replace(/\s+/g,' ');
 const receivedQuery=(query:string)=>{assert(query.endsWith(' -site:jiuhuar.com'));return normalizeQuery(query.slice(0,-' -site:jiuhuar.com'.length));};
 const initialQueries=(name:string)=>[`\"${name}\" beer ABV IBU bitterness ingredients description country`,`${name} rating ratings site:untappd.com/b/`,`${name} ingredients tasting notes IBU 苦度 can bottle`];
 const imageQueries=(name:string,brewery='')=>[`\"${name}\" ${brewery} beer label logo artwork image official brewery`,`\"${name}\" ${brewery} beer can bottle product photo official brewery`].map(normalizeQuery);
 let searchQueries:string[]=[],modelPhases:string[]=[],trace:string[]=[];
 globalThis.fetch=async(input,init)=>{calls++;assert.equal(String(input),'https://api.wsa.cloud.tencent.com/SearchPro');assert.equal((init?.headers as any).Authorization,'Bearer test-secret');const body=JSON.parse(String(init?.body));assert.deepEqual(Object.keys(body),['Query']);searchQueries.push(receivedQuery(body.Query));assert.equal(init?.redirect,'error');return Response.json(payload);};
 const result=await searchBeer({name:'Active Low'},[]);
 assert.equal(calls,5);assert.deepEqual(searchQueries,[...initialQueries('Active Low'),...imageQueries('Active Low')]);assert.deepEqual(result.searchPro?.runs?.map(run=>run.purpose),['酒款、版本与产地','Untappd 评分','官网介绍与包装','酒标／Logo及原图','罐瓶实拍与产品原图']);assert.equal(result.mode,'searchpro');assert.equal(result.values[1],'');assert.equal(result.values[3],'');assert.equal(result.values[6],'');assert.equal(result.searchPro?.pages[0].images[0].url,image);assert.equal(result.searchPro?.runs?.[0].requestId,'search-test-id');
 assert.equal(JSON.stringify(result).includes('test-secret'),false);

 // Pure Chinese order descriptions get one explicit identity-discovery query,
 // still bounded to four textual searches and two image searches without a model.
 calls=0;searchQueries=[];
 const chineseName='高山之窗印度淡色艾尔（桶）20L',chinese=await searchBeer({name:chineseName},[]);
 assert.equal(calls,6);assert.deepEqual(searchQueries,['高山之窗 啤酒 英文名 酒厂',...initialQueries('高山之窗'),...imageQueries('高山之窗').map((q,i)=>q+(i===0?' 酒标':' 精酿啤酒 罐装 产品图'))]);
 assert.deepEqual(chinese.searchPro?.runs?.map(run=>run.purpose),['中文产品与原文身份','酒款、版本与产地','Untappd 评分','官网介绍与包装','酒标／Logo及原图','罐瓶实拍与产品原图']);
 assert.equal(chinese.values[3],'','Chinese identity discovery does not manufacture a score');
 process.env.TENCENT_TOKENHUB_API_KEY='model-secret';process.env.BEER_IMAGE_VISION_ENABLED='true';calls=0;searchQueries=[];modelPhases=[];trace=[];
 const evidence={field:1,value:'5.2',url,quote:'Active Low ABV 5.2%'};
 globalThis.fetch=async(input,init)=>{
  calls++;if(String(input).includes('api.wsa.cloud.tencent.com')){const body=JSON.parse(String(init?.body));assert.deepEqual(Object.keys(body),['Query']);searchQueries.push(receivedQuery(body.Query));trace.push('search:'+receivedQuery(body.Query));return Response.json(payload);}
  assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');
  const body=JSON.parse(String(init?.body));assert.equal(body.web_search_options,undefined);assert.equal(body.messages[1].content.includes(image),false);
  const phase=JSON.parse(body.messages[1].content).beerName?'extract':'verify';modelPhases.push(phase);trace.push('model:'+phase);
  if(phase==='extract'){assert.ok(body.messages[1].content.includes('Brewed in United States.'));return Response.json({choices:[{message:{content:JSON.stringify({identity:'matched',brewery:'Test Brewery',name:'低电平有效 Active Low',fields:[evidence]})}}]});}
  return Response.json({choices:[{message:{content:JSON.stringify({identity:'matched',approvedFields:[1]})}}]});
 };
 const checked=await searchBeer({name:'Active Low'},[]);assert.equal(calls,8);
 assert.deepEqual(modelPhases,['extract','verify'],'Exactly one extraction and one verification; no paid model retry');
 const ratingQuery='Active Low "Test Brewery" site:untappd.com/b/ rating ratings';
 assert.deepEqual(searchQueries,[...initialQueries('Active Low'),ratingQuery,...imageQueries('Active Low','Test Brewery')]);
 assert.deepEqual(trace,[...initialQueries('Active Low').map(query=>'search:'+query),'model:extract','search:'+ratingQuery,'model:verify',...imageQueries('Active Low','Test Brewery').map(query=>'search:'+query)]);
 assert.deepEqual(checked.searchPro?.runs?.map(run=>run.purpose),['酒款、版本与产地','Untappd 评分','官网介绍与包装','原文身份评分补查','酒标／Logo及原图','罐瓶实拍与产品原图']);
 assert.equal(checked.searchPro?.runs?.filter(run=>run.purpose==='原文身份评分补查').length,1,'A missing score receives at most one source-backed original-identity search');assert.equal(checked.values[1],'5.2');assert.equal(checked.values[3],'');assert.equal(checked.evidence?.[0].state,'needs_review');assert.equal(checked.searchPro?.runs?.[0].requestId,'search-test-id');assert.equal(checked.mediaCandidates?.[0].url,image);assert.equal(checked.mediaCandidates?.[0].vision,undefined);assert(checked.mediaCandidates?.[0].manualConfirmation);
 // Identity mismatch preserves traceable sources but never fills candidate parameters.
 calls=0;globalThis.fetch=async(input)=>{calls++;return String(input).includes('api.wsa.cloud.tencent.com')?Response.json(payload):Response.json({choices:[{message:{content:JSON.stringify(calls===4?{identity:'matched',fields:[evidence]}:{identity:'ambiguous',approvedFields:[1]})}}]});};
 const ambiguous=await searchBeer({name:'Ambiguous Beer'},[]);assert.equal(ambiguous.values[1],'');assert.equal(ambiguous.mediaCandidates?.length,0,'A different product is not a candidate for the requested beer');
 calls=0;globalThis.fetch=async(input)=>{calls++;return String(input).includes('api.wsa.cloud.tencent.com')?Response.json(payload):Response.json({choices:[{message:{content:'null'}}]});};
 await assert.rejects(()=>searchBeer({name:'Invalid Model'},[]),/提取模型结构无效/);assert.equal(calls,4);
 for(const [response,expected] of [[new Response('',{status:429}),/频率或额度/],[Response.json({Response:{Error:{Code:'ResourceUnavailable',Message:'test-secret'}}}),/账号余额/],[Response.json({Response:{Error:{Code:'UnauthorizedOperation'}}}),/密钥无效/],[new Response('invalid-json'),/响应无效/]] as const){
  calls=0;globalThis.fetch=async()=>{calls++;return response;};await assert.rejects(()=>searchPro('Active Low'),expected);assert.equal(calls,1);
 }
 globalThis.fetch=async()=>new Response('x'.repeat(2000001));await assert.rejects(()=>searchPro('Active Low'),/响应无效/);
 delete process.env.TENCENT_TOKENHUB_API_KEY;
 globalThis.fetch=async()=>Response.json({Response:{Pages:[],Version:'standard'}});assert.equal((await searchBeer({name:'Missing Beer'},[])).status,'定向检索 · 来源待核对');
 console.log('PASS: SearchPro protocol, normalization, images without favicon/rating confusion, bounded focused queries, model evidence/identity checks and sanitized failures.');
}finally{globalThis.fetch=originalFetch;for(const k of envKeys){if(originalEnv[k]===undefined)delete process.env[k];else process.env[k]=originalEnv[k];}}
