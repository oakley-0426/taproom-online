import {hasAdministratorAccess} from '@/lib/permissions';
import {actor} from '@/lib/auth';
import {PermissionError,requirePermissions} from '@/lib/authorization';
import {readStoreWithRelated} from '@/db/store';
import {analyticsFilter,buildSystemAnalytics,type AnalyticsSources} from '@/lib/system-analytics';
import {systemManagementReadPermissions} from '@/lib/system-navigation';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const required=systemManagementReadPermissions;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const iso=(value:unknown)=>value instanceof Date?value.toISOString():typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():'';
async function owner(request:Request){const user=await actor(request);if(!user)return null;if(!hasAdministratorAccess(user)||user.mustChangePassword)throw new PermissionError('仅完成改密的主管理员可查看系统管理');requirePermissions(user,required);return user;}
export async function GET(request:Request){
 try{
  const user=await owner(request);if(!user)return reply({message:'请先登录主管理员账号'},401);
  const query=new URL(request.url).searchParams;
  let filter;try{if([...query.keys()].some(key=>!['from','to'].includes(key))||query.getAll('from').length>1||query.getAll('to').length>1)throw Error('查询参数不正确');filter=analyticsFilter(query.get('from'),query.get('to'));}catch(error){return reply({message:(error as Error).message},400);}
  const snapshot=await readStoreWithRelated(user.id,async(db,session,snapshot):Promise<AnalyticsSources>=>{
   // Sequential reads share one snapshot. Projections prevent credential material
   // from entering the read model, even temporarily.
   const suppliers=await db.collection('suppliers').find({},{session,projection:{name:1,status:1}}).toArray();
   const users=await db.collection('users').find({realm:{$ne:'supplier'},role:{$ne:'supplier'}},{session,projection:{username:1,displayName:1,templateId:1,accountType:1,role:1,disabled:1,mustChangePassword:1,lastLoginAt:1}}).toArray();
   const accounts=await db.collection('supplier_accounts').find({realm:'supplier'},{session,projection:{supplierId:1,disabled:1,mustChangePassword:1}}).toArray();
   const submissions=await db.collection('supplier_intake_submissions').find({realm:'supplier'},{session,projection:{supplierId:1,supplierNameSnapshot:1,status:1,createdAt:1,version:1,'items.fields.beerName':1,documentIds:1,'review.purchaseSourceIds':1}}).toArray();
   return {
    suppliers:suppliers.map(row=>({id:String(row._id),name:String(row.name||''),status:String(row.status||'unknown')})),
    internalAccounts:users.map(row=>({id:String(row._id),name:String(row.displayName||row.username||''),username:String(row.username||''),templateId:row.accountType==='developer'?'developer':String(row._id)===snapshot.state.owner?(row.role==='admin'?'owner':'legacy-owner'):String(row.templateId||(row.role==='admin'?'legacy-admin':'legacy-staff')),disabled:row.disabled===true,mustChangePassword:row.mustChangePassword===true,lastLoginAt:iso(row.lastLoginAt)||null})),
    supplierAccounts:accounts.map(row=>({supplierId:String(row.supplierId),disabled:row.disabled===true,mustChangePassword:row.mustChangePassword===true})),
    submissions:submissions.map(row=>({id:String(row._id),supplierId:String(row.supplierId),supplierNameSnapshot:String(row.supplierNameSnapshot||''),status:String(row.status||'unknown'),createdAt:iso(row.createdAt),version:Number.isSafeInteger(row.version)?row.version:0,itemCount:Array.isArray(row.items)?row.items.length:0,documentCount:Array.isArray(row.documentIds)?row.documentIds.length:0,purchaseSourceIds:Array.isArray(row.review?.purchaseSourceIds)?row.review.purchaseSourceIds.filter((id:unknown)=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)):[]})),
   };
  });
  const fresh=await owner(request);if(!fresh||fresh.id!==user.id||fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion)throw new PermissionError('账号或权限已变化，请重新读取');
  return reply(buildSystemAnalytics(snapshot.state,snapshot.revision,snapshot.related,filter));
 }catch(error){if(error instanceof PermissionError)return reply({message:error.message},403);return reply({message:'系统数据暂时无法读取，请检查数据库状态后重试'},503);}
}
