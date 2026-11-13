import {preparationAutoSyncConfig,runPreparationAutoSync} from '../lib/preparation-sync';

// Configuration is supplied explicitly by the operator; this script never loads another instance's .env.
const settings=preparationAutoSyncConfig();
if(!settings.enabled){console.log('飞书后台自动同步未启用。');process.exit(0);}
const once=process.argv.includes('--once');
let stopping=false,timer:ReturnType<typeof setTimeout>|undefined,wake:(()=>void)|undefined;
const controller=new AbortController();
const stop=()=>{stopping=true;controller.abort();clearTimeout(timer);wake?.();};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
try{
  do{
    try{const status=await runPreparationAutoSync({signal:controller.signal});console.log(JSON.stringify({state:status.state,message:status.message,synced:status.synced||0,failures:status.failures||0}));if(once&&status.state==='failed')process.exitCode=1;}
    catch{console.error('飞书自动同步未完成，请检查授权和状态；下一轮会重试。');if(once)process.exitCode=1;}
    if(once||stopping)break;
    await new Promise<void>(resolve=>{wake=resolve;timer=setTimeout(resolve,settings.intervalSeconds*1000);});wake=undefined;
  }while(!stopping);
}finally{try{const {getClient}=await import('./mongo.mjs');await (await getClient()).close();}catch{/* No database connection was opened when configuration was incomplete. */}}
