import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,unlinkSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {loadApprovedFeishuManualConfiguration,parseFeishuManualConfiguration} from '../scripts/local-trial-config.mjs';
import {parseCloudTestArguments,cloudTestServiceOptions,cloudTestBaseEnvironment,loadCloudTestServices,planCloudTestStart,cloudTestCookieName,readCloudTestBuildId} from '../scripts/cloud-test-start.mjs';

const record=()=>({schema:'taproom-cloud-test-services-v1',approvedFor:'taproom-test',inheritsFrom:'approved-cloud-test-source-reference',capabilities:['model','image','posterCopy','asr','search','research'],arguments:['--approved-model-config','/etc/taproom-test/services/model.conf','--approved-asr-config','/etc/taproom-test/services/asr.conf','--approved-search-config','/etc/taproom-test/services/search.conf','--enable-model','--model','deepseek/deepseek-flash','--research-model','deepseek/deepseek-flash']});
// Explicit synthetic in-memory fixtures; no source files, provider calls or database connection.
const source=()=>({APP_DEPLOYMENT_ENV:'test',MONGODB_DB:'taproom_test',MONGODB_URI:'mongodb://taproom_test_app:synthetic-fixture@127.0.0.1:27018/taproom_test?replicaSet=taproom-rs&authSource=taproom_test',APP_SECURE_COOKIES:'false',APP_SESSION_COOKIE_NAME:cloudTestCookieName});
const fixtureServices=()=>({env:{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',POSTER_COPY_ENABLED:'true',TAP_CONTROL_TENCENT_ENABLED:'true',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash'},status:{enabled:true,asrEnabled:true,searchEnabled:true,researchConfigured:true}});

