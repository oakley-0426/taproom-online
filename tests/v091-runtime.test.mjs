import assert from 'node:assert/strict';
import {v084RuntimeProfile,matchesV084DatabaseEnvironment} from '../scripts/v084-development-settings.mjs';
import {v084Environment,parseV084Arguments,loadV084ApplicationServices} from '../scripts/v084-development.mjs';
const markers=[undefined,'refinement','operations','v091','v091-qa'];
for(const key of ['port','mongoPort','replicaSet','database','cookieName'])assert.equal(new Set(markers.map(marker=>v084RuntimeProfile(marker).settings[key])).size,markers.length,key+' must remain independent');
for(const marker of ['v091','v091-qa']){
 const env=v084Environment({PATH:'/synthetic/bin',MONGODB_URI:'never-inherit',SYSTEM_ASSISTANT_TOKENHUB_API_KEY:'never-copy',NODE_OPTIONS:'never-copy'},{V084_DATABASE_INSTANCE_ID:'synthetic-only'},marker);
 assert(matchesV084DatabaseEnvironment(env));
 for(const other of markers.filter(other=>other!==marker))assert(!matchesV084DatabaseEnvironment({...env,TAPROOM_PREPARATION_PROFILE:other}));
 assert.equal(env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY,undefined);assert.equal(env.NODE_OPTIONS,undefined);
 assert.throws(()=>parseV084Arguments(['prepare','--restore-backup','/synthetic/source.jsonl'],marker),'No restore from a prior operating database');
 let reads=0;
 for(const action of ['prepare','status','stop','stop-db'])assert.deepEqual(loadV084ApplicationServices({action},marker,()=>{reads++;throw Error('Unexpected credential read');}).env,{});
 assert.equal(reads,0);
}
console.log('PASS 0.9.1: all profile resources independent, no inherited secrets, no data restore, no credential reads outside application start.');
