// Resume only the already approved, shared synthetic Mongo. Never initialize or stop it.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {constants} from 'node:fs';
import {access, lstat, open, realpath} from 'node:fs/promises';
import {createConnection, createServer} from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const port = 27049, replicaSet = 'taproom-lifecycle-local';
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export class IphoneMongoError extends Error {
  constructor(code) { super(code); this.name = 'IphoneMongoError'; this.code = code; }
}
const need = (value, code) => { if (!value) throw new IphoneMongoError(code); };
const result = (ready, reused) => ({ready, reused, port, replicaSet});
const owner = root => createHash('sha256').update(root).digest('hex');

/** Validate the two explicit owner records, without loading any environment file. */
export function validateIphoneMongoIdentity({voiceRoot, voice, local}) {
  need(typeof voiceRoot === 'string' && path.isAbsolute(voiceRoot) && path.resolve(voiceRoot) === voiceRoot &&
    path.basename(voiceRoot) === 'v08-lifecycle-voice', 'IPHONE_MONGO_ROOT_INVALID');
  const localRoot = path.resolve(voiceRoot, '../v08-lifecycle-local');
  const state = path.join(localRoot, '.runtime/lifecycle-local');
  const executable = path.resolve(voiceRoot, '../../.runtime/mongodb/mongodb-macos-x86_64--8.0.32/bin/mongod');
  const uri = `mongodb://127.0.0.1:${port}/?replicaSet=${replicaSet}`;
  need(voice?.version === 1 && voice.root === voiceRoot && voice.owner === owner(voiceRoot) && uuid.test(voice.id) &&
    voice.appPort === 3135 && /^taproom_lifecycle_voice_demo_[a-f0-9]{32}$/.test(voice.database), 'IPHONE_MONGO_VOICE_OWNER_INVALID');
  need(local?.version === 1 && local.root === localRoot && local.owner === owner(localRoot).slice(0, 12) && uuid.test(local.id) &&
    local.appPort === 3134 && /^taproom_lifecycle_local_[a-f0-9]{32}$/.test(local.database), 'IPHONE_MONGO_LOCAL_OWNER_INVALID');
  need(local.mongoPort === port && local.replicaSet === replicaSet && local.mongoBin === executable &&
    local.uri === uri && voice.uri === uri, 'IPHONE_MONGO_TARGET_MISMATCH');
  return {voiceRoot, localRoot, state, executable, uri, dbPath: path.join(state, 'mongo-data'),
    pidFile: path.join(state, 'mongo.pid'), logFile: path.join(state, 'mongo.log')};
}

/** Only admin process/replica metadata is accepted; no application collection is read. */
export function validateIphoneMongoServer(identity, {options, hello, config}) {
  const parsed = options?.parsed;
  need(options?.argv?.[0] === identity.executable && parsed?.storage?.dbPath === identity.dbPath &&
    parsed?.net?.port === port && parsed?.net?.bindIp === '127.0.0.1' &&
    (parsed?.replication?.replSetName ?? parsed?.replication?.replSet) === replicaSet &&
    parsed?.processManagement?.pidFilePath === identity.pidFile && parsed?.processManagement?.fork === true &&
    parsed?.systemLog?.destination === 'file' && parsed?.systemLog?.path === identity.logFile,
  'IPHONE_MONGO_SERVER_IDENTITY_MISMATCH');
  need(hello?.setName === replicaSet && config?.config?._id === replicaSet && config.config.members?.length === 1 &&
    config.config.members[0]._id === 0 && config.config.members[0].host === `127.0.0.1:${port}`,
  'IPHONE_MONGO_REPLICA_IDENTITY_MISMATCH');
  return hello.isWritablePrimary === true;
}

