import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,chmodSync,rmSync,symlinkSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {parseUsabilityPreviewArguments,loadUsabilityPreviewServices} from '../scripts/usability-preview-config.mjs';
import {supportedModelNames,supportedImageModelNames,modelConfigurationKeys,asrConfigurationKeys,unreadModelStatus,parseModelConfiguration,parseVoiceConfiguration,parseSearchConfiguration} from '../scripts/local-trial-config.mjs';

const model=(enabled=false)=>['SYSTEM_ASSISTANT_ENABLED='+enabled,'SYSTEM_ASSISTANT_MODEL_SOURCE=dedicated','SYSTEM_ASSISTANT_TOKENHUB_REGION=ap-guangzhou','SYSTEM_ASSISTANT_MODEL=deepseek/deepseek-v4-flash-vision-exp','SYSTEM_ASSISTANT_TOKENHUB_API_KEY=SYNTHETIC_MODEL_KEY','TAP_CONTROL_TENCENT_ENABLED=false',''].join('\n');
const voice=model().replace('TAP_CONTROL_TENCENT_ENABLED=false','TAP_CONTROL_TENCENT_ENABLED=true')+['TAP_CONTROL_ASR_SECRET_ID=SYNTHETIC_OLD_ID','TAP_CONTROL_ASR_SECRET_KEY=SYNTHETIC_OLD_KEY','TAP_CONTROL_ASR_SESSION_TOKEN=SYNTHETIC_OLD_STS','BEER_SEARCH_PROVIDER=searchpro','TENCENT_SEARCHPRO_API_KEY=SYNTHETIC_SEARCH_KEY','TENCENTCLOUD_WSA_APIKEY=SYNTHETIC_WSA_KEY','TENCENT_TOKENHUB_API_KEY=SYNTHETIC_RESEARCH_KEY','TENCENT_RESEARCH_MODEL=hy3',''].join('\n');
const asr=(enabled=true)=>['TAP_CONTROL_TENCENT_ENABLED='+enabled,'TAP_CONTROL_ASR_SECRET_ID=SYNTHETIC_NEW_ID','TAP_CONTROL_ASR_SECRET_KEY=SYNTHETIC_NEW_KEY',''].join('\n');
function fixture(run){const directory=realpathSync(mkdtempSync(path.join(os.tmpdir(),'taproom-preview-config-')));chmodSync(directory,0o700);const files={};for(const [name,text]of Object.entries({model:model(),enabled:model(true),voice,asr:asr(),disabledAsr:'TAP_CONTROL_TENCENT_ENABLED=false\n'})){files[name]=path.join(directory,name+'.config');writeFileSync(files[name],text,{mode:0o600});}try{return run(files,directory);}finally{rmSync(directory,{recursive:true,force:true});}}
const start=(...flags)=>parseUsabilityPreviewArguments(['start',...flags]);
const allowed=new Set([...modelConfigurationKeys,...asrConfigurationKeys]);
const filtered=result=>assert(Object.keys(result.env).every(key=>allowed.has(key)));

test('default/status/stop expose no implicit approved source and cannot accept private start options',()=>{
 assert.deepEqual(parseUsabilityPreviewArguments([]),{action:'status',approvedModelConfig:undefined,approvedVoiceConfig:undefined,approvedAsrConfig:undefined,enableModel:false,modelOverride:undefined});
 for(const action of ['status','stop']){assert.equal(parseUsabilityPreviewArguments([action]).action,action);for(const flags of [['--approved-model-config','/known/model.config'],['--approved-voice-config','/known/voice.config'],['--approved-asr-config','/known/asr.config'],['--enable-model'],['--model','hy3']])assert.throws(()=>parseUsabilityPreviewArguments([action,...flags]));}
 assert.deepEqual(loadUsabilityPreviewServices(start()),{env:{},status:unreadModelStatus()});
});

