import {saveResearchClassifications} from '@/lib/catalog-classification-db';
import {observeRequestHandler} from '@/lib/operations-observation-server';
import {reserveProviderWork,ProviderBudgetError} from '@/lib/provider-budget';
import {rememberedResearchMatches,researchMatchScope} from '@/lib/catalog-match-db';
import {visibleCatalog} from '@/lib/visibility';
import {can,type Permission} from '@/lib/permissions';
import {requirePermissions,authorizeCommit,audit,PermissionError,authorizedTransaction} from '@/lib/authorization';
import type {SearchProgressHandler} from '@/lib/catalog-search-stream';
import {createHash,randomUUID} from 'node:crypto';
import {actor,sameOrigin} from '@/lib/auth';
import {readStore,saveStore} from '@/db/store';
import {getDb} from '@/scripts/mongo.mjs';
import {catalogValues,type CatalogRow} from '@/lib/catalog';
import {parseNames,searchConfiguration,searchBeer} from '@/lib/catalog-search';
import {searchHints} from '@/lib/catalog-name-input';
import {searchDraftId,previewSearchSignature,reusablePreview,PREVIEW_REUSE_MS} from '@/lib/catalog-search-draft-db';
import {fetchReviewedImage,imageFilename} from '@/lib/beer-image-storage';
import {stageBeerImage} from '@/lib/beer-image-db';
import {withImagePreviews,reviewedImagePreview} from '@/lib/catalog-image-cache';
import {imageCandidates} from '@/lib/catalog-image-confirmation';
import {GridFSBucket,type ObjectId} from 'mongodb';
import {librarySignature,searchCatalogLibrary} from '@/lib/catalog-library';
export const runtime='nodejs';export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const active=new Set<string>();
export async function GET(request:Request){
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 if(!can(user,'search.web'))return reply({message:'未获联网搜索权限'},403);
 const preview=new URL(request.url).searchParams.get('previewImage');
 if(preview!==null){
  if(!can(user,'model.call')||!can(user,'files.read')||!can(user,'catalog.view'))return reply({message:'未获图片查看权限'},403);
  const image=reviewedImagePreview(preview,user.id,JSON.stringify(user.permissions));
  if(!image)return reply({message:'图片预览已过期'},404);
  return new Response(new Uint8Array(image.bytes),{headers:{'Content-Type':image.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}});
 }
 return reply(searchConfiguration());
}
async function executeSearch(request:Request,onProgress?:SearchProgressHandler){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 let locked=false,releaseBudget:(()=>Promise<void>)|undefined;
 let progressQueue=Promise.resolve(),progressError:unknown;
 const uploads:ObjectId[]=[];let committed=false;
 try{
  const raw=await request.text();if(raw.length>22000)return reply({message:'请求过大'},413);const p=JSON.parse(raw),key=request.headers.get('Idempotency-Key');
  if(!key||key.length>120||typeof p.name!=='string'||p.name.includes('\n'))throw Error('请提供单款酒名和请求标识');
  const query=p.preview?{name:p.name.trim(),quantity:undefined as number|undefined,hints:undefined as ReturnType<typeof searchHints>|undefined}:parseNames(p.name)[0];if(!query.name||query.name.length>300)throw Error('酒名须为1—300字');if(p.quantity!==undefined){if(!Number.isInteger(p.quantity)||p.quantity<1||p.quantity>10000)throw Error('数量无效');query.quantity=p.quantity;}
  if(p.preview!==undefined&&p.preview!==true)throw Error('搜索模式无效');
  if(p.refresh!==undefined&&(p.refresh!==true||p.preview!==true))throw Error('刷新搜索模式无效');
  query.hints=searchHints(p.hints);
  const token=`${user.id}:catalog-search:${key}`,hash=createHash('sha256').update(raw).digest('hex');
  const needed:Permission[]=['search.web','model.call','catalog.view','files.read'];if(!p.preview)needed.push('catalog.edit','beer.image');requirePermissions(user,needed);
  const permissionScope=JSON.stringify(user.permissions);const requireCurrentScope=async()=>{const fresh=await actor(request);requirePermissions(fresh,needed);if(JSON.stringify(fresh!.permissions)!==permissionScope)throw new PermissionError('搜索期间权限已变化，请重新搜索');};
  // Providers emit synchronously. Serialize delivery so every event is checked
  // against current permissions without allowing queued data past revocation.
  const deliverProgress:SearchProgressHandler|undefined=onProgress?progress=>{
   progressQueue=progressQueue.then(async()=>{
    if(progressError)return;
    request.signal.throwIfAborted();await requireCurrentScope();onProgress(progress);
   }).catch(error=>{progressError=error;});
  }:undefined;
  const snap=await readStore(user.id);
  const db=await getDb(),draftId=searchDraftId(user.id,key);
  if(p.matchBeerId!==undefined&&(typeof p.matchBeerId!=='string'||!snap.state.beers.some(beer=>beer.id===p.matchBeerId)))throw Error('关联酒款无效');
  const matchBeer=p.matchBeerId?snap.state.beers.find(beer=>beer.id===p.matchBeerId):undefined,matchLibrary=await librarySignature(db),matchScope=researchMatchScope(query,user.permissions,matchLibrary,matchBeer),matchQuery=query,matchBeerId=matchBeer?.id||'';
  if(p.preview){const cached=await db.collection('catalog_search_drafts').findOne({_id:draftId as any,createdBy:user.id});if(cached){await requireCurrentScope();if(cached.permissionScope!==permissionScope)return reply({message:'搜索授权范围已变化，请使用新的请求标识重新搜索'},409);if(new Date(cached.createdAt).getTime()>=Date.now()-604800000)return cached.hash===hash?reply({ok:true,draftKey:key,outcome:withImagePreviews(await rememberedResearchMatches(db,cached.outcome,user.id,matchScope),user.id,permissionScope),reused:true}):reply({message:'请求标识已被使用'},409);await db.collection('catalog_search_drafts').deleteOne({_id:draftId as any,createdAt:cached.createdAt});}}
  const signature=previewSearchSignature(query,{...searchConfiguration(),permissionScope,model:process.env.TENCENT_RESEARCH_MODEL||'hy3',localVerifier:process.env.HUNYUAN_LOCAL_URL||'',revision:snap.revision,library:matchLibrary,matchBeerId});
  const previous=snap.state.processed.find(x=>x.key===token);if(previous)return previous.hash===hash?reply(previous.result):reply({message:'请求标识已被使用'},409);
  if(active.has(user.id))return reply({message:'正在检索另一款酒，请稍后重试'},429);active.add(user.id);locked=true;
  if(p.preview&&!p.refresh){
   const recent=await db.collection('catalog_search_drafts').findOne({createdBy:user.id,signature,createdAt:{$gt:new Date(Date.now()-PREVIEW_REUSE_MS)}},{sort:{createdAt:-1}});
   if(recent&&reusablePreview(recent.outcome)){
    request.signal.throwIfAborted();if(!await actor(request))return reply({message:'登录已失效，请重新登录'},401);await requireCurrentScope();
   await authorizedTransaction(user,needed,'catalog.search-preview',draftId,{name:query.name},async(transactionDb,session)=>transactionDb.collection('catalog_search_drafts').updateOne({_id:draftId as any},{$setOnInsert:{name:query.name,hash,signature,permissionScope,outcome:recent.outcome,matchScope,matchQuery,matchBeerId,createdBy:user.id,createdAt:recent.createdAt}},{upsert:true,session}));
    await requireCurrentScope();onProgress?.({stage:'cached',message:'已复用最近10分钟内相同条件的搜索结果；重新搜索可获取新结果。'});
    await requireCurrentScope();return reply({ok:true,draftKey:key,outcome:withImagePreviews(await rememberedResearchMatches(db,recent.outcome,user.id,matchScope),user.id,permissionScope),reused:true});
   }
  }
  releaseBudget=await reserveProviderWork(request,'employee:'+user.id);
  const docs=await db.collection('catalog_research').find({}).toArray();
  type LocalReference=Parameters<typeof searchBeer>[1][number]&{beerId?:string};
  const local:LocalReference[]=docs.map((d:any)=>({...d,brewery:d.brewery||snap.state.beers.find(b=>b.id===d.beerId)?.brewery,values:visibleCatalog({...d,values:catalogValues(d as CatalogRow,snap.state,[],[])},user).values}));
  // catalogValues already projects the beer onto its linked research row.
  // Adding it twice would suppress the exact-match identity used for images.
  const linked=new Map(local.filter(row=>row.beerId).map(row=>[row.beerId,row]));
  for(const beer of snap.state.beers){
   const researchTarget={english:beer.catalog?.['5'],brewery:beer.brewery,breweryEnglishName:beer.breweryEnglishName,imageStyle:beer.style};
   const row=linked.get(beer.id);
   if(row)row.researchTarget=researchTarget;
   else local.push({brewery:beer.brewery,researchTarget,values:visibleCatalog({values:catalogValues({id:beer.id,version:0,beerId:beer.id,values:Array(30).fill('')},snap.state,[],[])},user).values});
  }
  // A provider failure is returned without creating an empty "success" record.
  // Normalize optional fields before BSON storage so fresh and reused previews have the same JSON shape.
  const library=searchCatalogLibrary(db,query,request.signal).catch(error=>{request.signal.throwIfAborted();deliverProgress?.({stage:'sources',message:'本地资料检索未完成，互联网检索继续；请在资料库检查文字索引。'});return [];});
  const researched=JSON.parse(JSON.stringify(await searchBeer(query,local,request.signal,deliverProgress,library))) as Awaited<ReturnType<typeof searchBeer>>;
  const finalMatchScope=researchMatchScope(query,user.permissions,await librarySignature(db),matchBeer),outcome=await rememberedResearchMatches(db,researched,user.id,finalMatchScope),id='search-'+randomUUID();
  await progressQueue;if(progressError)throw progressError;
  request.signal.throwIfAborted();
  if(p.preview){
   request.signal.throwIfAborted();if(!await actor(request))return reply({message:'登录已失效，请重新登录'},401);await requireCurrentScope();
   // Preview searches do not create catalog rows, shared beers or change the global revision.
   // Keep server-owned evidence so a later save cannot submit fabricated review metadata.
   const register=can(user,'catalog.edit');
   await authorizedTransaction(user,register?[...needed,'catalog.edit']:needed,'catalog.search-preview',draftId,{name:query.name},async(transactionDb,session)=>{
    if(register)outcome.classifications=await saveResearchClassifications(transactionDb,session,user.id,outcome);
    await transactionDb.collection('catalog_search_drafts').updateOne({_id:draftId as any},{$setOnInsert:{name:query.name,hash,signature,permissionScope,outcome,matchScope:finalMatchScope,matchQuery,matchBeerId,createdBy:user.id,createdAt:new Date()}},{upsert:true,session});
   });
   await requireCurrentScope();return reply({ok:true,draftKey:key,outcome:withImagePreviews(outcome,user.id,permissionScope)});
  }
  const images:any[]=[];
  for(const candidate of imageCandidates(outcome.mediaCandidates)){
   try{const prepared=await fetchReviewedImage(candidate.url,candidate.sourceUrl,true,{productScoped:candidate.productScoped===true,contentHash:candidate.contentHash,signal:request.signal});const image=await stageBeerImage(db,prepared,{filename:imageFilename(query.name,prepared.mime),sourceUrl:candidate.url,sourcePage:candidate.sourceUrl,createdAt:new Date(),createdBy:user.id});uploads.push(image.fileId);images.push(image);candidate.url='/api/beer-images/'+image._id;candidate.width=image.width;candidate.height=image.height;candidate.size=image.size;candidate.quality=image.quality;}catch{/* Source links remain reviewable; failed optional images do not invalidate text evidence. */}
  }
  if(outcome.review)outcome.review.images=outcome.mediaCandidates||[];
  outcome.values[23]=user.name;
  for(let retry=0;retry<3;retry++){
   request.signal.throwIfAborted();if(!await actor(request))return reply({message:'登录已失效，请重新登录'},401);const fresh=await readStore(user.id);await requireCurrentScope();
   const prior=fresh.state.processed.find(x=>x.key===token);if(prior)return prior.hash===hash?reply(prior.result):reply({message:'请求标识已被使用'},409);
   const result={ok:true,id,status:outcome.status,mode:outcome.mode,message:outcome.message,revision:fresh.revision+1};
   fresh.state.processed.push({key:token,hash,result});
   const saved=await saveStore(fresh.state,fresh.revision,async(transactionDb,session)=>{
    await authorizeCommit(transactionDb,session,user,needed);await audit(transactionDb,session,user,'catalog.search',id,{name:query.name});
    outcome.classifications=await saveResearchClassifications(transactionDb,session,user.id,outcome);
    if(images.length)await transactionDb.collection('beer_images').insertMany(images,{session});
    await transactionDb.collection('catalog_research').insertOne({_id:id as any,id,version:1,values:outcome.values,sources:outcome.sources,status:outcome.status,candidates:outcome.candidates,quantity:query.quantity??null,beerId:null,supplierId:'',cupId:'',researchMode:outcome.mode,evidence:outcome.evidence??[],mediaCandidates:outcome.mediaCandidates??[],...(outcome.review?{review:outcome.review}:{}),...(outcome.searchPro?{searchPro:outcome.searchPro}:{}),researchedAt:new Date(),createdAt:new Date(),createdBy:user.id,order:Date.now()},{session});
   });
   if(saved){committed=true;await requireCurrentScope();return reply(result);}
  }
  return reply({message:'资料正在被其他操作更新，请重试'},409);
 }catch(e){await progressQueue;if(progressError)e=progressError;if(e instanceof ProviderBudgetError)return reply({message:e.message},429);if(e instanceof PermissionError)return reply({message:e.message},403);if(request.signal.aborted)return reply({message:'已取消旧条件的搜索'},499);return reply({message:e instanceof Error?e.message:'检索失败'},e instanceof Error&&/^(Untappd|腾讯研究|腾讯SearchPro)/.test(e.message)?502:400);}
 finally{
  try{
   if(!committed&&uploads.length){
    try{const bucket=new GridFSBucket(await getDb(),{bucketName:'beer_image_files'});for(const id of uploads)try{await bucket.delete(id);}catch{console.error('[catalog-search] staged image cleanup failed');}}
    catch{console.error('[catalog-search] staged image cleanup unavailable');}
   }
  }finally{if(locked)active.delete(user.id);await releaseBudget?.().catch(()=>{});}
 }
}

