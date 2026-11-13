// Explicit approved files -> a new preview child only. Importing this module
// reads no configuration, environment variables, processes or credentials.
import path from 'node:path';
import {requireTrial,loadApprovedModelConfiguration,loadApprovedVoiceConfiguration,loadApprovedAsrConfiguration,overlayAsrConfiguration,unreadModelStatus,modelConfigurationKeys,asrConfigurationKeys,supportedModelNames,supportedImageModelNames} from './local-trial-config.mjs';

const optionNames=['action','approvedModelConfig','approvedVoiceConfig','approvedAsrConfig','enableModel','modelOverride','imageModelOverride'];
const serviceKeys=[...new Set([...modelConfigurationKeys,...asrConfigurationKeys])];
const absolute=value=>typeof value==='string'&&path.isAbsolute(value)&&path.resolve(value)===value&&!/[\u0000-\u001f\u007f]/.test(value);

function validateOptions(options){
 requireTrial(options&&typeof options==='object'&&!Array.isArray(options)&&Object.keys(options).every(key=>optionNames.includes(key)),'PREVIEW_OPTIONS_INVALID');
 requireTrial(['start','status','stop'].includes(options.action??'status'),'PREVIEW_ACTION_INVALID');
 for(const key of ['approvedModelConfig','approvedVoiceConfig','approvedAsrConfig'])requireTrial(options[key]===undefined||absolute(options[key]),'PREVIEW_ABSOLUTE_PATH_REQUIRED');
 requireTrial(options.enableModel===undefined||typeof options.enableModel==='boolean','PREVIEW_ENABLE_INVALID');
 requireTrial(options.modelOverride===undefined||supportedModelNames.includes(options.modelOverride),'PREVIEW_MODEL_DENIED');
 requireTrial(options.imageModelOverride===undefined||supportedImageModelNames.includes(options.imageModelOverride),'PREVIEW_IMAGE_MODEL_DENIED');
 requireTrial(!(options.approvedModelConfig&&options.approvedVoiceConfig),'APPROVED_CONFIG_SOURCES_CONFLICT');
 const hasModel=!!(options.approvedModelConfig||options.approvedVoiceConfig),hasConfiguration=hasModel||!!options.approvedAsrConfig||options.enableModel||options.modelOverride!==undefined||options.imageModelOverride!==undefined;
 requireTrial(!hasConfiguration||options.action==='start','PREVIEW_START_OPTIONS_ONLY');
 requireTrial(!options.enableModel||hasModel,'ENABLE_MODEL_REQUIRES_APPROVED_CONFIG');
 requireTrial(options.modelOverride===undefined||hasModel,'MODEL_OVERRIDE_REQUIRES_APPROVED_CONFIG');
 requireTrial(options.imageModelOverride===undefined||hasModel,'IMAGE_MODEL_OVERRIDE_REQUIRES_APPROVED_CONFIG');
 return options;
}

export function parseUsabilityPreviewArguments(argv){
 requireTrial(Array.isArray(argv)&&argv.every(value=>typeof value==='string'),'PREVIEW_ARGUMENTS_INVALID');
 const result={action:argv[0]??'status',approvedModelConfig:undefined,approvedVoiceConfig:undefined,approvedAsrConfig:undefined,enableModel:false,modelOverride:undefined};
 const seen=new Set(),flags={'--approved-model-config':'approvedModelConfig','--approved-voice-config':'approvedVoiceConfig','--approved-asr-config':'approvedAsrConfig','--model':'modelOverride','--image-model':'imageModelOverride'};
 for(let index=1;index<argv.length;){
  const flag=argv[index++];
  requireTrial(!seen.has(flag),'PREVIEW_OPTION_DUPLICATE');seen.add(flag);
  if(flag==='--enable-model'){result.enableModel=true;continue;}
  const key=flags[flag];requireTrial(key,'PREVIEW_OPTION_UNKNOWN');
  requireTrial(index<argv.length&&!argv[index].startsWith('--'),'PREVIEW_OPTION_VALUE_REQUIRED');
  result[key]=argv[index++];
 }
 return validateOptions(result);
}

/** Call only after the launcher confirms that it is starting a new owned instance.
 * No source rewrite/copy, process.env mutation, network access or secret logging.
 */
export function loadUsabilityPreviewServices(options){
 validateOptions(options);
 let configuration=options.approvedVoiceConfig?loadApprovedVoiceConfiguration(options.approvedVoiceConfig):options.approvedModelConfig?loadApprovedModelConfiguration(options.approvedModelConfig):{env:{},status:unreadModelStatus()};
 if(options.approvedAsrConfig)configuration=overlayAsrConfiguration(configuration,loadApprovedAsrConfiguration(options.approvedAsrConfig));
 if(configuration.status.configurationRead===false)return {env:{},status:unreadModelStatus()};
 const env=Object.fromEntries(serviceKeys.filter(key=>Object.hasOwn(configuration.env,key)).map(key=>[key,configuration.env[key]]));
 const sourceModel=env.SYSTEM_ASSISTANT_MODEL,modelEnabledInSource=env.SYSTEM_ASSISTANT_ENABLED==='true';
 if(options.enableModel)env.SYSTEM_ASSISTANT_ENABLED='true';
 if(options.modelOverride!==undefined)env.SYSTEM_ASSISTANT_MODEL=options.modelOverride;
 if(options.imageModelOverride!==undefined)env.SYSTEM_ASSISTANT_IMAGE_MODEL=options.imageModelOverride;
 const configured=configuration.status.configured===true,enabled=configured&&env.SYSTEM_ASSISTANT_ENABLED==='true',asrConfigured=configuration.status.asrConfigured===true;
 const imageModel=supportedImageModelNames.includes(env.SYSTEM_ASSISTANT_IMAGE_MODEL??env.SYSTEM_ASSISTANT_MODEL);
 const status={configurationRead:true,configurationScope:options.approvedVoiceConfig||options.approvedAsrConfig&&configured?'voice':configured?'model':'asr',configured,enabled,text:enabled,image:enabled&&imageModel,asrConfigured,asrEnabled:asrConfigured&&env.TAP_CONTROL_TENCENT_ENABLED==='true',providerVerified:false,searchConfigured:false,searchEnabled:false,researchConfigured:false,keys:Object.fromEntries(serviceKeys.map(key=>[key,Object.hasOwn(env,key)?'present':'default']))};
 if(configured){status.provider='tencent-tokenhub';status.model=env.SYSTEM_ASSISTANT_MODEL;status.region=env.SYSTEM_ASSISTANT_TOKENHUB_REGION;status.modelEnabledInSource=modelEnabledInSource;status.modelOverrideInMemory=options.modelOverride!==undefined;if(options.modelOverride!==undefined)status.sourceModel=sourceModel;}
 if(configured&&env.SYSTEM_ASSISTANT_IMAGE_MODEL!==undefined){status.imageModel=env.SYSTEM_ASSISTANT_IMAGE_MODEL;status.imageModelOverrideInMemory=options.imageModelOverride!==undefined;}
 return {env,status};
}
