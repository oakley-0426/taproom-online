import {systemAssistantModelStatus} from './system-assistant-tencent';
import type {TencentTokenhubRegion} from './tap-control-tencent-tokenhub';

type Environment=Readonly<Record<string,string|undefined>>;
type ModelSource='poster'|'assistant'|'research';
export type PosterModelSelection={key:string;model:string;region:TencentTokenhubRegion;endpoint:string;source:ModelSource};
const models=['hy3','deepseek/deepseek-v4-flash-vision-exp','deepseek-v4-flash-0731','deepseek-v4-flash-202605','deepseek/deepseek-flash','deepseek-v4-pro'] as const;
const configurationKeys=['POSTER_COPY_ENABLED','POSTER_COPY_MODEL','TENCENT_TOKENHUB_API_KEY','TENCENT_RESEARCH_MODEL','SYSTEM_ASSISTANT_ENABLED','SYSTEM_ASSISTANT_MODEL_SOURCE','SYSTEM_ASSISTANT_MODEL','SYSTEM_ASSISTANT_TOKENHUB_REGION','SYSTEM_ASSISTANT_TOKENHUB_API_KEY'] as const;
const validKey=(key:string|undefined):key is string=>!!key&&key.length<=500&&!/[\s\u0000-\u001f\u007f]/.test(key);
const validModel=(model:string)=>models.some(value=>value===model);
const endpoint=(region:TencentTokenhubRegion)=>region==='ap-singapore'?'https://tokenhub-intl.tencentmaas.com/v1/chat/completions':'https://tokenhub.tencentmaas.com/v1/chat/completions';

/** Only fixed messages and configuration names may cross the API boundary. */
export class PosterCopyServiceError extends Error {
 readonly configurationKeys=configurationKeys;
 constructor(readonly reasonCode:'disabled'|'configuration'|'provider',message:string,readonly status=503){super(message);this.name='PosterCopyServiceError';}
}
const unavailable=()=>new PosterCopyServiceError('configuration','文案生成暂未就绪，请在开发者入口检查模型服务；当前海报已保留');

/** Presence and allowlist checks only. Reading status never calls a provider. */
export function selectPosterCopyModel(env:Environment=process.env):PosterModelSelection {
 if(env.POSTER_COPY_ENABLED==='false')throw new PosterCopyServiceError('disabled','文案生成已暂停，当前海报可以继续编辑');
 if(env.POSTER_COPY_ENABLED!==undefined&&env.POSTER_COPY_ENABLED!=='true')throw unavailable();
 const override=env.POSTER_COPY_MODEL?.trim();
 if(override&&!validModel(override))throw unavailable();
 // An explicitly disabled assistant cannot be re-enabled by a stale research
 // key. A separately enabled poster configuration remains independent.
 if(env.SYSTEM_ASSISTANT_ENABLED!==undefined&&env.SYSTEM_ASSISTANT_ENABLED!=='true'&&env.POSTER_COPY_ENABLED!=='true')throw new PosterCopyServiceError('disabled','文案生成尚未启用，当前海报可以继续编辑');
 const legacy=()=>{
  const model=override||env.TENCENT_RESEARCH_MODEL?.trim()||'hy3';
  if(!validKey(env.TENCENT_TOKENHUB_API_KEY)||!validModel(model))throw unavailable();
  return {key:env.TENCENT_TOKENHUB_API_KEY,model,region:'ap-guangzhou' as const,endpoint:endpoint('ap-guangzhou'),source:override?'poster' as const:'research' as const};
 };
 // Keep an existing, explicitly selected poster model ahead of the shared
 // assistant, without copying any credential to another configuration scope.
 // Enabling the feature does not select a credential source. Adding search
 // credentials later must not silently replace the already selected assistant.
 if(override&&validKey(env.TENCENT_TOKENHUB_API_KEY))return legacy();
 if(env.SYSTEM_ASSISTANT_ENABLED==='true'){
  // Reuse the assistant's existing key/model/region validation. Never accept a
  // caller-supplied URL or move a research key outside its Guangzhou endpoint.
  const status=systemAssistantModelStatus(env);
  if(!status.configured||!status.model)throw unavailable();
  const research=env.SYSTEM_ASSISTANT_MODEL_SOURCE==='research';
  const key=(research?env.TENCENT_TOKENHUB_API_KEY:env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY)!;
  const region=(research?'ap-guangzhou':env.SYSTEM_ASSISTANT_TOKENHUB_REGION||'ap-guangzhou') as TencentTokenhubRegion;
  return {key,model:override||status.model,region,endpoint:endpoint(region),source:'assistant'};
 }
 // Backward-compatible server-only research configuration. POSTER_COPY_ENABLED
 // is required when the shared assistant has been explicitly switched off.
 if(validKey(env.TENCENT_TOKENHUB_API_KEY))return legacy();
 throw unavailable();
}

export function posterCopyModelStatus(env:Environment=process.env){
 try{const {model,region,source}=selectPosterCopyModel(env);return {configured:true,enabled:true,provider:'tencent-tokenhub',model,region,source,message:'文案配置已加载；点击生成三套方案后核验本次调用结果'};}
 catch(error){const issue=error instanceof PosterCopyServiceError?error:unavailable();return {configured:false,enabled:false,message:issue.message,reasonCode:issue.reasonCode};}
}

export function posterCopyProviderFailure(error:unknown):PosterCopyServiceError {
 // Do not forward the upstream message, URLs, IPs, submitted facts or secrets.
 const message=error instanceof Error?error.message:'';
 const hint=/频率|429/.test(message)?'文案生成较繁忙，请稍后重试':/超时/.test(message)?'文案生成超时，请稍后重试':'文案生成暂不可用，请在开发者入口检查模型服务';
 return new PosterCopyServiceError('provider',hint+'；当前海报已保留',502);
}
