import assert from 'node:assert/strict';
import {runtimeIdentity} from '../lib/runtime-identity';
const secret='SYNTHETIC_PRIVATE_CONFIGURATION',env={APP_DEPLOYMENT_ENV:'test',V084_DEVELOPMENT_SERVICE_MODE:'full',V084_DEVELOPMENT_BUILD_ID:'test-build',SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:secret,POSTER_COPY_ENABLED:'true',TAP_CONTROL_TENCENT_ENABLED:'true',TAP_CONTROL_ASR_SECRET_ID:'SYNTHETIC_ID',TAP_CONTROL_ASR_SECRET_KEY:'SYNTHETIC_ASR',TENCENT_SEARCHPRO_API_KEY:secret,TENCENT_TOKENHUB_API_KEY:secret};
const network=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Metadata must not call providers');};
try{
 const full=runtimeIdentity(env);assert.equal(full.environment,'test');assert.equal(full.buildId,'test-build');assert.equal(full.label,'完整功能测试版');assert.deepEqual(full.missingServices,[]);assert.equal(full.providerVerified,false);assert(!JSON.stringify(full).includes(secret));assert(!JSON.stringify(full).includes('SYNTHETIC_ID'));
 const production=runtimeIdentity({...env,APP_DEPLOYMENT_ENV:'production'});assert.equal(production.environment,'production');assert.equal(production.label,'完整功能正式版');assert.equal(production.serviceMode,'full');assert.deepEqual(production.services,full.services);assert.deepEqual(production.missingServices,full.missingServices);assert.equal(production.providerVerified,false);
 for(const environment of ['test','development','staging']){const candidate=runtimeIdentity({...env,APP_DEPLOYMENT_ENV:environment});assert.equal(candidate.environment,environment);assert.equal(candidate.label,'完整功能测试版');}
 assert.equal(runtimeIdentity({APP_DEPLOYMENT_ENV:'production',V084_DEVELOPMENT_SERVICE_MODE:'synthetic'}).label,'隔离合成验收');
 assert.equal(runtimeIdentity({APP_DEPLOYMENT_ENV:'production'}).label,'当前运行实例');
 const missing=runtimeIdentity({...env,TENCENT_SEARCHPRO_API_KEY:undefined});assert(missing.missingServices.includes('search'));assert.equal(missing.services.model,true);assert.equal(missing.services.image,true);
 const pro=runtimeIdentity({...env,SYSTEM_ASSISTANT_MODEL:'deepseek-v4-pro',SYSTEM_ASSISTANT_IMAGE_MODEL:'deepseek/deepseek-flash'});assert.equal(pro.model,'deepseek-v4-pro');assert.equal(pro.imageModel,'deepseek/deepseek-flash');assert.deepEqual(pro.missingServices,[]);assert.equal(pro.providerVerified,false);
 const kimi=runtimeIdentity({...env,SYSTEM_ASSISTANT_MODEL:'deepseek-v4-pro',SYSTEM_ASSISTANT_IMAGE_MODEL:'kimi-k3.1-pro'});assert.equal(kimi.model,'deepseek-v4-pro');assert.equal(kimi.imageModel,'kimi-k3.1-pro');assert.deepEqual(kimi.missingServices,[]);assert.equal(kimi.providerVerified,false);
 const textOnly=runtimeIdentity({...env,SYSTEM_ASSISTANT_MODEL:'deepseek-v4-pro'});assert.equal(textOnly.services.model,true);assert.equal(textOnly.services.image,false);assert.equal(textOnly.imageModel,null);assert(textOnly.missingServices.includes('image'));
 const synthetic=runtimeIdentity({APP_DEPLOYMENT_ENV:'test',V084_DEVELOPMENT_SERVICE_MODE:'synthetic'});assert.equal(synthetic.label,'隔离合成验收');assert(synthetic.missingServices.length);assert.equal(synthetic.services.model,false);
 assert.equal(runtimeIdentity({APP_DEPLOYMENT_ENV:'PRIVATE',V084_DEVELOPMENT_BUILD_ID:'../private'}).buildId,null);
 console.log('PASS public runtime identity: actual environment and capabilities, distinct synthetic label, no credentials or provider probes.');
}finally{globalThis.fetch=network;}
