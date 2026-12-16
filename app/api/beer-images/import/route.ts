import {authorizedTransaction,PermissionError,requirePermissions} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {actor,sameOrigin} from '@/lib/auth';
import {getDb} from '@/scripts/mongo.mjs';
import {storeBeerImage} from '@/lib/beer-image-db';
import {fetchReviewedImage,imageFilename} from '@/lib/beer-image-storage';
import {readSearchDraft,searchDraftReferenceId} from '@/lib/catalog-search-draft-db';
import {readScopedSavedSearch} from '@/lib/catalog-saved-search-db';
import type {SearchOutcome} from '@/lib/catalog-search';
import {catalogImageCandidates} from '@/lib/catalog-image-confirmation';
export const runtime='nodejs';
export async function POST(request:Request){
 if(!sameOrigin(request))return Response.json({message:'来源不匹配'},{status:403});
 const user=await actor(request);if(!user)return Response.json({message:'请先登录'},{status:401});
 if(!can(user,'beer.image'))return Response.json({message:'未获此操作授权'},{status:403});
 try{
  const raw=await request.text();if(raw.length>6000)throw Error('请求过大');
  const p=JSON.parse(raw);if(typeof p.rowId!=='string'||typeof p.url!=='string'||![6,7,8].includes(p.field))throw Error('图片参数无效');
  if(p.savedDraftId!==undefined&&p.searchDraftKey!==undefined)throw Error('请选择一份有效的搜索结果');
  const hasDraft=p.savedDraftId!==undefined||p.searchDraftKey!==undefined;
  const db=await getDb(),row=hasDraft?null:await db.collection('catalog_research').findOne({_id:p.rowId as any});
  const savedId=p.savedDraftId===undefined?undefined:searchDraftReferenceId(user.id,{savedDraftId:p.savedDraftId});
  const needed=savedId?['beer.image','catalog.view','catalog.edit','files.read'] as const:['beer.image'] as const;
  requirePermissions(user,needed);
  const saved=savedId?await readScopedSavedSearch(db,savedId,user):undefined;
  const draft=saved?saved.document.outcome as SearchOutcome:p.searchDraftKey!==undefined?await readSearchDraft(db,user.id,p.searchDraftKey,p.name,JSON.stringify(user.permissions)):null;
  const name=saved?saved.query.name:draft?p.name:row?.values?.[0]||'';
  const source=hasDraft?draft:row;
  // Use the same server-owned candidate reconstruction as the displayed list,
  // including historical review images and product clues in saved source pages.
  // Only separately managed posters bypass the label/photo list.
  // every remote image still passes the same source and download checks below.
  const candidate=[...catalogImageCandidates({id:p.rowId,version:row?.version||0,values:source?.values||[name],mediaCandidates:source?.mediaCandidates,review:source?.review,searchPro:source?.searchPro}),...(source?.mediaCandidates||[]).filter((m:{field:number})=>m.field===8)].find(m=>m.url===p.url&&m.field===p.field);
  if(!candidate)throw Error('请使用本行已检索的产品图片候选');
  const image=await fetchReviewedImage(candidate.url,candidate.sourceUrl,true,{productScoped:candidate.productScoped===true,contentHash:candidate.contentHash,signal:request.signal});
  const result=await storeBeerImage(db,image,{filename:imageFilename(name+'-'+(p.field===6?'酒标':p.field===7?'酒体图':'海报'),image.mime),sourceUrl:candidate.url,sourcePage:candidate.sourceUrl,createdAt:new Date(),createdBy:user.id},async()=>{
   request.signal.throwIfAborted();const fresh=await actor(request);if(!fresh)throw Error('登录已失效，请重新登录');requirePermissions(fresh,needed);
   if(fresh!.id!==user.id||JSON.stringify(fresh!.permissions)!==JSON.stringify(user.permissions))throw Error('登录或权限已变化，请重新核对');
   if(savedId)await readScopedSavedSearch(db,savedId,fresh!);
  },async(document)=>{
   await authorizedTransaction(user,needed,'beer.image-upload',String(document._id),{size:document.size},async(transactionDb,session,fresh)=>{
    if(fresh.permissionVersion!==user.permissionVersion||JSON.stringify(fresh.permissions)!==JSON.stringify(user.permissions))throw new PermissionError('图片读取期间权限已变化，请重新核对');
    if(savedId)await readScopedSavedSearch(transactionDb,savedId,fresh,session);
    await transactionDb.collection('beer_images').insertOne(document,{session});
   });
  });
  return Response.json(result);
 }catch(error){return Response.json({message:error instanceof Error?error.message:'图片保存失败'},{status:error instanceof Error&&error.message.startsWith('登录已失效')?401:error instanceof PermissionError?403:400});}
}
