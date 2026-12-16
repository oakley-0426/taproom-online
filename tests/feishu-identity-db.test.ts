import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
const uri=process.env.MONGODB_URI;
assert(uri&&['localhost','127.0.0.1','[::1]'].includes(new URL(uri).hostname),'explicit isolated loopback replica required');
process.env.MONGODB_DB='taproom_identity_'+randomUUID().replaceAll('-','');
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {resolveUser}=await import('../lib/authorization');
const {bindFeishuIdentity,feishuIdentityFingerprint,readFeishuIdentityWorkspace,resolveFeishuApplicant}=await import('../lib/feishu-identity');
const db=await getDb(),client=await getClient();
const env={FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'identity-db-'+randomUUID(),FEISHU_APP_SECRET:'synthetic',FEISHU_TENANT_KEY:'synthetic'};
const fingerprint=feishuIdentityFingerprint(env);
const fetcher:typeof fetch=async(input)=>{
 const url=new URL(String(input));
 if(url.hostname==='accounts.feishu.cn')return Response.json({code:0,access_token:'synthetic',expires_in:1800});
 if(url.pathname.endsWith('/scopes'))return Response.json({code:99991672,msg:'synthetic'});
 const openId=url.pathname.split('/').at(-1);
 return Response.json({code:0,data:{user:{open_id:openId,name:openId==='ou_one'?'陈远':'郭颖',en_name:openId==='ou_one'?'Chen Yuan':'Guo Ying',status:{is_activated:true,is_resigned:false}}}});
};
const options={env,fetcher};
const request=(userId:string,openId:string,version=0)=>({action:'bind',userId,openId,version,confirmed:true,appFingerprint:fingerprint});
const oldFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('real network forbidden');};
try{
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin'});
 for(const id of ['admin','u1','u2','reader'])await db.collection('users').insertOne({_id:id as any,username:id,displayName:id,role:id==='admin'?'admin':'staff',templateId:'readonly',allow:[],deny:[],passwordVersion:0});
 const admin=await resolveUser(db,await db.collection('users').findOne({_id:'admin' as any}));
 const reader=await resolveUser(db,await db.collection('users').findOne({_id:'reader' as any}));
 await test('缺通讯录权限仍返回系统账号与清晰状态',async()=>{
  const workspace=await readFeishuIdentityWorkspace(admin,{...options,directory:true});
  assert.equal(workspace.accounts.length,4);assert.equal(workspace.directory.ready,false);assert.match(workspace.directory.message,/通讯录读取权限/);
 });
 await test('绑定需管理员确认、应用指纹及正确版本，重试同一绑定幂等',async()=>{
  await assert.rejects(bindFeishuIdentity(reader,request('u1','ou_one'),options),/权限/);
  await assert.rejects(bindFeishuIdentity(admin,{...request('u1','ou_one'),confirmed:false},options),/明确确认/);
  await assert.rejects(bindFeishuIdentity(admin,{...request('u1','ou_one'),appFingerprint:'other'},options),/应用已变化/);
  await bindFeishuIdentity(admin,request('u1','ou_one'),options);
  assert.equal((await resolveFeishuApplicant('u1',db,undefined,env))?.openId,'ou_one');
  await bindFeishuIdentity(admin,request('u1','ou_one'),options);
  assert.equal(await db.collection('permission_audit').countDocuments({action:'employee.feishu.bind'}),1);
  await assert.rejects(bindFeishuIdentity(admin,request('u1','ou_two'),options),/已被更新/);
  await assert.rejects(bindFeishuIdentity(admin,request('u2','ou_one'),options),/关联其他系统账号/);
 });
 await test('解绑保留权限，再并发竞争同一飞书身份只允许一个成功',async()=>{
  await bindFeishuIdentity(admin,{action:'unbind',userId:'u1',version:1,confirmed:true,appFingerprint:fingerprint},options);
  assert.equal(await resolveFeishuApplicant('u1',db,undefined,env),undefined);
  const results=await Promise.allSettled([bindFeishuIdentity(admin,request('u1','ou_two',2),options),bindFeishuIdentity(admin,request('u2','ou_two',0),options)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(await db.collection('users').countDocuments({'feishuIdentity.openId':'ou_two'}),1);
  const u1=await db.collection('users').findOne({_id:'u1' as any});assert.deepEqual(u1!.allow,[]);assert.deepEqual(u1!.deny,[]);assert.equal(u1!.templateId,'readonly');assert.equal(u1!.passwordVersion,0);
 });
 await test('撤销管理员能力和停用目标均不能再绑定',async()=>{
  await db.collection('users').updateOne({_id:'reader' as any},{$set:{disabled:true}});
  await assert.rejects(bindFeishuIdentity(admin,request('reader','ou_one'),options),/启用/);
  await db.collection('store_meta').updateOne({_id:'main' as any},{$set:{owner:'somebody-else'}});
  await assert.rejects(bindFeishuIdentity(admin,request('reader','ou_one'),options),/权限|管理员/);
 });
}finally{globalThis.fetch=oldFetch;await db.dropDatabase();await client.close();}
