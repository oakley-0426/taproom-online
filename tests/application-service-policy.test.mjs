import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {applicationServiceLabels,requiredApplicationServices,loadedApplicationServices,requireApplicationServiceSelection,requireApplicationServices,verifyReusableApplication} from '../scripts/application-service-policy.mjs';
import {parseV084Arguments,applicationServiceArguments,loadV084ApplicationServices,loadRequiredV084ApplicationServices} from '../scripts/v084-development.mjs';
import {savedOperationsArguments} from '../scripts/v09-start-options.mjs';

const configuration={env:{SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash',POSTER_COPY_ENABLED:'true'},status:{enabled:true,asrEnabled:true,searchEnabled:true,researchConfigured:true}};
const complete=loadedApplicationServices(configuration);
assert(requiredApplicationServices.every(name=>complete[name]===true));requireApplicationServices(configuration);
for(const name of requiredApplicationServices){
 const changed={env:{...configuration.env},status:{...configuration.status}};
 if(name==='model')changed.status.enabled=false;
 if(name==='image')changed.env.SYSTEM_ASSISTANT_MODEL='hy3';
 if(name==='posterCopy')changed.env.POSTER_COPY_ENABLED='false';
 if(name==='asr')changed.status.asrEnabled=false;
 if(name==='search')changed.status.searchEnabled=false;
 if(name==='research')changed.status.researchConfigured=false;
 assert.throws(()=>requireApplicationServices(changed),error=>error.message.includes(applicationServiceLabels[name]));
}
requireApplicationServices({env:{},status:{}},'synthetic');
assert.throws(()=>requireApplicationServices(configuration,'synthetic'),/不得加载/);
assert.throws(()=>requireApplicationServices(configuration,'unexpected'),/未知/);
const args=['start','--approved-model-config','/synthetic/model','--approved-asr-config','/synthetic/asr','--approved-search-config','/synthetic/search','--model','deepseek/deepseek-flash','--research-model','deepseek/deepseek-flash','--enable-model'];
for(const marker of [undefined,'refinement','operations']){
 const options=parseV084Arguments(args,marker);
 requireApplicationServiceSelection(options);
 const record={schema:'taproom-v09-start-options-v1',arguments:applicationServiceArguments(options)};
 assert.deepEqual(applicationServiceArguments(parseV084Arguments(savedOperationsArguments(record),marker)),record.arguments,'Saved selections retain every approved capability and explicit model');
 assert(parseV084Arguments(['start','--synthetic-services'],marker).syntheticServices);
 for(const invalid of [['status','--synthetic-services'],['start','--synthetic-services','--synthetic-services'],['start','--synthetic-services',...args.slice(1)]])assert.throws(()=>parseV084Arguments(invalid,marker));
}
assert.throws(()=>requireApplicationServiceSelection({action:'status'}),/明确.*start/);
assert.throws(()=>requireApplicationServiceSelection({action:'start'},'unexpected'),/未知/);
assert.throws(()=>requireApplicationServiceSelection({action:'start',syntheticServices:true,approvedSearchConfig:'/synthetic/search'},'synthetic'),/不得加载/);
// Missing scopes and unfixed models fail in the actual startup loader, before
// any approved source can be opened. The low-level scoped loader remains usable.
const fullOptions=parseV084Arguments(args);
for(const property of ['approvedModelConfig','approvedAsrConfig','approvedSearchConfig','modelOverride','researchModelOverride']){
 let reads=0;const partial={...fullOptions,[property]:undefined};
 if(property==='approvedModelConfig'){partial.enableModel=false;partial.modelOverride=undefined;}
 assert.throws(()=>loadRequiredV084ApplicationServices(partial,undefined,()=>{reads++;throw Error('Must not read');},()=>{reads++;throw Error('Must not read');}),/缺少明确选择/);assert.equal(reads,0);
}
for(const property of ['SYSTEM_ASSISTANT_MODEL','TENCENT_RESEARCH_MODEL'])assert.throws(()=>requireApplicationServices({...configuration,env:{...configuration.env,[property]:undefined}}),/型号/,'A key cannot permit a hidden hy3/default fallback');
let syntheticReads=0;assert.deepEqual(loadRequiredV084ApplicationServices({action:'start',syntheticServices:true},undefined,()=>{syntheticReads++;throw Error('Must not read');}).env,{});assert.equal(syntheticReads,0);
let reads=0;
for(const action of ['prepare','status','stop','stop-db'])loadV084ApplicationServices({action},undefined,()=>{reads++;throw Error('Source must not be read');});
loadV084ApplicationServices({action:'start',syntheticServices:true},undefined,()=>{reads++;throw Error('Source must not be read');});assert.equal(reads,0);
const record={buildId:'current-build',serviceMode:'full',serviceSelectionFingerprint:'selected'},identity={buildId:'current-build',serviceMode:'full',services:complete};
verifyReusableApplication(record,identity,{buildId:'current-build',selectionFingerprint:'selected'});
assert.throws(()=>verifyReusableApplication(record,identity,{buildId:'new-build',selectionFingerprint:'selected'}),/旧构建/);
assert.throws(()=>verifyReusableApplication(record,identity,{buildId:'current-build',selectionFingerprint:'new-selection'}),/选择已变化/);
assert.throws(()=>verifyReusableApplication({...record,serviceMode:undefined},identity,{buildId:'current-build',selectionFingerprint:'selected'}),/模式/);
assert.throws(()=>verifyReusableApplication(record,identity,{buildId:'current-build'}),/选择已变化或缺少记录/);
assert.throws(()=>verifyReusableApplication({...record,buildId:undefined},{...identity,buildId:undefined}),/未记录构建/);
assert.throws(()=>verifyReusableApplication(record,identity,{buildId:'current-build',mode:'unexpected'}),/未知/);
for(const name of requiredApplicationServices)assert.throws(()=>verifyReusableApplication(record,{...identity,services:{...complete,[name]:false}},{buildId:'current-build',selectionFingerprint:'selected'}),error=>error.message.includes(applicationServiceLabels[name]));
verifyReusableApplication({buildId:'current-build',serviceMode:'synthetic'},{buildId:'current-build',serviceMode:'synthetic',services:{}},{buildId:'current-build',mode:'synthetic'});
assert.throws(()=>verifyReusableApplication({...record,serviceMode:'synthetic'},{...identity,serviceMode:'synthetic'},{buildId:'current-build',mode:'synthetic'}),/真实服务/);
for(const integration of ['feishu','feedback'])assert.throws(()=>verifyReusableApplication({buildId:'current-build',serviceMode:'synthetic'},{buildId:'current-build',serviceMode:'synthetic',services:{[integration]:true}},{buildId:'current-build',mode:'synthetic'}),/真实服务/,'Synthetic reuse rejects separately enabled integrations too');

// Text-only Pro must not turn a full start into a partial system. Keep image
// selection independent, persisted, and covered by the real reuse fingerprint.
const proArgs=args.map(value=>value==='deepseek/deepseek-flash'?'deepseek-v4-pro':value);
const proOnly=parseV084Arguments(proArgs);let proReads=0;
assert.throws(()=>loadRequiredV084ApplicationServices(proOnly,undefined,()=>{proReads++;throw Error('Must not read');}),/image-model/);assert.equal(proReads,0);
assert.throws(()=>requireApplicationServices({...configuration,env:{...configuration.env,SYSTEM_ASSISTANT_MODEL:'deepseek-v4-pro'}}),/图片理解/);
for(const imageModel of ['deepseek/deepseek-flash','deepseek/deepseek-v4-flash-vision-exp','kimi-k3.1-pro']){
 const splitArgs=[...proArgs,'--image-model',imageModel],split=parseV084Arguments(splitArgs);
 requireApplicationServiceSelection(split);
 const restored=parseV084Arguments(savedOperationsArguments({schema:'taproom-v09-start-options-v1',arguments:applicationServiceArguments(split)}));
 assert.equal(restored.modelOverride,'deepseek-v4-pro');assert.equal(restored.researchModelOverride,'deepseek-v4-pro');assert.equal(restored.imageModelOverride,imageModel);
 const services=loadRequiredV084ApplicationServices(restored,undefined,selected=>({env:{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_TOKENHUB_REGION:'ap-guangzhou',SYSTEM_ASSISTANT_MODEL:selected.modelOverride,SYSTEM_ASSISTANT_IMAGE_MODEL:selected.imageModelOverride,SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'SYNTHETIC_MODEL_ONLY',TAP_CONTROL_TENCENT_ENABLED:'true',TAP_CONTROL_ASR_SECRET_ID:'SYNTHETIC_ASR_ID',TAP_CONTROL_ASR_SECRET_KEY:'SYNTHETIC_ASR_KEY'}}),()=>({env:{TENCENT_SEARCHPRO_API_KEY:'SYNTHETIC_SEARCH',TENCENT_TOKENHUB_API_KEY:'SYNTHETIC_RESEARCH',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash'}}));
 assert(requiredApplicationServices.every(name=>loadedApplicationServices(services)[name]===true));assert.equal(services.env.SYSTEM_ASSISTANT_MODEL,'deepseek-v4-pro');assert.equal(services.env.TENCENT_RESEARCH_MODEL,'deepseek-v4-pro');assert.equal(services.env.SYSTEM_ASSISTANT_IMAGE_MODEL,imageModel);assert.equal(services.status.imageModel,imageModel);assert.equal(services.status.providerVerified,false);
 const fingerprint=selected=>createHash('sha256').update(JSON.stringify(applicationServiceArguments(selected))).digest('hex');
 const selectedFingerprint=fingerprint(split),splitRecord={...record,serviceSelectionFingerprint:selectedFingerprint};
 verifyReusableApplication(splitRecord,identity,{buildId:'current-build',selectionFingerprint:fingerprint(restored)});
 const changed={...split,imageModelOverride:imageModel==='deepseek/deepseek-flash'?'deepseek/deepseek-v4-flash-vision-exp':'deepseek/deepseek-flash'};
 assert.notEqual(fingerprint(changed),selectedFingerprint);assert.throws(()=>verifyReusableApplication(splitRecord,identity,{buildId:'current-build',selectionFingerprint:fingerprint(changed)}),/选择已变化/);
}
for(const invalid of ['deepseek-v4-pro','hy3','deepseek-v4-flash-0731','unapproved']){
 assert.throws(()=>parseV084Arguments([...proArgs,'--image-model',invalid]));
 assert.throws(()=>savedOperationsArguments({schema:'taproom-v09-start-options-v1',arguments:['--image-model',invalid]}));
 assert.throws(()=>requireApplicationServices({...configuration,env:{...configuration.env,SYSTEM_ASSISTANT_IMAGE_MODEL:invalid}}),/图片理解/,'An explicit invalid image selection never falls back to the text model');
 let sourceReads=0;assert.throws(()=>loadV084ApplicationServices({...proOnly,imageModelOverride:invalid},undefined,()=>{sourceReads++;throw Error('Must not read');}),/图片型号/);assert.equal(sourceReads,0);
}
for(const action of ['prepare','status','stop','stop-db'])assert.throws(()=>parseV084Arguments([action,'--image-model','deepseek/deepseek-flash']));
for(const flag of ['--model','--research-model']){const textArgs=[...args];textArgs[textArgs.indexOf(flag)+1]='kimi-k3.1-pro';assert.throws(()=>parseV084Arguments(textArgs),'Kimi remains an image-only selection');}
for(const flag of ['--model','--research-model'])assert.throws(()=>savedOperationsArguments({schema:'taproom-v09-start-options-v1',arguments:[flag,'kimi-k3.1-pro']}),'Saved Kimi text/research selection is rejected');
assert.throws(()=>parseV084Arguments(['start','--synthetic-services','--approved-model-config','/synthetic/model','--image-model','deepseek/deepseek-flash']));
assert.throws(()=>requireApplicationServiceSelection({action:'start',imageModelOverride:'deepseek/deepseek-flash'},'synthetic'),/不得加载/);
console.log('PASS full-service startup/reuse policy: all required capabilities, no silent partial restart, retained sources, build and selection checks, explicit credential-free synthetic mode.');