test('only explicit start sources permit enable/model override, independent of flag order',()=>{
 for(const source of ['--approved-model-config','--approved-voice-config'])for(const selected of supportedModelNames){const parsed=start('--enable-model','--model',selected,source,'/known/private.config','--approved-asr-config','/known/asr.config');assert.equal(parsed.enableModel,true);assert.equal(parsed.modelOverride,selected);assert.equal(parsed.approvedAsrConfig,'/known/asr.config');}
 for(const flags of [['--enable-model'],['--model','hy3'],['--approved-asr-config','/known/asr.config','--enable-model'],['--approved-asr-config','/known/asr.config','--model','hy3']])assert.throws(()=>start(...flags),/REQUIRES_APPROVED_CONFIG/);
});

test('unknown/duplicate/conflicting flags, unsafe paths and model aliases are rejected before reading files',()=>{
 for(const args of [['plan'],['start','--unknown','/known/file'],['start','--approved-model-config'],['start','--approved-model-config','relative'],['start','--approved-model-config','/known/../model'],['start','--approved-model-config','/known/file\n'],['start','--enable-model','--enable-model'],['start','--approved-model-config','/a','--approved-model-config','/b'],['start','--approved-voice-config','/a','--approved-voice-config','/b'],['start','--approved-asr-config','/a','--approved-asr-config','/b'],['start','--approved-model-config','/a','--model','hy3','--model','hy3'],['start','--approved-model-config','/a','--approved-voice-config','/b'],['start','--approved-model-config','/a','--model','deepseek-v4-flash']])assert.throws(()=>parseUsabilityPreviewArguments(args));
 assert.throws(()=>loadUsabilityPreviewServices({action:'start',enableModel:true}),/REQUIRES_APPROVED_CONFIG/);
 assert.throws(()=>loadUsabilityPreviewServices({action:'start',modelOverride:'hy3'}),/REQUIRES_APPROVED_CONFIG/);
 assert.throws(()=>loadUsabilityPreviewServices({action:'start',MONGODB_DB:'not-allowed'}),/OPTIONS_INVALID/);
});

test('model source respects its switch and explicit enable/model overrides modify only returned memory',()=>fixture(files=>{
 const before=readFileSync(files.model),options=Object.freeze(start('--approved-model-config',files.model));
 const disabled=loadUsabilityPreviewServices(options);assert.equal(disabled.env.SYSTEM_ASSISTANT_ENABLED,'false');assert.equal(disabled.status.configured,true);assert.equal(disabled.status.enabled,false);assert.equal(disabled.status.text,false);assert.equal(disabled.status.image,false);assert.equal(disabled.status.asrEnabled,false);filtered(disabled);
 const enabled=loadUsabilityPreviewServices(start('--approved-model-config',files.model,'--enable-model'));assert.equal(enabled.env.SYSTEM_ASSISTANT_ENABLED,'true');assert.equal(enabled.status.image,true);assert.equal(enabled.status.modelEnabledInSource,false);
 for(const selected of supportedModelNames){const result=loadUsabilityPreviewServices(start('--approved-model-config',files.model,'--enable-model','--model',selected));assert.equal(result.env.SYSTEM_ASSISTANT_MODEL,selected);assert.equal(result.status.model,selected);assert.equal(result.status.image,['deepseek/deepseek-v4-flash-vision-exp','deepseek/deepseek-flash'].includes(selected));assert.equal(result.status.sourceModel,'deepseek/deepseek-v4-flash-vision-exp');assert.equal(result.status.modelOverrideInMemory,true);assert.equal(result.status.providerVerified,false);assert.equal(result.status.asrEnabled,false);filtered(result);}
 const overrideOnly=loadUsabilityPreviewServices(start('--approved-model-config',files.model,'--model','hy3'));assert.equal(overrideOnly.status.enabled,false);
 assert.deepEqual(readFileSync(files.model),before);
 const sourceEnabled=loadUsabilityPreviewServices(start('--approved-model-config',files.enabled));assert.equal(sourceEnabled.status.enabled,true);assert.equal(sourceEnabled.status.modelEnabledInSource,true);
}));

