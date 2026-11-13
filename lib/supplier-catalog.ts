import {actor} from './auth';
import {requirePermissions,PermissionError,type AuthorizedActor} from './authorization';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {supplierReply,supplierFailure,SupplierIntakeError} from './supplier-intake';
import {catalogProductFields,SUPPLIER_CATALOG_COLLECTION} from './supplier-catalog-store';

export const catalogReadPermissions=['supplier.view','beer.view','purchase.view'] as const;

export async function catalogReader(request:Request):Promise<AuthorizedActor>{
 const user=await actor(request);
 if(!user)throw new SupplierIntakeError('请先登录主软件',401);
 requirePermissions(user,catalogReadPermissions);
 return user;
}

export async function sameCatalogReader(request:Request,user:AuthorizedActor){
 const fresh=await catalogReader(request);
 if(fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.passwordVersion!==user.passwordVersion||fresh.permissionVersion!==user.permissionVersion)throw new PermissionError('登录或权限已变化，请重试');
 return fresh;
}

export function catalogFailure(error:unknown){
 return error instanceof PermissionError?supplierReply({message:error.message},403):supplierFailure(error);
}

export async function readSupplierCatalog(request:Request){
 try{
  const user=await catalogReader(request),params=new URL(request.url).searchParams;
  for(const key of params.keys())if(!['q','supplierId','page','pageSize'].includes(key)||params.getAll(key).length!==1)throw new SupplierIntakeError('选品查询参数无效');
  const q=(params.get('q')||'').trim(),supplierId=params.get('supplierId')||'';
  if(q.length>200||/[\u0000-\u001f\u007f]/.test(q)||supplierId&&!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(supplierId))throw new SupplierIntakeError('选品查询参数无效');
  const number=(key:string,fallback:number,max:number)=>{const raw=params.get(key);if(raw===null)return fallback;if(!/^[1-9]\d*$/.test(raw)||Number(raw)>max)throw new SupplierIntakeError('选品分页参数无效');return Number(raw);};
  const requested=number('page',1,1000000),pageSize=number('pageSize',24,50),db=await getDb(),session=(await getClient()).startSession();
  try{
   const result=await session.withTransaction(async()=>{
    const match:any={version:{$gte:1},...(supplierId?{supplierId}:{})};
    if(q){const pattern=q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');match.$or=['beerName','englishName','brewery','style','origin'].map(key=>({['fields.'+key]:{$regex:pattern,$options:'i'}}));}
    const pipeline:any[]=[{$match:match},{$lookup:{from:'suppliers',localField:'supplierId',foreignField:'_id',as:'supplier'}},{$unwind:'$supplier'},{$match:{'supplier.status':'active','supplier.name':{$type:'string'}}}];
    const total=(await db.collection(SUPPLIER_CATALOG_COLLECTION).aggregate([...pipeline,{$count:'count'}],{session}).toArray())[0]?.count||0;
    const pages=Math.max(1,Math.ceil(total/pageSize)),page=Math.min(requested,pages);
    const rows=await db.collection(SUPPLIER_CATALOG_COLLECTION).aggregate([...pipeline,{$sort:{'supplier.name':1,'fields.beerName':1,_id:1}},{$skip:(page-1)*pageSize},{$limit:pageSize},{$project:{_id:1,version:1,supplierId:1,'supplier.name':1,beerId:1,fields:1,updatedAt:1}}],{session}).toArray();
    return {items:rows.map((row:any)=>({id:String(row._id),version:row.version,supplierId:row.supplierId,supplierName:row.supplier.name,beerId:row.beerId||null,fields:catalogProductFields(row.fields),source:'supplier-maintained',updatedAt:row.updatedAt,images:(row.fields.attachments||[]).map((file:any)=>({id:file.id,name:file.name,url:'/api/supplier-catalog/'+encodeURIComponent(String(row._id))+'/images/'+encodeURIComponent(file.id)}))})),pagination:{page,pageSize,total,pages}};
   },{readConcern:{level:'snapshot'}});
   await sameCatalogReader(request,user);
   return supplierReply(result);
  }finally{await session.endSession();}
 }catch(error){return catalogFailure(error);}
}
