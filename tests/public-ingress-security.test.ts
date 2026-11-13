import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sameOrigin} from '../lib/request-origin';
import {localSetupRequest,privateSupplierProxy,readBoundedJson,trustedClientKey} from '../lib/request-security';
import {supplierCookie} from '../lib/supplier-auth';
import {sessionCookie} from '../lib/auth';
import {applicationCsp} from '../lib/security-headers';
import {providerBudgetPolicy} from '../lib/provider-budget';
import {productionEnvironment} from '../scripts/production-start.mjs';
import {cloudTestBaseEnvironment} from '../scripts/cloud-test-start.mjs';

const host='test.naughtymonkey.cn', origin='https://'+host;
const forwarded={host,origin,'x-forwarded-host':host,'x-forwarded-proto':'https','x-forwarded-for':'192.0.2.34'};
const url='http://localhost:3002/api/auth';
process.env.APP_PUBLIC_ORIGIN=origin;
process.env.APP_TRUSTED_PROXY='true';
process.env.APP_SECURE_COOKIES='true';
process.env.APP_DEPLOYMENT_ENV='test';

test('HTTPS origin requires canonical authority and replaced forwarding headers',()=>{
 const valid=new Request(url,{headers:forwarded});
 assert(sameOrigin(valid));assert(!localSetupRequest(valid));assert.match(sessionCookie('fixture'),/; Secure$/);
 assert.match(trustedClientKey(valid)!,/^[0-9a-f]{64}$/);
 for(const change of [{origin:'https://foreign.invalid'},{host:'foreign.invalid'},{'x-forwarded-proto':'http'},{'x-forwarded-host':'localhost'}]){
  assert.equal(sameOrigin(new Request(url,{headers:{...forwarded,...change} as HeadersInit})),false);
 }
 assert.equal(trustedClientKey(new Request(url,{headers:{...forwarded,'x-forwarded-for':'1.1.1.1, 127.0.0.1'}})),null);
});

test('only the prior loopback proxy can write the private supplier API with its independent cookie',()=>{
 const privateHost='127.0.0.1:5123';
 const headers={host:privateHost,origin:'http://'+privateHost,'x-forwarded-host':privateHost,'x-forwarded-proto':'http','x-forwarded-port':'3082','x-forwarded-for':'127.0.0.1'};
 const supplier=(changes:Record<string,string>={})=>new Request(url.replace('/api/auth','/api/supplier/auth'),{headers:{...headers,...changes}});
 assert(sameOrigin(supplier()));assert(privateSupplierProxy(supplier()));assert.doesNotMatch(supplierCookie('',supplier(),0),/; Secure/);
 assert.match(supplierCookie('',new Request(url,{headers:forwarded}),0),/; Secure$/);
 assert(!sameOrigin(new Request(url,{headers})));
 const invalid:Record<string,string>[]=[{'x-forwarded-for':'198.51.100.42'},{'x-forwarded-port':'80'},{'x-forwarded-proto':'https'},{'x-forwarded-host':'other.invalid'},{host:'other.invalid'},{origin:'http://localhost:5123'}];
 for(const change of invalid){
  assert.equal(sameOrigin(supplier(change)),false);
 }
});

test('bounded JSON accepts only JSON objects within the encoded byte budget',async()=>{
 const req=(body:string,contentType='application/json')=>new Request(url,{method:'POST',headers:{'Content-Type':contentType},body});
 assert.deepEqual(await readBoundedJson(req('{"ok":true}'),16),{ok:true});
 await assert.rejects(readBoundedJson(req('[1]'),20),{status:400});
 await assert.rejects(readBoundedJson(req('{"酒":"酒"}'),10),{status:413});
 await assert.rejects(readBoundedJson(req('{}','text/plain'),4),{status:415});
});

test('page CSP accepts the generated script nonce and excludes inline executable attributes',()=>{
 const csp=applicationCsp('0123456789abcdef');
 assert.match(csp,/script-src 'self' 'nonce-0123456789abcdef';/);
 assert.match(csp,/frame-ancestors 'none'/);
 assert.throws(()=>applicationCsp("untrusted';script-src"));
});

test('production preflight enforces build identity, database isolation, complete secure configuration',()=>{
 const commit='a'.repeat(40),build={environment:'production',state:'clean',commit,release:commit,id:'build_id'};
 const source={MONGODB_DB:'taproom_production',MONGODB_URI:'mongodb://taproom_production_app:fixture@127.0.0.1:27017/taproom_production?authSource=taproom_production&replicaSet=rs0',
  APP_PUBLIC_ORIGIN:'https://main.synthetic.invalid',APP_TRUSTED_PROXY:'true',APP_SECURE_COOKIES:'true',APP_DEPLOYMENT_ENV:'production',APP_SESSION_COOKIE_NAME:'taproom_production_session',APP_SUPPLIER_SESSION_COOKIE_NAME:'taproom_production_supplier_session',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'};
 assert.equal(productionEnvironment(source,build).V084_DEVELOPMENT_SERVICE_MODE,'full');
 for(const change of [{APP_PUBLIC_ORIGIN:origin},{APP_PUBLIC_ORIGIN:'http://taproom.test'},{APP_SECURE_COOKIES:'false'},{APP_DEPLOYMENT_ENV:'test'},{MONGODB_DB:'taproom_test'},{MONGODB_URI:source.MONGODB_URI+'&tlsAllowInvalidCertificates=true'},{APP_SESSION_COOKIE_NAME:'taproom_cloud_test_session'},{USABILITY_PREVIEW_INSTANCE_ID:'1'},{NEXT_PUBLIC_SECRET:'fixture'},{TENCENT_RESEARCH_MODEL:'hy3'}]){
  assert.throws(()=>productionEnvironment({...source,...change},build));
 }
 assert.throws(()=>productionEnvironment(source,{...build,state:'dirty'}));
});

test('cloud HTTPS refuses missing Secure Cookie or proxy and refuses invalid budgets',()=>{
 const source={MONGODB_DB:'taproom_test',MONGODB_URI:'mongodb://taproom_test_app:fixture@127.0.0.1:27018/taproom_test?authSource=taproom_test&replicaSet=taproom-rs',APP_PUBLIC_ORIGIN:origin,APP_TRUSTED_PROXY:'true',APP_SECURE_COOKIES:'true',APP_DEPLOYMENT_ENV:'test',APP_SESSION_COOKIE_NAME:'taproom_cloud_test_session'};
 const env:Record<string,unknown>=cloudTestBaseEnvironment(source,'build');
 assert.equal(env.APP_PUBLIC_ORIGIN,origin);
 for(const change of [{APP_PUBLIC_ORIGIN:'https://other.invalid'},{APP_TRUSTED_PROXY:'false'},{APP_SECURE_COOKIES:'false'},{APP_PROVIDER_CONCURRENT:'0'}]){
  assert.throws(()=>cloudTestBaseEnvironment({...source,...change},'build'));
 }
 process.env.APP_PROVIDER_ACCOUNT_HOURLY='1';
 assert.equal(providerBudgetPolicy().accountHourly,1);
 process.env.APP_PROVIDER_ACCOUNT_HOURLY='unlimited';
 assert.throws(()=>providerBudgetPolicy());
 delete process.env.APP_PROVIDER_ACCOUNT_HOURLY;
});