test('voice source keeps only model/ASR settings and never forwards search/research services',()=>fixture(files=>{
 const before=readFileSync(files.voice),result=loadUsabilityPreviewServices(start('--approved-voice-config',files.voice,'--enable-model','--model','deepseek/deepseek-flash'));filtered(result);assert.equal(result.status.configurationScope,'voice');assert.equal(result.status.text,true);assert.equal(result.status.image,true);assert.equal(result.status.asrEnabled,true);assert.equal(result.status.asrConfigured,true);assert.equal(result.env.TAP_CONTROL_ASR_SESSION_TOKEN,'SYNTHETIC_OLD_STS');
 for(const name of ['BEER_SEARCH_PROVIDER','TENCENT_SEARCHPRO_API_KEY','TENCENTCLOUD_WSA_APIKEY','TENCENT_TOKENHUB_API_KEY','TENCENT_RESEARCH_MODEL']){assert.equal(Object.hasOwn(result.env,name),false);assert.equal(Object.hasOwn(result.status.keys,name),false);}
 for(const key of ['searchConfigured','searchEnabled','researchConfigured'])assert.equal(result.status[key],false);
 assert.deepEqual(readFileSync(files.voice),before);
}));

test('ASR-only cannot enable a model and overlay replaces the whole ASR scope including absent STS',()=>fixture(files=>{
 const only=loadUsabilityPreviewServices(start('--approved-asr-config',files.asr));filtered(only);assert.equal(only.status.configurationScope,'asr');assert.equal(only.status.configured,false);assert.equal(only.status.enabled,false);assert.equal(only.status.text,false);assert.equal(only.status.asrEnabled,true);assert.equal(Object.hasOwn(only.env,'SYSTEM_ASSISTANT_TOKENHUB_API_KEY'),false);
 for(const source of ['--approved-model-config','--approved-voice-config']){const base=source.includes('voice')?files.voice:files.model,overlaid=loadUsabilityPreviewServices(start(source,base,'--approved-asr-config',files.asr,'--enable-model'));assert.equal(overlaid.status.text,true);assert.equal(overlaid.status.asrEnabled,true);assert.equal(overlaid.env.TAP_CONTROL_ASR_SECRET_ID,'SYNTHETIC_NEW_ID');assert.equal(Object.hasOwn(overlaid.env,'TAP_CONTROL_ASR_SESSION_TOKEN'),false);filtered(overlaid);
 const disabled=loadUsabilityPreviewServices(start(source,base,'--approved-asr-config',files.disabledAsr,'--enable-model'));assert.equal(disabled.status.text,true);assert.equal(disabled.status.asrEnabled,false);assert.equal(disabled.env.TAP_CONTROL_TENCENT_ENABLED,'false');for(const key of asrConfigurationKeys.filter(key=>key!=='TAP_CONTROL_TENCENT_ENABLED'))assert.equal(Object.hasOwn(disabled.env,key),false);}
}));

test('explicit model enable never changes a false ASR source switch',()=>fixture((files,directory)=>{
 const standby=path.join(directory,'standby.config');writeFileSync(standby,voice.replace('TAP_CONTROL_TENCENT_ENABLED=true','TAP_CONTROL_TENCENT_ENABLED=false'),{mode:0o600});const result=loadUsabilityPreviewServices(start('--approved-voice-config',standby,'--enable-model'));assert.equal(result.status.text,true);assert.equal(result.status.asrConfigured,true);assert.equal(result.status.asrEnabled,false);assert.equal(result.env.TAP_CONTROL_TENCENT_ENABLED,'false');
}));

test('approved files cannot inject database, process options or unrelated notifications',()=>fixture((files,directory)=>{
 for(const line of ['MONGODB_URI=mongodb://not-allowed','MONGODB_DB=not-allowed','NODE_OPTIONS=--inspect','FEISHU_APPROVAL_ENABLED=true','FEEDBACK_WECOM_ENABLED=true']){const file=path.join(directory,'invalid.config');writeFileSync(file,voice+line+'\n',{mode:0o600});assert.throws(()=>loadUsabilityPreviewServices(start('--approved-voice-config',file)),error=>error.code==='VOICE_CONFIG_ASSIGNMENT_DENIED'&&!error.message.includes(line));}
 const badModel=path.join(directory,'search-in-model.config');writeFileSync(badModel,model()+'TENCENT_SEARCHPRO_API_KEY=SYNTHETIC\n',{mode:0o600});assert.throws(()=>loadUsabilityPreviewServices(start('--approved-model-config',badModel)),/MODEL_CONFIG_ASSIGNMENT_DENIED/);
 const badAsr=path.join(directory,'model-in-asr.config');writeFileSync(badAsr,asr()+'SYSTEM_ASSISTANT_ENABLED=true\n',{mode:0o600});assert.throws(()=>loadUsabilityPreviewServices(start('--approved-asr-config',badAsr)),/ASR_CONFIG_ASSIGNMENT_DENIED/);
}));

