import assert from 'node:assert/strict';
import test from 'node:test';
import {feishuIdentityClient,feishuIdentityFingerprint,resolveFeishuApplicant,requireFeishuIdentityAdministrator} from '../lib/feishu-identity';
import {uniqueFeishuCandidate,normalizeIdentityName} from '../lib/feishu-identity-matching';
const env={FEISHU_APPROVAL_ENABLED:'true',FEISHU_APP_ID:'identity-synthetic',FEISHU_APP_SECRET:'synthetic',FEISHU_TENANT_KEY:'synthetic'};
const person={openId:'ou_chenyuan',name:'陈远',englishName:'Chen Yuan',available:true};
test('姓名候选仅接受两侧唯一的明确姓名或英文名，不做模糊拼音猜测',()=>{
 const account={name:'陈远',username:'chenyuan'};
 assert.equal(uniqueFeishuCandidate(account,[account],[person])?.openId,person.openId);
 const loginOnly={name:'chenyuan',username:'chenyuan'};
 assert.equal(uniqueFeishuCandidate(loginOnly,[loginOnly],[person])?.openId,person.openId);
 assert.equal(normalizeIdentityName(' Chen-Yuan '),'chenyuan');
 assert.equal(uniqueFeishuCandidate(account,[account],[person,{...person,openId:'ou_other'}]),undefined);
 assert.equal(uniqueFeishuCandidate(account,[account,{name:'陈远',username:'other'}],[person]),undefined);
 assert.equal(uniqueFeishuCandidate({name:'cy',username:'cy'},[{name:'cy',username:'cy'}],[person]),undefined);
 assert.equal(uniqueFeishuCandidate(account,[account],[{...person,available:false}]),undefined);
});
test('持久映射要求同应用租户、启用内部账号且没有重复绑定',async()=>{
 const identity={openId:person.openId,name:person.name,appFingerprint:feishuIdentityFingerprint(env)};
 let user:any={_id:'u1',role:'staff',feishuIdentity:identity},duplicate:any=null;
 const db:any={collection:()=>({findOne:async(q:any)=>q._id&&typeof q._id==='object'?duplicate:user})};
 assert.deepEqual(await resolveFeishuApplicant('u1',db,undefined,env),identity);
 assert.equal(await resolveFeishuApplicant('u1',db,undefined,{...env,FEISHU_APP_ID:'other'}),undefined);
 assert.equal(await resolveFeishuApplicant('u1',db,undefined,{...env,FEISHU_TENANT_KEY:'other'}),undefined);
 user.disabled=true;assert.equal(await resolveFeishuApplicant('u1',db,undefined,env),undefined);
 user.disabled=false;user.realm='supplier';assert.equal(await resolveFeishuApplicant('u1',db,undefined,env),undefined);
 delete user.realm;duplicate={_id:'u2'};assert.equal(await resolveFeishuApplicant('u1',db,undefined,env),undefined);
 assert.equal(await resolveFeishuApplicant('',db,undefined,env),undefined);
});
test('管理员且具备员工查看/维护权限才可关联，普通账号不能凭员工权限代绑',()=>{
 const base:any={permissions:['employee.view','employee.grant'],mustChangePassword:false};
 assert.throws(()=>requireFeishuIdentityAdministrator(base),/管理员/);
 assert.doesNotThrow(()=>requireFeishuIdentityAdministrator({...base,isOwner:true}));
 assert.throws(()=>requireFeishuIdentityAdministrator({...base,isOwner:true,mustChangePassword:true}),/修改初始密码/);
 assert.throws(()=>requireFeishuIdentityAdministrator({...base,isOwner:true,permissions:['employee.view']}),/权限/);
});
test('通讯录客户端仅取应用可见用户，验证 open_id 与停用状态，缺字段权限明确失败',async()=>{
 let mode='ok';const requests:string[]=[];
 const fetcher:typeof fetch=async(input,init)=>{
  const url=new URL(String(input));
  if(url.hostname==='accounts.feishu.cn')return Response.json({code:0,access_token:'synthetic-identity-token',expires_in:3600});
  assert.equal(url.origin,'https://open.feishu.cn');assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');
  assert.equal(url.searchParams.get('user_id_type'),'open_id');requests.push(url.pathname);
  if(mode==='denied')return Response.json({code:99991672,msg:'synthetic'});
  if(url.pathname.endsWith('/scopes'))return Response.json({code:0,data:{user_ids:['ou_chenyuan'],department_ids:[],has_more:false}});
  return Response.json({code:0,data:{user:{open_id:mode==='wrong'?'ou_else':'ou_chenyuan',name:mode==='nameless'?undefined:'陈远',en_name:'Chen Yuan',status:{is_activated:mode!=='inactive',is_resigned:false}}}});
 };
 const client=feishuIdentityClient(env,fetcher);
 assert.deepEqual(await client.listPeople(),[person]);assert.deepEqual(await client.readPerson('ou_chenyuan'),person);
 mode='inactive';await assert.rejects(client.readPerson('ou_chenyuan'),/停用|未激活/);
 mode='wrong';await assert.rejects(client.readPerson('ou_chenyuan'),/不一致/);
 mode='nameless';await assert.rejects(client.readPerson('ou_chenyuan'),/获取用户基本信息/);
 mode='denied';await assert.rejects(client.listPeople(),/通讯录读取权限/);
 const count=requests.length;await assert.rejects(client.readPerson('chenyuan'),/有效/);assert.equal(requests.length,count);
});
