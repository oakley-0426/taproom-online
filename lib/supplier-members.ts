import {createHash} from 'node:crypto';
import type {ClientSession,Db} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {normalizeSupplierLoginName,validateSupplierPassword,hashSupplierPassword,verifySupplierPassword,requireSupplierAdmin,supplierActor,authorizeSupplierCommit,revokeSupplierMemberSessions,readSupplierJson,SupplierAuthError,supplierRoleOf,type SupplierAccount} from './supplier-auth';
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
export const memberView=(account:any)=>({id:String(account._id),loginName:account.loginName??'',displayName:account.displayName??account.loginName??'',role:account.supplierRole??'admin',enabled:account.disabled===false,mustChangePassword:account.mustChangePassword===true,version:account.version,updatedAt:account.updatedAt});
export const memberReply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export function memberFailure(error:unknown){return memberReply({message:error instanceof SupplierAuthError?error.message:'成员操作未完成，请保留输入后重试'},error instanceof SupplierAuthError?error.status:503);}
export async function checkSupplierLoginAvailable(db:Db,session:ClientSession,name:string,exceptId?:string){
 const key=name.toLocaleLowerCase('en-US'),pattern='^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$';
 await db.collection('store_meta').updateOne({_id:'main' as any},{$inc:{supplierMasterFence:1}},{session});
 if(await db.collection('users').findOne({username:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}))throw new SupplierAuthError('供应商账号与内部登录名同名，请使用其他登录账号',400);
 if(await db.collection('supplier_accounts').findOne({_id:{$ne:exceptId as any},realm:'supplier',loginKey:key},{session,projection:{_id:1}}))throw new SupplierAuthError('登录账号已被使用',400);
 const masters=await db.collection('suppliers').find({name:{$regex:pattern,$options:'i'}},{session,projection:{_id:1}}).toArray();
 if(masters.length&&await db.collection('supplier_accounts').findOne({_id:{$ne:exceptId as any},supplierId:{$in:masters.map(master=>String(master._id))},loginName:{$exists:false}},{session,projection:{_id:1}}))throw new SupplierAuthError('登录账号与已有供应商账号同名',400);
}
export async function listSupplierMembers(request:Request){try{const me=await requireSupplierAdmin(request),db=await getDb(),members=await db.collection('supplier_accounts').find({realm:'supplier',supplierId:me.supplierId},{projection:{passwordHash:0,lastMutation:0,avatar:0}}).sort({createdAt:1}).toArray();const fresh=await requireSupplierAdmin(request);if(fresh.authSessionId!==me.authSessionId||fresh.accountVersion!==me.accountVersion)throw new SupplierAuthError('登录已变化');return memberReply({members:members.map((account:any)=>({...memberView(account),loginName:account.loginName??me.name})),currentMemberId:me.memberId});}catch(error){return memberFailure(error);}}
export async function mutateSupplierMember(request:Request){try{
 const me=await requireSupplierAdmin(request),input=await readSupplierJson(request),key=request.headers.get('Idempotency-Key');
 if(!key||key.length>120||!key.trim()||Object.keys(input).some(k=>!['action','memberId','accountVersion','loginName','displayName','role','password','disabled'].includes(k))||!['create','update','reset','disable'].includes(String(input.action)))throw new SupplierAuthError('请求格式不正确',400);
 const create=input.action==='create',name=create?normalizeSupplierLoginName(input.loginName):null;
 if(create&&!name)throw new SupplierAuthError('登录账号须为1—200字，不能含控制字符',400);
 if((create||input.action==='update')&&!['admin','operator'].includes(String(input.role)))throw new SupplierAuthError('请选择管理员或运营角色',400);
 if((create||input.action==='update')&&(typeof input.displayName!=='string'||!input.displayName.trim()||input.displayName.length>80))throw new SupplierAuthError('成员姓名须为1—80字',400);
 if(input.action==='disable'&&typeof input.disabled!=='boolean')throw new SupplierAuthError('请选择账号状态',400);
 if(!create&&(typeof input.memberId!=='string'||input.memberId.length>180||!Number.isSafeInteger(input.accountVersion)))throw new SupplierAuthError('请重新选择成员',400);
 if(create||input.action==='reset'){const issue=validateSupplierPassword(input.password);if(issue)throw new SupplierAuthError(issue,400);}
 const id=create?'supplier-member-'+sha(me.supplierId+':'+key):String(input.memberId),keyHash=sha(me.memberId+':'+key),fingerprint=sha(key+':'+JSON.stringify(input)),passwordHash=create||input.action==='reset'?hashSupplierPassword(input.password as string):undefined,db:Db=await getDb(),session=(await getClient()).startSession();
 try{const result=await session.withTransaction(async()=>{
  await authorizeSupplierCommit(db,session,me,{role:'admin'});
  const collection=db.collection<SupplierAccount>('supplier_accounts'),previous:any=await collection.findOne({_id:id,supplierId:me.supplierId,realm:'supplier'},{session});
  if(previous?.lastMutation?.keyHash===keyHash){if(previous.lastMutation.fingerprint!==fingerprint)throw new SupplierAuthError('同一请求标识不能提交不同内容',409);return {ok:true,reused:true,member:memberView(previous)};}
  if(create){if(previous)throw new SupplierAuthError('成员已存在，请刷新核对',409);await checkSupplierLoginAvailable(db,session,name!);}
  else if(!previous||previous.version!==input.accountVersion)throw new SupplierAuthError('成员状态已变化，请刷新核对',409);
  if(previous&&input.action==='reset'&&verifySupplierPassword(input.password as string,previous.passwordHash))throw new SupplierAuthError('新密码不能与当前密码相同',400);
  const now=new Date(),next:any={...(previous??{}),_id:id,supplierId:me.supplierId,realm:'supplier',version:(previous?.version??0)+1,updatedAt:now,updatedBy:me.memberId,lastMutation:{keyHash,fingerprint,action:input.action,at:now},...((create||input.action==='update')?{displayName:(input.displayName as string).trim(),supplierRole:input.role}:{}),...(create?{loginName:name,loginKey:name!.toLocaleLowerCase('en-US'),createdAt:now,createdBy:me.memberId}:{}),...((create||input.action==='reset')?{passwordHash,passwordVersion:(previous?.passwordVersion??0)+1,mustChangePassword:true,disabled:false}:{}),...(input.action==='disable'?{disabled:input.disabled}:{})};
  if(previous&&previous.disabled===false&&supplierRoleOf(previous)==='admin'&&(next.disabled||next.supplierRole==='operator')){
   const remaining=await collection.countDocuments({_id:{$ne:id},supplierId:me.supplierId,realm:'supplier',disabled:false,$or:[{supplierRole:'admin'},{supplierRole:{$exists:false}}]},{session});
   if(!remaining)throw new SupplierAuthError('至少保留一名启用的供应商管理员',400);
  }
  if(create&&await collection.countDocuments({supplierId:me.supplierId},{session})>=100)throw new SupplierAuthError('本供应商成员已达100名上限',400);
  await collection.replaceOne({_id:id,...(previous?{version:previous.version}:{})},next,{session,upsert:!previous});
  await revokeSupplierMemberSessions(db,me.supplierId,id,session);
  return {ok:true,member:memberView(next)};
 },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});return memberReply(result);}finally{await session.endSession();}
 }catch(error){if((error as any)?.code===11000)return memberReply({message:'登录账号已被使用'},409);return memberFailure(error);}}
