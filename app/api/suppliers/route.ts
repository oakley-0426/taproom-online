import {observeRequestHandler} from '@/lib/operations-observation-server';
import {authorizedTransaction,PermissionError} from '@/lib/authorization';
import {can} from '@/lib/permissions';
import {visibleSupplier} from '@/lib/visibility';
import {createHash,randomUUID} from 'node:crypto';
import {getDb} from '@/scripts/mongo.mjs';
import {actor,sameOrigin} from '@/lib/auth';
import {checkSupplierLoginAvailable} from '@/lib/supplier-members';
import {normalizeSupplierLoginName} from '@/lib/supplier-auth';
import {readStore} from '@/db/store';
import {SUPPLIER_LABELS,validateSupplierLabel} from '@/lib/supplier-labels';
import {FIXED_SUPPLIERS,fixedSupplier} from '@/lib/fixed-suppliers';
export const runtime='nodejs';
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(r:Request){
 try{
  const user=await actor(r);
  if(!user)return reply({message:'请先登录'},401);
  if(!can(user,'supplier.view'))return reply({message:'未获供应商查看权限'},403);
  const orderOptions=new URL(r.url).searchParams.get('view')==='order-options';
  const collection=(await getDb()).collection('suppliers');
  const query=orderOptions
   ?collection.find({status:'active'},{projection:{_id:1,name:1,status:1,version:1,settlementTerms:1}})
   :collection.find({});
  const suppliers=await query.sort({name:1}).toArray();
  const fresh=await actor(r);
  if(!fresh||!can(fresh,'supplier.view'))return reply({message:'查看权限已撤销'},403);
  if(orderOptions)return reply({suppliers});
  return reply({suppliers:suppliers.map((s:any)=>visibleSupplier({...s,fixedSupplier:!!fixedSupplier(s._id)},fresh)),admin:can(fresh,'supplier.edit'),labelOptions:SUPPLIER_LABELS});
 }catch{return reply({message:'供应商资料暂时无法读取'},503);}
}
async function observedPOST(r:Request){if(!sameOrigin(r))return reply({message:'来源不匹配'},403);const user=await actor(r);if(!user||!can(user,'supplier.edit'))return reply({message:'仅管理员可维护供应商'},403);try{const raw=await r.text();if(raw.length>20000)return reply({message:'请求过大'},413);const p=JSON.parse(raw);const fields=['name','contact','phone','wechat','orderCycle','orderCutoff','logistics','notes'];const data:any={};for(const key of fields){if(typeof p[key]!=='string'||p[key].length>1000)throw Error('资料格式错误');data[key]=p[key].trim();}if(!data.name)throw Error('请填写供应商名称');for(const key of ['leadMin','leadMax']){if(p[key]!==''&&(!Number.isInteger(Number(p[key]))||Number(p[key])<0||Number(p[key])>3650))throw Error('物流天数应为0—3650的整数');data[key]=p[key]===''?null:Number(p[key]);}if(data.leadMin!==null&&data.leadMax!==null&&data.leadMin>data.leadMax)throw Error('最短物流天数不能大于最长天数');if(!Array.isArray(p.beerIds)||p.beerIds.length>2000||p.beerIds.some((id:unknown)=>typeof id!=='string'))throw Error('酒款关联格式错误');const {state}=await readStore(user.id);if(p.beerIds.some((id:string)=>!state.beers.some(b=>b.id===id)))throw Error('关联酒款已不存在，请刷新');data.beerIds=[...new Set(p.beerIds)];if(!['active','inactive'].includes(p.status))throw Error('供应商状态错误');data.status=p.status;data.updatedAt=new Date();data.updatedBy=user.id;return await authorizedTransaction(user,['supplier.edit'],'supplier.save',p.id||'new',{after:data,previousVersion:p.version},async(db,session)=>{
 // Share a real write fence with store transactions so an inline new supplier cannot miss a concurrent name/status change.
 await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}},{session});
 // A company rename must not make another unchanged legacy login ambiguous.
 const renamedLogin=normalizeSupplierLoginName(data.name);
 if(renamedLogin){const pattern='^'+renamedLogin.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$',sameName=await db.collection('suppliers').find({_id:{$ne:p.id as any},name:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}).toArray();
  if(sameName.length&&await db.collection('supplier_accounts').findOne({supplierId:{$in:sameName.map((entry:any)=>String(entry._id))},loginName:{$exists:false},realm:'supplier'},{session,projection:{_id:1}}))throw Error('供应商名称会与现有历史登录账号同名，请先核对主档');}
 if(p.id&&await db.collection('supplier_accounts').findOne({_id:p.id as any,realm:'supplier',loginName:{$exists:false}},{session,projection:{_id:1}})){
  const name=normalizeSupplierLoginName(data.name);if(!name)throw Error('已开通账号的供应商名称须为1—200字');
  await checkSupplierLoginAvailable(db,session,name,p.id);
  const pattern='^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$';
  if(await db.collection('users').findOne({username:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}))throw Error('供应商名称与内部登录名同名，请先区分账号名称');
  if(await db.collection('suppliers').findOne({_id:{$ne:p.id as any},name:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}))throw Error('供应商账号名称与其他供应商同名，请先核对主档');
 }
 const col=db.collection('suppliers');if(p.settlementTerms!==undefined){if(!['','cash','monthly'].includes(p.settlementTerms))throw Error('默认结算方式仅支持现付、月付或未设置');data.settlementTerms=p.settlementTerms;}if(p.id){if(typeof p.id!=='string'||!Number.isInteger(p.version))throw Error('版本格式错误');const previous=await col.findOne({_id:p.id as any,version:p.version},{session});if(!previous)throw Error('版本冲突，请刷新');const fixed=fixedSupplier(p.id);if(fixed&&data.name!==fixed.name)throw Error('固定供应商名称不可修改，请保留预置名称');if(!fixed&&data.name!==previous.name&&FIXED_SUPPLIERS.some(supplier=>supplier.name===data.name))throw Error('供应商名称与固定供应商冲突，请选择已有资料');if(Object.hasOwn(p,'supplierLabel'))data.supplierLabel=validateSupplierLabel(p.supplierLabel,previous.supplierLabel);const result=await col.updateOne({_id:p.id as any,version:p.version},{$set:data,$inc:{version:1}},{session});if(!result.matchedCount)throw Error('版本冲突，请刷新');return reply({ok:true,id:p.id});}
 if(Object.hasOwn(p,'supplierLabel'))data.supplierLabel=validateSupplierLabel(p.supplierLabel);
 const key=r.headers.get('Idempotency-Key');if(key&&(key.length>120||!key.trim()))throw Error('请求标识格式错误');
 const id=key?'supplier-'+createHash('sha256').update(user.id+':'+key).digest('hex'):randomUUID();
 const {updatedAt,updatedBy,...content}=data,creationHash=createHash('sha256').update(JSON.stringify(content)).digest('hex');
 const existing=await col.findOne({_id:id as any},{session});if(existing){if(existing.creationHash!==creationHash)throw Error('同一请求标识不能提交不同内容');return reply({ok:true,id,reused:true});}
 if(FIXED_SUPPLIERS.some(supplier=>supplier.name===data.name))throw Error('供应商名称与固定供应商冲突，请选择已有资料');
 await col.insertOne({...data,_id:id as any,version:1,createdAt:new Date(),...(key?{creationHash}:{})},{session});return reply({ok:true,id});
 });}catch(e){return reply({message:e instanceof Error?e.message:'保存失败'},e instanceof PermissionError?403:e instanceof Error&&/冲突|同一请求/.test(e.message)?409:400);}}

export const POST=observeRequestHandler('supplier','supplier.save',observedPOST);
