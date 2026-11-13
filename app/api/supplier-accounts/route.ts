import {hasAdministratorAccess} from '@/lib/permissions';
import {createHash} from 'node:crypto';
import {actor,sameOrigin} from '@/lib/auth';
import {authorizeCommit,audit,PermissionError} from '@/lib/authorization';
import {getDb,getClient} from '@/scripts/mongo.mjs';
import {hashSupplierPassword,verifySupplierPassword,validateSupplierPassword,revokeSupplierSessions,normalizeSupplierLoginName} from '@/lib/supplier-auth';
import {SupplierAuthError} from '@/lib/supplier-auth';
import {checkSupplierLoginAvailable} from '@/lib/supplier-members';
import {readPurchaseImportBody} from '@/lib/purchase-import-db';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
function view(account:any){return account?{id:String(account._id),loginName:account.loginName??'',enabled:!account.disabled,mustChangePassword:account.mustChangePassword===true,version:account.version,updatedAt:account.updatedAt}:null;}
export async function GET(request:Request){
 const user=await actor(request);if(!user)return reply({message:'请先登录主管理员账号'},401);if(!hasAdministratorAccess(user)||user.mustChangePassword)return reply({message:'仅主管理员可管理供应商账号'},403);
 try{
  const db=await getDb(),suppliers=await db.collection('suppliers').find({}).sort({name:1}).toArray(),accounts=await db.collection('supplier_accounts').find({realm:'supplier'}).sort({createdAt:1,_id:1}).toArray();
  const fresh=await actor(request);if(!fresh||!hasAdministratorAccess(fresh)||fresh.mustChangePassword)return reply({message:'主管理员权限已变化'},403);
  return reply({suppliers:suppliers.map((s:any)=>({id:String(s._id),name:s.name,status:s.status,version:s.version??0,account:view(accounts.find((a:any)=>a.supplierId===s._id))}))});
 }catch{return reply({message:'供应商账号暂时无法读取'},503);}
}
export async function POST(request:Request){
 if(!sameOrigin(request))return reply({message:'来源不匹配'},403);
 const user=await actor(request);if(!user)return reply({message:'请先登录'},401);if(!hasAdministratorAccess(user)||user.mustChangePassword)return reply({message:'仅主管理员可管理供应商账号'},403);
 try{
  if(!request.headers.get('content-type')?.startsWith('application/json'))return reply({message:'请提交JSON资料'},415);
  const input=JSON.parse((await readPurchaseImportBody(request,4000)).toString('utf8')),key=request.headers.get('Idempotency-Key');
  if(!key||!key.trim()||key.length>120||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['action','supplierId','supplierVersion','accountVersion','password','disabled','loginName','memberId'].includes(k)))return reply({message:'请求格式错误'},400);
  if(!['create','reset','disable'].includes(input.action)||typeof input.supplierId!=='string'||input.supplierId.length>150||!Number.isSafeInteger(input.supplierVersion)||input.supplierVersion<0)return reply({message:'请重新选择供应商'},400);
  if(input.action==='disable'&&typeof input.disabled!=='boolean')return reply({message:'请选择账号状态'},400);
  if(input.loginName!==undefined&&!normalizeSupplierLoginName(input.loginName))return reply({message:'登录账号须为1—200字，不能含控制字符'},400);
  if(input.memberId!==undefined&&(typeof input.memberId!=='string'||input.memberId.length>180))return reply({message:'成员编号无效'},400);
  if(input.action!=='disable'){const issue=validateSupplierPassword(input.password);if(issue)return reply({message:issue},400);}
  const passwordHash=input.action==='disable'?null:hashSupplierPassword(input.password),db=await getDb(),session=(await getClient()).startSession();
  try{
   const result=await session.withTransaction(async()=>{
    const fresh=await authorizeCommit(db,session,user,['supplier.edit']);if(!hasAdministratorAccess(fresh))throw new PermissionError('主管理员权限已撤销');
    // Contend with employee creation and supplier renames: cross-collection
    // name checks must not permit a concurrent pair of colliding identities.
    await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}},{session});
    const supplier=await db.collection('suppliers').findOne({_id:input.supplierId as any},{session});
    if(!supplier||(supplier.version??0)!==input.supplierVersion)throw Error('供应商资料已变化，请刷新后核对');
    const collection=db.collection('supplier_accounts'),id=input.action==='create'&&input.loginName!==undefined?'supplier-member-'+sha('initial:'+input.supplierId):input.memberId??input.supplierId,previous=await collection.findOne({_id:id as any,supplierId:input.supplierId},{session}),keyHash=sha(user.id+':'+key);
    if((input.action!=='disable'||input.disabled===false)&&input.loginName===undefined&&!previous?.loginName){
     const name=normalizeSupplierLoginName(supplier.name);if(!name)throw Error('供应商名称无法用于账号，请先核对主档');
     await checkSupplierLoginAvailable(db,session,name,id);
     const pattern='^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$';
     const matches=await db.collection('suppliers').find({name:{$regex:pattern,$options:'i'}},{session}).limit(2).toArray();if(matches.length!==1||String(matches[0]._id)!==input.supplierId)throw Error('存在同名供应商，请先由管理员核对主档');
     if(await db.collection('users').findOne({username:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}))throw Error('供应商名称与内部登录名同名，请先核对并区分账号名称');
    }
    if(input.action==='create'&&input.loginName!==undefined&&!previous)await checkSupplierLoginAvailable(db,session,normalizeSupplierLoginName(input.loginName)!);
    if(previous?.lastMutation?.keyHash===keyHash){
     const same=previous.lastMutation.action===input.action&&(input.loginName===undefined||previous.loginName===normalizeSupplierLoginName(input.loginName))&&(input.action==='disable'?previous.disabled===input.disabled:verifySupplierPassword(input.password,previous.passwordHash));
     if(!same)throw Error('同一请求标识不能提交不同内容');
     return {ok:true,reused:true,account:view(previous)};
    }
    if(input.action==='create'&&(previous||await collection.findOne({supplierId:input.supplierId},{session})))throw Error('该供应商账号已经开通，请刷新查看');
    if(input.action==='create'&&supplier.status!=='active')throw Error('暂停合作的供应商不能开通账号');
    if(input.action!=='create'&&(!previous||previous.realm!=='supplier'||previous.supplierId!==input.supplierId||previous.version!==input.accountVersion))throw Error('账号状态已变化，请刷新后核对');
    if(previous&&input.action==='reset'&&verifySupplierPassword(input.password,previous.passwordHash))throw Error('新密码不能与当前密码相同');
    const now=new Date(),version=(previous?.version??0)+1;
    const next={...(previous??{}),_id:id,supplierId:input.supplierId,realm:'supplier',...(input.action==='create'?{supplierRole:'admin',displayName:supplier.name,...(input.loginName!==undefined?{loginName:normalizeSupplierLoginName(input.loginName),loginKey:normalizeSupplierLoginName(input.loginName)!.toLocaleLowerCase('en-US')}:{})}:{}),version,updatedAt:now,updatedBy:user.id,lastMutation:{keyHash,action:input.action,at:now},...(input.action==='disable'?{disabled:input.disabled}:{passwordHash,passwordVersion:(previous?.passwordVersion??0)+1,mustChangePassword:true,disabled:false}),...(!previous?{createdAt:now,createdBy:user.id}:{})};
    await collection.replaceOne({_id:id as any,...(previous?{version:previous.version}:{})},next,{session,upsert:!previous});
    await revokeSupplierSessions(db,input.supplierId,session);
    await audit(db,session,fresh,'supplierAccount.'+input.action,input.supplierId,{accountVersion:version,disabled:next.disabled,mustChangePassword:next.mustChangePassword});
    return {ok:true,account:view(next)};
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
   return reply(result);
  }finally{await session.endSession();}
 }catch(error){if(error instanceof SupplierAuthError)return reply({message:error.message},error.status);if((error as any)?.code===11000)return reply({message:'登录账号已被使用'},409);const message=error instanceof PermissionError?error.message:error instanceof Error&&/变化|同一请求|已经开通|同名|暂停合作|不能与|无法用于账号/.test(error.message)?error.message:'账号操作未完成，请保留输入并刷新状态后重试';return reply({message},error instanceof PermissionError?403:/变化|同一请求|已经开通/.test(message)?409:400);}
}
