#!/usr/bin/env node
// Explicit real-provider checks through the current synthetic 3158 app only.
// No model/configuration file is read here; login stays in memory and only
// independent preview/query requests are sent. Never invokes execute or sync.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createLifecycleSpeech} from './lifecycle-voice-audio.mjs';
import {readSearchResponse} from '../lib/catalog-search-stream.ts';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),base='http://127.0.0.1:3158';
const argv=process.argv.slice(2),allowedCases=['text','voice','image','feishu-image','search'];
if(argv.length===1&&argv[0]==='--help'){
 console.log('node --import tsx scripts/button-model-live.mjs --expected-build BUILD_ID [--run] [--only text|voice|image|feishu-image|search]. Without --run, only identity/configuration are checked. Real runs use one new session, synthetic input, preview/query APIs and no retries.');
 process.exit(0);
}
let run=false,expectedBuild,only;
for(let i=0;i<argv.length;i++){
 const flag=argv[i];
 if(flag==='--run'){assert(!run,'Duplicate run flag');run=true;}
 else if(flag==='--expected-build'){assert(!expectedBuild&&/^[A-Za-z0-9_-]{1,200}$/.test(argv[i+1]||''),'Expected build ID is required');expectedBuild=argv[++i];}
 else if(flag==='--only'){assert(!only&&allowedCases.includes(argv[i+1]),'Unsupported case');only=argv[++i];}
 else throw Error('Unsupported argument');
}
assert(expectedBuild,'Pass the exact production Build ID');
const selected=only?[only]:allowedCases,runId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
const directory=path.join(root,'outputs/button-model-live',runId),reportFile=path.join(directory,'report.json');
await mkdir(directory,{recursive:true,mode:0o700});
const report={schema:'taproom-button-model-live-v1',startedAt:new Date().toISOString(),expectedBuild,mode:run?'real-app-provider-checks':'identity-only',synthetic:true,automaticRetries:0,executeRequests:0,feishuSyncRequests:0,cases:[],requests:[],boundaries:{humanMicrophone:false,realFeishuTenant:false},status:'started'};
let cookie='',userId='',before;
const expect=(condition,code)=>{if(!condition){const error=new Error(code);error.code=code;throw error;}};
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const persist=()=>writeFile(reportFile,JSON.stringify(report,null,2)+'\n',{mode:0o600});
class ApiFailure extends Error{
 constructor(status,data){super('api_request_failed');this.status=status;this.reasonCode=typeof data?.reasonCode==='string'&&/^[A-Za-z0-9_]{1,80}$/.test(data.reasonCode)?data.reasonCode:undefined;this.providerCode=String(data?.message||'').match(/(?:[（(]|\b)([0-9]{6})(?:[）)]|\b)/)?.[1];this.upstreamHttpStatus=Number.isInteger(data?.diagnostic?.httpStatus)?data.diagnostic.httpStatus:undefined;}
}
async function request(api,{method='GET',body,headers={},timeout=20000,stream=false}={}){
 expect(api.startsWith('/api/')&&!api.includes('://'),'internal_api_only');
 expect(!(body?.mode==='execute'||body?.action==='sync'||body?.action==='refresh'),'write_and_external_sync_forbidden');
 const started=Date.now(),entry={api,method,...(body?.mode?{mode:body.mode}:{}),startedAt:new Date().toISOString()};report.requests.push(entry);
 let response;
 try{response=await fetch(base+api,{method,headers:{Origin:base,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(timeout)});entry.httpStatus=response.status;
  if(stream)return response;
  const data=await response.json();if(!response.ok)throw new ApiFailure(response.status,data);
  if(api==='/api/auth'&&body?.action==='login')cookie=response.headers.get('set-cookie')?.split(';')[0]||'';
  return data;
 }finally{entry.durationMs=Date.now()-started;}
}
async function snapshot(){const value=await request('/api/store');expect(Number.isInteger(value.revision)&&value.state&&typeof value.state==='object','store_snapshot_invalid');return {revision:value.revision,digest:digest(value.state)};}
async function unchanged(){const after=await snapshot();expect(after.revision===before.revision&&after.digest===before.digest,'shared_business_state_changed');return true;}
const assistantHeaders=media=>({'X-System-Assistant-User-Id':userId,'X-System-Assistant-Request-Id':randomUUID(),...(media?{'X-System-Assistant-Media':media}:{})});
function verifyQuery(data){expect(data.provider==='tencent-tokenhub','unexpected_text_provider');expect(data.query&&Object.hasOwn(data.query,'result')&&!data.proposal,'read_only_query_not_returned');return {provider:data.provider,queryReturned:true,proposalReturned:false};}
function verifyImage(data){expect(data.provider==='tencent-tokenhub','unexpected_image_provider');const document=data.purchaseDocument;expect(document?.classification==='purchase'&&document.rows.length===2,'synthetic_document_classification_failed');
 const normal=document.rows.find(row=>row.name.includes('正常人')),chat=document.rows.find(row=>row.name.includes('聊天记录'));
 expect(normal&&chat,'synthetic_document_names_failed');for(const row of [normal,chat])expect(row.packaging==='keg'&&row.milliliters==='20000'&&row.priceBasis==='per-keg','synthetic_document_capacity_or_price_basis_failed');
 expect(normal.count==='2'&&Number(normal.purchasePrice)===680&&chat.count==='1'&&Number(chat.purchasePrice)===980,'synthetic_document_quantities_or_prices_failed');
 expect(!data.proposal,'image_must_not_execute');return {provider:data.provider,classification:document.classification,rows:2,quantitiesAndPricesMatched:true,proposalReturned:false};
}
async function testCase(id,work){const item={id,status:'started',startedAt:new Date().toISOString()},started=Date.now();report.cases.push(item);await persist();
 try{Object.assign(item,await work(item));item.sharedStoreUnchanged=await unchanged();item.status='passed';}
 catch(error){item.status='failed';item.failure={code:typeof error?.code==='string'&&/^[A-Za-z0-9_]{1,100}$/.test(error.code)?error.code:error instanceof ApiFailure?'api_request_failed':['TimeoutError','AbortError'].includes(error?.name)?'request_timeout_or_aborted':'validation_or_transport_failed',...(error instanceof ApiFailure?{httpStatus:error.status,reasonCode:error.reasonCode,providerCode:error.providerCode,upstreamHttpStatus:error.upstreamHttpStatus}:{})};try{item.sharedStoreUnchanged=await unchanged();}catch{item.sharedStoreUnchanged=false;}}
 item.durationMs=Date.now()-started;await persist();console.log(JSON.stringify({case:id,status:item.status,durationMs:item.durationMs,...(item.failure?{failure:item.failure}:{})}));
}
try{
 const identity=await request('/api/v084-development');expect(identity.synthetic===true&&identity.environment==='isolated-preparation-refinement'&&identity.buildId===expectedBuild&&identity.settings?.port===3158&&identity.settings?.mongoPort===27085&&identity.cookieName==='taproom_preparation_refinement_session','runtime_identity_mismatch');
 report.identity={version:identity.version,buildId:identity.buildId,synthetic:true,services:identity.services,providerVerified:false};
 const launch=JSON.parse(await readFile(path.join(root,'.runtime/preparation-refinement/app.json'),'utf8'));expect(launch.root===root&&launch.buildId===expectedBuild&&launch.cookieName===identity.cookieName,'launch_record_mismatch');
 if(typeof launch.services?.researchModel==='string'&&/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(launch.services.researchModel))report.launchConfiguration={researchModel:launch.services.researchModel,researchModelOverrideInMemory:launch.services.researchModelOverrideInMemory===true};
 if(run){
  const access=await readFile(path.join(root,'.runtime/preparation-refinement/ACCESS.md'),'utf8'),username=access.match(/账号：([^\n]+)/)?.[1].trim(),password=access.match(/密码：([^\n]+)/)?.[1].trim();expect(username&&password,'synthetic_login_source_invalid');
  await request('/api/auth',{method:'POST',body:{action:'login',username,password}});expect(cookie.startsWith(identity.cookieName+'='),'new_session_cookie_missing');
  const context=await request('/api/system-assistant');userId=context.me?.id;expect(typeof userId==='string'&&context.capabilities?.text===true,'assistant_text_unavailable');report.capabilities={text:context.capabilities.text,audio:context.capabilities.audio,image:context.capabilities.image};before=await snapshot();report.boundaries.initialRevision=before.revision;
  if(selected.includes('text'))await testCase('text',async()=>verifyQuery(await request('/api/system-assistant',{method:'POST',headers:assistantHeaders(),body:{mode:'recognize',text:'只查询目前待到货的订购单，不修改任何记录。'},timeout:70000})));
  if(selected.includes('voice'))await testCase('voice',async()=>{
   expect(context.capabilities.audio===true,'asr_unavailable');const {bytes,provenance}=await createLifecycleSpeech('只查询待到货的订购单，不修改任何记录。',path.join(root,'outputs/button-model-live/fixtures/synthetic-query.wav'));
   const transcript=await request('/api/system-assistant',{method:'POST',headers:assistantHeaders('audio'),body:{mode:'transcribe',audio:{data:bytes.toString('base64'),mimeType:'audio/wav',durationMs:provenance.durationMs}},timeout:30000});
   expect(transcript.provider==='tencent-asr-sentence-v2019-06-14'&&typeof transcript.text==='string'&&/查询|订购|到货/.test(transcript.text),'asr_transcript_not_verified');
   const understood=await request('/api/system-assistant',{method:'POST',headers:assistantHeaders(),body:{mode:'recognize',text:transcript.text},timeout:70000});return {...verifyQuery(understood),asrProvider:transcript.provider,transcriptCharacters:transcript.text.length,syntheticAudio:true,humanMicrophone:false,audioDurationMs:provenance.durationMs};
  });
  if(selected.includes('image'))await testCase('image',async()=>{expect(context.capabilities.image===true,'image_unavailable');const bytes=await readFile(path.join(root,'tests/fixtures/v084-synthetic-order.png'));return verifyImage(await request('/api/system-assistant',{method:'POST',headers:assistantHeaders('image'),body:{mode:'image',image:{data:bytes.toString('base64'),mimeType:'image/png'}},timeout:70000}));});
  if(selected.includes('feishu-image'))await testCase('feishu-image',async()=>{
   expect(context.capabilities.image===true,'image_unavailable');const workspace=await request('/api/procurement/imports/feishu'),source=workspace.sources?.find(value=>value.instanceId==='synthetic-v084-pending-003'&&value.status==='APPROVED'&&value.number==='合成待核对单-084-003'),file=source?.files?.find(value=>value.status==='saved'&&value.name==='合成待核对订单-084-003.png'&&value.mimeType==='image/png');expect(source&&file,'synthetic_archived_fixture_missing');
   const data=await request('/api/procurement/imports/feishu/recognize',{method:'POST',headers:assistantHeaders(),body:{sourceId:source.id,versionId:source.versionId,fileId:file.id},timeout:70000});return {...verifyImage(data),localSyntheticArchive:true,externalFeishuRead:false};
  });
  if(selected.includes('search'))await testCase('search',async item=>{
   const configuration=await request('/api/catalog/search');expect(configuration.configured===true&&configuration.modelConfigured===true,'search_or_research_unavailable');const stages=[];
   const response=await request('/api/catalog/search',{method:'POST',headers:{Accept:'application/x-ndjson','Idempotency-Key':randomUUID()},body:{name:'Punk IPA',preview:true,refresh:true,hints:{brewery:'BrewDog',english:'Punk IPA'}},timeout:480000,stream:true});
   const requestEntry=report.requests.at(-1),reply=await readSearchResponse(response,progress=>{if(typeof progress.stage==='string'&&/^[a-z_-]{1,40}$/i.test(progress.stage)){stages.push(progress.stage);item.progressStages=[...new Set(stages)];if(Array.isArray(progress.sources))item.progressSourceCount=Math.max(item.progressSourceCount||0,progress.sources.length);console.log(JSON.stringify({case:'search',progress:progress.stage}));}});requestEntry.resultStatus=reply.status;requestEntry.durationMs=Date.now()-Date.parse(requestEntry.startedAt);if(reply.status<200||reply.status>=300)throw new ApiFailure(reply.status,reply.data);
   const outcome=reply.data.outcome;expect(outcome?.mode==='searchpro'&&outcome.searchPro?.requestId&&outcome.searchPro.pages?.length>0,'real_search_sources_not_returned');expect(stages.includes('verify')&&stages.includes('images')&&outcome.review&&Array.isArray(outcome.evidence),'research_model_path_not_completed');expect(!reply.data.reused,'fresh_real_search_required');
   return {provider:'tencent-searchpro',searchRequestIdPresent:true,sourceCount:outcome.sources?.length||0,searchRuns:outcome.searchPro.runs?.length||0,researchCompleted:true,evidenceCount:outcome.evidence.length,imageCandidates:outcome.mediaCandidates?.length||0,manualReviewRequired:true,previewOnly:true,stages:[...new Set(stages)]};
  });
  report.boundaries.finalSharedStoreUnchanged=await unchanged();report.status=report.cases.every(item=>item.status==='passed')?'passed':'failed';
 }else report.status='identity_checked_providers_not_called';
}catch(error){report.status='failed';report.failure={code:typeof error?.code==='string'&&/^[A-Za-z0-9_]{1,100}$/.test(error.code)?error.code:'preflight_or_final_validation_failed',...(error instanceof ApiFailure?{httpStatus:error.status,reasonCode:error.reasonCode,providerCode:error.providerCode}:{})};}
finally{
 if(cookie){try{await request('/api/auth',{method:'POST',body:{action:'logout'}});report.boundaries.newSessionLoggedOut=true;}catch{report.boundaries.newSessionLoggedOut=false;report.status='failed';}}
 report.completedAt=new Date().toISOString();report.summary={passed:report.cases.filter(item=>item.status==='passed').length,failed:report.cases.filter(item=>item.status==='failed').length,selectedCases:selected.length};await persist();console.log(JSON.stringify({status:report.status,buildId:expectedBuild,summary:report.summary,report:reportFile}));
 if(report.status==='failed')process.exitCode=1;
}