async function directory(file, privateDirectory = false) {
  const info = await lstat(file);
  need(info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid() && await realpath(file) === file &&
    !(info.mode & (privateDirectory ? 0o077 : 0o022)), 'IPHONE_MONGO_DIRECTORY_UNSAFE');
}
async function ordinary(file, {privateFile = false, maximum = Number.MAX_SAFE_INTEGER, nonempty = false} = {}) {
  need(await realpath(file) === file, 'IPHONE_MONGO_FILE_UNSAFE');
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    need(info.isFile() && info.uid === process.getuid() && info.nlink === 1 && info.size <= maximum &&
      (!nonempty || info.size > 0) && (privateFile ? (info.mode & 0o777) === 0o600 : !(info.mode & 0o022)),
    'IPHONE_MONGO_FILE_UNSAFE');
    return {handle, info};
  } catch (error) { await handle.close(); throw error; }
}
async function readOrdinary(file, options) {
  const {handle} = await ordinary(file, options);
  try { return await handle.readFile('utf8'); } finally { await handle.close(); }
}
async function verifyFile(file, options) { const {handle} = await ordinary(file, options); await handle.close(); }
async function readIdentity(voiceRoot) {
  need(typeof voiceRoot === 'string' && path.isAbsolute(voiceRoot) && path.resolve(voiceRoot) === voiceRoot &&
    await realpath(voiceRoot) === voiceRoot && voiceRoot === await realpath(moduleRoot), 'IPHONE_MONGO_ROOT_INVALID');
  const localRoot = path.resolve(voiceRoot, '../v08-lifecycle-local');
  await directory(voiceRoot); await directory(localRoot);
  for (const root of [voiceRoot, localRoot]) {
    await directory(path.join(root, '.runtime'));
    await directory(path.join(root, `.runtime/${root === voiceRoot ? 'lifecycle-voice' : 'lifecycle-local'}`), true);
  }
  const voice = JSON.parse(await readOrdinary(path.join(voiceRoot, '.runtime/lifecycle-voice/manifest.json'), {privateFile: true, maximum: 64 * 1024}));
  const local = JSON.parse(await readOrdinary(path.join(localRoot, '.runtime/lifecycle-local/manifest.json'), {privateFile: true, maximum: 64 * 1024}));
  const identity = validateIphoneMongoIdentity({voiceRoot, voice, local});
  await directory(identity.dbPath, true);
  await verifyFile(identity.executable); await access(identity.executable, constants.X_OK);
  // Existing WiredTiger metadata proves this is a resume, never a fresh database.
  for (const name of ['WiredTiger', 'WiredTiger.turtle']) await verifyFile(path.join(identity.dbPath, name), {privateFile: true, nonempty: true});
  // mongod writes these on resume: refuse pre-existing links or foreign ownership.
  for (const file of [identity.pidFile, identity.logFile]) {
    try { await verifyFile(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return identity;
}
function processAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw new IphoneMongoError('IPHONE_MONGO_PROCESS_PERMISSION_DENIED'); }
}
function inspect(command, args, allowEmpty = false) {
  const run = spawnSync(command, args, {encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024,
    env: {PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C'}});
  need(!run.error && (run.status === 0 || allowEmpty && run.status === 1) && !run.stderr.trim(), 'IPHONE_MONGO_PROCESS_INSPECTION_FAILED');
  return run.stdout.trim();
}
const names = (pid, args) => inspect('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), ...args, '-Fn'], true)
  .split('\n').filter(line => line.startsWith('n')).map(line => line.slice(1));
async function processIdentity(identity) {
  let raw;
  try { raw = await readOrdinary(identity.pidFile, {maximum: 100}); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  need(/^[1-9][0-9]*\s*$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) > 1, 'IPHONE_MONGO_PID_INVALID');
  const pid = Number(raw);
  if (!processAlive(pid)) return null;
  const startedAt = inspect('/bin/ps', ['-p', String(pid), '-o', 'lstart='], true);
  if (!startedAt) return null;
  // A reboot may leave a stale PID now belonging to an unrelated executable.
  // Never signal it; a separate port check below must still prove Mongo is absent.
  if (!names(pid, ['-d', 'txt']).includes(identity.executable)) return null;
  const listeners = names(pid, ['-iTCP', '-sTCP:LISTEN']);
  need(listeners.length === 1 && listeners[0] === `127.0.0.1:${port}`, 'IPHONE_MONGO_PROCESS_BIND_MISMATCH');
  need(inspect('/bin/ps', ['-p', String(pid), '-o', 'lstart='], true) === startedAt,
    'IPHONE_MONGO_PROCESS_CHANGED');
  return {pid, startedAt};
}
async function listening() {
  return new Promise((resolve, reject) => {
    const socket = createConnection({host: '127.0.0.1', port});
    const finish = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(1500, () => { socket.destroy(); reject(new IphoneMongoError('IPHONE_MONGO_PORT_CHECK_FAILED')); });
    socket.once('connect', () => finish(true));
    socket.once('error', error => {
      if (error.code === 'ECONNREFUSED') finish(false);
      else { socket.destroy(); reject(new IphoneMongoError('IPHONE_MONGO_PORT_CHECK_FAILED')); }
    });
  });
}
async function available() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', () => reject(new IphoneMongoError('IPHONE_MONGO_PORT_OCCUPIED')));
    server.listen({host: '127.0.0.1', port, exclusive: true}, () => server.close(resolve));
  });
}
async function serverReady(identity, process) {
  const client = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, {
    serverSelectionTimeoutMS: 2000, connectTimeoutMS: 2000, socketTimeoutMS: 3000, maxPoolSize: 1});
  try {
    await client.connect();
    const admin = client.db('admin');
    const options = await admin.command({getCmdLineOpts: 1});
    const hello = await admin.command({hello: 1});
    const config = await admin.command({replSetGetConfig: 1});
    const ready = validateIphoneMongoServer(identity, {options, hello, config});
    const current = await processIdentity(identity);
    need(current?.pid === process.pid && current.startedAt === process.startedAt, 'IPHONE_MONGO_PROCESS_CHANGED');
    return ready;
  } catch (error) {
    if (error.code === 94) throw new IphoneMongoError('IPHONE_MONGO_REPLICA_UNINITIALIZED');
    throw error;
  } finally { await client.close(); }
}
async function check(identity) {
  const process = await processIdentity(identity);
  if (!process) {
    need(!await listening(), 'IPHONE_MONGO_PORT_OWNER_UNKNOWN');
    return result(false, false);
  }
  return result(await serverReady(identity, process), true);
}
function resume(identity) {
  const run = spawnSync(identity.executable, ['--dbpath', identity.dbPath, '--replSet', replicaSet, '--port', String(port),
    '--bind_ip', '127.0.0.1', '--logpath', identity.logFile, '--pidfilepath', identity.pidFile, '--fork'],
  {cwd: identity.localRoot, env: {PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C'}, encoding: 'utf8', timeout: 20_000, maxBuffer: 64 * 1024});
  need(!run.error && run.status === 0, 'IPHONE_MONGO_RESUME_FAILED');
}
function sanitized(error) {
  return error instanceof IphoneMongoError ? error : new IphoneMongoError('IPHONE_MONGO_CHECK_FAILED');
}
export async function checkIphoneMongo({voiceRoot}) {
  try { return await check(await readIdentity(voiceRoot)); } catch (error) { throw sanitized(error); }
}
export async function ensureIphoneMongo({voiceRoot}) {
  try {
    const identity = await readIdentity(voiceRoot), current = await check(identity);
    if (current.ready) return current;
    if (!current.reused) {
      await available();
      // Revalidate ownership/data immediately before the only permitted mutation.
      await readIdentity(voiceRoot);
      resume(identity);
    }
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const status = await check(identity);
      if (status.ready) return result(true, current.reused);
      await pause(250);
    }
    throw new IphoneMongoError('IPHONE_MONGO_PRIMARY_NOT_READY');
  } catch (error) { throw sanitized(error); }
}
