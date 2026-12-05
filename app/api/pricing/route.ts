import {actor,sameOrigin} from '@/lib/auth';
import {can} from '@/lib/permissions';
import {previewPricing,previewPricingBatch,pricingConfiguration,PricingError,type PricingInput} from '@/lib/pricing';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(request:Request){
  try{
    const user=await actor(request);
    if(!user)return reply({message:'请先登录'},401);
    if(!can(user,'beer.view'))return reply({message:'未获酒款查看权限'},403);
    return reply({previewOnly:true,rules:pricingConfiguration()});
  }catch{return reply({message:'定价规则暂时无法读取，请重试'},503);}
}

/** Read-only calculation: there is deliberately no publish or save operation in this endpoint. */
export async function POST(request:Request){
  if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
  try{
    const user=await actor(request);
    if(!user)return reply({message:'请先登录'},401);
    if(!can(user,'beer.view'))return reply({message:'未获酒款查看权限'},403);
    const raw=await request.text();
    if(raw.length>30000)return reply({message:'请求过大'},413);
    let body:unknown;try{body=JSON.parse(raw);}catch{return reply({message:'请求须为有效JSON'},400);}
    if(!body||typeof body!=='object'||Array.isArray(body))return reply({message:'请提交input或inputs计算输入'},400);
    const {input,inputs}=body as {input?:PricingInput;inputs?:PricingInput[]};
    if(input!==undefined&&inputs!==undefined)return reply({message:'单条与批量输入不能同时提交'},400);
    // Existing saved previews keep their original snapshots. No live entry can discount an already paid unit cost.
    const adjusted=(row:PricingInput)=>row?.pricingMode==='standard'&&row.costAdjustment!=null&&row.costAdjustment!=='none';
    if((input&&adjusted(input))||(Array.isArray(inputs)&&inputs.some(adjusted)))return reply({message:'请直接使用每桶实付价，不再重复折扣。',code:'INVALID_PURCHASE_PRICE'},400);
    let output:unknown;
    if(inputs!==undefined){
      if(!Array.isArray(inputs)||inputs.length<1||inputs.length>100)return reply({message:'每批须提交1～100条计算输入'},400);
      output={previewOnly:true,rows:previewPricingBatch(inputs)};
    }else if(input!==undefined)output={previewOnly:true,preview:previewPricing(input)};
    else return reply({message:'缺少计算输入'},400);
    // Resolve the existing session again before delivering any business output.
    const fresh=await actor(request);
    if(!fresh||fresh.id!==user.id)return reply({message:'登录已失效'},401);
    if(!can(fresh,'beer.view'))return reply({message:'酒款查看权限已撤销'},403);
    return reply(output);
  }catch(error){
    if(error instanceof PricingError)return reply({message:error.message,code:error.code},400);
    return reply({message:'定价预览暂不可用，请重试'},503);
  }
}
