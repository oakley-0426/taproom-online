import {withImagePreviews} from '@/lib/catalog-image-cache';
import {actor} from '@/lib/auth';
import {PermissionError,requirePermissions,type AuthorizedActor} from '@/lib/authorization';
import {librarySignature} from '@/lib/catalog-library';
import {rememberedResearchMatches} from '@/lib/catalog-match-db';
import type {SearchOutcome} from '@/lib/catalog-search';
import {restoredSearchEvidence} from '@/lib/catalog-saved-evidence';
import {getDb} from '@/scripts/mongo.mjs';
import {scopedSavedSearch as scoped,type StoredSearchDraft as StoredDraft,type ScopedSearchDraft,type SavedSearchSummary as Summary} from '@/lib/catalog-saved-search-db';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const needed=['catalog.view','catalog.edit','files.read'] as const;
const age=7*24*60*60*1000;
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
class DraftReadError extends Error{constructor(message:string,public status=409){super(message);}}
function outcomeFor(document:StoredDraft):SearchOutcome{
 const value=document.outcome as SearchOutcome|undefined;
 if(!value||typeof value!=='object'||Array.isArray(value)||!Array.isArray(value.values)||value.values.length!==30||!Array.isArray(value.sources)||!Array.isArray(value.candidates))throw new DraftReadError('保存的检索结果不完整，请保留当前编辑稿。');
 // Return only the structured search result. Private draft identifiers, request
 // hashes, scope material and internal document fields never cross this boundary.
 const {classifications,styleEvidence,ibuEvidence,nameEvidence,execution,status,values,sources,candidates,mode,identity,candidateIdentity,evidence,mediaCandidates,searchPro,review,message}=value;
 return restoredSearchEvidence({classifications,styleEvidence,ibuEvidence,nameEvidence,execution,status,values,sources,candidates,mode,identity,candidateIdentity,evidence,mediaCandidates,searchPro,review,message});
}
export async function GET(request:Request){
 try{
  const user=await actor(request);if(!user)return reply({message:'请先登录'},401);requirePermissions(user,needed);
  const params=new URL(request.url).searchParams,name=params.get('name'),id=params.get('id');
  if([...params.keys()].some(key=>!['name','id'].includes(key))||params.getAll('name').length>1||params.getAll('id').length>1||(name===null)===(id===null))throw new DraftReadError('请选择原始酒名或一条已保存的检索结果。',400);
  if(name!==null&&(!name.trim()||name.length>300||/[\u0000-\u001f\u007f]/.test(name)))throw new DraftReadError('原始酒名须为1—300字。',400);
  if(id!==null&&!/^[a-f0-9]{64}$/i.test(id))throw new DraftReadError('保存的检索结果标识无效。',400);
  const db=await getDb(),library=await librarySignature(db),now=Date.now(),permissionScope=JSON.stringify(user.permissions);
  const current=async()=>{const fresh=await actor(request);requirePermissions(fresh,needed);if(fresh!.id!==user.id||JSON.stringify(fresh!.permissions)!==permissionScope||fresh!.permissionVersion!==user.permissionVersion)throw new PermissionError('读取期间权限已变化，请重新载入。');};
  if(id!==null){
   const document=await db.collection('catalog_search_drafts').findOne({_id:id.toLowerCase() as any,createdBy:user.id}),selected=document&&await scoped(db,document,user,library,now);
   if(!selected)throw new DraftReadError('保存的检索结果已过期、来源或授权范围已变化，请保留当前编辑稿。');
   const outcome=await rememberedResearchMatches(db,outcomeFor(selected.document),user.id,selected.scope);
   // Recheck mutable evidence scope as well as the fresh session before delivery.
   if(!await scoped(db,selected.document,user,await librarySignature(db),Date.now()))throw new DraftReadError('酒款或资料来源已变化，请保留当前编辑稿。');
   await current();return reply({draft:selected.summary,outcome:withImagePreviews(outcome,user.id,permissionScope)});
  }
  const selected:ScopedSearchDraft[]=[];
  const cursor=db.collection('catalog_search_drafts').find({name,createdBy:user.id,permissionScope,createdAt:{$gte:new Date(now-age),$lte:new Date(now)}},{projection:{_id:1,name:1,createdBy:1,createdAt:1,permissionScope:1,matchScope:1,matchQuery:1,matchBeerId:1,'outcome.review.identity':1}}).sort({createdAt:-1,_id:1});
  try{for await(const document of cursor){const item=await scoped(db,document,user,library,now);if(item)selected.push(item);if(selected.length===10)break;}}finally{await cursor.close();}
  const latestLibrary=await librarySignature(db),drafts:Summary[]=[];
  for(const item of selected)if(await scoped(db,item.document,user,latestLibrary,Date.now()))drafts.push(item.summary);
  await current();return reply({drafts});
 }catch(error){
  if(error instanceof PermissionError)return reply({message:error.message},403);
  if(error instanceof DraftReadError)return reply({message:error.message},error.status);
  return reply({message:'已保存检索结果暂时无法读取，当前编辑稿未改变。'},409);
 }
}
