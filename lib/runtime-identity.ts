import {BUILD_INFO,publicBuildInfo,safeDeploymentEnvironment} from './build-info';
import {systemAssistantMediaStatus,systemAssistantModelStatus,systemAssistantImageModelStatus} from './system-assistant-tencent';
import {posterCopyModelStatus} from './poster-model-config';
import {createTapTencentRuntime} from './tap-control-tencent-runtime';
import {missingApplicationServices} from '../scripts/application-service-policy.mjs';

const safeId=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value)?value:null;
/** Public configuration metadata only. No source paths, keys, database reads or provider calls. */
export function runtimeIdentity(env:Readonly<Record<string,string|undefined>>=process.env){
 const assistant=systemAssistantModelStatus(env),media=systemAssistantMediaStatus(env),poster=posterCopyModelStatus(env),audio=createTapTencentRuntime(env).capabilities.audio;
 const services={model:assistant.configured,image:media.image,posterCopy:poster.enabled,asr:audio,search:!!(env.TENCENT_SEARCHPRO_API_KEY||env.TENCENTCLOUD_WSA_APIKEY),research:!!env.TENCENT_TOKENHUB_API_KEY,feishu:env.FEISHU_APPROVAL_ENABLED==='true',feedback:env.FEEDBACK_WECOM_ENABLED==='true'};
 const serviceMode=env.V084_DEVELOPMENT_SERVICE_MODE==='full'?'full':env.V084_DEVELOPMENT_SERVICE_MODE==='synthetic'?'synthetic':'unmanaged';
 const info=publicBuildInfo({...BUILD_INFO,environment:safeDeploymentEnvironment(env.APP_DEPLOYMENT_ENV||BUILD_INFO.environment)});
 return {...info,buildId:safeId(env.V084_DEVELOPMENT_BUILD_ID),serviceMode,label:serviceMode==='full'?(info.environment==='production'?'完整功能正式版':'完整功能测试版'):serviceMode==='synthetic'?'隔离合成验收':'当前运行实例',services,missingServices:missingApplicationServices(services),providerVerified:false as const,model:assistant.model??null,imageModel:systemAssistantImageModelStatus(env).model};
}
export type RuntimeIdentity=ReturnType<typeof runtimeIdentity>;