test('only an explicit start is accepted; no status/stop/prepare or synthetic fallback',()=>{
 assert.deepEqual(parseCloudTestArguments(['start']),{action:'start'});
 for(const args of [[],['status'],['stop'],['prepare'],['start','--synthetic-services']])assert.throws(()=>parseCloudTestArguments(args));
});
test('selection pins independent cloud source scopes and both model choices',()=>{
 const options=cloudTestServiceOptions(record());
 assert.equal(options.approvedAsrConfig,'/etc/taproom-test/services/asr.conf');
 assert.equal(options.modelOverride,'deepseek/deepseek-flash');
 assert.equal(options.researchModelOverride,'deepseek/deepseek-flash');
 for(const field of ['inheritsFrom','approvedFor']){const v=record();delete v[field];assert.throws(()=>cloudTestServiceOptions(v));}
 const missing=record();missing.capabilities.pop();assert.throws(()=>cloudTestServiceOptions(missing));
 const extra=record();extra.key='synthetic-unallowed';assert.throws(()=>cloudTestServiceOptions(extra));
});
test('selection refuses local references, broad environment sources, duplicates and missing models',()=>{
 const local=record();local.arguments[1]='/Users/fixture/model.conf';assert.throws(()=>cloudTestServiceOptions(local));
 const broad=record();broad.arguments[4]='--approved-search-environment';assert.throws(()=>cloudTestServiceOptions(broad));
 const duplicate=record();duplicate.arguments.push('--model','hy3');assert.throws(()=>cloudTestServiceOptions(duplicate));
 const missing=record();missing.arguments.splice(-2);assert.throws(()=>cloudTestServiceOptions(missing));
 const escaping=record();escaping.arguments[1]='/etc/taproom-test/services/../model.conf';assert.throws(()=>cloudTestServiceOptions(escaping));
});
test('database identity and cookie stay fixed; inherited secrets and hooks are discarded',()=>{
 const base=cloudTestBaseEnvironment({...source(),SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'synthetic-unrelated',NODE_OPTIONS:'--require synthetic',TAPROOM_PREPARATION_PROFILE:'v091',FEISHU_APPROVAL_ENABLED:'true'},'fixture-build');
 assert.equal(base.MONGODB_DB,'taproom_test');assert.equal(base.V084_DEVELOPMENT_SERVICE_MODE,'full');assert.equal(base.V084_DEVELOPMENT_BUILD_ID,'fixture-build');
 assert.equal(base.FEISHU_APPROVAL_ENABLED,'false');
 for(const key of ['SYSTEM_ASSISTANT_TOKENHUB_API_KEY','NODE_OPTIONS','TAPROOM_PREPARATION_PROFILE'])assert.equal(base[key],undefined);
 for(const change of [{APP_DEPLOYMENT_ENV:'production'},{MONGODB_DB:'taproom_production'},{APP_SESSION_COOKIE_NAME:'taproom_session'},{MONGODB_URI:source().MONGODB_URI.replace('27018','27017')},{MONGODB_URI:source().MONGODB_URI.replace('taproom_test_app','taproom_app')},{MONGODB_URI:source().MONGODB_URI+'&proxyHost=synthetic.invalid'}])assert.throws(()=>cloudTestBaseEnvironment({...source(),...change},'fixture-build'));
});
test('source loading is after environment, build and complete selection gates',()=>{
 let reads=0,loads=0;
 const plan={root:'/synthetic',source:source(),readSelection:()=>{reads++;return record();},readBuildId:()=>'fixture-build',listFiles:()=>['package.json'],loadServices:()=>{loads++;return fixtureServices();}};
 assert.throws(()=>planCloudTestStart({...plan,source:{...source(),MONGODB_DB:'taproom_production'}}));assert.equal(reads,0);assert.equal(loads,0);
 assert.throws(()=>planCloudTestStart({...plan,listFiles:()=>['.env.local']}));assert.equal(reads,0);
 assert.throws(()=>planCloudTestStart({...plan,readSelection:()=>{const r=record();r.arguments.splice(-2);return r;}}));assert.equal(loads,0);
 const ready=planCloudTestStart(plan);assert.equal(reads,1);assert.equal(loads,1);assert.match(ready.selectionFingerprint,/^[a-f0-9]{64}$/);assert.equal(ready.env.APP_SESSION_COOKIE_NAME,cloudTestCookieName);
});
test('a missing capability fails instead of returning a partial full-mode plan',()=>{
 const incomplete=fixtureServices();incomplete.status.asrEnabled=false;
 assert.throws(()=>planCloudTestStart({root:'/synthetic',source:source(),readSelection:record,readBuildId:()=>'fixture-build',listFiles:()=>[],loadServices:()=>incomplete}),/语音转写/);
});
test('research model is explicitly pinned and cannot silently inherit old source model',()=>{
 const opts=cloudTestServiceOptions(record());let sourceRead=false;
 const configured=loadCloudTestServices(opts,{loadBase:()=>{const f=fixtureServices();return {env:f.env,status:{enabled:true,asrEnabled:true}};},loadSearch:()=>{sourceRead=true;return {env:{TENCENT_RESEARCH_MODEL:'hy3'},status:{searchEnabled:true,researchConfigured:true}};}});
 assert.equal(sourceRead,true);assert.equal(configured.env.TENCENT_RESEARCH_MODEL,'deepseek/deepseek-flash');
 assert.throws(()=>loadCloudTestServices(opts,{loadBase:()=>fixtureServices(),loadSearch:()=>({env:{},status:{searchEnabled:true,researchConfigured:false}})}),/研究/);
});

