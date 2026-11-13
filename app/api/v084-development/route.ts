import {cookieName} from '@/lib/auth';
import {APP_VERSION} from '@/lib/version';
import {v084RuntimeProfile,matchesV084DatabaseEnvironment} from '@/scripts/v084-development-settings.mjs';
import {systemAssistantModelStatus} from '@/lib/system-assistant-tencent';
import {posterCopyModelStatus} from '@/lib/poster-model-config';
import {createTapTencentRuntime} from '@/lib/tap-control-tencent-runtime';
import {searchConfiguration} from '@/lib/catalog-search';
import {runtimeIdentity} from '@/lib/runtime-identity';

export const dynamic='force-dynamic';

export function GET(){
 if(!matchesV084DatabaseEnvironment(process.env,{requireInstanceId:false})||!process.env.V084_DEVELOPMENT_INSTANCE_ID||!process.env.V084_DEVELOPMENT_BUILD_ID)return Response.json({message:'Not found'},{status:404});
 const profile=v084RuntimeProfile(process.env.TAPROOM_PREPARATION_PROFILE);
 if(cookieName!==profile.settings.cookieName)return Response.json({message:'Not found'},{status:404});
 const buildId=process.env.V084_DEVELOPMENT_BUILD_ID;
 const assistant=systemAssistantModelStatus(),poster=posterCopyModelStatus(),audio=createTapTencentRuntime().capabilities.audio,search=searchConfiguration();
 const actual=runtimeIdentity();
 return Response.json({version:APP_VERSION,instanceId:process.env.V084_DEVELOPMENT_INSTANCE_ID,environment:profile.environment,buildId,cookieName,synthetic:true,settings:profile.settings,serviceMode:actual.serviceMode,missingServices:actual.missingServices,services:{model:assistant.configured,image:actual.services.image,posterCopy:poster.enabled,asr:audio,search:search.configured,research:search.modelConfigured,feishu:actual.services.feishu,feedback:actual.services.feedback},providerVerified:false,modelConfiguration:{configured:poster.configured,enabled:poster.enabled,...('model'in poster?{model:poster.model,provider:poster.provider,source:poster.source}:{})}},{headers:{'Cache-Control':'no-store'}});
}
