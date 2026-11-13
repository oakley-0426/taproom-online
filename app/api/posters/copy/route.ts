import {emitObservation,observeRequestHandler} from '@/lib/operations-observation-server';
import {reserveProviderWork,ProviderBudgetError} from '@/lib/provider-budget';
import {authorizedTransaction} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {createHash} from 'node:crypto';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {readStore} from '@/db/store';
import {catalogValues,type CatalogRow} from '@/lib/catalog';
import {posterBeerOptions,type PosterBeer} from '@/lib/poster-beers';
import {briefFromBeer,makeCopyRequest,validBrief,validCopyLayout,type CopyResponse,type PosterCopy} from '@/lib/poster-copy';
import {generatePosterCopy,PosterCopyResultError} from '@/lib/poster-copy-model';
import {PosterCopyServiceError,posterCopyModelStatus,selectPosterCopyModel} from '@/lib/poster-model-config';
import {allPosterTemplates as templatesData} from '@/lib/poster-template-versions';
import type {PosterTemplate} from '@/lib/poster-renderer';
import {COPY_KEYS} from '@/lib/poster-layout';

export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const active=new Set<string>(),cache=new Map<string,{hash:string;at:number;response:CopyResponse}>();
export async function GET(request:Request){
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 if(!can(user,'model.call')||!can(user,'beer.view'))return reply({message:'未获此操作授权'},403);
 return reply(posterCopyModelStatus());
}
async function savedBeer(selection:string,userId:string):Promise<PosterBeer|undefined>{
 const {state}=await readStore(userId),db=await getDb();
 if(selection.startsWith('beer:')){
  const beer=state.beers.find(b=>b.id===selection.slice(5));if(!beer)return undefined;
  const docs=await db.collection('catalog_research').find({beerId:beer.id}).toArray();
  const rows=docs.map((doc:any)=>({...doc,id:String(doc._id),version:doc.version||0,values:catalogValues({...doc,id:String(doc._id)} as CatalogRow,state,[],[]),brewery:beer.brewery,style:beer.style,origin:beer.origin,styleLabel:beer.styleLabel||'',originLabel:beer.originLabel||''} as CatalogRow));
  return posterBeerOptions([beer],rows).find(b=>b.id===selection);
 }
 if(!selection.startsWith('row:'))return undefined;
 const rowId=selection.slice(4),doc=await db.collection('catalog_research').findOne({_id:rowId as any});
 const projected=rowId.startsWith('beer:')?state.beers.find(b=>b.id===rowId.slice(5)):undefined;
 if(!doc&&!projected)return undefined;
 let row={...(doc||{beerId:projected!.id,values:Array(30).fill('')}),id:rowId,version:doc?.version||0} as unknown as CatalogRow;
 const beer=state.beers.find(b=>b.id===row.beerId);
 row={...row,values:catalogValues(row,state,[],[]),brewery:beer?.brewery||row.brewery,style:beer?.style||row.style,...(beer?{origin:beer.origin,styleLabel:beer.styleLabel||'',originLabel:beer.originLabel||''}:{})};
 // Old automatically persisted research is not a human-confirmed fact sheet.
 if(!beer&&doc&&/SearchPro|检索|研究/.test(String(doc.status||''))){
  row.values=[...row.values];for(const field of [1,2,3,4,5,26])if(!row.review?.applied?.some(a=>a.field===field&&a.value===row.values[field]))row.values[field]='';
 }
 // Existing browser drafts can still carry row:<id> for a linked beer.
 // Preserve that snapshot identity while checking the same server-owned facts.
 const saved=posterBeerOptions(beer?[beer]:[],[row]).find(b=>b.id===selection||!!beer&&b.masterId===beer.id);
 return saved&&{...saved,id:selection};
}
async function observedPOST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(user&&(!can(user,'model.call')||!can(user,'beer.view')))return Response.json({message:'未获此操作授权'},{status:403});if(!user)return reply({message:'请先登录'},401);
 const permitted=async()=>{const fresh=await actor(request);return can(fresh,'model.call')&&can(fresh,'beer.view');};
 let locked=false,validating=true,releaseBudget:(()=>Promise<void>)|undefined;
 try{
  if(Number(request.headers.get('content-length'))>100000)return reply({message:'创作资料过大'},413);
  const raw=await request.text();if(raw.length>40000)return reply({message:'创作资料过大'},413);
  const input=JSON.parse(raw),key=request.headers.get('Idempotency-Key');
  if(!input||typeof input!=='object'||!validCopyLayout(input.layout)||!key||key.length>120||!validBrief(input.brief)||typeof input.requestKey!=='string'||input.requestKey.length>30000)throw Error('创作请求格式错误');
  const template=(templatesData as PosterTemplate[]).find(t=>t.id===input.templateId);if(!template)throw Error('请选择有效海报模板');
  const normalized=makeCopyRequest(input.brief,template,input.layout);if(normalized.key!==input.requestKey)throw Error('创作依据或模板已变化，请重新生成');
  const previous:PosterCopy[]=input.previous||[];
  if(!Array.isArray(previous)||previous.length>3||previous.some(c=>!c||COPY_KEYS.some(k=>typeof c[k]!=='string'||c[k].length>500)))throw Error('上轮文案格式错误');
  validating=false;
  const beer=await savedBeer(input.brief.beerId,user.id);if(!beer)return reply({message:'酒款资料已不存在，请重新选择酒款'},404);
  const latest=briefFromBeer(beer);
  if(input.brief.beerName!==latest.beerName||input.brief.style!==latest.style||input.brief.facts&&Object.keys(latest.facts!).some(k=>input.brief.facts[k]!==latest.facts![k as keyof typeof latest.facts]))return reply({message:'酒款资料已更新或尚未确认，请先搜索核对并保存资料，再重新带入后创作',reasonCode:'facts_changed'},409);
  const {model,region,source}=selectPosterCopyModel();
  const fingerprint=createHash('sha256').update(JSON.stringify({input,beer,model,region,source})).digest('hex'),token=user.id+':'+key;
  for(const [id,value] of cache)if(Date.now()-value.at>600000)cache.delete(id);
  const old=cache.get(token);if(old){if(!await permitted())return reply({message:'权限已撤销或登录失效'},403);return old.hash===fingerprint?reply(old.response):reply({message:'同一请求标识不能用于不同创作内容'},409);}
  if(active.has(user.id))return reply({message:'正在生成上一组文案，请稍后再试'},429);
  active.add(user.id);locked=true;
  releaseBudget=await reserveProviderWork(request,'employee:'+user.id);
  await authorizedTransaction(user,['model.call','beer.view'],'model.poster-copy',input.brief.beerId,{templateId:input.templateId},async()=>{});
  const observationStarted=performance.now();emitObservation(user,{module:'poster',type:'request',action:'poster.copy-provider',provider:'tencent-tokenhub',model},request);
  const response=await generatePosterCopy(normalized,template,beer,previous,request.signal);
  emitObservation(user,{module:'poster',type:'provider_result',action:'poster.copy-provider',provider:'tencent-tokenhub',model,durationMs:performance.now()-observationStarted,usage:{calls:1}},request);
  request.signal.throwIfAborted();
  if(!(await permitted()))return reply({message:'权限已撤销或登录失效'},403);
  const currentBeer=await savedBeer(input.brief.beerId,user.id);
  if(!currentBeer||JSON.stringify({...briefFromBeer(currentBeer),tags:currentBeer.tags})!==JSON.stringify({...latest,tags:beer.tags}))return reply({message:'生成期间酒款资料已更新，请重新带入已保存资料后创作'},409);
  cache.set(token,{hash:fingerprint,at:Date.now(),response});while(cache.size>100)cache.delete(cache.keys().next().value!);
  if(!await permitted())return reply({message:'权限已撤销或登录失效'},403);return reply(response);
 }catch(error){
  if(error instanceof ProviderBudgetError)return reply({message:error.message},429);
  const message=error instanceof Error?error.message:'文案生成失败，当前草稿已保留';
  if(request.signal.aborted)return reply({message:'创作已取消，当前草稿已保留'},499);
  if(error instanceof PosterCopyResultError)return reply({message:error.message,reasonCode:error.reasonCode},502);
  if(error instanceof PosterCopyServiceError)return reply({message:error.message,reasonCode:error.reasonCode,configurationKeys:error.configurationKeys},error.status);
  return reply({message:/Mongo|database|transaction/i.test(message)?'创作资料暂不可读，当前草稿已保留':validating&&error instanceof SyntaxError?'创作请求格式错误':message},validating?400:502);
 }finally{if(locked)active.delete(user.id);await releaseBudget?.().catch(()=>{});}
}

export const POST=observeRequestHandler('poster','poster.copy',observedPOST);
