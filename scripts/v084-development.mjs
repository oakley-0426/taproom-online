#!/usr/bin/env node
// Dedicated synthetic runtimes. Approved model files are read only for a new
// explicitly configured app start; dotenv and business configuration are excluded.
import {spawn,spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,openSync,closeSync,readFileSync,writeFileSync,renameSync,unlinkSync,realpathSync,readdirSync} from 'node:fs';
import {createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {MongoClient} from 'mongodb';
import {v084RuntimeProfile} from './v084-development-settings.mjs';
import {loadUsabilityPreviewServices,parseUsabilityPreviewArguments} from './usability-preview-config.mjs';
import {parseModelConfiguration,parseAsrConfiguration,parseSearchConfiguration,asrConfigurationKeys,searchConfigurationKeys,supportedModelNames,supportedImageModelNames,loadApprovedSearchConfiguration,loadApprovedSearchEnvironmentConfiguration} from './local-trial-config.mjs';
import {requireApplicationServices,requireApplicationServiceSelection,verifyReusableApplication} from './application-service-policy.mjs';
import {savedOperationsArguments} from './v09-start-options.mjs';

const root=realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
const profile=v084RuntimeProfile(process.env.TAPROOM_PREPARATION_PROFILE);
export const v084Settings=profile.settings;
const directory=path.join(root,'.runtime',profile.directory),dbPath=path.join(directory,'mongo-data');
const base=`http://127.0.0.1:${v084Settings.port}`,uri=`mongodb://127.0.0.1:${v084Settings.mongoPort}/?replicaSet=${v084Settings.replicaSet}&directConnection=true`;
const files={app:path.join(directory,'app.json'),mongo:path.join(directory,'mongo.json'),owner:path.join(directory,'mongo-directory.json'),database:path.join(directory,'database.json'),lock:path.join(directory,'launcher.lock'),services:path.join(directory,'start-options.json')};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function need(condition,message){if(!condition)throw Error(message);}

export function parseV084Arguments(argv,marker=profile.marker){
 const selected=v084RuntimeProfile(marker);
 need(Array.isArray(argv)&&argv.every(value=>typeof value==='string'),'运行参数无效。');
 const action=argv[0]??'status';
 need(['prepare','start','status','stop','stop-db','help'].includes(action),'用法：v084-development.mjs prepare|start|status|stop|stop-db [--mongod 公开二进制绝对路径]');
 let mongod,approvedSearchConfig,approvedSearchEnvironment,researchModelOverride,restoreBackupFile,syntheticServices=false;const serviceArguments=[];
 for(let i=1;i<argv.length;){
  const flag=argv[i++];
  if(flag==='--synthetic-services'){need(action==='start'&&!syntheticServices,'隔离合成模式仅适用于一次明确start。');syntheticServices=true;continue;}
  if(flag==='--restore-backup'){
   need(selected.marker==='operations'&&['prepare','start'].includes(action)&&!restoreBackupFile&&typeof argv[i]==='string'&&path.isAbsolute(argv[i])&&!/[\u0000-\u001f\u007f]/.test(argv[i])&&path.resolve(argv[i])===argv[i],'备份恢复仅用于0.9运营测试版的首次prepare/start，需明确一次绝对路径。');
   restoreBackupFile=argv[i++];continue;
  }
  if(flag==='--mongod'){
   need(['prepare','start'].includes(action)&&!mongod&&typeof argv[i]==='string'&&path.isAbsolute(argv[i])&&!/[\u0000-\u001f\u007f]/.test(argv[i]),'仅prepare/start接受一次 --mongod 绝对路径。');
   mongod=argv[i++];continue;
  }
  const modelFlag=['--approved-model-config','--approved-voice-config','--enable-model','--model','--image-model'].includes(flag),extendedFlag=['--approved-asr-config','--approved-search-config','--approved-search-environment','--research-model'].includes(flag);
  need(action==='start'&&(modelFlag||extendedFlag),'联网来源和型号仅用于明确的新应用start。');
  if(flag==='--research-model'){need(researchModelOverride===undefined&&supportedModelNames.includes(argv[i]),'研究模型覆盖须显式选择一次支持的型号。');researchModelOverride=argv[i++];continue;}
  if(flag==='--approved-search-config'||flag==='--approved-search-environment'){
   const file=argv[i++];need(!approvedSearchConfig&&!approvedSearchEnvironment&&typeof file==='string'&&path.isAbsolute(file)&&path.resolve(file)===file&&!/[\u0000-\u001f\u007f]/.test(file),'搜索配置须为一次明确的绝对路径。');if(flag==='--approved-search-config')approvedSearchConfig=file;else approvedSearchEnvironment=file;continue;
  }
  serviceArguments.push(flag);
  if(flag!=='--enable-model'){
   need(typeof argv[i]==='string'&&!argv[i].startsWith('--'),'配置参数缺少绝对路径。');serviceArguments.push(argv[i++]);
  }
 }
 need(researchModelOverride===undefined||!!(approvedSearchConfig||approvedSearchEnvironment),'研究模型覆盖需要明确的搜索来源。');
 need(!syntheticServices||!serviceArguments.length&&!approvedSearchConfig&&!approvedSearchEnvironment&&researchModelOverride===undefined,'隔离合成模式不得同时指定真实联网来源。');
 const restoration={...(restoreBackupFile?{restoreBackupFile}:{}),...(syntheticServices?{syntheticServices:true}:{})};
 if(serviceArguments.length||approvedSearchConfig||approvedSearchEnvironment){const services=parseUsabilityPreviewArguments(['start',...serviceArguments]);return {action,mongod,approvedModelConfig:services.approvedModelConfig,approvedVoiceConfig:services.approvedVoiceConfig,approvedAsrConfig:services.approvedAsrConfig,approvedSearchConfig,approvedSearchEnvironment,researchModelOverride,enableModel:services.enableModel,modelOverride:services.modelOverride,...(services.imageModelOverride===undefined?{}:{imageModelOverride:services.imageModelOverride}),...restoration};}
 return {action,mongod,...restoration};
}

export function v084Environment(source={},extra={},marker=profile.marker){
 const selected=v084RuntimeProfile(marker),settings=selected.settings;
 // Explicit allowlist excludes inherited tokens, preload hooks and all other DB/service settings.
 const inherited=Object.fromEntries(['PATH','HOME','TMPDIR','LANG'].filter(key=>typeof source[key]==='string').map(key=>[key,source[key]]));
 const allowed=['V084_DEVELOPMENT_INSTANCE_ID','V084_DEVELOPMENT_BUILD_ID','V084_DATABASE_INSTANCE_ID','V084_DEVELOPMENT_SERVICE_MODE'];
 need(Object.keys(extra).every(key=>allowed.includes(key)),'不允许通过运行器覆盖服务、Cookie或数据库设置。');
 need(extra.V084_DEVELOPMENT_SERVICE_MODE===undefined||['full','synthetic'].includes(extra.V084_DEVELOPMENT_SERVICE_MODE),'无效服务模式。');
 return {...inherited,PATH:path.dirname(process.execPath)+path.delimiter+(inherited.PATH||''),NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:'false',APP_SESSION_COOKIE_NAME:settings.cookieName,MONGODB_URI:`mongodb://127.0.0.1:${settings.mongoPort}/?replicaSet=${settings.replicaSet}&directConnection=true`,MONGODB_DB:settings.database,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false',...(selected.marker?.startsWith('v091')?{FEEDBACK_HANDLER_USER_IDS:'v091-synthetic-handler'}:{}),...(selected.marker?{TAPROOM_PREPARATION_PROFILE:selected.marker}:{}),...extra};
}

/** Never call while reusing an app, preparing/seeding Mongo, status or stop. */
export function loadV084ApplicationServices(options,marker=profile.marker,load=loadUsabilityPreviewServices,loadSearch=loadApprovedSearchConfiguration,loadSearchEnvironment=loadApprovedSearchEnvironmentConfiguration){
 const selected=v084RuntimeProfile(marker),requested=!!(options.approvedModelConfig||options.approvedVoiceConfig||options.approvedAsrConfig||options.approvedSearchConfig||options.approvedSearchEnvironment||options.enableModel||options.modelOverride!==undefined||options.imageModelOverride!==undefined||options.researchModelOverride!==undefined);
 if(!requested)return {env:{},status:{configured:false,enabled:false,providerVerified:false}};
 need(options.action==='start','服务配置只允许加载到明确start的新应用。');
 need(!options.syntheticServices,'隔离合成模式不得加载真实联网来源。');
 need(!options.enableModel||!!(options.approvedModelConfig||options.approvedVoiceConfig),'开启模型须提供明确批准的模型来源。');
 need(options.modelOverride===undefined||!!(options.approvedModelConfig||options.approvedVoiceConfig),'模型选择需要明确批准的模型来源。');
 need(options.imageModelOverride===undefined||!!(options.approvedModelConfig||options.approvedVoiceConfig)&&supportedImageModelNames.includes(options.imageModelOverride),'图片型号选择需要明确批准的模型来源及支持图片的型号。');
 need(!(options.approvedSearchConfig&&options.approvedSearchEnvironment),'独立搜索配置和组合来源不能同时提供。');
 need(options.researchModelOverride===undefined||!!(options.approvedSearchConfig||options.approvedSearchEnvironment)&&supportedModelNames.includes(options.researchModelOverride),'研究模型覆盖需要明确的搜索来源及支持的型号。');
 const configuration=load({action:'start',approvedModelConfig:options.approvedModelConfig,approvedVoiceConfig:options.approvedVoiceConfig,approvedAsrConfig:options.approvedAsrConfig,enableModel:options.enableModel??false,modelOverride:options.modelOverride,...(options.imageModelOverride===undefined?{}:{imageModelOverride:options.imageModelOverride})});
 const names=['SYSTEM_ASSISTANT_ENABLED','SYSTEM_ASSISTANT_MODEL_SOURCE','SYSTEM_ASSISTANT_TOKENHUB_REGION','SYSTEM_ASSISTANT_MODEL','SYSTEM_ASSISTANT_IMAGE_MODEL','SYSTEM_ASSISTANT_TOKENHUB_API_KEY'];
 const literal=(source,keys)=>keys.filter(name=>Object.hasOwn(source,name)).map(name=>name+'='+source[name]).join('\n');
 // Revalidate independent scopes before crossing the app-only spawn boundary.
 // A voice source alone still cannot enable ASR/search without their explicit flags.
 let env={},status={configured:false,enabled:false,asrConfigured:false,asrEnabled:false,searchConfigured:false,searchEnabled:false,researchConfigured:false,providerVerified:false};
 if(options.approvedModelConfig||options.approvedVoiceConfig){
  const checked=parseModelConfiguration(literal(configuration.env,names)),enabled=checked.env.SYSTEM_ASSISTANT_ENABLED==='true';
  env={...Object.fromEntries(names.filter(name=>Object.hasOwn(checked.env,name)).map(name=>[name,checked.env[name]])),POSTER_COPY_ENABLED:enabled?'true':'false'};
  status={...status,configured:true,enabled,provider:'tencent-tokenhub',model:env.SYSTEM_ASSISTANT_MODEL,region:env.SYSTEM_ASSISTANT_TOKENHUB_REGION,...(env.SYSTEM_ASSISTANT_IMAGE_MODEL===undefined?{}:{imageModel:env.SYSTEM_ASSISTANT_IMAGE_MODEL})};
 }
 if(options.approvedAsrConfig){const checked=parseAsrConfiguration(literal(configuration.env,asrConfigurationKeys));env={...env,...checked.env};status={...status,asrConfigured:checked.status.asrConfigured,asrEnabled:checked.status.asrEnabled};}
 if(options.approvedSearchConfig||options.approvedSearchEnvironment){
  const source=options.approvedSearchConfig?loadSearch(options.approvedSearchConfig):loadSearchEnvironment(options.approvedSearchEnvironment),checked=parseSearchConfiguration(literal(source.env,searchConfigurationKeys));
  if(options.researchModelOverride!==undefined){need(checked.status.researchConfigured,'研究模型覆盖需要搜索来源原有的研究Key。');checked.env={...checked.env,TENCENT_RESEARCH_MODEL:options.researchModelOverride};}
  env={...env,...checked.env};status={...status,searchConfigured:checked.status.searchConfigured,searchEnabled:checked.status.searchEnabled,researchConfigured:checked.status.researchConfigured,...(checked.status.researchConfigured?{researchModel:checked.env.TENCENT_RESEARCH_MODEL||'hy3',researchModelOverrideInMemory:options.researchModelOverride!==undefined}:{})};
 }
 return {env,status};
}

/** Full starts fail before source reads when a required scope or fixed model is absent. */
export function loadRequiredV084ApplicationServices(options,marker=profile.marker,...loaders){
 const mode=options.syntheticServices?'synthetic':'full';
 requireApplicationServiceSelection(options,mode);
 const configuration=loadV084ApplicationServices(options,marker,...loaders);
 requireApplicationServices(configuration,mode);
 return configuration;
}

function safeFile(file,maximum=50000){
 const info=lstatSync(file);
 need(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.uid===process.getuid()&&!(info.mode&0o022)&&info.size<=maximum&&realpathSync(file)===file,'本任务运行文件归属或权限异常，拒绝操作。');
 return info;
}
function readJson(file){if(!existsSync(file))return null;safeFile(file);return JSON.parse(readFileSync(file,'utf8'));}
function writeJson(file,value){const temporary=file+'.'+randomUUID()+'.tmp';try{writeFileSync(temporary,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});renameSync(temporary,file);}finally{if(existsSync(temporary))unlinkSync(temporary);}}
function prepareDirectories(){
 for(const [name,privateDirectory] of [[path.join(root,'.runtime'),false],[directory,true]]){
  if(!existsSync(name))mkdirSync(name,{mode:0o700});
  const info=lstatSync(name);
  need(info.isDirectory()&&!info.isSymbolicLink()&&info.uid===process.getuid()&&!(info.mode&0o022)&&(!privateDirectory||(info.mode&0o777)===0o700)&&realpathSync(name)===name,'本任务运行目录归属或权限异常。');
 }
}
function alive(pid){try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}}
function command(executable,args){
 const result=spawnSync(executable,args,{cwd:root,env:v084Environment(process.env),encoding:'utf8',timeout:5000,maxBuffer:262144});
 need(!result.error&&result.status===0,'进程身份核验失败；未停止任何其他服务。');
 return result.stdout.trim();
}
function processStart(pid){return command('/bin/ps',['-p',String(pid),'-o','lstart=']);}
function names(pid,args){
 const result=spawnSync('/usr/sbin/lsof',['-nP','-a','-p',String(pid),...args,'-Fn'],{cwd:root,env:v084Environment(process.env),encoding:'utf8',timeout:5000,maxBuffer:262144});
 need(!result.error&&[0,1].includes(result.status)&&!result.stderr.trim(),'进程路径或端口核验失败。');
 return result.stdout.split('\n').filter(line=>line.startsWith('n')).map(line=>line.slice(1));
}
function validRecord(record,kind){
 need(record?.schema===`taproom-v084-${kind}-process-v1`&&record.root===root&&record.port===(kind==='app'?v084Settings.port:v084Settings.mongoPort)&&typeof record.instanceId==='string'&&/^[a-f0-9-]{36}$/.test(record.instanceId)&&Number.isSafeInteger(record.pid)&&record.pid>1&&typeof record.startedAt==='string'&&record.startedAt.length>0&&path.isAbsolute(record.executable),'本任务进程记录无效，拒绝操作。');
 if(kind==='mongo')need(record.dbPath===dbPath&&record.replicaSet===v084Settings.replicaSet,'Mongo目录或副本集记录不属于本任务。');
 else need(record.database===v084Settings.database&&record.cookieName===v084Settings.cookieName&&/^[A-Za-z0-9_-]{1,200}$/.test(record.buildId),'应用数据库、Cookie或构建记录不属于本任务。');
 return record;
}
function verifyProcess(record,kind,allowNoListener=false){
 validRecord(record,kind);
 need(alive(record.pid)&&processStart(record.pid)===record.startedAt,'记录进程已退出或PID被复用，拒绝发信号。');
 need(names(record.pid,['-d','cwd']).includes(root)&&names(record.pid,['-d','txt']).includes(record.executable),'进程工作目录或可执行文件不匹配，拒绝操作。');
 const listeners=names(record.pid,[`-iTCP:${record.port}`,'-sTCP:LISTEN']);
 need(listeners.length===1&&listeners[0]===`127.0.0.1:${record.port}`||allowNoListener&&listeners.length===0,'监听地址/端口不属于记录进程，拒绝操作。');
}
async function available(port){await new Promise((resolve,reject)=>{const server=createServer();server.once('error',error=>reject(Error(error.code==='EADDRINUSE'?`${port}端口已占用，拒绝替换或停止现有服务。`:`${port}监听探测失败（${error.code||'UNKNOWN'}），未启动或停止任何进程。`)));server.listen({host:'127.0.0.1',port,exclusive:true},()=>server.close(resolve));});}
function validateMongoOwner(owner){need(owner?.schema==='taproom-v084-mongo-directory-v1'&&owner.root===root&&owner.dbPath===dbPath&&owner.port===v084Settings.mongoPort&&owner.replicaSet===v084Settings.replicaSet&&owner.synthetic===true&&typeof owner.instanceId==='string'&&path.isAbsolute(owner.executable),'Mongo数据目录归属记录不属于本任务。');return owner;}
function mongoOwner(mongod){
 const existing=readJson(files.owner);
 if(existing){validateMongoOwner(existing);if(mongod)need(realpathSync(mongod)===existing.executable,'已有独立数据目录使用另一个公开mongod二进制；拒绝隐式切换。');return existing;}
 need(mongod,'首次准备需显式 --mongod 公开二进制绝对路径。');
 const executable=realpathSync(mongod);safeFile(executable,Number.MAX_SAFE_INTEGER);
 need(!existsSync(dbPath)||lstatSync(dbPath).isDirectory()&&!lstatSync(dbPath).isSymbolicLink()&&readdirSync(dbPath).length===0,'无归属记录的数据目录非空，拒绝接管。');
 if(!existsSync(dbPath))mkdirSync(dbPath,{mode:0o700});
 const owner={schema:'taproom-v084-mongo-directory-v1',root,dbPath,executable,port:v084Settings.mongoPort,replicaSet:v084Settings.replicaSet,instanceId:randomUUID(),synthetic:true,createdAt:new Date().toISOString()};
 writeJson(files.owner,owner);return owner;
}
async function verifyMongo(record,{primary=true}={}){
 verifyProcess(record,'mongo');
 validateMongoOwner(readJson(files.owner));
 need(realpathSync(dbPath)===dbPath&&readJson(files.owner).instanceId===record.instanceId,'Mongo目录实例身份不匹配。');
 const client=new MongoClient(`mongodb://127.0.0.1:${v084Settings.mongoPort}/?directConnection=true`,{serverSelectionTimeoutMS:1500});
 try{
  await client.connect();const admin=client.db('admin'),options=await admin.command({getCmdLineOpts:1}),hello=await admin.command({hello:1}),parsed=options.parsed;
  need(realpathSync(options.argv[0])===record.executable&&parsed?.storage?.dbPath===dbPath&&parsed?.net?.port===v084Settings.mongoPort&&parsed?.net?.bindIp==='127.0.0.1'&&(parsed?.replication?.replSetName??parsed?.replication?.replSet)===v084Settings.replicaSet&&parsed?.processManagement?.pidFilePath===path.join(directory,'mongod.pid'),'Mongo进程实际参数不属于本任务。');
  if(primary)need(hello.isWritablePrimary===true&&hello.setName===v084Settings.replicaSet,'本任务副本集尚未成为主节点。');
  else if(hello.setName)need(hello.setName===v084Settings.replicaSet,'副本集名称不匹配。');
  return hello;
 }finally{await client.close();}
}
async function stopRecord(record,kind,{starting=false}={}){
 validRecord(record,kind);
 if(!alive(record.pid)){if(readJson(files[kind])?.instanceId===record.instanceId)unlinkSync(files[kind]);return false;}
 verifyProcess(record,kind,starting);
 if(!starting){if(kind==='app')await verifyApp(record);else await verifyMongo(record);}
 // Recheck the start tuple immediately before signalling this exact PID.
 need(processStart(record.pid)===record.startedAt,'进程身份已变化，拒绝停止。');
 process.kill(record.pid,'SIGTERM');
 for(let i=0;i<120;i++){if(!alive(record.pid)){if(readJson(files[kind])?.instanceId===record.instanceId)unlinkSync(files[kind]);return true;}await pause(100);}
 throw Error('本任务进程仍在退出中，未使用强制终止；请稍后检查status。');
}
async function spawnRecorded(kind,executable,args,extra,identity,services={env:{}}){
 need(kind==='app'||Object.keys(services.env).length===0,'模型配置只能进入本轮新应用进程。');
 const logFile=path.join(directory,`${kind}-process.log`);
 if(existsSync(logFile))safeFile(logFile,Number.MAX_SAFE_INTEGER);
 const log=openSync(logFile,'a',0o600);
 let child;
 try{child=spawn(executable,args,{cwd:root,env:{...v084Environment(process.env,extra),...services.env},detached:true,stdio:['ignore',log,log]});await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});}finally{closeSync(log);}
 child.unref();
 const record={schema:`taproom-v084-${kind}-process-v1`,root,executable,pid:child.pid,port:kind==='app'?v084Settings.port:v084Settings.mongoPort,instanceId:identity.instanceId,startedAt:processStart(child.pid),...identity};
 try{writeJson(files[kind],record);}catch(error){verifyProcess(record,kind,true);process.kill(record.pid,'SIGTERM');throw error;}
 return record;
}
async function ensureMongo(mongod){
 const owner=mongoOwner(mongod),existing=readJson(files.mongo);
 if(existing){validRecord(existing,'mongo');if(alive(existing.pid)){await verifyMongo(existing);return existing;}unlinkSync(files.mongo);}
 await available(v084Settings.mongoPort);
 const record=await spawnRecorded('mongo',owner.executable,['--bind_ip','127.0.0.1','--port',String(v084Settings.mongoPort),'--replSet',v084Settings.replicaSet,'--dbpath',dbPath,'--pidfilepath',path.join(directory,'mongod.pid'),'--logpath',path.join(directory,'mongo.log'),'--logappend'],{},{instanceId:owner.instanceId,dbPath,replicaSet:v084Settings.replicaSet});
 try{
  let verified=false;
  for(let i=0;i<80;i++){need(alive(record.pid),'新Mongo进程已退出，请检查本任务mongo日志。');try{await verifyMongo(record,{primary:false});verified=true;break;}catch{await pause(250);}}
  need(verified,'新Mongo未就绪，请检查本任务mongo日志。');
  const client=await new MongoClient(`mongodb://127.0.0.1:${v084Settings.mongoPort}/?directConnection=true`,{serverSelectionTimeoutMS:1500}).connect();
  try{
   try{await client.db('admin').command({replSetGetStatus:1});}catch(error){if(error.code!==94&&error.codeName!=='NotYetInitialized')throw error;await client.db('admin').command({replSetInitiate:{_id:v084Settings.replicaSet,members:[{_id:0,host:`127.0.0.1:${v084Settings.mongoPort}`}]}});}
  }finally{await client.close();}
  for(let i=0;i<80;i++){try{await verifyMongo(record);return record;}catch{await pause(250);}}
  throw Error('独立副本集未选出主节点。');
 }catch(error){await stopRecord(record,'mongo',{starting:true});throw error;}
}
async function ensureDatabase(mongo,restoreBackupFile){
 await verifyMongo(mongo);
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:2500}).connect();
 let empty;
 try{
  const db=client.db(v084Settings.database),collections=await db.listCollections().toArray();empty=collections.length===0;
  if(!empty){
   need(!restoreBackupFile,'目标库已有集合，拒绝重复恢复或覆盖；直接start可继续使用本测试库。');
   const record=readJson(files.database),ownership=await db.collection('v084_development_ownership').findOne({_id:'main'});
   need(record?.schema==='taproom-v084-database-v1'&&record.root===root&&record.instanceId===mongo.instanceId&&record.database===v084Settings.database&&record.replicaSet===v084Settings.replicaSet&&record.port===v084Settings.mongoPort&&record.synthetic===true&&ownership?.synthetic===true&&ownership?.instanceId===record.instanceId&&await db.collection('store_meta').findOne({_id:'main'}),'本库非空但合成种子归属不完整，拒绝初始化或覆盖。');
  }
 }finally{await client.close();}
 if(empty){
  need(!existsSync(files.database)&&!existsSync(path.join(directory,'ACCESS.md')),'空库已有旧种子记录，拒绝自动重建。');
  if(profile.marker==='operations'){
   need(restoreBackupFile,'首次准备0.9运营测试版需明确 --restore-backup，将3158事务快照恢复到本空库；不会自动生成或覆盖数据。');
   safeFile(restoreBackupFile,Number.MAX_SAFE_INTEGER);
   const {readBackup,restoreBackup,validateBackup}=await import('./backup-store.mjs');
   const payload=await readBackup(restoreBackupFile),summary=validateBackup(payload);
   need(payload.database===v084RuntimeProfile('refinement').settings.database,'0.9首次恢复只接受指定3158候选的事务备份。');
   const targetClient=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect();
   try{
    const restored=await restoreBackup(targetClient,payload,v084Settings.database,payload.database);
    need(restored.target===v084Settings.database,'恢复目标身份不匹配。');
    await targetClient.db(v084Settings.database).collection('v084_development_ownership').insertOne({_id:'main',instanceId:mongo.instanceId,synthetic:true,createdAt:new Date().toISOString(),restoredFromBackup:true});
    writeJson(files.database,{schema:'taproom-v084-database-v1',root,instanceId:mongo.instanceId,database:v084Settings.database,replicaSet:v084Settings.replicaSet,port:v084Settings.mongoPort,synthetic:true,restoredAt:new Date().toISOString(),sourceDatabase:payload.database,sourceChecksum:payload.manifest?.sha256??null,counts:summary.counts});
    console.log('3158事务快照已恢复到新的0.9独立库并逐集合核对；账号和业务数据保留，需重新登录，来源库未写入。');
   }finally{await targetClient.close();}
   return;
  }
  const result=spawnSync(process.execPath,['--import','tsx','scripts/seed-v084-development.mts'],{cwd:root,env:v084Environment(process.env,{V084_DATABASE_INSTANCE_ID:mongo.instanceId}),stdio:'inherit',timeout:60000});
  need(!result.error&&result.status===0,'新合成数据创建失败；不会覆盖部分数据，请检查本任务日志。');
 }
}
async function verifyApp(record){
 verifyProcess(record,'app');
 const response=await fetch(base+'/api/v084-development',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(2000)});
 need(response.ok,`${v084Settings.port}未返回本任务身份端点，拒绝认领或停止。`);
 const identity=await response.json();
 need(identity.instanceId===record.instanceId&&identity.buildId===record.buildId&&identity.environment===profile.environment&&identity.cookieName===v084Settings.cookieName&&identity.synthetic===true,`${v084Settings.port}运行实例/构建不匹配，拒绝认领或停止。`);
 return identity;
}
const serviceOptionFlags={approvedModelConfig:'--approved-model-config',approvedVoiceConfig:'--approved-voice-config',approvedAsrConfig:'--approved-asr-config',approvedSearchConfig:'--approved-search-config',approvedSearchEnvironment:'--approved-search-environment',modelOverride:'--model',imageModelOverride:'--image-model',researchModelOverride:'--research-model'};
export function applicationServiceArguments(options){
 const args=[];
 for(const [name,flag]of Object.entries(serviceOptionFlags))if(options[name]!==undefined)args.push(flag,options[name]);
 if(options.enableModel)args.push('--enable-model');
 return args;
}
const selectionFingerprint=options=>createHash('sha256').update(JSON.stringify(applicationServiceArguments(options))).digest('hex');
function selectedStartOptions(options){
 if(options.syntheticServices||applicationServiceArguments(options).length)return options;
 const saved=readJson(files.services);
 need(saved,'完整系统尚未保存服务来源，请在首次start明确指定模型、ASR及搜索来源；隔离合成验收需显式 --synthetic-services。');
 need(!(lstatSync(files.services).mode&0o077),'服务来源引用记录须仅当前用户可读写。');
 return {...parseV084Arguments(savedOperationsArguments(saved)),mongod:options.mongod,restoreBackupFile:options.restoreBackupFile};
}
async function prepareApplicationStart(requested){
 const options=selectedStartOptions(requested),mode=options.syntheticServices?'synthetic':'full';
 requireApplicationServiceSelection(options,mode);
 need(readdirSync(root).every(name=>!/^\.env(?:\.|$)/i.test(name)||name==='.env.example'),'本独立树存在.env配置，拒绝由Next隐式读取。');
 const buildFile=path.join(root,'.next/BUILD_ID');safeFile(buildFile);const buildId=readFileSync(buildFile,'utf8').trim();
 need(/^[A-Za-z0-9_-]{1,200}$/.test(buildId),'生产构建标识无效，请先完成本树make build。');
 const fingerprint=selectionFingerprint(options),existing=readJson(files.app);
 if(existing){
  validRecord(existing,'app');
  if(alive(existing.pid)){
   const identity=await verifyApp(existing);
   verifyReusableApplication(existing,identity,{buildId,mode,selectionFingerprint:fingerprint});
   return {options,mode,buildId,fingerprint,reused:{reused:true,...identity}};
  }
 }
 await available(v084Settings.port);
 const services=loadRequiredV084ApplicationServices(options);
 return {options,mode,buildId,fingerprint,services};
}
async function startApp(plan){
 if(plan.reused)return plan.reused;
 const {options,mode,buildId,fingerprint,services}=plan;
 const stale=readJson(files.app);if(stale){need(!alive(validRecord(stale,'app').pid),'启动计划期间应用进程已变化，请重新核对。');unlinkSync(files.app);}
 const instanceId=randomUUID(),record=await spawnRecorded('app',realpathSync(process.execPath),['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(v084Settings.port)],{V084_DEVELOPMENT_INSTANCE_ID:instanceId,V084_DEVELOPMENT_BUILD_ID:buildId,V084_DEVELOPMENT_SERVICE_MODE:mode},{instanceId,buildId,database:v084Settings.database,cookieName:v084Settings.cookieName,serviceMode:mode,serviceSelectionFingerprint:fingerprint,externalServicesEnabled:mode==='full',services:services.status},services);
 try{
  for(let i=0;i<120;i++){
   need(alive(record.pid),'新应用进程已退出，请检查本任务app日志。');
   let identity;try{identity=await verifyApp(record);}catch{await pause(250);continue;}
   verifyReusableApplication(record,identity,{buildId,mode,selectionFingerprint:fingerprint});
   if(mode==='full')writeJson(files.services,{schema:'taproom-v09-start-options-v1',arguments:applicationServiceArguments(options)});
   return {reused:false,...identity};
  }
  throw Error('新应用身份未就绪，请核对本树最终生产构建。');
 }catch(error){await stopRecord(record,'app',{starting:true});throw error;}
}
async function withLock(work){
 prepareDirectories();
 const previous=readJson(files.lock);
 if(previous){need(previous.schema==='taproom-v084-launcher-lock-v1'&&previous.root===root&&Number.isSafeInteger(previous.pid)&&previous.pid>1,'本任务启动锁无效。');need(!alive(previous.pid),'另一个V0.8.4运行命令正在执行，请稍后重试。');unlinkSync(files.lock);}
 const lock={schema:'taproom-v084-launcher-lock-v1',root,pid:process.pid,token:randomUUID()};
 writeFileSync(files.lock,JSON.stringify(lock),{flag:'wx',mode:0o600});
 try{return await work();}finally{if(readJson(files.lock)?.token===lock.token)unlinkSync(files.lock);}
}
async function status(){
 const result={url:base+(profile.marker==='operations'?'/tap-control':'/preparation'),synthetic:true,app:{running:false},mongo:{running:false},externalServicesEnabled:false};
 for(const kind of ['app','mongo']){const record=readJson(files[kind]);if(!record)continue;validRecord(record,kind);if(alive(record.pid)){if(kind==='app'){result.app={running:true,pid:record.pid,...await verifyApp(record)};result.externalServicesEnabled=Object.values(result.app.services||{}).some(value=>value===true);}else{await verifyMongo(record);result.mongo={running:true,pid:record.pid,port:record.port,replicaSet:record.replicaSet};}}}
 return result;
}
export async function runV084(argv){
 const options=parseV084Arguments(argv);
 if(options.action==='help'){
  const initialization=profile.marker==='operations'?'首次prepare必须同时提供 --mongod /公开/mongod 和 --restore-backup /本机/3158事务快照.jsonl，仅恢复到本profile的新空库；账号和全部业务数据沿用快照，需重新登录。':`prepare --mongod /公开/mongod 仅准备本profile的全新合成库；账号保存在本树.runtime/${profile.directory}/ACCESS.md。`;
  console.log(`${initialization} start默认启动完整联网系统于${v084Settings.port}，首次明确 --approved-model-config（或--approved-voice-config）、--approved-asr-config、--approved-search-config（或--approved-search-environment）、--enable-model及显式--model/--research-model；文字型号不支持图片时另指定 --image-model。成功后保留来源引用，之后start复用。缺文字/图片/海报/ASR/搜索/研究能力即失败，不静默降级。--synthetic-services只供显式隔离合成验收，不得与真实来源混用。status只读核验；stop仅停止本轮应用；stop-db在应用已停后停止专属Mongo；这些命令不读服务密钥。副本集端口${v084Settings.mongoPort}。`);return;
 }
 need(process.platform==='darwin','本轮本地专用运行器使用macOS进程身份检查；跨平台使用scripts/system.mjs。');
 if(options.action==='status'){console.log(JSON.stringify(await status(),null,2));return;}
 await withLock(async()=>{
  if(options.action==='prepare'||options.action==='start'){
   // Reject incomplete user-facing starts before preparing or initializing any database.
   const plan=options.action==='start'?await prepareApplicationStart(options):undefined;
   const mongo=await ensureMongo(options.mongod);await ensureDatabase(mongo,options.restoreBackupFile);
   if(options.action==='start'){const app=await startApp(plan);console.log(JSON.stringify({url:base+(profile.marker==='operations'?'/tap-control':'/preparation'),...app},null,2));}
   else console.log(`${v084Settings.mongoPort}专属副本集及合成库已就绪；未启动Next，原服务未改变。`);
  }else if(options.action==='stop'){
   const app=readJson(files.app);need(app,'本任务没有应用进程记录，未停止任何进程。');
   const stopped=await stopRecord(app,'app');console.log(stopped?`仅已停止本轮${v084Settings.port}应用；合成库及其他服务保留。`:'本轮应用已退出，已清理其进程记录。');
  }else{
   const app=readJson(files.app);need(!app||!alive(validRecord(app,'app').pid),'本轮应用仍运行，请先stop再stop-db。');
   const mongo=readJson(files.mongo);need(mongo,'本任务没有Mongo进程记录，未停止任何进程。');
   const stopped=await stopRecord(mongo,'mongo');console.log(stopped?`仅已停止本轮${v084Settings.mongoPort}专属Mongo；数据和其他服务保留。`:'本轮Mongo已退出，已清理其进程记录。');
  }
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)runV084(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