test('Build ID reads a real protected file and refuses a symlink or malformed value',{skip:typeof process.getuid!=='function'},()=>{
 const root=realpathSync(mkdtempSync(path.join(tmpdir(),'taproom-cloud-build-fixture-'))),dir=path.join(root,'.next'),file=path.join(dir,'BUILD_ID');
 try{
  mkdirSync(dir);writeFileSync(file,'fixture-build\n',{mode:0o600});assert.equal(readCloudTestBuildId(root),'fixture-build');
  unlinkSync(file);const other=path.join(root,'other');writeFileSync(other,'fixture-build',{mode:0o600});symlinkSync(other,file);assert.throws(()=>readCloudTestBuildId(root));
  unlinkSync(file);writeFileSync(file,'invalid build',{mode:0o600});assert.throws(()=>readCloudTestBuildId(root));
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('collection passes only an explicit non-secret instance opt-in',()=>{
 assert.equal(cloudTestBaseEnvironment(source(),'fixture-build').APP_OPERATIONS_OBSERVATION_ENABLED,undefined);
 assert.equal(cloudTestBaseEnvironment({...source(),APP_OPERATIONS_OBSERVATION_ENABLED:'true'},'fixture-build').APP_OPERATIONS_OBSERVATION_ENABLED,'true');
 assert.equal(cloudTestBaseEnvironment({...source(),APP_OPERATIONS_OBSERVATION_ENABLED:'false'},'fixture-build').APP_OPERATIONS_OBSERVATION_ENABLED,undefined);
});

const feishuSource = '/etc/taproom-test/services/feishu.conf';
const feishuFixture = [
 'FEISHU_APPROVAL_ENABLED=true', 'FEISHU_APP_ID=fixture-id', 'FEISHU_APP_SECRET=fixture-secret',
 'FEISHU_TENANT_KEY=fixture-tenant', 'FEISHU_PURCHASE_APPROVAL_CODE=purchase-fixture', 'FEISHU_PAYMENT_APPROVAL_CODE=payment-fixture',
].join('\n');

test('test service loads only the explicitly selected and protected manual Feishu source',()=>{
 let reads=0;
 const plan={
  root:'/synthetic',source:{...source(),FEISHU_APP_SECRET:'unapproved'},readSelection:record,
  readBuildId:()=>'fixture-build',listFiles:()=>[],loadServices:fixtureServices,
  loadFeishu:file=>{reads++;assert.equal(file,feishuSource);return parseFeishuManualConfiguration(feishuFixture);},
 };
 const legacy=planCloudTestStart(plan);
 assert.equal(legacy.env.FEISHU_APPROVAL_ENABLED,'false');
 assert.equal(legacy.env.FEISHU_APP_SECRET,undefined);
 for(const path of ['',feishuSource+'.bak','/etc/taproom/feishu.conf']) {
  assert.throws(()=>planCloudTestStart({...plan,source:{...plan.source,TAPROOM_TEST_FEISHU_CONFIG:path}}));
 }
 assert.equal(reads,0);
 const enabled={...plan,source:{...plan.source,TAPROOM_TEST_FEISHU_CONFIG:feishuSource}};
 const ready=planCloudTestStart(enabled);
 assert.equal(reads,1);
 assert.equal(ready.env.FEISHU_APPROVAL_ENABLED,'true');
 assert.equal(ready.env.FEISHU_APP_SECRET,'fixture-secret');
 assert.equal(ready.env.FEISHU_AUTO_SYNC_ENABLED,undefined);
 assert.equal(ready.env.TAPROOM_TEST_FEISHU_CONFIG,undefined);
 assert.notEqual(ready.selectionFingerprint,legacy.selectionFingerprint);
 assert.throws(()=>planCloudTestStart({...enabled,loadFeishu:()=>{throw Error('private-input');}}),error=>error.message.includes('飞书')&&!error.message.includes('private-input'));
});

test('manual Feishu source accepts the nine scoped settings and rejects incomplete or unrelated selections',()=>{
 const optional='\nFEISHU_APPROVAL_ALLOW_SIGNED_CDN=true\nFEISHU_APPROVAL_DNS=cloudflare\nFEISHU_APPROVAL_DOWNLOAD_HOSTS=';
 assert.equal(Object.keys(parseFeishuManualConfiguration(feishuFixture+optional).env).length,9);
 for(const input of [
  feishuFixture.replace('ENABLED=true','ENABLED=false'),feishuFixture.replace('ID=fixture-id','ID='),
  feishuFixture.replace('SECRET=fixture-secret','SECRET='),feishuFixture.replace('payment-fixture','purchase-fixture'),
  feishuFixture+'\nFEISHU_AUTO_SYNC_ENABLED=true',feishuFixture+'\nNODE_OPTIONS=--inspect',
  feishuFixture+'\nFEISHU_APP_SECRET=duplicate',feishuFixture+'\nFEISHU_APPROVAL_DNS=invalid',
  feishuFixture+'\nFEISHU_APPROVAL_DOWNLOAD_HOSTS=https://invalid.example',
 ])assert.throws(()=>parseFeishuManualConfiguration(input));
});

test('manual Feishu loader reads synthetic private file and fails closed for symlinks',{skip:typeof process.getuid!=='function'},()=>{
 const dir=realpathSync(mkdtempSync(path.join(tmpdir(),'taproom-feishu-test-source-')));
 try {
  const file=path.join(dir,'feishu.conf');
  writeFileSync(file,feishuFixture,{mode:0o600});
  assert.equal(loadApprovedFeishuManualConfiguration(file).env.FEISHU_APPROVAL_ENABLED,'true');
  const link=path.join(dir,'linked.conf');
  symlinkSync(file,link);
  assert.throws(()=>loadApprovedFeishuManualConfiguration(link));
 } finally {rmSync(dir,{recursive:true,force:true});}
});
