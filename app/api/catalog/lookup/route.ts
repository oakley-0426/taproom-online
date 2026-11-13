import {actor} from '@/lib/auth';
import {can} from '@/lib/permissions';
import {readStoreWithRelated} from '@/db/store';
import {catalogValues,type CatalogRow} from '@/lib/catalog';
import {searchCatalogLibrary} from '@/lib/catalog-library';
import {localBeerInfoResults} from '@/lib/preparation-beer-search';
import {visibleCatalog} from '@/lib/visibility';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

/** Read existing shared information and ready library excerpts; never index or call a provider. */
export async function GET(request:Request){
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);
 if(!can(user,'catalog.view'))return reply({message:'未获资料查看权限'},403);
 const query=new URL(request.url).searchParams.get('name')?.trim()||'';
 if(!query||query.length>300||/[\r\n\u0000]/.test(query))return reply({message:'请填写1—300字的单款酒名'},400);
 try{
  const {related}=await readStoreWithRelated(user.id,async(db,session,{state})=>{
   const documents=await db.collection('catalog_research').find({},{session}).toArray();
   const hidden=await db.collection('catalog_hidden_beers').find({},{session}).project({_id:1}).toArray();
   const saved=documents.map(({_id,...row}:any)=>({...row,id:String(_id),version:row.version||0})) as CatalogRow[];
   const rows:CatalogRow[]=[...saved,...state.beers.filter(beer=>!saved.some(row=>row.beerId===beer.id)&&!hidden.some(row=>String(row._id)===beer.id)).map(beer=>({id:'beer:'+beer.id,beerId:beer.id,version:0,values:Array(30).fill('')}))];
   const projected=rows.map(row=>{const beer=state.beers.find(beer=>beer.id===row.beerId);return {...row,values:catalogValues(row,state,[],[]),brewery:beer?.brewery||row.brewery||'',breweryEnglishName:beer?beer.breweryEnglishName||'':row.breweryEnglishName||'',style:beer?.style||row.style||'',origin:beer?.origin||row.origin||'',styleLabel:beer?.styleLabel||row.styleLabel||'',originLabel:beer?.originLabel||row.originLabel||''};});
   const passages=can(user,'files.read')?await searchCatalogLibrary(db,{name:query},request.signal,session):[];
   return {projected,passages};
  });
  const fresh=await actor(request);if(!fresh||fresh.id!==user.id||!can(fresh,'catalog.view'))return reply({message:'查看权限已变化，请重新登录或检索'},403);
  return reply({results:localBeerInfoResults(related.projected.map(row=>visibleCatalog(row,fresh)),query),passages:can(fresh,'files.read')?related.passages:[],libraryAvailable:can(fresh,'files.read')});
 }catch{return reply({message:'本地资料暂时读取失败，请稍后重试'},503);}
}