test('safe loaders still reject permissive files and symlinks with no source-value disclosure',()=>fixture((files,directory)=>{
 chmodSync(files.model,0o644);assert.throws(()=>loadUsabilityPreviewServices(start('--approved-model-config',files.model)),error=>error.code==='MODEL_CONFIG_FILE_UNSAFE'&&!error.message.includes('SYNTHETIC_MODEL_KEY'));chmodSync(files.model,0o600);
 const linked=path.join(directory,'linked.config');symlinkSync(files.asr,linked);assert.throws(()=>loadUsabilityPreviewServices(start('--approved-asr-config',linked)),/ASR_CONFIG_PATH_UNSAFE/);
}));

test('public status contains only safe service metadata, never private paths or credential values',()=>fixture(files=>{
 const result=loadUsabilityPreviewServices(start('--approved-voice-config',files.voice,'--approved-asr-config',files.asr,'--enable-model','--model','deepseek/deepseek-flash')),serialized=JSON.stringify(result.status);for(const privateValue of [files.voice,files.asr,'SYNTHETIC_MODEL_KEY','SYNTHETIC_NEW_ID','SYNTHETIC_NEW_KEY','SYNTHETIC_OLD_STS','SYNTHETIC_SEARCH_KEY','SYNTHETIC_RESEARCH_KEY'])assert(!serialized.includes(privateValue));assert.equal(result.status.providerVerified,false);assert(Object.values(result.status.keys).every(value=>value==='present'||value==='default'));
}));

test('synthetic inherited database/service settings are ignored and process environment is unchanged',()=>fixture(files=>{
 const moduleUrl=new URL('../scripts/usability-preview-config.mjs',import.meta.url).href;
 const child=spawnSync(process.execPath,['--input-type=module','--eval',`import assert from 'node:assert/strict';import {loadUsabilityPreviewServices} from ${JSON.stringify(moduleUrl)};const before={...process.env};const empty=loadUsabilityPreviewServices({action:'start'});assert.deepEqual(empty.env,{});const loaded=loadUsabilityPreviewServices({action:'start',approvedModelConfig:process.argv[1]});assert.equal(loaded.env.SYSTEM_ASSISTANT_ENABLED,'false');assert.equal(loaded.env.TAP_CONTROL_TENCENT_ENABLED,'false');for(const key of ['MONGODB_URI','MONGODB_DB','TAP_CONTROL_ASR_SECRET_KEY','TENCENT_SEARCHPRO_API_KEY','TENCENT_TOKENHUB_API_KEY'])assert.equal(Object.hasOwn(loaded.env,key),false);assert.deepEqual({...process.env},before);`,files.model],{encoding:'utf8',env:{MONGODB_URI:'mongodb://synthetic-unapproved',MONGODB_DB:'synthetic-unapproved',SYSTEM_ASSISTANT_ENABLED:'true',TAP_CONTROL_TENCENT_ENABLED:'true',TAP_CONTROL_ASR_SECRET_KEY:'SYNTHETIC_INHERITED_ASR',TENCENT_SEARCHPRO_API_KEY:'SYNTHETIC_INHERITED_SEARCH',TENCENT_TOKENHUB_API_KEY:'SYNTHETIC_INHERITED_RESEARCH'}});assert.equal(child.status,0,child.stderr);
}));

