import {actor,sameOrigin} from '@/lib/auth';
import {requirePermissions,PermissionError} from '@/lib/authorization';
import {saveSearchFeedback} from '@/lib/catalog-search-feedback-db';
import {saveResearchMatchDecision,MatchDecisionError} from '@/lib/catalog-match-db';
import {saveImageSatisfaction,readImageSatisfaction} from '@/lib/catalog-image-satisfaction-db';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 try{
  requirePermissions(user,['catalog.view','catalog.edit']);
  const raw=await request.text();if(raw.length>12000)return reply({message:'判定请求过大'},413);
  if(JSON.parse(raw).event==='image-satisfaction')return reply(await saveImageSatisfaction(user,raw,request.headers.get('Idempotency-Key')||''));
  if(JSON.parse(raw).event)return reply(await saveSearchFeedback(user,raw,request.headers.get('Idempotency-Key')||''));
  return reply(await saveResearchMatchDecision(user,raw,request.headers.get('Idempotency-Key')||''));
 }catch(error){return reply({message:error instanceof Error?error.message:'候选判定未保存，编辑稿已保留'},error instanceof PermissionError?403:error instanceof MatchDecisionError?error.status:400);}
}
export async function GET(request:Request){
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 try{const params=new URL(request.url).searchParams;const result=await readImageSatisfaction(user,{...(params.has('draftKey')?{draftKey:params.get('draftKey')!}:{}),...(params.has('savedDraftId')?{savedDraftId:params.get('savedDraftId')!}:{})});const fresh=await actor(request);requirePermissions(fresh,['catalog.view','catalog.edit']);if(fresh!.id!==user.id||fresh!.authSessionId!==user.authSessionId||fresh!.permissionVersion!==user.permissionVersion)throw new PermissionError('账号或权限已变化，请重新读取');return reply(result);}
 catch(error){return reply({message:error instanceof Error?error.message:'评价读取失败'},error instanceof PermissionError?403:400);}
}
