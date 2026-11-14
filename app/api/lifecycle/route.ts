import {observeRequestHandler} from '@/lib/operations-observation-server';
import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,requireOrderPermissions,requirePermissions} from '@/lib/authorization';
import {getDb} from '@/scripts/mongo.mjs';
import {readLifecycle,saveLifecycle,stageLifecycleAsset,discardLifecycleAssets,LIFECYCLE_READ_PERMISSIONS,lifecyclePermissions,LifecycleConflict,type StagedLifecycleAsset} from '@/lib/lifecycle-db';
import {PricingError} from '@/lib/pricing';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request:Request){try{const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,LIFECYCLE_READ_PERMISSIONS);const params=new URL(request.url).searchParams,response=await readLifecycle(user,{planId:params.get('planId')||undefined,purchaseId:params.get('purchaseId')||undefined,beerId:params.get('beerId')||undefined});const fresh=await actor(request);requirePermissions(fresh,LIFECYCLE_READ_PERMISSIONS);if(fresh!.id!==user.id||fresh!.passwordVersion!==user.passwordVersion||fresh!.authSessionId!==user.authSessionId)throw new PermissionError('登录已变更，请刷新后重试');return reply(response);}catch(error){return reply({message:error instanceof PermissionError?error.message:'生命周期资料暂时无法读取，请重试'},error instanceof PermissionError?403:503);}}
async function observedPOST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const staged:StagedLifecycleAsset[]=[];
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
  requirePermissions(user,LIFECYCLE_READ_PERMISSIONS);
  const key=request.headers.get('Idempotency-Key');if(!key||key.length>120||!key.trim())throw Error('请提供有效请求标识');
  const multipart=request.headers.get('content-type')?.startsWith('multipart/form-data'),limit=multipart?172*1024*1024:300000;
  if(Number(request.headers.get('content-length')||0)>limit)return reply({message:'请求过大'},413);
  const reader=request.body?.getReader();if(!reader)throw Error('请求内容为空');const chunks:Uint8Array[]=[];let size=0;
  while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>limit){await reader.cancel();return reply({message:'请求过大'},413);}chunks.push(next.value);}
  const bytes=Buffer.concat(chunks);let p:any;
  if(multipart){const form=await new Response(bytes,{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();const payload=form.get('payload');if(typeof payload!=='string'||payload.length>300000)throw Error('海报参数无效');p=JSON.parse(payload);if(p.action!=='archive-poster')throw Error('文件仅用于海报备存');requireOrderPermissions(user,lifecyclePermissions(p.action));for(const kind of ['png','psd'] as const){const file=form.get(kind);if(file!==null){if(!(file instanceof File))throw Error('海报文件无效');staged.push(await stageLifecycleAsset(await getDb(),kind,file));}}}
  else p=JSON.parse(bytes.toString('utf8'));
  return reply(await saveLifecycle(user,p,key,staged));
 }catch(error){if(staged.length)await discardLifecycleAssets(staged);if(error instanceof Error&&/Mongo|network|socket|connection|transaction/i.test(error.name+' '+error.message))return reply({message:'未取得确定保存回执，请保留原参数重试核对',outcomeUnknown:true},503);return reply({message:error instanceof Error?error.message:'保存失败',...(error instanceof PricingError?{code:error.code}:{})},error instanceof PermissionError?403:error instanceof LifecycleConflict?409:400);}
}

export const POST=observeRequestHandler('preparation','lifecycle.request',observedPOST);