test('Pro text and research selection does not grant image support without an independently supported image model',()=>{
 const pro=model(true).replace('deepseek/deepseek-v4-flash-vision-exp','deepseek-v4-pro');
 const textOnly=parseModelConfiguration(pro);assert.equal(textOnly.env.SYSTEM_ASSISTANT_MODEL,'deepseek-v4-pro');assert.equal(textOnly.status.image,false);assert.equal(Object.hasOwn(textOnly.env,'SYSTEM_ASSISTANT_IMAGE_MODEL'),false);
 assert.equal(parseVoiceConfiguration(voice.replace('TENCENT_RESEARCH_MODEL=hy3','TENCENT_RESEARCH_MODEL=deepseek-v4-pro')).env.TENCENT_RESEARCH_MODEL,'deepseek-v4-pro');
 assert.equal(parseSearchConfiguration('TENCENT_TOKENHUB_API_KEY=SYNTHETIC_RESEARCH\nTENCENT_RESEARCH_MODEL=deepseek-v4-pro\n').env.TENCENT_RESEARCH_MODEL,'deepseek-v4-pro');
 for(const selected of supportedImageModelNames){const split=parseModelConfiguration(pro+'SYSTEM_ASSISTANT_IMAGE_MODEL='+selected+'\n');assert.equal(split.env.SYSTEM_ASSISTANT_IMAGE_MODEL,selected);assert.equal(split.status.image,true);assert.equal(split.env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY,textOnly.env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY);}
 for(const selected of ['deepseek-v4-pro','hy3','deepseek-v4-flash-0731','not-approved',''])assert.throws(()=>parseModelConfiguration(pro+'SYSTEM_ASSISTANT_IMAGE_MODEL='+selected+'\n'),/IMAGE_MODEL_DENIED/);
 assert(!supportedModelNames.includes('kimi-k3.1-pro'),'Kimi is approved only for image understanding');
 assert.throws(()=>parseModelConfiguration(pro.replace('deepseek-v4-pro','kimi-k3.1-pro')),/MODEL_DENIED/);
 assert.throws(()=>start('--approved-model-config','/synthetic/model.config','--model','kimi-k3.1-pro'),/MODEL_DENIED/);
});

test('independent image overrides are scoped, start-only and in memory while Pro remains the text model',()=>fixture(files=>{
 const before=readFileSync(files.model);
 for(const source of ['--approved-model-config','--approved-voice-config'])for(const selected of supportedImageModelNames){
  const result=loadUsabilityPreviewServices(start(source,source.includes('voice')?files.voice:files.model,'--enable-model','--model','deepseek-v4-pro','--image-model',selected));
  assert.equal(result.env.SYSTEM_ASSISTANT_MODEL,'deepseek-v4-pro');assert.equal(result.env.SYSTEM_ASSISTANT_IMAGE_MODEL,selected);assert.equal(result.status.model,'deepseek-v4-pro');assert.equal(result.status.imageModel,selected);assert.equal(result.status.image,true);assert.equal(result.status.imageModelOverrideInMemory,true);assert.equal(result.status.providerVerified,false);filtered(result);
 }
 const noImage=loadUsabilityPreviewServices(start('--approved-model-config',files.model,'--enable-model','--model','deepseek-v4-pro'));assert.equal(noImage.status.image,false);assert.equal(Object.hasOwn(noImage.env,'SYSTEM_ASSISTANT_IMAGE_MODEL'),false);
 for(const flags of [['--image-model','deepseek/deepseek-flash'],['--approved-asr-config',files.asr,'--image-model','deepseek/deepseek-flash']])assert.throws(()=>start(...flags),/REQUIRES_APPROVED_CONFIG/);
 for(const action of ['status','stop'])assert.throws(()=>parseUsabilityPreviewArguments([action,'--approved-model-config',files.model,'--image-model','deepseek/deepseek-flash']),/START_OPTIONS_ONLY/);
 for(const selected of ['deepseek-v4-pro','hy3','arbitrary','deepseek/deepseek-flash-extra'])assert.throws(()=>start('--approved-model-config',files.model,'--image-model',selected),/IMAGE_MODEL_DENIED/);
 assert.throws(()=>start('--approved-model-config',files.model,'--image-model','deepseek/deepseek-flash','--image-model','deepseek/deepseek-flash'),/DUPLICATE/);
 assert.deepEqual(readFileSync(files.model),before,'Explicit selection never rewrites the approved source');
}));
