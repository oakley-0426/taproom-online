#!/usr/bin/env node
import {parseBookingSubmissionConfig} from '../lib/booking-submission-config.mjs';
import {spawn} from 'node:child_process';
import {readFileSync, readdirSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {userInfo} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {MongoClient} from 'mongodb';
import {loadUsabilityPreviewServices} from './usability-preview-config.mjs';
import {loadApprovedSearchConfiguration} from './local-trial-config.mjs';
import {requireApplicationServices} from './application-service-policy.mjs';
import {readCloudTestBuildId as readProtectedBuildId} from './cloud-test-start.mjs';

const model = 'deepseek/deepseek-flash';
class ProductionConfigurationError extends Error {}
function requireValue(condition, message) {
  if (!condition) throw new ProductionConfigurationError(message);
}

/** No credentials are read from disk or printed by these configuration checks. */
export function productionEnvironment(source, build) {
  requireValue(source.APP_DEPLOYMENT_ENV === 'production' && source.APP_SECURE_COOKIES === 'true' &&
    source.APP_TRUSTED_PROXY === 'true', '正式环境、Secure Cookie 或可信代理配置缺失。');
  let origin, uri;
  try {
    origin = new URL(source.APP_PUBLIC_ORIGIN);
    uri = new URL(source.MONGODB_URI);
  } catch { throw Error('正式域名或数据库配置无效。'); }
  requireValue(origin.protocol === 'https:' && origin.origin === source.APP_PUBLIC_ORIGIN &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(origin.hostname) &&
    !origin.hostname.startsWith('test.') && !origin.port, '需要独立正式 HTTPS 域名。');
  requireValue(source.MONGODB_DB === 'taproom_production' && uri.protocol === 'mongodb:' &&
    uri.hostname === '127.0.0.1' && uri.port !== '27018' && uri.pathname === '/taproom_production' &&
    uri.username === 'taproom_production_app' && uri.password && !uri.hash &&
    uri.searchParams.get('authSource') === source.MONGODB_DB &&
    /^[A-Za-z0-9_-]+$/.test(uri.searchParams.get('replicaSet') || '') &&
    [...uri.searchParams.keys()].every(k => ['authSource','replicaSet'].includes(k) && uri.searchParams.getAll(k).length === 1),
    '正式库须使用本机独立认证库、应用账号及副本集。');
  requireValue(source.APP_SESSION_COOKIE_NAME === 'taproom_production_session' &&
    source.APP_SUPPLIER_SESSION_COOKIE_NAME === 'taproom_production_supplier_session', '正式双端 Cookie 未隔离。');
  requireValue(source.SYSTEM_ASSISTANT_MODEL === model && source.TENCENT_RESEARCH_MODEL === model, '正式启动须明确选择统一 Flash 型号。');
  for (const key of Object.keys(source)) {
    requireValue(!/^(?:USABILITY_PREVIEW_|TAPROOM_PREPARATION_PROFILE$|V084_DEVELOPMENT_|NEXT_PUBLIC_(?!TAPROOM_BUILD_COMMIT$|TAPROOM_SOURCE_STATE$|TAPROOM_DEPLOYMENT_ENV$))/.test(key),
      '发现试用标记或未批准的公开配置。');
  }
  requireValue(build.environment === 'production' && build.state === 'clean' && build.commit === build.release &&
    /^[a-f0-9]{40}$/.test(build.commit) && /^[A-Za-z0-9_-]{1,200}$/.test(build.id), '正式构建来源、提交或发布目录不一致。');
  const env = {};
  for (const key of ['PATH','HOME','TMPDIR','LANG','LC_ALL','APP_PUBLIC_ORIGIN','APP_SESSION_COOKIE_NAME',
    'APP_SUPPLIER_SESSION_COOKIE_NAME','APP_DEPLOYMENT_ENV','APP_SECURE_COOKIES','APP_TRUSTED_PROXY','MONGODB_URI','MONGODB_DB']) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  for (const [key, maximum] of Object.entries({APP_PROVIDER_ACCOUNT_HOURLY:1000,APP_PROVIDER_SOURCE_HOURLY:2000,
    APP_PROVIDER_GLOBAL_DAILY:10000,APP_PROVIDER_CONCURRENT:16})) {
    if (source[key] === undefined) continue;
    requireValue(/^\d+$/.test(source[key]) && Number(source[key]) > 0 && Number(source[key]) <= maximum, '联网预算配置无效。');
    env[key] = source[key];
  }
  if (source.APP_OPERATIONS_OBSERVATION_ENABLED === 'true') env.APP_OPERATIONS_OBSERVATION_ENABLED = 'true';
  requireValue(['true','false'].includes(source.FEISHU_APPROVAL_ENABLED), '明确选择飞书审批的启用状态。');
  env.FEISHU_APPROVAL_ENABLED=source.FEISHU_APPROVAL_ENABLED;
  if (source.FEISHU_APPROVAL_ENABLED==='true') {
    for (const key of ['FEISHU_APP_ID','FEISHU_APP_SECRET','FEISHU_TENANT_KEY','FEISHU_PURCHASE_APPROVAL_CODE','FEISHU_PAYMENT_APPROVAL_CODE']) {
      requireValue(typeof source[key]==='string'&&source[key].trim().length>0,'飞书审批缺少已批准的服务配置。');
      env[key]=source[key];
    }
    requireValue(source.FEISHU_PAYMENT_SUBMISSION_CONFIG===undefined || !!parseBookingSubmissionConfig(source.FEISHU_PAYMENT_SUBMISSION_CONFIG),'飞书付款发起配置无效。');
    for (const key of ['FEISHU_PAYMENT_SUBMISSION_CONFIG','FEISHU_APPROVAL_DOWNLOAD_HOSTS','FEISHU_APPROVAL_ALLOW_SIGNED_CDN','FEISHU_APPROVAL_DNS',
      'FEISHU_AUTO_SYNC_ENABLED','FEISHU_AUTO_SYNC_USER_ID','FEISHU_AUTO_SYNC_INTERVAL_SECONDS','FEISHU_AUTO_SYNC_LOOKBACK_DAYS','FEISHU_AUTO_SYNC_MAX_PAGES','FEISHU_AUTO_SYNC_START_AT']) {
      if(source[key]!==undefined)env[key]=source[key];
    }
  }
  requireValue(source.FEEDBACK_WECOM_ENABLED==='false','当前企业微信反馈适配器缺少实际发送通道。');
  env.FEEDBACK_WECOM_ENABLED='false';
  if(source.FEEDBACK_HANDLER_USER_IDS!==undefined)env.FEEDBACK_HANDLER_USER_IDS=source.FEEDBACK_HANDLER_USER_IDS;
  return {...env, NODE_ENV:'production', NEXT_TELEMETRY_DISABLED:'1', V084_DEVELOPMENT_BUILD_ID:build.id, V084_DEVELOPMENT_SERVICE_MODE:'full'};
}

async function checkStore(env) {
  const client = new MongoClient(env.MONGODB_URI, {serverSelectionTimeoutMS:5000});
  try {
    await client.connect();
    const db = client.db(env.MONGODB_DB), projection = {_id:1};
    const hello = await db.command({hello:1});
    requireValue(hello.isWritablePrimary && hello.setName === new URL(env.MONGODB_URI).searchParams.get('replicaSet'), '正式副本集身份或主节点状态不符。');
    const store = await db.collection('store_meta').findOne({_id:'main'}, {projection:{owner:1}});
    const owner = store && await db.collection('users').findOne({_id:store.owner, role:'admin', disabled:{$ne:true}}, {projection});
    const marker = await db.collection('v084_development_ownership').findOne({}, {projection});
    const preview = await db.collection('users').findOne({username:{$in:['preview_owner','v084_synthetic_owner']}}, {projection});
    const unrestored = await db.collection('restore_status').findOne({_id:'main',status:{$ne:'verified'}}, {projection});
    requireValue(owner && !marker && !preview && !unrestored, '正式数据库尚未准备、恢复未验或含测试标记。');
  } finally { await client.close(); }
}

async function run(action) {
  requireValue(['preflight','start'].includes(action) && process.argv.length === 3, '使用 preflight 或 start。');
  const root = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  requireValue(process.platform === 'linux' && process.getuid() !== 0 && userInfo().username === 'taproom-production' &&
    /^\/opt\/taproom-production\/releases\/[a-f0-9]{40}$/.test(root), '需要独立正式发布目录和非 root 服务账号。');
  requireValue(readdirSync(root).every(name => !/^\.env(?:\.|$)/i.test(name) || name === '.env.example'), '发布目录包含隐式环境文件。');
  const info = JSON.parse(readFileSync(path.join(root,'.next','required-server-files.json'),'utf8')).config.env;
  const env = productionEnvironment(process.env, {release:path.basename(root), commit:info.NEXT_PUBLIC_TAPROOM_BUILD_COMMIT,
    state:info.NEXT_PUBLIC_TAPROOM_SOURCE_STATE, environment:info.NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV, id:readProtectedBuildId(root)});
  await checkStore(env);
  if (action === 'preflight') {
    console.log('正式发布目录、基础配置及数据库只读预检通过。六项联网来源仅在 start 时校验。');
    return;
  }
  const base = loadUsabilityPreviewServices({action:'start', approvedModelConfig:'/etc/taproom-production/services/model.conf',
    approvedAsrConfig:'/etc/taproom-production/services/asr.conf', enableModel:true, modelOverride:model, imageModelOverride:model});
  const search = loadApprovedSearchConfiguration('/etc/taproom-production/services/search.conf');
  const services = {env:{...base.env,...search.env,POSTER_COPY_ENABLED:'true',TENCENT_RESEARCH_MODEL:model},status:{...base.status,...search.status}};
  requireApplicationServices(services, 'full');
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3000'],
    {cwd:root,env:{...env,...services.env},stdio:'inherit'});
  process.on('SIGTERM', () => child.kill('SIGTERM'));
  process.on('SIGINT', () => child.kill('SIGINT'));
  child.on('error', () => {process.exitCode = 1;});
  child.on('exit', code => {process.exitCode = code ?? 1;});
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run(process.argv[2]).catch(error => { console.error(error instanceof ProductionConfigurationError ? error.message : '正式启动拒绝。核对发布、受控配置、正式库及六项服务检查。'); process.exitCode = 1; });
}
