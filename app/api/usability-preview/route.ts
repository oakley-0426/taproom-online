import {APP_VERSION} from '@/lib/version';
import {systemAssistantModelStatus,systemAssistantMediaStatus} from '@/lib/system-assistant-tencent';
import {createTapTencentRuntime} from '@/lib/tap-control-tencent-runtime';
export const dynamic='force-dynamic';
export function GET(){
 if(process.env.APP_DEPLOYMENT_ENV!=='test'||!process.env.USABILITY_PREVIEW_INSTANCE_ID||!process.env.MONGODB_DB?.startsWith('taproom_usability_preview_'))return Response.json({message:'Not found'},{status:404});
 const model=systemAssistantModelStatus(),media=systemAssistantMediaStatus();
 return Response.json({version:APP_VERSION,instanceId:process.env.USABILITY_PREVIEW_INSTANCE_ID,environment:'isolated-preview',services:{text:model.configured,model:model.configured?model.model:null,audio:createTapTencentRuntime().capabilities.audio,image:media.image,providerVerified:false}},{headers:{'Cache-Control':'no-store'}});
}
