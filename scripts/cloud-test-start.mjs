#!/usr/bin/env node
// Linux/systemd start only. Importing this module never reads a source or starts a process.
import {spawn} from 'node:child_process';
import {constants,openSync,closeSync,fstatSync,lstatSync,readSync,realpathSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {userInfo} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {savedOperationsArguments} from './v09-start-options.mjs';
import {parseUsabilityPreviewArguments,loadUsabilityPreviewServices} from './usability-preview-config.mjs';
import {loadApprovedFeishuManualConfiguration,loadApprovedSearchConfiguration} from './local-trial-config.mjs';
import {requiredApplicationServices,requireApplicationServiceSelection,requireApplicationServices} from './application-service-policy.mjs';

export const cloudTestSelectionPath='/etc/taproom-test/service-selection.json';
const feishuManualSource='/etc/taproom-test/services/feishu.conf';
export const cloudTestCookieName='taproom_cloud_test_session';
const fail=message=>{throw Error(message);};
const need=(condition,message)=>{if(!condition)fail(message);};
const safeIdentifier=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value);

export function parseCloudTestArguments(argv){
 need(Array.isArray(argv)&&argv.length===1&&argv[0]==='start','云测试入口只接受明确 start；状态与停止使用 systemctl，不读取联网来源。');
 return {action:'start'};
}

export function cloudTestServiceOptions(record){
 need(record&&typeof record==='object'&&!Array.isArray(record)&&Object.keys(record).every(key=>['schema','approvedFor','inheritsFrom','capabilities','arguments'].includes(key))&&record.schema==='taproom-cloud-test-services-v1'&&record.approvedFor==='taproom-test'&&safeIdentifier(record.inheritsFrom)&&!record.inheritsFrom.startsWith('replace-'),'云测试服务来源记录缺少明确归属或继承关系；请先配置获准的云测试来源。');
 need(Array.isArray(record.capabilities)&&record.capabilities.length===requiredApplicationServices.length&&new Set(record.capabilities).size===requiredApplicationServices.length&&requiredApplicationServices.every(key=>record.capabilities.includes(key)),'云测试来源记录必须明确包含文字、图片、海报、ASR、搜索及研究六项能力。');
 const args=savedOperationsArguments({schema:'taproom-v09-start-options-v1',arguments:record.arguments});
 const modelArgs=['start'];let approvedSearchConfig,researchModelOverride;
 const sourceFlags=new Set(['--approved-model-config','--approved-asr-config','--approved-search-config']);
 const allowed=new Set([...sourceFlags,'--enable-model','--model','--research-model']);
 for(let index=1;index<args.length;index++){
  const flag=args[index];need(allowed.has(flag),'云测试只接受独立模型、ASR及搜索来源；不能读取其他实例的组合配置。');
  if(flag==='--enable-model'){modelArgs.push(flag);continue;}
  const value=args[++index];
  if(sourceFlags.has(flag))need(typeof value==='string'&&/^\/etc\/taproom-test\/services\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(value),'云测试服务来源须明确指向本实例 services 目录中的专用文件。');
  if(flag==='--approved-search-config')approvedSearchConfig=value;
  else if(flag==='--research-model')researchModelOverride=value;
  else modelArgs.push(flag,value);
 }
 const options={...parseUsabilityPreviewArguments(modelArgs),approvedSearchConfig,researchModelOverride};
 need(options.modelOverride==='deepseek/deepseek-flash'&&options.researchModelOverride==='deepseek/deepseek-flash','测试服务须显式选择统一 Flash 型号。');
 requireApplicationServiceSelection(options,'full');
 return options;
}

// Only the actual start calls this reader. It never logs or rewrites a source.
export function readCloudTestSelection(filename=cloudTestSelectionPath){
 need(filename===cloudTestSelectionPath,'云测试来源记录路径不匹配。');
 let descriptor;const buffer=Buffer.alloc(16385);
 try{
  need(realpathSync(filename)===filename,'云测试来源记录路径不安全。');
  const parent=lstatSync(path.dirname(filename));
  need(parent.isDirectory()&&!parent.isSymbolicLink()&&[0,process.getuid()].includes(parent.uid)&&!(parent.mode&0o022),'云测试来源目录权限不安全。');
  descriptor=openSync(filename,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const before=fstatSync(descriptor,{bigint:true});
  const safe=info=>info.isFile()&&info.uid===BigInt(process.getuid())&&(info.mode&0o7777n)===0o600n&&info.nlink===1n&&info.size>0n&&info.size<=16384n;
  need(safe(before),'云测试来源记录须由服务用户拥有、权限0600且为普通独立文件。');
  const count=readSync(descriptor,buffer,0,buffer.length,0),after=fstatSync(descriptor,{bigint:true}),current=lstatSync(filename,{bigint:true});
  need(safe(after)&&safe(current)&&count===Number(before.size)&&['dev','ino','size','mtimeNs','ctimeNs','mode','uid','nlink'].every(key=>before[key]===after[key]&&after[key]===current[key]),'云测试来源记录在读取时变化，拒绝启动。');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,count)));
 }catch(error){
  if(error?.code==='ENOENT')fail('云测试服务来源记录不存在；请先配置获准的六项云测试来源，应用未启动。');
  // Never include parser input, source paths, JSON text, or native error details.
  fail('云测试服务来源记录缺失、格式或权限无效；应用未启动，请核对受控记录。');
 }finally{buffer.fill(0);if(descriptor!==undefined)closeSync(descriptor);}
}