async function observedPOST(request:Request){
 if(!request.headers.get('Accept')?.includes('application/x-ndjson'))return executeSearch(request);
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 if(!await actor(request))return reply({message:'请先登录'},401);
 const raw=await request.text();if(raw.length>22000)return reply({message:'请求过大'},413);
 try{if(JSON.parse(raw).preview!==true)return reply({message:'实时展示仅用于酒款资料预览'},400);}catch{return reply({message:'搜索格式无效'},400);}
 const controller=new AbortController(),signal=AbortSignal.any([request.signal,controller.signal]);
 const job=new Request(request.url,{method:'POST',headers:request.headers,body:raw,signal}),encoder=new TextEncoder();let closed=false;
 const body=new ReadableStream<Uint8Array>({start(stream){
  const send=(value:unknown)=>{if(!closed&&!signal.aborted)stream.enqueue(encoder.encode(JSON.stringify(value)+'\n'));};
  void (async()=>{try{const result=await executeSearch(job,progress=>send({type:'progress',progress}));send({type:'result',status:result.status,data:await result.json()});}catch{send({type:'result',status:500,data:{message:'搜索暂时中断，填写内容已保留，请重试'}});}finally{if(!closed){closed=true;stream.close();}}})();
 },cancel(){closed=true;controller.abort();}});
 return new Response(body,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'}});
}

export const POST=observeRequestHandler('catalog','catalog.search',observedPOST);
