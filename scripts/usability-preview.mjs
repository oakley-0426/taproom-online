#!/usr/bin/env node
// No automatic .env loading; explicitly approved service files stay in memory.
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {open,mkdir,readFile,writeFile,access} from 'node:fs/promises';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';
import {parseUsabilityPreviewArguments,loadUsabilityPreviewServices} from './usability-preview-config.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),directory=path.join(root,'.runtime/usability-preview'),record=path.join(directory,'app.json');
const port=3156,base=`http://127.0.0.1:${port}`,uri='mongodb://127.0.0.1:27068/?replicaSet=taproom-usability-preview-rs',database='taproom_usability_preview_v082';
const options=parseUsabilityPreviewArguments(process.argv.slice(2)),action=options.action;
await mkdir(directory,{recursive:true,mode:0o700});
let saved;try{saved=JSON.parse(await readFile(record,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
async function current(){try{const response=await fetch(base+'/api/usability-preview',{signal:AbortSignal.timeout(1500),cache:'no-store'});if(!response.ok)return null;return await response.json();}catch{return null;}}
const owned=data=>saved?.root===root&&saved?.port===port&&Number.isSafeInteger(saved?.pid)&&saved.pid>1&&saved?.instanceId===data?.instanceId;
if(action==='status'){const state=await current();console.log(owned(state)?JSON.stringify({url:base+'/preview-guide',version:state.version,services:state.services??null}):'此目录的体验版当前未运行；没有改变任何已有服务。');process.exit(0);}
if(action==='stop'){
 const state=await current();if(!owned(state))throw Error('未能确认当前端口属于本目录体验版，拒绝停止任何进程。');
 process.kill(saved.pid,'SIGTERM');console.log('已请求停止本目录体验应用；专属测试数据库与原有服务保留。');process.exit(0);
}
if(owned(await current())){console.log(`体验版已在运行，保持当前配置：${base}/preview-guide${options.approvedModelConfig||options.approvedVoiceConfig||options.approvedAsrConfig?'；新服务配置尚未加载，请先停止本体验实例再重新启动。':''}`);process.exit(0);}
for(const name of ['.env','.env.local','.env.production','.env.production.local'])try{await access(path.join(root,name));throw Error('独立体验目录不能包含真实环境配置。');}catch(error){if(error.code!=='ENOENT')throw error;}
await access(path.join(root,'.next/BUILD_ID'));
await new Promise((resolve,reject)=>{const socket=createServer();socket.once('error',()=>reject(Error('3156端口已占用，未停止或替换其他服务。')));socket.listen({host:'127.0.0.1',port},()=>socket.close(resolve));});
const clean={PATH:path.dirname(process.execPath)+path.delimiter+(process.env.PATH||''),...(process.env.HOME?{HOME:process.env.HOME}:{}),...(process.env.TMPDIR?{TMPDIR:process.env.TMPDIR}:{}),LANG:process.env.LANG||'zh_CN.UTF-8',MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',NEXT_TELEMETRY_DISABLED:'1',SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'};
const client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect();let exists;
try{const hello=await client.db('admin').command({hello:1});if(hello.setName!=='taproom-usability-preview-rs')throw Error('27068不是本体验版专属副本集。');const db=client.db(database);exists=await db.collection('store_meta').findOne({_id:'main'});if(exists){let ownership;try{ownership=JSON.parse(await readFile(path.join(directory,'database.json'),'utf8'));}catch{}if(ownership?.version!==1||ownership.database!==database||ownership.replicaSet!==hello.setName||ownership.synthetic!==true)throw Error('本目录没有对应的合成库归属记录，拒绝使用。');}}finally{await client.close();}
if(!exists){const seeded=spawnSync(process.execPath,['--import','tsx','scripts/seed-usability-preview.mts'],{cwd:root,env:clean,stdio:'inherit'});if(seeded.status!==0)throw Error('合成体验数据创建未完成。');}
const services=loadUsabilityPreviewServices(options);
const instanceId=randomUUID(),log=await open(path.join(directory,'app.log'),'a',0o600),child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...clean,...services.env,MONGODB_URI:uri,MONGODB_DB:database,APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false',USABILITY_PREVIEW_INSTANCE_ID:instanceId},detached:true,stdio:['ignore',log.fd,log.fd]});
child.unref();await log.close();await writeFile(record,JSON.stringify({root,port,pid:child.pid,instanceId,startedAt:new Date().toISOString()},null,2),{mode:0o600});saved={root,port,pid:child.pid,instanceId};
for(let n=0;n<120;n++){if(owned(await current())){console.log(`独立体验版已启动：${base}/preview-guide\n本机测试账号见 .runtime/usability-preview/ACCESS.md`);process.exit(0);}await new Promise(resolve=>setTimeout(resolve,250));}
throw Error('体验版未能在等待时间内就绪，请查看本目录 .runtime/usability-preview/app.log；原服务未改变。');
