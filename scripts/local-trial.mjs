#!/usr/bin/env node
// Existing local Mongo + reviewed production build only. No install, build or DB mutation.
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {readFileSync, writeFileSync, openSync, closeSync, lstatSync, realpathSync, readdirSync, existsSync, mkdirSync, unlinkSync, renameSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {TrialError, requireTrial as need, loadApprovedModelConfiguration, loadApprovedVoiceConfiguration, loadApprovedAsrConfiguration, overlayAsrConfiguration, unreadModelStatus, modelConfigurationKeys, voiceConfigurationKeys, asrConfigurationKeys, supportedModelNames} from './local-trial-config.mjs';

const root = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const absolute = value => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value && !/[\u0000-\u001f\u007f]/.test(value);
const port = value => Number.isSafeInteger(value) && value >= 1024 && value <= 65535;
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export function parseTrialArguments(args) {
  const result = {action: args[0], manifest: undefined, approvedModelConfig: undefined, approvedVoiceConfig: undefined, approvedAsrConfig: undefined, enableModel: false};
  need(['plan', 'start', 'status', 'stop'].includes(result.action), 'USE_PLAN_START_STATUS_STOP_WITH_MANIFEST');
  for (let index = 1; index < args.length;) {
    const flag = args[index++];
    if (flag === '--enable-model') {
      need(result.action === 'start' && !result.enableModel, 'OPTION_DENIED_OR_DUPLICATE');
      result.enableModel = true;
      continue;
    }
    const value = args[index++];
    need(absolute(value), 'EXPLICIT_ABSOLUTE_PATH_REQUIRED');
    if (flag === '--manifest' && !result.manifest) result.manifest = value;
    else if (flag === '--approved-model-config' && result.action === 'start' && !result.approvedModelConfig) result.approvedModelConfig = value;
    else if (flag === '--approved-voice-config' && result.action === 'start' && !result.approvedVoiceConfig) result.approvedVoiceConfig = value;
    else if (flag === '--approved-asr-config' && result.action === 'start' && !result.approvedAsrConfig) result.approvedAsrConfig = value;
    else throw new TrialError('OPTION_DENIED_OR_DUPLICATE');
  }
  need(result.manifest, 'EXPLICIT_MANIFEST_REQUIRED');
  need(!(result.approvedModelConfig && result.approvedVoiceConfig), 'APPROVED_CONFIG_SOURCES_CONFLICT');
  need(!result.enableModel || result.approvedModelConfig || result.approvedVoiceConfig, 'ENABLE_MODEL_REQUIRES_APPROVED_CONFIG');
  return result;
}
/** Called only for a new start, after the existing-process reuse check. */
export function loadApprovedTrialConfiguration(options) {
  need(!(options.approvedModelConfig && options.approvedVoiceConfig), 'APPROVED_CONFIG_SOURCES_CONFLICT');
  const base = options.approvedVoiceConfig ? loadApprovedVoiceConfiguration(options.approvedVoiceConfig)
    : options.approvedModelConfig ? loadApprovedModelConfiguration(options.approvedModelConfig) : {env: {}, status: unreadModelStatus()};
  return options.approvedAsrConfig ? overlayAsrConfiguration(base, loadApprovedAsrConfiguration(options.approvedAsrConfig)) : base;
}
export function validateTrialManifest(value, expectedRoot = root) {
  need(exactKeys(value, ['schema', 'root', 'sourceCommit', 'buildId', 'nodeExecutable', 'appPort', 'mongo']) && value.schema === 'taproom-local-trial-v1', 'MANIFEST_SCHEMA_INVALID');
  need(value.root === expectedRoot && absolute(value.root) && /^[a-f0-9]{40}$/.test(value.sourceCommit) && /^[A-Za-z0-9_-]{1,200}$/.test(value.buildId) && absolute(value.nodeExecutable) && port(value.appPort), 'MANIFEST_APP_IDENTITY_INVALID');
  const mongo = value.mongo;
  need(exactKeys(mongo, ['port', 'replicaSet', 'database', 'executable', 'dbPath', 'pidFile', 'pid', 'startedAt']) && port(mongo.port) && mongo.port !== value.appPort && /^[A-Za-z0-9_-]{1,100}$/.test(mongo.replicaSet) && /^[A-Za-z0-9_-]{1,100}$/.test(mongo.database) && ['executable', 'dbPath', 'pidFile'].every(key => absolute(mongo[key])) && Number.isSafeInteger(mongo.pid) && mongo.pid > 1 && typeof mongo.startedAt === 'string' && mongo.startedAt.length > 0 && mongo.startedAt.length < 100 && !/[\u0000-\u001f\u007f]/.test(mongo.startedAt), 'MANIFEST_MONGO_IDENTITY_INVALID');
  return value;
}
export function trialEnvironment(source, manifest, modelEnv = {}, configurationScope = 'model') {
  // Only OS prerequisites are inherited. HOME is preserved, never repurposed.
  const env = {};
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'LANG']) if (source[name] !== undefined) env[name] = source[name];
  need(['model', 'voice', 'asr'].includes(configurationScope), 'CONFIGURATION_SCOPE_DENIED');
  const voice = configurationScope === 'voice';
  const asr = configurationScope === 'asr';
  need(Object.keys(modelEnv).every(key => (asr ? asrConfigurationKeys : voice ? voiceConfigurationKeys : modelConfigurationKeys).includes(key)), 'MODEL_ENV_KEY_DENIED');
  need(voice || asr || modelEnv.TAP_CONTROL_TENCENT_ENABLED === undefined || modelEnv.TAP_CONTROL_TENCENT_ENABLED === 'false', 'MODEL_CONFIG_ASR_DENIED');
  return {...env, LC_ALL: 'C', TZ: 'UTC', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    MONGODB_URI: `mongodb://127.0.0.1:${manifest.mongo.port}/?replicaSet=${manifest.mongo.replicaSet}&directConnection=true`,
    MONGODB_DB: manifest.mongo.database, APP_DEPLOYMENT_ENV: 'test', APP_SECURE_COOKIES: 'false',
    FEEDBACK_WECOM_ENABLED: 'false', SYSTEM_ASSISTANT_ENABLED: 'false', TAP_CONTROL_TENCENT_ENABLED: 'false', ...modelEnv,
    ...(!voice && !asr ? {TAP_CONTROL_TENCENT_ENABLED: 'false'} : {})};
}
function publicModelStatus(value) {
  need(value?.providerVerified === false, 'APP_MODEL_RECORD_INVALID');
  if (value.configurationRead === false) return unreadModelStatus();
  if (value.configurationScope === 'asr') {
    need(value.configurationRead === true && value.configured === false && value.enabled === false && value.text === false && value.image === false &&
      typeof value.asrConfigured === 'boolean' && typeof value.asrEnabled === 'boolean' && (!value.asrEnabled || value.asrConfigured) &&
      value.searchConfigured === false && value.searchEnabled === false && value.researchConfigured === false, 'APP_MODEL_RECORD_INVALID');
    return {configurationRead: true, configurationScope: 'asr', configured: false, enabled: false, text: false, image: false,
      asrConfigured: value.asrConfigured, asrEnabled: value.asrEnabled, searchConfigured: false, searchEnabled: false, researchConfigured: false, providerVerified: false,
      keys: Object.fromEntries(asrConfigurationKeys.map(key => [key, value.keys?.[key] === 'present' ? 'present' : 'default']))};
  }
  need(value.configurationRead === true && value.configured === true && typeof value.enabled === 'boolean' && supportedModelNames.includes(value.model), 'APP_MODEL_RECORD_INVALID');
  const voice = value.configurationScope === 'voice';
  need(voice || value.configurationScope === undefined, 'APP_MODEL_RECORD_INVALID');
  if (voice) {
    need(['asrConfigured', 'asrEnabled', 'searchConfigured', 'searchEnabled', 'researchConfigured'].every(key => typeof value[key] === 'boolean') && (!value.asrEnabled || value.asrConfigured) && value.searchEnabled === value.searchConfigured, 'APP_MODEL_RECORD_INVALID');
  } else need(value.asrEnabled === false, 'APP_MODEL_RECORD_INVALID');
  return {configurationRead: true, configured: true, enabled: value.enabled, provider: 'tencent-tokenhub', model: value.model, region: 'ap-guangzhou',
    text: value.enabled, image: value.enabled && value.model === 'deepseek/deepseek-v4-flash-vision-exp', asrEnabled: false, providerVerified: false,
    ...(voice ? {configurationScope: 'voice', asrConfigured: value.asrConfigured, asrEnabled: value.asrEnabled, searchConfigured: value.searchConfigured, searchEnabled: value.searchEnabled, researchConfigured: value.researchConfigured} : {}),
    keys: Object.fromEntries((voice ? voiceConfigurationKeys : modelConfigurationKeys).map(key => [key, value.keys?.[key] === 'present' ? 'present' : 'default']))};
}
export function readinessReport(manifest, record, {health, auth, page}, version) {
  need(health.status === 200 && health.value?.app === 'taproom-internal' && health.value.ready === true && health.value.version === version, 'APP_HEALTH_FAILED');
  need(auth.status === 200 && auth.value?.user === null && typeof auth.value.setup === 'boolean', 'AUTH_METADATA_FAILED');
  need(page.status === 200 && typeof page.value === 'string' && page.value.includes(`data-build-commit="${manifest.sourceCommit}"`) && page.value.includes('data-build-state="clean"') && page.value.includes('data-deployment-environment="test"'), 'SERVED_PUBLIC_IDENTITY_MISMATCH');
  const configuration = publicModelStatus(record.modelConfiguration);
  return {schema: 'taproom-local-trial-ready-v1', root: manifest.root, pid: record.pid, startedAt: record.startedAt,
    sourceCommit: manifest.sourceCommit, buildId: manifest.buildId, url: `http://127.0.0.1:${manifest.appPort}`,
    running: true, ready: true, health: health.value, firstSetup: auth.value.setup, user: null,
    accountAction: auth.value.setup ? 'Create the first administrator in the local UI and set a password.' : 'Log in with the existing account and password; the launcher does not know or reset them.',
    passwordKnownByLauncher: false, modelConfiguration: configuration,
    providerVerified: false, asrEnabled: configuration.asrEnabled, searchEnabled: configuration.searchEnabled ?? false, accountsCreatedByLauncher: false, databaseWritesByLauncher: false};
}
// Shared start decision is injectable so duplicate starts and failures are tested without services.
export async function startOrReuse(runtime, configFile, enableModel = false) {
  need(typeof enableModel === 'boolean' && (!enableModel || configFile), 'ENABLE_MODEL_REQUIRES_APPROVED_CONFIG');
  const existing = runtime.readRecord();
  if (existing) {
    const report = await runtime.status(existing);
    need(report.running && report.ready, 'RECORDED_APP_NOT_READY_REFUSE_DUPLICATE');
    runtime.saveReady(report);
    return {...report, reused: true, configurationRequestApplied: false};
  }
  await runtime.available();
  let configuration = configFile ? runtime.loadConfiguration(configFile) : {env: {}, status: unreadModelStatus()};
  if (enableModel) {
    need(configuration.status.configurationRead === true && configuration.status.configured === true, 'ENABLE_MODEL_REQUIRES_LOADED_CONFIG');
    // Explicit opt-in affects only this new child; never rewrite the approved source.
    configuration = {env: {...configuration.env, SYSTEM_ASSISTANT_ENABLED: 'true'},
      status: {...configuration.status, enabled: true, text: true, image: configuration.status.model === 'deepseek/deepseek-v4-flash-vision-exp'}};
  }
  const record = await runtime.spawn(configuration);
  try {runtime.saveRecord(record);} catch (error) {await runtime.abortUnrecordedSpawn(record); throw error;}
  const report = await runtime.waitReady(record);
  runtime.saveReady(report);
  return {...report, reused: false, configurationRequestApplied: !!configFile};
}
export async function stopOwned(runtime) {
  const record = runtime.readRecord();
  runtime.verifyRecord(record);
  const wasRunning = runtime.alive(record.pid);
  if (wasRunning) {
    runtime.verifyProcess(record);
    runtime.signal(record.pid);
    await runtime.waitStopped(record.pid);
    need(!runtime.alive(record.pid), 'APP_STILL_STOPPING_NO_OTHER_SIGNAL');
  }
  runtime.clearRecords(record);
  return {stoppedOwnApp: wasRunning, alreadyExited: !wasRunning, pid: record.pid, mongoStopped: false};
}
function ordinary(file, maximum = 30000) {
  const info = lstatSync(file);
  need(info.isFile() && !info.isSymbolicLink() && info.uid === process.getuid() && info.nlink === 1 && !(info.mode & 0o022) && info.size <= maximum && realpathSync(file) === file, 'UNSAFE_LOCAL_FILE');
  return info;
}
function json(file) {ordinary(file); try {return JSON.parse(readFileSync(file, 'utf8'));} catch {throw new TrialError('LOCAL_JSON_INVALID');}}
function safeDirectory(directory, sharedParent = false) {
  if (!existsSync(directory)) mkdirSync(directory, {mode: 0o700});
  const info = lstatSync(directory);
  // .runtime is shared with other local tools and can already be 0755. Only
  // this launcher's own state directory needs to exclude group/world access.
  const unsafePermissions = sharedParent ? info.mode & 0o022 : (info.mode & 0o777) !== 0o700;
  need(info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid() && !unsafePermissions && realpathSync(directory) === directory, 'RUNTIME_DIRECTORY_UNSAFE');
}
export function prepareRuntimeDirectories(runtimeRoot, state) {
  safeDirectory(runtimeRoot, true);
  safeDirectory(state);
}
function command(file, args, manifest) {
  const result = spawnSync(file, args, {cwd: root, env: trialEnvironment(process.env, manifest), encoding: 'utf8', timeout: 10000, maxBuffer: 262144});
  need(!result.error && result.status === 0, 'LOCAL_IDENTITY_CHECK_FAILED');
  return result.stdout.trim();
}
function verifySource(manifest) {
  need(realpathSync(root) === manifest.root, 'ROOT_MISMATCH');
  need(command('/usr/bin/git', ['--no-optional-locks', 'rev-parse', 'HEAD'], manifest) === manifest.sourceCommit, 'SOURCE_CHANGED');
  need(command('/usr/bin/git', ['--no-optional-locks', 'status', '--porcelain'], manifest) === '', 'SOURCE_DIRTY');
  // Next automatically loads .env files. Refuse their presence by name, without reading them.
  need(readdirSync(root).every(name => !/^\.env/i.test(name) || name === '.env.example'), 'DOTENV_REFUSED');
  ordinary(manifest.nodeExecutable, Number.MAX_SAFE_INTEGER);
  need(readFileSync(path.join(root, '.next/BUILD_ID'), 'utf8').trim() === manifest.buildId, 'BUILD_CHANGED');
}
function alive(pid) {try {process.kill(pid, 0); return true;} catch (error) {if (error.code === 'ESRCH') return false; throw new TrialError('PROCESS_PERMISSION_DENIED');}}
function startedAt(pid, manifest) {return command('/bin/ps', ['-p', String(pid), '-o', 'lstart='], manifest);}
function names(pid, args, manifest) {
  const result = spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), ...args, '-Fn'], {env: trialEnvironment(process.env, manifest), encoding: 'utf8', timeout: 5000});
  need(!result.error && [0, 1].includes(result.status) && !result.stderr.trim(), 'PROCESS_INSPECTION_FAILED');
  return result.stdout.split('\n').filter(line => line.startsWith('n')).map(line => line.slice(1));
}
function ownProcess(pid, start, executable, listener, manifest, cwd, allowNoListener = false) {
  need(Number.isSafeInteger(pid) && pid > 1 && alive(pid) && startedAt(pid, manifest) === start, 'PROCESS_START_MISMATCH');
  need(names(pid, ['-d', 'txt'], manifest).includes(executable) && (!cwd || names(pid, ['-d', 'cwd'], manifest).includes(cwd)), 'PROCESS_EXECUTABLE_MISMATCH');
  const listeners = names(pid, [`-iTCP:${listener}`, '-sTCP:LISTEN'], manifest);
  need(allowNoListener && listeners.length === 0 || listeners.length === 1 && listeners[0] === `127.0.0.1:${listener}`, 'PROCESS_BIND_MISMATCH');
}
async function verifyMongo(manifest) {
  const mongo = manifest.mongo;
  ordinary(mongo.executable, Number.MAX_SAFE_INTEGER);
  need(realpathSync(mongo.dbPath) === mongo.dbPath && lstatSync(mongo.dbPath).isDirectory(), 'MONGO_PATH_MISMATCH');
  ordinary(mongo.pidFile);
  need(Number(readFileSync(mongo.pidFile, 'utf8').trim()) === mongo.pid, 'MONGO_PID_MISMATCH');
  ownProcess(mongo.pid, mongo.startedAt, mongo.executable, mongo.port, manifest);
  const client = new MongoClient(trialEnvironment({}, manifest).MONGODB_URI, {serverSelectionTimeoutMS: 2500});
  try {
    await client.connect();
    const admin = client.db('admin'), options = await admin.command({getCmdLineOpts: 1}), hello = await admin.command({hello: 1});
    const parsed = options.parsed;
    need(realpathSync(options.argv?.[0]) === mongo.executable && parsed?.storage?.dbPath === mongo.dbPath && parsed?.net?.port === mongo.port && parsed?.net?.bindIp === '127.0.0.1' && (parsed?.replication?.replSetName ?? parsed?.replication?.replSet) === mongo.replicaSet && parsed?.processManagement?.pidFilePath === mongo.pidFile && hello.isWritablePrimary === true && hello.setName === mongo.replicaSet, 'MONGO_IDENTITY_CHANGED');
  } finally {await client.close();}
}
function matchingRecord(record, manifest) {
  need(record?.schema === 'taproom-local-trial-process-v1' && record.root === root && record.sourceCommit === manifest.sourceCommit && record.buildId === manifest.buildId && record.executable === manifest.nodeExecutable && record.port === manifest.appPort && record.database === manifest.mongo.database && record.mongoPid === manifest.mongo.pid && record.mongoStartedAt === manifest.mongo.startedAt && record.modelConfiguration?.providerVerified === false, 'APP_RECORD_INVALID');
  need(Number.isSafeInteger(record.pid) && record.pid > 1 && typeof record.startedAt === 'string' && !!record.startedAt, 'APP_RECORD_INVALID');
  publicModelStatus(record.modelConfiguration);
}
async function publicStatus(record, manifest) {
  matchingRecord(record, manifest);
  ownProcess(record.pid, record.startedAt, record.executable, record.port, manifest, root);
  const base = `http://127.0.0.1:${manifest.appPort}`;
  const get = async route => {
    const response = await fetch(base + route, {cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2500)});
    return {status: response.status, value: route === '/' ? await response.text() : await response.json()};
  };
  const health = await get('/api/health'), auth = await get('/api/auth'), page = await get('/');
  return readinessReport(manifest, record, {health, auth, page}, JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version);
}
export function saveReady(file, report) {
  if (existsSync(file)) {
    const previous = json(file);
    need(previous.schema === report.schema && previous.root === report.root && previous.pid === report.pid && previous.startedAt === report.startedAt && previous.sourceCommit === report.sourceCommit && previous.buildId === report.buildId, 'READY_RECEIPT_IDENTITY_MISMATCH');
  }
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify({...report, checkedAt: new Date().toISOString()}, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    renameSync(temporary, file);
  } finally {if (existsSync(temporary)) unlinkSync(temporary);}
}
async function available(manifest) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new TrialError('APP_PORT_OCCUPIED_REFUSE_DUPLICATE')));
    server.listen({host: '127.0.0.1', port: manifest.appPort, exclusive: true}, () => server.close(resolve));
  });
}
async function launch(configuration, manifest) {
  const child = spawn(manifest.nodeExecutable, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(manifest.appPort)], {cwd: root, env: trialEnvironment(process.env, manifest, configuration.env, configuration.status.configurationScope ?? 'model'), detached: true, stdio: 'ignore'});
  await new Promise((resolve, reject) => {child.once('spawn', resolve); child.once('error', () => reject(new TrialError('NEXT_SPAWN_FAILED')));});
  child.unref();
  need(child.pid, 'NEXT_SPAWN_FAILED');
  let start;
  try {start = startedAt(child.pid, manifest); need(start, 'APP_START_TIME_MISSING');}
  catch (error) {if (child.exitCode === null) child.kill('SIGTERM'); throw error;}
  return {schema: 'taproom-local-trial-process-v1', pid: child.pid, startedAt: start, root, executable: manifest.nodeExecutable,
    sourceCommit: manifest.sourceCommit, buildId: manifest.buildId, port: manifest.appPort, database: manifest.mongo.database,
    mongoPid: manifest.mongo.pid, mongoStartedAt: manifest.mongo.startedAt, modelConfiguration: configuration.status};
}
async function waitReady(record, manifest) {
  let reason = 'APP_NOT_READY';
  for (let attempt = 0; attempt < 60; attempt++) {
    need(alive(record.pid), 'NEXT_EXITED_OUTPUT_NOT_LOGGED');
    try {return await publicStatus(record, manifest);}
    catch (error) {reason = error instanceof TrialError ? error.code : 'APP_HTTP_UNAVAILABLE';}
    await pause(500);
  }
  throw new TrialError('APP_NOT_READY_' + reason);
}
export async function main(args = process.argv.slice(2)) {
  need(process.platform === 'darwin', 'MAC_LOCAL_ENTRY_ONLY');
  const options = parseTrialArguments(args), manifest = validateTrialManifest(json(options.manifest));
  if (options.action !== 'stop') verifySource(manifest);
  const state = path.join(root, '.runtime', `local-trial-${manifest.appPort}`), recordFile = path.join(state, 'app-process.json'), readyFile = path.join(state, 'app-ready.json');
  if (options.action === 'plan') return {root, sourceCommit: manifest.sourceCommit, buildId: manifest.buildId, url: `http://127.0.0.1:${manifest.appPort}`, database: manifest.mongo.database, modelConfiguration: unreadModelStatus(), configurationSourceRequired: 'Explicit approved file path on start only; no private file has been read.', startsBrowser: false, databaseWritesByLauncher: false};
  if (options.action === 'status') {
    if (!existsSync(recordFile)) return {running: false, modelConfiguration: unreadModelStatus()};
    await verifyMongo(manifest);
    return publicStatus(json(recordFile), manifest);
  }
  prepareRuntimeDirectories(path.join(root, '.runtime'), state);
  const lockFile = path.join(state, 'operation.lock');
  let lock;
  try {lock = openSync(lockFile, 'wx', 0o600);} catch {throw new TrialError('OPERATION_LOCKED_REFUSE_DUPLICATE');}
  try {
    // A killed launcher leaves evidence for a human to verify before removing a
    // stale lock. Never silently take over a possibly active operation.
    writeFileSync(lock, JSON.stringify({schema: 'taproom-local-trial-lock-v1', root, pid: process.pid, startedAt: startedAt(process.pid, manifest)}) + '\n');
    if (options.action === 'stop') {
      return await stopOwned({readRecord: () => json(recordFile), verifyRecord: record => matchingRecord(record, manifest), alive,
        verifyProcess: record => ownProcess(record.pid, record.startedAt, record.executable, record.port, manifest, root, true),
        signal: pid => process.kill(pid, 'SIGTERM'),
        waitStopped: async pid => {for (let attempt = 0; attempt < 60 && alive(pid); attempt++) await pause(250);},
        clearRecords: record => {
          if (existsSync(readyFile)) {const ready = json(readyFile); need(ready.pid === record.pid && ready.startedAt === record.startedAt && ready.sourceCommit === record.sourceCommit && ready.buildId === record.buildId && ready.root === root, 'READY_RECEIPT_IDENTITY_MISMATCH'); unlinkSync(readyFile);}
          ordinary(recordFile); unlinkSync(recordFile);
        },
      });
    }
    await verifyMongo(manifest);
    return await startOrReuse({
      readRecord: () => existsSync(recordFile) ? json(recordFile) : null,
      status: record => publicStatus(record, manifest),
      saveReady: report => saveReady(readyFile, report),
      available: () => available(manifest), loadConfiguration: () => loadApprovedTrialConfiguration(options),
      spawn: configuration => launch(configuration, manifest),
      saveRecord: record => writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n', {flag: 'wx', mode: 0o600}),
      abortUnrecordedSpawn: async record => {
        if (!alive(record.pid)) return;
        ownProcess(record.pid, record.startedAt, record.executable, record.port, manifest, root, true);
        process.kill(record.pid, 'SIGTERM');
      },
      waitReady: record => waitReady(record, manifest),
    }, options.approvedVoiceConfig || options.approvedModelConfig || options.approvedAsrConfig, options.enableModel);
  } finally {closeSync(lock); unlinkSync(lockFile);}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    // Provider/config/process errors can contain secrets. Only our fixed codes leave this boundary.
    console.error(JSON.stringify({status: 'failed', reason: error instanceof TrialError ? error.code : 'LOCAL_TRIAL_OPERATION_FAILED', providerVerified: false}));
    process.exitCode = 1;
  });
}
