import test from 'node:test';
import assert from 'node:assert/strict';
import {hashSupplierPassword,verifySupplierPassword,validateSupplierPassword,normalizeSupplierLoginName,supplierCookie,supplierCookieName,supplierSessionToken,supplierActor,readSupplierJson,publicSupplierIdentity,loginSupplier,SupplierAuthError} from '../lib/supplier-auth';
import {verifyPassword} from '../lib/auth';

const origin='http://localhost:3000';
const request=(body:unknown,headers:Record<string,string>={})=>new Request(origin+'/api/supplier/auth',{method:'POST',headers:{Origin:origin,Host:'localhost:3000','Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});

test('supplier credentials use a distinct salted password format and bounded policy',()=>{
  const password='Supplier-Initial123';
  const first=hashSupplierPassword(password),second=hashSupplierPassword(password);
  assert.notEqual(first,second);
  assert.match(first,/^supplier-scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(verifySupplierPassword(password,first),true);
  assert.equal(verifySupplierPassword('wrong-password-123',first),false);
  assert.equal(verifyPassword(password,first),false,'employee password verifier cannot use a supplier hash');
  assert.equal(verifySupplierPassword(password,'bad:legacy-hash'),false);
  for(const value of ['short123','abcdefghijkl','123456789012','A1\n'+'.'.repeat(12),'A1'+'.'.repeat(127),{},null])assert(validateSupplierPassword(value));
  assert.equal(validateSupplierPassword('long passphrase 123'),null);
  assert.throws(()=>hashSupplierPassword('weak'),SupplierAuthError);
});

test('names support exact Chinese supplier display names without accepting nontext or controls',()=>{
  assert.equal(normalizeSupplierLoginName('  顽啤猴（供货）  '),'顽啤猴（供货）');
  assert.equal(normalizeSupplierLoginName('Terry 谭悦（酿造费用）'),'Terry 谭悦（酿造费用）');
  for(const value of ['',{},['name'],'name\u0000','x'.repeat(201)])assert.equal(normalizeSupplierLoginName(value),null);
});

test('supplier token parser never accepts employee cookie, duplicate cookies or an arbitrary bearer',async()=>{
  const token='supplier_'+'a'.repeat(64);
  const path=origin+'/api/supplier/auth';
  assert.equal(supplierSessionToken(new Request(path,{headers:{Cookie:`${supplierCookieName}=${token}`}})),token);
  assert.equal(supplierSessionToken(new Request(path,{headers:{Cookie:`taproom_session=${token}`}})),null);
  assert.equal(supplierSessionToken(new Request(path,{headers:{Cookie:`${supplierCookieName}=${'b'.repeat(64)}`}})),null);
  assert.equal(supplierSessionToken(new Request(path,{headers:{Cookie:`${supplierCookieName}=${token}; ${supplierCookieName}=${token}`}})),null);
  assert.equal(await supplierActor(new Request(path,{headers:{Cookie:'taproom_session=employee-token'}})),null,'internal cookie does not trigger a supplier database lookup');
  const cookie=supplierCookie(token,new Request('https://supplier.example/api/supplier/auth'));
  assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/Secure/);assert.match(cookie,/Max-Age=28800/);
  assert.match(supplierCookie('',new Request(path),0),/Max-Age=0/);
  assert.throws(()=>supplierCookie('untrusted; injected=1',new Request(path)));
});

test('public supplier identity has stable opaque scope, with no internal IDs or permission grants',()=>{
  const me={realm:'supplier' as const,supplierId:'fixed-supplier-001',memberId:'supplier-member-test',loginName:'member.login',supplierRole:'admin' as const,name:'演示供应商',mustChangePassword:true,passwordVersion:2,accountVersion:3,authSessionId:'secret-session-hash'};
  const before=publicSupplierIdentity(me),renamed=publicSupplierIdentity({...me,name:'新名称'});
  assert.equal(before.scopeId,renamed.scopeId);assert.notEqual(before.scopeId,publicSupplierIdentity({...me,memberId:'other-member'}).scopeId);assert.match(before.scopeId,/^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(before).sort(),['avatarUrl','loginName','logoUrl','memberId','mustChangePassword','name','role','scopeId']);
  assert.equal(publicSupplierIdentity({...me,legacyAccount:true,memberId:me.supplierId}).legacyScopeId!==undefined,true);assert.equal(publicSupplierIdentity({...me,legacyAccount:true}).legacyScopeId,undefined);
  assert(!JSON.stringify(before).includes(me.supplierId));assert(!JSON.stringify(before).includes(me.authSessionId));
});

test('auth mutation parser requires same-origin JSON, valid UTF-8, bounded actual bytes and object payload',async()=>{
  assert.deepEqual(await readSupplierJson(request({action:'logout'})),{action:'logout'});
  for(const input of [request({}, {Origin:'https://foreign.example'}),request({}, {'Content-Type':'text/plain'}),request('['),request('[]'),request('null')])await assert.rejects(()=>readSupplierJson(input),SupplierAuthError);
  await assert.rejects(()=>readSupplierJson(request({name:'中'.repeat(2000)})),(error:unknown)=>error instanceof SupplierAuthError&&error.status===413);
  const invalidUtf8=new Request(origin+'/api/supplier/auth',{method:'POST',headers:{Origin:origin,Host:'localhost:3000','Content-Type':'application/json'},body:new Uint8Array([0x7b,0xff,0x7d])});
  await assert.rejects(()=>readSupplierJson(invalidUtf8),(error:unknown)=>error instanceof SupplierAuthError&&error.status===400);
});

test('external login rejects injected identities and never offers a self-registration action',async()=>{
  await assert.rejects(()=>loginSupplier(request({}),{action:'login',supplierName:'供应商',password:'Supplier-Initial123',role:'admin'}),(error:unknown)=>error instanceof SupplierAuthError&&error.status===400);
  const {POST}=await import('../app/api/supplier/auth/route');
  const response=await POST(request({action:'setup',supplierName:'供应商',password:'Supplier-Initial123',role:'admin'}));
  assert.equal(response.status,400);assert.match((await response.json()).message,/主管理员开通/);
});