export function cloudTestBaseEnvironment(source,buildId){
 need(source.APP_DEPLOYMENT_ENV==='test'&&source.MONGODB_DB==='taproom_test','云测试环境或数据库标记不匹配，拒绝启动。');
 let database;try{database=new URL(source.MONGODB_URI);}catch{fail('云测试数据库连接配置无效。');}
 need(database.protocol==='mongodb:'&&database.hostname==='127.0.0.1'&&database.port==='27018'&&database.username==='taproom_test_app'&&!!database.password&&database.pathname==='/taproom_test'&&database.searchParams.get('replicaSet')==='taproom-rs'&&database.searchParams.get('authSource')==='taproom_test'&&[...database.searchParams.keys()].every(key=>['replicaSet','authSource'].includes(key)&&database.searchParams.getAll(key).length===1)&&!database.hash,'云测试数据库身份不匹配；只能连接现有 taproom_test。');
 const publicOrigin=source.APP_PUBLIC_ORIGIN;
 if(publicOrigin){
  need(publicOrigin==='https://test.naughtymonkey.cn','云测试公网来源必须显式为已批准的HTTPS测试域名。');
  need(source.APP_SECURE_COOKIES==='true'&&source.APP_TRUSTED_PROXY==='true','HTTPS云测试须同时启用Secure Cookie和受控代理。');
  need(!source.APP_LAN_ORIGIN||source.APP_LAN_ORIGIN===publicOrigin,'公网来源与允许来源不一致，拒绝启动。');
 }else{
  need(source.APP_SECURE_COOKIES==='false'&&source.APP_TRUSTED_PROXY!=='true','私有回环HTTP须显式使用非Secure Cookie且不能信任转发头。');
 }
 need(source.APP_SESSION_COOKIE_NAME===cloudTestCookieName,'云测试必须显式使用独立Cookie名称。');
 need(typeof buildId==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(buildId),'云测试构建标识缺失或无效，请先完成本发布目录的Linux构建。');
 const env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL'].filter(key=>typeof source[key]==='string').map(key=>[key,source[key]]));
 if(publicOrigin){
  env.APP_PUBLIC_ORIGIN=publicOrigin;env.APP_LAN_ORIGIN=publicOrigin;env.APP_TRUSTED_PROXY='true';
  for(const [key,maximum] of [['APP_PROVIDER_ACCOUNT_HOURLY',1000],['APP_PROVIDER_SOURCE_HOURLY',2000],['APP_PROVIDER_GLOBAL_DAILY',10000],['APP_PROVIDER_CONCURRENT',16]])if(source[key]!==undefined){
   need(/^\d+$/.test(source[key])&&Number.isSafeInteger(Number(source[key]))&&Number(source[key])>=1&&Number(source[key])<=maximum,'云测试联网预算须为允许范围内的正整数。');env[key]=source[key];
  }
 }else if(source.APP_LAN_ORIGIN){
  let origin;try{origin=new URL(source.APP_LAN_ORIGIN);}catch{fail('云测试私有来源格式无效。');}
  need(origin.origin===source.APP_LAN_ORIGIN&&origin.protocol==='http:'&&['127.0.0.1','localhost'].includes(origin.hostname),'云测试只允许既有私有回环访问来源。');
  env.APP_LAN_ORIGIN=origin.origin;
 }
 return {...env,...(source.APP_OPERATIONS_OBSERVATION_ENABLED==='true'?{APP_OPERATIONS_OBSERVATION_ENABLED:'true'}:{}),NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',APP_SECURE_COOKIES:publicOrigin?'true':'false',APP_SESSION_COOKIE_NAME:cloudTestCookieName,MONGODB_URI:source.MONGODB_URI,MONGODB_DB:'taproom_test',V084_DEVELOPMENT_BUILD_ID:buildId,V084_DEVELOPMENT_SERVICE_MODE:'full',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'};
}

export function loadCloudTestServices(options,{loadBase=loadUsabilityPreviewServices,loadSearch=loadApprovedSearchConfiguration}={}){
 requireApplicationServiceSelection(options,'full');
 const base=loadBase({action:'start',approvedModelConfig:options.approvedModelConfig,approvedAsrConfig:options.approvedAsrConfig,enableModel:options.enableModel,modelOverride:options.modelOverride,imageModelOverride:options.modelOverride});
 const search=loadSearch(options.approvedSearchConfig);
 const env={...base.env,POSTER_COPY_ENABLED:base.status.enabled===true?'true':'false',...search.env};
 // The dedicated search parser permits only search/research keys. Model choices remain separate.
 need(search.status.researchConfigured===true,'云测试资料研究来源缺项，应用未启动。');
 env.TENCENT_RESEARCH_MODEL=options.researchModelOverride;
 const configuration={env,status:{...base.status,searchEnabled:search.status.searchEnabled,researchConfigured:search.status.researchConfigured}};
 requireApplicationServices(configuration,'full');
 return configuration;
}

