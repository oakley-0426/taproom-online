import assert from 'node:assert/strict';
import templatesData from '../lib/poster-templates.json';
import type {PosterTemplate} from '../lib/poster-renderer';
import type {PosterBeer} from '../lib/poster-beers';
import {briefFromBeer,makeCopyRequest,mergePosterCopy} from '../lib/poster-copy';
import {generatePosterCopy,unsupportedPosterFact,allowedPosterTasteWords} from '../lib/poster-copy-model';
import {posterDragOffset} from '../lib/poster-drag';
import {selectPosterCopyModel,posterCopyModelStatus,PosterCopyServiceError,posterCopyProviderFailure} from '../lib/poster-model-config';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import PosterCopyOptions from '../app/poster-copy-options';

const templates=templatesData as PosterTemplate[],beer:PosterBeer={id:'beer:test',name:'试酿',brewery:'示例酒厂',style:'皮尔森',origin:'中国',abv:'5',english:'Test Beer',rating:'4',description:'清爽麦香，草本气息，干爽收口。',menuDescription:'轻快干爽的一杯。',tags:[],artwork:'',status:'已保存'};
const copies=[{taste:'草本\n干爽',headline:'风吹过杯沿',tagline:'坐会儿再走'},{taste:'草本\n清爽',headline:'今天先清脆',tagline:'来点小不同'},{taste:'麦香\n干爽',headline:'好聊的一杯',tagline:'给朋友留杯'}];
const keys=['POSTER_COPY_ENABLED','POSTER_COPY_MODEL','TENCENT_RESEARCH_MODEL','TENCENT_TOKENHUB_API_KEY','SYSTEM_ASSISTANT_ENABLED','SYSTEM_ASSISTANT_MODEL_SOURCE','SYSTEM_ASSISTANT_MODEL','SYSTEM_ASSISTANT_TOKENHUB_REGION','SYSTEM_ASSISTANT_TOKENHUB_API_KEY'] as const,saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),oldFetch=globalThis.fetch;
try{
 for(const key of keys)delete process.env[key];
 process.env.POSTER_COPY_MODEL='deepseek/deepseek-v4-flash-vision-exp';process.env.TENCENT_RESEARCH_MODEL='hy3';process.env.TENCENT_TOKENHUB_API_KEY='model-test-key';
 let calls=0;globalThis.fetch=async(input,options)=>{
  calls++;assert.equal(String(input),'https://tokenhub.tencentmaas.com/v1/chat/completions');const body=JSON.parse(String(options?.body));
  assert.equal(body.model,process.env.POSTER_COPY_MODEL);assert.deepEqual(body.thinking,{type:'disabled'});assert.equal(body.web_search_options,undefined);
  assert.equal(body.stream,false);assert.equal(body.n,1);assert.deepEqual(body.response_format,{type:'json_object'});
  const payload=JSON.parse(body.messages[1].content);assert.equal(payload.savedFacts.description,beer.description);assert.equal(payload.savedFacts.menuDescription,beer.menuDescription);assert.equal(payload.directions.length,3);
  assert(payload.allowedTasteWords.includes('清爽'));assert(payload.allowedTasteWords.includes('爽口'));assert(payload.allowedTasteWords.includes('麦香'));assert(payload.allowedTasteWords.includes('自在'));assert(!payload.allowedTasteWords.includes('回甘'));assert.match(body.messages[0].content,/必须逐字选用allowedTasteWords/);assert.match(body.messages[0].content,/headline必须是一句完整的单行短句/);assert.match(body.messages[0].content,/tagline必须一行/);assert.equal(payload.constraints.find((c:{key:string})=>c.key==='headline').maxLines,1);assert.equal(payload.constraints.find((c:{key:string})=>c.key==='tagline').maxLines,1);
  assert.match(body.messages[0].content,/不能仅凭酒名推断风味/);assert.match(body.messages[0].content,/否定的描述不能当作已确认特点/);
  return Response.json({choices:[{message:{content:JSON.stringify({candidates:copies.map(copy=>({copy}))})}}]});
 };
 for(const template of templates){const request=makeCopyRequest(briefFromBeer(beer),template),response=await generatePosterCopy(request,template,beer);assert.equal(response.candidates.length,3);assert.deepEqual(response.candidates.map(c=>c.title),['有画面感','带一点顽皮','朋友间的一杯']);assert(response.candidates.every(c=>c.basis.includes('依据已保存酒款介绍')));}
 assert.equal(calls,17,'A valid legacy string response still uses one request per explicit generation');
 const request=makeCopyRequest(briefFromBeer(beer),templates[0]);
 for(const output of ['not json',JSON.stringify({candidates:[]}),JSON.stringify({candidates:[copies[0],copies[0],copies[0]].map(copy=>({copy}))})]){globalThis.fetch=async()=>Response.json({choices:[{message:{content:output}}]});await assert.rejects(()=>generatePosterCopy(request,templates[0],beer));}
 const document=JSON.stringify({candidates:copies.map(copy=>({copy}))});
 for(const content of [' \n'+document+'\n\t',' \n```json\n'+document+'\n```\n\t']){
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content}}]});assert.equal((await generatePosterCopy(request,templates[0],beer)).candidates.length,3);
 }
 for(const content of ['说明：'+document,'```json\n'+document,'```json\n'+document+'\n```\n附言']){
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content}}]});await assert.rejects(()=>generatePosterCopy(request,templates[0],beer),/可用格式.*当前海报已保留/);
 }
 const previousCopies=structuredClone(copies),previousSnapshot=structuredClone(previousCopies),requestSnapshot=structuredClone(request);
 for(const [finish_reason,content,expected] of [['length',document,/尚未完整生成.*当前海报已保留/],['stop','  \n',/未返回内容.*当前海报已保留/]] as const){
  globalThis.fetch=async()=>Response.json({choices:[{finish_reason,message:{content}}]});await assert.rejects(()=>generatePosterCopy(request,templates[0],beer,previousCopies),expected);
  assert.deepEqual(previousCopies,previousSnapshot);assert.deepEqual(request,requestSnapshot,'Unusable responses cannot replace the existing draft or request');
 }
 assert.match(unsupportedPosterFact({...copies[0],headline:'芒果跳进杯里'},beer,request),/未确认/);
 assert.match(unsupportedPosterFact({...copies[0],headline:'新酒已到'},beer,request),/状态/);
 assert.match(unsupportedPosterFact({...copies[0],headline:'酒精度9%'},beer,request),/数字/);
 for(const description of ['可能有芒果香。','芒果风味待核对。','没有芒果香。','芒果描述与本批次冲突。'])assert.match(unsupportedPosterFact({...copies[0],headline:'芒果跳进杯里'},{...beer,description},request),/未确认.*芒果/);
 assert.match(unsupportedPosterFact({...copies[0],headline:'芒果跳进杯里'},{...beer,name:'芒果梦',description:'清爽收口。'},request),/未确认.*芒果/,'The product name alone cannot prove a flavour.');
 const namedBeer={...beer,name:'芒果梦',english:'芒果 Dream',description:'清爽干净，麦香收口。'},neutralCopy={taste:'清爽\n麦香',headline:'芒果梦',tagline:'来坐一会'};
 assert.equal(unsupportedPosterFact(neutralCopy,namedBeer,request),'','The complete saved beer name may be quoted without asserting its flavour.');
 assert.equal(unsupportedPosterFact({...neutralCopy,headline:'“芒果梦”，今晚聊聊'},namedBeer,request),'','A quoted complete name remains a factual label inside a sentence.');
 assert.equal(unsupportedPosterFact({...neutralCopy,headline:'芒果 Dream'},namedBeer,request),'','An exact saved English label receives the same full-name protection.');
 for(const headline of ['芒果跳进杯里','芒果香扑面','芒果梦香扑面','芒果梦，咖啡香扑面'])assert.match(unsupportedPosterFact({...neutralCopy,headline},namedBeer,request),/未确认/,'Name fragments, joined flavour assertions and unrelated flavours remain unconfirmed.');
 assert.match(unsupportedPosterFact({...neutralCopy,taste:'芒果\n麦香'},{...namedBeer,name:'芒果'},request),/未确认.*芒果/,'A saved name never becomes evidence in the explicitly sensory taste region.');
 assert.match(unsupportedPosterFact({...neutralCopy,headline:'芒果香扑面'},{...namedBeer,name:'芒果'},request),/未确认.*芒果/,'A short complete name embedded in a flavour assertion cannot bypass validation.');
 assert.match(unsupportedPosterFact({...copies[0],headline:'芒果跳进杯里'},{...beer,tags:['芒果待核对']},request),/未确认.*芒果/);
 assert.equal(unsupportedPosterFact({...copies[0],taste:'芒果\n清爽',headline:'芒果跳进杯里'},{...beer,description:'芒果香，清爽收口。'},request),'');
 assert.equal(unsupportedPosterFact({...copies[0],taste:'柑橘\n清爽',headline:'柑橘轻碰杯沿'},{...beer,description:'柠檬香，清爽收口。'},request),'','A saved lemon note supports the adapter’s broader citrus descriptor.');
 assert.equal(unsupportedPosterFact({...copies[0],headline:'芒果跳进杯里'},beer,makeCopyRequest({...briefFromBeer(beer),tastes:[{text:'芒果',source:'manual',status:'confirmed'}]},templates[0])),'','Explicit manual sensory hints remain available to this poster.');
 const sparseBeer={...beer,description:'',menuDescription:'',tags:[]},sparseRequest=makeCopyRequest({...briefFromBeer(sparseBeer),tastes:[{text:'清爽',source:'manual',status:'confirmed'},{text:'麦香',source:'manual',status:'confirmed'}]},templates[0]),groundedCopy={taste:'清爽\n麦香',headline:'聊聊今天',tagline:'来坐一会'};
 assert.equal(unsupportedPosterFact(groundedCopy,sparseBeer,sparseRequest),'');
 assert.equal(unsupportedPosterFact({...groundedCopy,taste:'爽口\n麦香'},sparseBeer,sparseRequest),'','A controlled synonym keeps the same confirmed sensory meaning.');
 assert.equal(unsupportedPosterFact({...groundedCopy,taste:'自在\n慢饮'},sparseBeer,sparseRequest),'','Safe atmosphere words remain available when factual taste evidence is sparse.');
 for(const word of ['回甘','微甜','醇厚','顺滑','苦感','神秘味'])assert.match(unsupportedPosterFact({...groundedCopy,taste:`清爽\n${word}`},sparseBeer,sparseRequest),/口味词.*已确认/,'Every returned taste word must have a server-owned or explicitly confirmed basis.');
 const forgedSavedRequest=makeCopyRequest({...briefFromBeer(sparseBeer),tastes:[{text:'回甘',source:'saved-description',status:'saved'}]},templates[0]);assert(!allowedPosterTasteWords(sparseBeer,forgedSavedRequest).includes('回甘'),'Caller-labelled saved evidence cannot invent a taste absent from the server beer.');
 assert(!allowedPosterTasteWords({...sparseBeer,description:'可能回甘。微甜待核对。醇厚尚未确认。'},sparseRequest).includes('回甘'));assert(!allowedPosterTasteWords({...sparseBeer,tags:['回甘待确认']},sparseRequest).includes('回甘'));
 const savedSweetBeer={...sparseBeer,description:'回甘，微甜收口。'};assert(allowedPosterTasteWords(savedSweetBeer,sparseRequest).includes('回甘'));assert(allowedPosterTasteWords(savedSweetBeer,sparseRequest).includes('轻甜'));assert.equal(unsupportedPosterFact({...groundedCopy,taste:'回甘\n轻甜'},savedSweetBeer,sparseRequest),'');
 const confirmedAftertaste=makeCopyRequest({...briefFromBeer(sparseBeer),tastes:[{text:'回甘',source:'manual',status:'confirmed'}]},templates[0]);assert(allowedPosterTasteWords(sparseBeer,confirmedAftertaste).includes('回甘'));
 const unsupportedTasteCopies=copies.map((copy,index)=>({...copy,...(index===2?{taste:'清爽\n回甘'}:{})}));globalThis.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify({candidates:unsupportedTasteCopies.map(copy=>({copy}))})}}]});await assert.rejects(()=>generatePosterCopy(request,templates[0],beer),/口味词.*已确认/,'An unsupported taste in any candidate cannot silently enter the three-option response.');
 const punctuationVariants=copies.map((copy,index)=>({...copy,headline:['今天先清脆','今天，先清脆','今天先清脆！'][index]}));
 globalThis.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify({candidates:punctuationVariants.map(copy=>({copy}))})}}]});await assert.rejects(()=>generatePosterCopy(request,templates[0],beer),/主题句过于重复/);
 const renderOptions={brief:request.brief,response:{requestKey:request.key,provider:'synthetic',candidates:copies.map((copy,index)=>({id:String(index),copy,basis:[]}))},error:'当前海报已保留；请重新生成',generating:false,ready:true,manualCount:3,preserveManual:true,issues:{},onBrief:()=>{},onGenerate:()=>{},onCancel:()=>{},onApply:()=>{},onPreserve:()=>{}};
 const protectedMarkup=renderToStaticMarkup(createElement(PosterCopyOptions,renderOptions));assert(protectedMarkup.includes('三处创作文字都已手写'));assert(!/aria-label="采用[^"]*"[^>]*disabled/.test(protectedMarkup));assert.equal((protectedMarkup.match(/采用这一套<\/button>/g)||[]).length,3);assert(!protectedMarkup.includes('当前海报已保留；请重新生成；当前海报内容保留'),'Errors do not repeat the preservation notice.');assert(protectedMarkup.includes('用顿号或逗号分隔'));
 const editableMarkup=renderToStaticMarkup(createElement(PosterCopyOptions,{...renderOptions,manualCount:0,preserveManual:false,issues:{'0':'这套文案不适合当前模板，请缩短文字、调整格式或选择另一套'},onEdit:()=>{}}));assert.equal((editableMarkup.match(/<textarea /g)||[]).length,9);assert(!editableMarkup.includes('disabled=""'),'Layout guidance cannot disable editing or adoption');assert(editableMarkup.includes('可继续修改或先采用后调整'));
 const busyMarkup=renderToStaticMarkup(createElement(PosterCopyOptions,{...renderOptions,generating:true,manualCount:0,preserveManual:false,onEdit:()=>{}}));assert(busyMarkup.includes('disabled=""'),'Generation still locks candidate edits and adoption');
 const deniedMarkup=renderToStaticMarkup(createElement(PosterCopyOptions,{...renderOptions,ready:false,unavailableReason:'当前账号没有模型调用权限，可继续手写文案。'}));assert(deniedMarkup.includes('当前账号没有模型调用权限，可继续手写文案。'));
 const positioned={headline:{text:'自己写',scale:1.2,color:'#123456',offsetX:100,offsetY:-40,affine:[1,.1,0,1,0,0]}};
 const applied=mergePosterCopy(templates[0],positioned,copies[0]);assert.equal(applied.headline.offsetX,100);assert.equal(applied.headline.offsetY,-40);assert.equal(applied.headline.scale,1.2);assert.equal(applied.headline.color,'#123456');assert.deepEqual(applied.headline.affine,positioned.headline.affine);
 assert.equal(mergePosterCopy(templates[0],positioned,copies[0],['headline']).headline.text,'自己写');
 const box={x:500,y:700,width:300,height:200};assert.deepEqual(posterDragOffset(box,{offsetX:0,offsetY:0},{x:10,y:20},{width:225,height:385.5}),{offsetX:100,offsetY:200});
 assert.deepEqual(posterDragOffset(box,{offsetX:0,offsetY:0},{x:-9999,y:9999},{width:225,height:385.5}),{offsetX:-500,offsetY:2955});
 const assistant={SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-guangzhou',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'synthetic-assistant-only-key'};
 const selected=selectPosterCopyModel(assistant);assert.equal(selected.key,assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY);assert.equal(selected.model,assistant.SYSTEM_ASSISTANT_MODEL);assert.equal(selected.source,'assistant');
 const pro=selectPosterCopyModel({...assistant,SYSTEM_ASSISTANT_MODEL:'deepseek-v4-pro',SYSTEM_ASSISTANT_IMAGE_MODEL:'deepseek/deepseek-flash'});assert.equal(pro.model,'deepseek-v4-pro');assert.equal(pro.key,assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY,'poster text uses Pro and its approved assistant credential');
 const alongsideSearch=selectPosterCopyModel({...assistant,POSTER_COPY_ENABLED:'true',TENCENT_TOKENHUB_API_KEY:'synthetic-search-key',TENCENT_RESEARCH_MODEL:'hy3'});assert.equal(alongsideSearch.source,'assistant');assert.equal(alongsideSearch.key,assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY,'Enabling search must not change the poster credential or model');assert.equal(alongsideSearch.model,assistant.SYSTEM_ASSISTANT_MODEL);
 const status=posterCopyModelStatus(assistant);assert.equal(status.configured,true);assert.equal(status.enabled,true);assert(!JSON.stringify(status).includes(assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY));
 assert.equal(selectPosterCopyModel({...assistant,SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-singapore'}).endpoint,'https://tokenhub-intl.tencentmaas.com/v1/chat/completions');
 const research={SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'research',TENCENT_TOKENHUB_API_KEY:'synthetic-research-key',TENCENT_RESEARCH_MODEL:'hy3',SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-singapore'};
 assert.equal(selectPosterCopyModel(research).endpoint,'https://tokenhub.tencentmaas.com/v1/chat/completions','Research credential keeps its existing Guangzhou scope');
 assert.equal(selectPosterCopyModel({...assistant,POSTER_COPY_MODEL:'hy3',TENCENT_TOKENHUB_API_KEY:'synthetic-poster-key'}).source,'poster','Existing explicit poster settings take precedence');
 assert.equal(selectPosterCopyModel({TENCENT_TOKENHUB_API_KEY:'synthetic-legacy-key'}).model,'hy3','Legacy standalone poster configuration remains supported');
 for(const invalid of [{},{...assistant,POSTER_COPY_ENABLED:'false'},{...assistant,POSTER_COPY_ENABLED:'yes'},{...assistant,SYSTEM_ASSISTANT_ENABLED:'false'},{...assistant,SYSTEM_ASSISTANT_ENABLED:'false',TENCENT_TOKENHUB_API_KEY:'synthetic-stale-key'},{...assistant,SYSTEM_ASSISTANT_TOKENHUB_REGION:'https://unapproved.example'},{...assistant,SYSTEM_ASSISTANT_MODEL:'arbitrary-model'},{...assistant,SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'bad\nkey'},{...assistant,POSTER_COPY_MODEL:'arbitrary-model'},{...assistant,SYSTEM_ASSISTANT_MODEL_SOURCE:'unknown'}]){
  assert.throws(()=>selectPosterCopyModel(invalid),PosterCopyServiceError);assert.equal(posterCopyModelStatus(invalid).enabled,false);
 }
 assert.equal(selectPosterCopyModel({...assistant,SYSTEM_ASSISTANT_ENABLED:'false',POSTER_COPY_ENABLED:'true',TENCENT_TOKENHUB_API_KEY:'synthetic-poster-only-key',POSTER_COPY_MODEL:'hy3'}).source,'poster','Independent explicit poster enable does not enable the assistant');
 for(const key of keys)delete process.env[key];Object.assign(process.env,assistant,{SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-singapore'});
 let assistantCalls=0;globalThis.fetch=async(input,options)=>{
  assistantCalls++;assert.equal(String(input),'https://tokenhub-intl.tencentmaas.com/v1/chat/completions');assert.equal((options?.headers as Record<string,string>).Authorization,'Bearer '+assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY);
  const body=JSON.parse(String(options?.body));assert.equal(body.model,assistant.SYSTEM_ASSISTANT_MODEL);assert(!Object.hasOwn(body,'response_format'),'The exact Flash ID must omit unsupported response_format');assert.deepEqual(body.thinking,{type:'disabled'});assert.equal(body.web_search_options,undefined);assert.equal(options?.redirect,'error');
  return Response.json({choices:[{message:{content:JSON.stringify({candidates:copies.map(copy=>({copy}))})}}]});
 };
 assert.equal((await generatePosterCopy(request,templates[0],beer)).candidates.length,3);assert.equal(assistantCalls,1,'Shared dedicated model works without a research key');
 // Omitting a provider formatting option cannot relax local JSON, schema or fact checks.
 const flashSnapshot=structuredClone(request),flashPrevious=structuredClone(copies);
 for(const [finish_reason,content,expected,expectedCalls] of [
  ['stop','not JSON',/可用格式/,2],
  ['stop','说明：'+document,/可用格式/,2],
  ['length',document,/尚未完整生成/,1],
  ['stop',JSON.stringify({candidates:copies.slice(0,2).map(copy=>({copy}))}),/完整三套方案/,2],
  ['stop',JSON.stringify({candidates:copies.map((copy,index)=>({copy:index===0?{...copy,headline:'酒精度9%'}:copy}))}),/资料中没有的数字/,2],
 ] as const){
  let attempts=0;globalThis.fetch=async(_input,options)=>{attempts++;const body=JSON.parse(String(options?.body));assert.equal(body.model,'deepseek/deepseek-flash');assert(!Object.hasOwn(body,'response_format'));return Response.json({choices:[{finish_reason,message:{content}}]});};
  await assert.rejects(()=>generatePosterCopy(request,templates[0],beer,flashPrevious),expected);assert.equal(attempts,expectedCalls,'Format and business validation share one correction');
  assert.deepEqual(request,flashSnapshot);assert.deepEqual(flashPrevious,copies,'Rejected Flash output cannot replace existing copy');
 }
 // A literal line feed in an old-style taste string makes the provider document invalid JSON.
 const wireCopies=copies.map(copy=>({...copy,taste:copy.taste.split('\n')}));
 const wireDocument=JSON.stringify({candidates:wireCopies.map(copy=>({copy}))});
 const untrusted='UNTRUSTED_MODEL_FRAGMENT';
 const invalidNewline=document.replace('草本\\n干爽','草本\n'+untrusted);
 assert.throws(()=>JSON.parse(invalidNewline),SyntaxError);
 function mockDocuments(documents:string[]){
  const requests:string[]=[];
  globalThis.fetch=async(_url,options)=>{
   requests.push(String(options?.body));
   assert(requests.length<=documents.length,'Unexpected extra provider attempt');
   return Response.json({choices:[{finish_reason:'stop',message:{content:documents[requests.length-1]}}]});
  };
  return requests;
 }
 const correctedRequests=mockDocuments([invalidNewline,wireDocument]);
 const corrected=await generatePosterCopy(request,templates[0],beer);
 assert.deepEqual(corrected.candidates.map(item=>item.copy),copies,'Two provider words map to the existing multiline editor representation');
 assert.equal(correctedRequests.length,2);
 const correctedPrompt=JSON.parse(correctedRequests[1]);
 assert.equal(correctedPrompt.messages.length,2);
 assert.match(JSON.parse(correctedPrompt.messages[1].content).correction,/JSON/i);
 assert(!correctedRequests[1].includes(untrusted),'Never feed raw provider fragments into the next instruction');
 const failedFact=JSON.stringify({candidates:wireCopies.map((copy,i)=>({copy:i===0?{...copy,headline:'酒精度9%'}:copy}))});
 for(const [documents,expected] of [
  [[invalidNewline,failedFact],/资料中没有的数字/],
  [[failedFact,invalidNewline],/可用格式/],
 ] as const){
  const calls=mockDocuments([...documents]);
  await assert.rejects(()=>generatePosterCopy(request,templates[0],beer,flashPrevious),expected);
  assert.equal(calls.length,2,'Mixed validation errors cannot stack two separate corrections');
 }
 for(const taste of [['草本'],['草本','干爽','清爽'],['草本\n干爽','清爽'],['草本','干\r爽'],['草本',7],['草本',' ']]){
  const invalid=JSON.stringify({candidates:wireCopies.map((copy,i)=>({copy:i===1?{...copy,taste}:copy}))});
  const calls=mockDocuments([invalid,invalid]);
  await assert.rejects(()=>generatePosterCopy(request,templates[0],beer,flashPrevious),/格式/);
  assert.equal(calls.length,2);
 }
 const ok={finish_reason:'stop',message:{content:wireDocument}};
 for(const choices of [
  [ok,ok],[],[{...ok,finish_reason:'content_filter'}],
  [{...ok,message:{...ok.message,refusal:'declined'}}],
  [{...ok,message:{content:[{type:'reasoning',text:wireDocument}]}}],
  [{...ok,message:{content:null}}],[{...ok,message:{content:'   '}}],
 ]){
  let calls=0;
  globalThis.fetch=async()=>{calls++;return Response.json({choices});};
  await assert.rejects(()=>generatePosterCopy(request,templates[0],beer,flashPrevious));
  assert.equal(calls,1,'Unavailable, refused or ambiguous output cannot trigger format correction');
 }
 assert.deepEqual(request,flashSnapshot);
 assert.deepEqual(flashPrevious,copies,'Failure leaves caller-owned previous candidates intact');
 process.env.POSTER_COPY_ENABLED='false';await assert.rejects(()=>generatePosterCopy(request,templates[0],beer),PosterCopyServiceError);assert.equal(assistantCalls,1,'Disabled model never calls a provider');delete process.env.POSTER_COPY_ENABLED;
 let deniedCalls=0;
 globalThis.fetch=async()=>{deniedCalls++;return Response.json({error:{code:403002,message:'private '+assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY}},{status:403});};
 await assert.rejects(()=>generatePosterCopy(request,templates[0],beer),(error:unknown)=>error instanceof PosterCopyServiceError&&error.status===502&&!error.message.includes(assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY)&&!error.message.includes('TENCENT_'));
 assert.equal(deniedCalls,1,'Provider denial is not retried');
 let networkCalls=0;
 globalThis.fetch=async()=>{networkCalls++;throw new TypeError('synthetic network failure');};
 await assert.rejects(()=>generatePosterCopy(request,templates[0],beer),PosterCopyServiceError);
 assert.equal(networkCalls,1,'Transport failure is not retried');
 assert(!posterCopyProviderFailure(Error(assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY)).message.includes(assistant.SYSTEM_ASSISTANT_TOKENHUB_API_KEY));
 const abort=new AbortController();abort.abort();let abortedCalls=0;globalThis.fetch=async()=>{abortedCalls++;throw Error('must not call');};await assert.rejects(()=>generatePosterCopy(request,templates[0],beer,[],abort.signal));assert.equal(abortedCalls,0);
 console.log('PASS: model fact sheet, legacy poster/shared assistant configuration, fixed regional endpoints, disabled/invalid/no-key rejection, safe provider failures, three directions for all 17 templates, bounded single calls, bad output/fact rejection, manual/position/format preservation, scaled drag/clamping and cancellation.');
}finally{globalThis.fetch=oldFetch;for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
