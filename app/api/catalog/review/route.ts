import {PermissionError} from '@/lib/authorization';
import {actor,sameOrigin} from '@/lib/auth';
import {AdoptionError,applyCatalogResearch} from '@/lib/catalog-adoption-db';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 try{const raw=await request.text();if(raw.length>50000)return reply({message:'请求过大'},413);return reply(await applyCatalogResearch(raw,request.headers.get('Idempotency-Key')||'',user));}
 catch(error){return reply({message:(error instanceof AdoptionError||error instanceof PermissionError)?error.message:'录入失败，请保留选择后重试'},(error instanceof AdoptionError||error instanceof PermissionError)?error.status:400);}
}
