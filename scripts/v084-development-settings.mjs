// Fixed synthetic-runtime profiles shared by the launcher, seed and identity API.
// No file reads, credentials or process mutation occur here.
const defaults=Object.freeze({port:3157,mongoPort:27084,replicaSet:'taproom-v084-rs',database:'taproom_v084_development',cookieName:'taproom_v084_development_session'});
const refinement=Object.freeze({port:3158,mongoPort:27085,replicaSet:'taproom-preparation-refinement-rs',database:'taproom_preparation_refinement',cookieName:'taproom_preparation_refinement_session'});
const operations=Object.freeze({port:3159,mongoPort:27090,replicaSet:'taproom-v09-operations-rs',database:'taproom_v09_operations_test',cookieName:'taproom_v09_operations_test_session'});
const v091=Object.freeze({port:3169,mongoPort:27102,replicaSet:'taproom-v091-rs',database:'taproom_v091_local',cookieName:'taproom_v091_local_session'});
const v091qa=Object.freeze({port:3168,mongoPort:27101,replicaSet:'taproom-v091-qa-rs',database:'taproom_v091_qa',cookieName:'taproom_v091_qa_session'});
const v092qa=Object.freeze({port:3182,mongoPort:27104,replicaSet:'taproom-v092-qa-rs',database:'taproom_v092_qa',cookieName:'taproom_v092_qa_session'});
export function v084RuntimeProfile(marker){
 if(marker===undefined||marker==='')return {marker:undefined,directory:'v084-development',environment:'isolated-v084-development',settings:defaults};
 if(marker==='refinement')return {marker:'refinement',directory:'preparation-refinement',environment:'isolated-preparation-refinement',settings:refinement};
 if(marker==='operations')return {marker:'operations',directory:'v09-operations-test',environment:'isolated-v09-operations-test',settings:operations};
 if(marker==='v091')return {marker:'v091',directory:'v091-local',environment:'isolated-v091-local',settings:v091};
 if(marker==='v091-qa')return {marker:'v091-qa',directory:'v091-qa',environment:'isolated-v091-qa',settings:v091qa};
 if(marker==='v092-qa')return {marker:'v092-qa',directory:'v092-qa',environment:'isolated-v092-qa',settings:v092qa};
 throw Error('未知独立体验profile，拒绝更改运行归属。');
}
export function matchesV084DatabaseEnvironment(env,{requireInstanceId=true}={}){
 try{
  const {settings}=v084RuntimeProfile(env.TAPROOM_PREPARATION_PROFILE),uri=new URL(env.MONGODB_URI||'');
  return uri.protocol==='mongodb:'&&uri.hostname==='127.0.0.1'&&!uri.username&&!uri.password&&uri.port===String(settings.mongoPort)&&uri.searchParams.get('replicaSet')===settings.replicaSet&&env.APP_DEPLOYMENT_ENV==='test'&&env.MONGODB_DB===settings.database&&(!requireInstanceId||!!env.V084_DATABASE_INSTANCE_ID);
 }catch{return false;}
}