export function readCloudTestBuildId(root){
 const directory=path.join(root,'.next'),filename=path.join(directory,'BUILD_ID');
 let descriptor;const buffer=Buffer.alloc(202);
 try{
  const parent=lstatSync(directory);
  need(parent.isDirectory()&&!parent.isSymbolicLink()&&realpathSync(directory)===directory,'云测试构建目录不安全。');
  descriptor=openSync(filename,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  const before=fstatSync(descriptor,{bigint:true});
  const safe=info=>info.isFile()&&[0n,BigInt(process.getuid())].includes(info.uid)&&!(info.mode&0o022n)&&info.nlink===1n&&info.size>0n&&info.size<=201n;
  need(safe(before),'云测试构建标识文件无效。');
  const count=readSync(descriptor,buffer,0,buffer.length,0),after=fstatSync(descriptor,{bigint:true}),current=lstatSync(filename,{bigint:true});
  need(safe(after)&&safe(current)&&count===Number(before.size)&&['dev','ino','size','mtimeNs','ctimeNs','mode','uid','nlink'].every(key=>before[key]===after[key]&&after[key]===current[key]),'云测试构建标识在读取时变化。');
  const buildId=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,count)).trim();
  need(/^[A-Za-z0-9_-]{1,200}$/.test(buildId),'云测试构建标识格式无效。');
  return buildId;
 }catch{fail('云测试构建标识缺失、权限或格式无效，请先完成本发布目录的Linux构建。');}
 finally{buffer.fill(0);if(descriptor!==undefined)closeSync(descriptor);}
}

export function planCloudTestStart({root,source,readSelection=readCloudTestSelection,readBuildId=()=>readCloudTestBuildId(root),listFiles=()=>readdirSync(root),loadServices=loadCloudTestServices,loadFeishu=loadApprovedFeishuManualConfiguration}){
 need(listFiles().every(name=>!/^\.env(?:\.|$)/i.test(name)||name==='.env.example'),'云测试发布目录含隐式.env配置，拒绝由Next读取。');
 const buildId=readBuildId(),base=cloudTestBaseEnvironment(source,buildId);
 const record=readSelection(),options=cloudTestServiceOptions(record);
 const feishuSource=source.TAPROOM_TEST_FEISHU_CONFIG;
 need(feishuSource===undefined||feishuSource===feishuManualSource,'云测试飞书来源须指向本实例的 feishu.conf。');
 const fingerprint=createHash('sha256').update(JSON.stringify({inheritsFrom:record.inheritsFrom,capabilities:record.capabilities,arguments:record.arguments,...(feishuSource?{feishuSource}:{})})).digest('hex');
 const services=loadServices(options);
 requireApplicationServices(services,'full');
 let feishuEnv;
 if(feishuSource){
  try{feishuEnv=loadFeishu(feishuSource).env;}
  catch{fail('云测试飞书手动同步来源读取或校验失败，请核对专用文件的权限和配置。');}
 }
 return {buildId,selectionFingerprint:fingerprint,env:{...base,...services.env,...feishuEnv,YOUZAN_DAILY_WORKER:'1'}};
}

export async function runCloudTestStart(argv=process.argv.slice(2)){
 parseCloudTestArguments(argv);
 need(process.platform==='linux'&&typeof process.getuid==='function'&&process.getuid()!==0&&userInfo().username==='taproom-test','云测试启动器须由Linux taproom-test 服务用户运行。');
 const root=realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
 need(/^\/opt\/taproom-test\/releases\/[a-f0-9]{40}$/.test(root),'云测试只能从准确提交命名的独立发布目录启动。');
 let plan;try{plan=planCloudTestStart({root,source:process.env});}catch(error){throw Error(error?.name==='TrialError'?'云测试批准来源读取或校验失败，应用未启动；请核对六项来源及显式型号。':error.message);}
 const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3002'],{cwd:root,env:plan.env,stdio:'inherit'});
 const signals=['SIGTERM','SIGINT'];const handlers=new Map(signals.map(signal=>[signal,()=>child.kill(signal)]));
 for(const [signal,handler] of handlers)process.on(signal,handler);
 try{
  const outcome=await new Promise((resolve,reject)=>{child.once('error',()=>reject(Error('云测试应用进程未能启动。')));child.once('exit',(code,signal)=>resolve({code,signal}));});
  if(outcome.signal)process.exitCode=outcome.signal==='SIGTERM'?143:130;
  else process.exitCode=outcome.code??1;
 }finally{for(const [signal,handler] of handlers)process.removeListener(signal,handler);}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)runCloudTestStart().catch(error=>{console.error(error.message);process.exitCode=1;});
