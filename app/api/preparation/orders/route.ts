import {observeRequestHandler} from '@/lib/operations-observation-server';
import {actor,sameOrigin} from '@/lib/auth';
import {PermissionError,requirePermissions} from '@/lib/authorization';
import {getDb} from '@/scripts/mongo.mjs';
import {readScopedPreparation,saveLifecycle,stageLifecycleAsset,discardLifecycleAssets,LifecycleConflict,type StagedLifecycleAsset} from '@/lib/lifecycle-db';
import {scopedPreparationInput,scopedPreparationPlan} from '@/lib/scoped-order-preparation';
import {PricingError} from '@/lib/pricing';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});

export async function GET(request:Request){
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,['prep.order']);
  const search=new URL(request.url).searchParams;
  const field=(key:string)=>{const value=search.get(key);if(value!==null&&(!value.trim()||value.length>200))throw Error('准备查询格式无效');return value??undefined;};
  const output=await readScopedPreparation(user,{planId:field('planId'),purchaseId:field('purchaseId'),beerId:field('beerId')});
  const fresh=await actor(request);requirePermissions(fresh,['prep.order']);
  if(fresh!.id!==user.id||fresh!.passwordVersion!==user.passwordVersion||fresh!.authSessionId!==user.authSessionId)throw new PermissionError('登录已变更，请刷新后重试');
  return reply(output);
 }catch(error){return reply({message:error instanceof PermissionError?error.message:'暂不能读取本单准备资料，请重试'},error instanceof PermissionError?403:503);}
}

async function observedPOST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const staged:StagedLifecycleAsset[]=[];
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,['prep.order']);
  const expectedActor=request.headers.get('X-Preparation-User-Id');if(expectedActor!==user.id)throw new PermissionError('登录已变更，请重新核对');
  const key=request.headers.get('Idempotency-Key');if(!key||!key.trim()||key.length>120)throw Error('请提供有效请求标识');
  const contentType=request.headers.get('content-type')||'',multipart=contentType.startsWith('multipart/form-data'),limit=multipart?172*1024*1024:300000;
  if(Number(request.headers.get('content-length')||0)>limit)return reply({message:'请求过大'},413);
  const reader=request.body?.getReader();if(!reader)throw Error('请求内容为空');const chunks:Uint8Array[]=[];let size=0;
  while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>limit){await reader.cancel();return reply({message:'请求过大'},413);}chunks.push(next.value);}
  const bytes=Buffer.concat(chunks);
  const form=multipart?await new Response(bytes,{headers:{'Content-Type':contentType}}).formData():null;
  const raw=form?form.get('payload'):bytes.toString('utf8');
  if(typeof raw!=='string'||raw.length>300000)throw Error('本单准备参数无效');
  const payload=scopedPreparationInput(JSON.parse(raw));
  if(form){
   if(payload.action!=='archive-poster')throw Error('文件仅用于本单海报备存');
   const keys=[...form.keys()];if(keys.some(key=>!['payload','png','psd'].includes(key))||keys.length!==new Set(keys).size)throw Error('海报备存字段无效或重复');
   const planId=payload.planId;
   if(typeof planId!=='string'||!/^lifecycle-[a-f0-9]{64}$/.test(planId))throw Error('准备方案格式无效');
   const db=await getDb();
   for(const kind of ['png','psd'] as const){const file=form.get(kind);if(file!==null){if(!(file instanceof File))throw Error('海报文件无效');staged.push(await stageLifecycleAsset(db,kind,file));}}
  }
  const output=await saveLifecycle(user,payload,key,staged,undefined,'staff-order');
  return reply({ok:true,revision:output.revision,plan:scopedPreparationPlan(output.plan),beerVersion:output.beerVersion,reused:output.reused===true});
 }catch(error){
  if(staged.length)await discardLifecycleAssets(staged);
  if(error instanceof Error&&/Mongo|network|socket|connection|transaction/i.test(error.name+' '+error.message))return reply({message:'未取得确定保存回执，请保留原参数重试核对',outcomeUnknown:true},503);
  return reply({message:error instanceof Error?error.message:'本单准备暂未保存',...(error instanceof PricingError?{code:error.code}:{})},error instanceof PermissionError?403:error instanceof LifecycleConflict?409:400);
 }
}
export const POST=observeRequestHandler('preparation','preparation.staff.request',observedPOST);
