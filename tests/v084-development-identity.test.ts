import assert from 'node:assert/strict';
import {v084Environment} from '../scripts/v084-development.mjs';

Object.assign(process.env,v084Environment({}, {V084_DEVELOPMENT_INSTANCE_ID:'synthetic-instance',V084_DEVELOPMENT_BUILD_ID:'synthetic-build'},'refinement'));
const {GET}=await import('../app/api/v084-development/route');
const baseline=await GET().json();
assert.deepEqual(baseline.services,{model:false,image:false,posterCopy:false,asr:false,search:false,research:false,feishu:false,feedback:false});
assert.equal(baseline.providerVerified,false);
Object.assign(process.env,{SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'dedicated',SYSTEM_ASSISTANT_MODEL:'deepseek/deepseek-flash',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'SYNTHETIC_MODEL',POSTER_COPY_ENABLED:'true',TAP_CONTROL_TENCENT_ENABLED:'true',TAP_CONTROL_ASR_SECRET_ID:'SYNTHETIC_ID',TAP_CONTROL_ASR_SECRET_KEY:'SYNTHETIC_ASR',TENCENT_SEARCHPRO_API_KEY:'SYNTHETIC_SEARCH',TENCENT_TOKENHUB_API_KEY:'SYNTHETIC_RESEARCH',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash'});
const active=await GET().json();assert.deepEqual(active.services,{model:true,image:true,posterCopy:true,asr:true,search:true,research:true,feishu:false,feedback:false});assert.equal(active.providerVerified,false);
for(const value of ['SYNTHETIC_MODEL','SYNTHETIC_ID','SYNTHETIC_ASR','SYNTHETIC_SEARCH','SYNTHETIC_RESEARCH'])assert(!JSON.stringify(active).includes(value));
process.env.TAP_CONTROL_TENCENT_ENABLED='false';assert.equal((await GET().json()).services.asr,false,'An explicit ASR shutdown is reflected immediately');
process.env.MONGODB_DB='unowned';assert.equal(GET().status,404,'Identity is never published for an unrelated database');
console.log('PASS runtime identity reports actual service configuration without calls or credentials.');
