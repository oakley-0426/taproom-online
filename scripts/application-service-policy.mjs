// Shared, credential-free startup policy. Importing never reads sources or calls providers.
/** @type {readonly ('model'|'image'|'posterCopy'|'asr'|'search'|'research')[]} */
export const requiredApplicationServices=Object.freeze(['model','image','posterCopy','asr','search','research']);
export const applicationServiceLabels=Object.freeze({model:'文字模型',image:'图片理解',posterCopy:'海报文案',asr:'语音转写',search:'联网搜索',research:'资料研究'});
const imageModels=Object.freeze(['deepseek/deepseek-flash','deepseek/deepseek-v4-flash-vision-exp','kimi-k3.1-pro']);
export function missingApplicationServices(services={}){return requiredApplicationServices.filter(name=>services[name]!==true);}
export function loadedApplicationServices(configuration){
 const status=configuration.status||{},env=configuration.env||{};
 return {model:status.enabled===true,image:status.enabled===true&&imageModels.includes(env.SYSTEM_ASSISTANT_IMAGE_MODEL??env.SYSTEM_ASSISTANT_MODEL),posterCopy:env.POSTER_COPY_ENABLED==='true',asr:status.asrEnabled===true,search:status.searchEnabled===true,research:status.researchConfigured===true};
}
/** Validate references and pin both model choices before opening any credential source. */
export function requireApplicationServiceSelection(options,mode='full'){
 if(options?.action!=='start')throw Error('联网服务选择只适用于明确的应用start。');
 if(mode==='synthetic'){
  if(['approvedModelConfig','approvedVoiceConfig','approvedAsrConfig','approvedSearchConfig','approvedSearchEnvironment','modelOverride','imageModelOverride','researchModelOverride'].some(name=>options[name]!==undefined)||options.enableModel)throw Error('隔离合成模式不得加载真实联网来源。');
  return;
 }
 if(mode!=='full')throw Error('未知应用服务模式。');
 const missing=[!(options.approvedModelConfig||options.approvedVoiceConfig)&&'文字／图片模型来源',!options.approvedAsrConfig&&'语音转写来源',!(options.approvedSearchConfig||options.approvedSearchEnvironment)&&'联网搜索／资料研究来源',!options.modelOverride&&'文字／图片模型型号（--model）',!options.researchModelOverride&&'资料研究型号（--research-model）'].filter(Boolean);
 if(missing.length)throw Error('完整系统缺少明确选择：'+missing.join('、')+'。请补齐受控启动参数；未读取密钥、未启动部分能力测试版。');
 if(!imageModels.includes(options.imageModelOverride??options.modelOverride))throw Error('完整系统须明确选择支持图片理解的型号；文字型号不支持图片时需独立指定 --image-model；未读取密钥。');
}
export function requireApplicationServices(configuration,mode='full'){
 if(mode==='synthetic'){
  if(Object.keys(configuration.env||{}).length)throw Error('隔离合成模式不得加载真实联网来源。');
  return;
 }
 if(mode!=='full')throw Error('未知应用服务模式。');
 if(!configuration.env?.SYSTEM_ASSISTANT_MODEL||!configuration.env?.TENCENT_RESEARCH_MODEL)throw Error('完整系统缺少明确模型型号，禁止静默使用默认或旧型号。');
 const missing=missingApplicationServices(loadedApplicationServices(configuration));
 if(missing.length)throw Error('完整系统缺少必需联网能力：'+missing.map(name=>applicationServiceLabels[name]).join('、')+'。请补齐已批准的服务来源；未启动部分能力测试版。');
}
export function verifyReusableApplication(record,identity,{buildId,mode='full',selectionFingerprint}={}){
 if(!['full','synthetic'].includes(mode))throw Error('未知应用服务模式。');
 if(typeof buildId!=='string'||!buildId||record?.buildId!==buildId||identity?.buildId!==buildId)throw Error('当前进程运行旧构建或未记录构建，请先停止本实例，再启动最新构建。');
 if(record.serviceMode!==mode||identity.serviceMode!==mode)throw Error('当前进程的服务模式与本次启动要求不同，请重启本实例。');
 if(mode==='full'){
  const missing=missingApplicationServices(identity.services);
  if(missing.length)throw Error('现有进程缺少必需联网能力：'+missing.map(name=>applicationServiceLabels[name]).join('、')+'；请停止本实例后按完整配置重启。');
  if(typeof selectionFingerprint!=='string'||!selectionFingerprint||record.serviceSelectionFingerprint!==selectionFingerprint)throw Error('服务来源或型号选择已变化或缺少记录，已有进程尚未加载新选择，请重启本实例。');
 }
 if(mode==='synthetic'&&Object.values(identity.services||{}).some(value=>value===true))throw Error('已有进程正在使用真实服务，不能作为隔离合成模式复用。');
}
