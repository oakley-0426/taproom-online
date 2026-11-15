#!/usr/bin/env node
// Credential-free CI. No .env loading, deployment, or existing database access.
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {cleanEnvironment, compilePlan} from './system.mjs';
import {verifyReviewedGuide} from './reviewed-guide.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modes = ['basic', 'database', 'typecheck', 'build'];
export async function rejectConfiguration(directory) {
  const blocked = (await fs.readdir(directory)).filter(name => /^\.env/i.test(name) && name !== '.env.example' || /^\.npmrc$/i.test(name));
  if (blocked.length) throw Error('CI refuses actual .env or .npmrc files; use a clean checkout without service configuration.');
}
export function ciEnvironment(source, state, uri = 'mongodb://127.0.0.1:1/', database = 'taproom_ci_' + randomUUID().replaceAll('-', '')) {
  const env = cleanEnvironment(source, {state, uri, database});
  return {...env, CI: 'true', GIT_CONFIG_NOSYSTEM: '1',
    NODE_OPTIONS: '--require=' + JSON.stringify(path.join(root, 'scripts/ci-network-guard.cjs'))};
}
function terminate(child, signal = 'SIGTERM') {
  if (!child?.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {if (error.code !== 'ESRCH') throw error;}
}
export async function runCommand(command, args, {cwd = root, env, logfile, timeoutMs = 300000, signal, echo = true} = {}) {
  const started = Date.now(), stream = createWriteStream(logfile);
  return await new Promise(resolve => {
    let timeout, hardKill, timedOut = false, aborted = false, spawnError;
    const child = spawn(command, args, {cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']});
    function stop(reason) {
      if (reason === 'timeout') timedOut = true; else aborted = true;
      terminate(child);
      hardKill ??= setTimeout(() => terminate(child, 'SIGKILL'), 5000);
    }
    stream.once('error', error => {spawnError = 'Cannot write CI log: ' + error.message; stop('abort');});
    const abort = () => stop('abort');
    signal?.addEventListener('abort', abort, {once: true});
    for (const [input, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      input.on('data', data => {stream.write(data); if (echo) output.write(data);});
    }
    child.once('error', error => {spawnError = error.message; stream.write(error.message + '\n');});
    child.once('close', (code, exitSignal) => {
      clearTimeout(timeout); clearTimeout(hardKill); signal?.removeEventListener('abort', abort);
      stream.end(() => resolve({status: code === 0 && !timedOut && !aborted && !spawnError ? 'passed' : 'failed',
        exitCode: code, signal: exitSignal, timedOut, aborted, ...(spawnError ? {error: spawnError} : {}),
        durationMs: Date.now() - started, log: path.basename(logfile)}));
    });
    timeout = setTimeout(() => stop('timeout'), timeoutMs);
    if (signal?.aborted) abort();
  });
}
export async function runSuites(suites, execute, signal) {
  const results = [];
  for (const suite of suites) {
    const commands = [];
    for (const args of suite.commands) {
      if (signal?.aborted || commands.some(result => result.status !== 'passed')) {
        commands.push({status: 'blocked', reason: signal?.aborted ? 'cancelled' : 'previous command failed', args}); continue;
      }
      commands.push({...await execute(args, suite.name, commands.length), args});
    }
    results.push({name: suite.name, status: commands.every(result => result.status === 'passed') ? 'passed' : 'failed', commands});
  }
  return results;
}
async function availablePort() {
  const server = createServer();
  return await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function startMongo(state, output, env, signal) {
  const {MongoClient} = await import('mongodb');
  const port = await availablePort(), dbpath = path.join(state, 'mongo');
  await fs.mkdir(dbpath);
  const uri = 'mongodb://127.0.0.1:' + port + '/?replicaSet=taproom-ci';
  // A previous run must never satisfy this run's port-binding readiness check.
  await fs.rm(path.join(output, 'mongod.log'), {force: true});
  const log = createWriteStream(path.join(output, 'mongod-startup.log'));
  const child = spawn('mongod', ['--dbpath', dbpath, '--bind_ip', '127.0.0.1', '--port', String(port),
    '--replSet', 'taproom-ci', '--wiredTigerCacheSizeGB', '0.25', '--oplogSize', '64',
    '--setParameter', 'diagnosticDataCollectionEnabled=false', '--logpath', path.join(output, 'mongod.log')],
    {env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']});
  let spawnError;
  child.once('error', error => {spawnError = error;});
  log.once('error', error => {spawnError = error;});
  child.stdout.pipe(log, {end: false}); child.stderr.pipe(log, {end: false});
  const closed = new Promise(resolve => child.once('close', code => {log.end(); resolve(code);}));
  async function stop() {
    terminate(child);
    let timer;
    await Promise.race([closed, new Promise(resolve => {timer = setTimeout(resolve, 15000);})]);
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null && !spawnError) {
      terminate(child, 'SIGKILL');
      await closed;
    }
  }
  const client = new MongoClient('mongodb://127.0.0.1:' + port + '/?directConnection=true',
    {serverSelectionTimeoutMS: 500, connectTimeoutMS: 500});
  try {
    const deadline = Date.now() + 45000;
    while (true) {
      if (signal.aborted) throw Error('CI cancelled during Mongo startup');
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) throw Error('Temporary Mongo exited before readiness; inspect mongod logs');
      // Only connect after our own mongod confirms it bound the chosen port.
      // This prevents a port-selection race from reaching another local instance.
      let readyLog = '';
      try {readyLog = await fs.readFile(path.join(output, 'mongod.log'), 'utf8');} catch (error) {if (error.code !== 'ENOENT') throw error;}
      if (!readyLog.includes('"msg":"Waiting for connections"')) {
        if (Date.now() >= deadline) throw Error('Temporary Mongo did not bind its listener');
        await delay(250); continue;
      }
      try {await client.connect(); await client.db('admin').command({ping: 1}); break;}
      catch (error) {if (Date.now() >= deadline) throw error; await delay(250);}
    }
    await client.db('admin').command({replSetInitiate: {_id: 'taproom-ci', members: [{_id: 0, host: '127.0.0.1:' + port}]}});
    while (!(await client.db('admin').command({hello: 1})).isWritablePrimary) {
      if (signal.aborted || Date.now() >= deadline) throw Error('Temporary Mongo did not become primary');
      await delay(250);
    }
    await client.close();
    return {uri, stop};
  } catch (error) {await client.close(); await stop(); throw error;}
}
export async function main(mode) {
  if (!modes.includes(mode)) throw Error('Usage: node scripts/ci.mjs basic|database|typecheck|build');
  const output = path.join(root, 'outputs/ci', mode), controller = new AbortController();
  const report = {mode, startedAt: new Date().toISOString(), status: 'failed', results: [], cleanup: 'not-started'};
  let state, mongo;
  await fs.mkdir(output, {recursive: true});
  const onSignal = () => controller.abort();
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
  try {
    await rejectConfiguration(root);
    await verifyReviewedGuide();
    const scripts = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).scripts;
    const plan = compilePlan(await fs.readFile(path.join(root, 'Makefile'), 'utf8'), scripts);
    state = await fs.mkdtemp(path.join(os.tmpdir(), 'taproom-ci-'));
    await Promise.all(['npm-user.conf', 'npm-global.conf'].map(name => fs.writeFile(path.join(state, name), '', {mode: 0o600})));
    let env = ciEnvironment(process.env, state);
    if (mode === 'database') {
      mongo = await startMongo(state, output, env, controller.signal);
      env = ciEnvironment(process.env, state, mongo.uri);
    }
    const suites = mode === 'basic' ? [{name: 'next-typegen', commands: [[process.execPath, 'node_modules/next/dist/bin/next', 'typegen']]}, ...plan.basic.map(name => ({name, commands: [['npm', 'run', name]]}))] :
      mode === 'database' ? plan.database.map(suite => ({name: suite.name, commands: suite.commands.map(args => [process.execPath, ...args])})) :
      mode === 'typecheck' ? [{name: 'typecheck', commands: [[process.execPath, 'node_modules/next/dist/bin/next', 'typegen'], ['npm', 'run', 'typecheck']]}] :
      [{name: 'build', commands: [['make', 'build']]}];
    report.results = await runSuites(suites, async ([command, ...args], name, index) => {
      await rejectConfiguration(root);
      console.log('\n[CI ' + mode + '] ' + name + ' (' + (index + 1) + ')');
      return await runCommand(command, args, {env, logfile: path.join(output, name.replaceAll(':', '-') + '-' + (index + 1) + '.log'),
        timeoutMs: mode === 'build' ? 1200000 : 300000, signal: controller.signal});
    }, controller.signal);
    report.status = report.results.every(result => result.status === 'passed') ? 'passed' : 'failed';
  } catch (error) {report.error = error.message; console.error(error.message);}
  finally {
    try {
      if (mongo) await mongo.stop();
      if (state) await fs.rm(state, {recursive: true, force: true});
      report.cleanup = 'passed';
    } catch (error) {report.cleanup = 'failed'; report.cleanupError = error.message; report.status = 'failed';}
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    report.finishedAt = new Date().toISOString();
    if (controller.signal.aborted) {report.status = 'failed'; report.cancelled = true;}
    await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
    if (process.env.GITHUB_STEP_SUMMARY) {
      const rows = report.results.map(result => '| ' + result.name + ' | ' + result.status + ' |').join('\n');
      await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, '### ' + mode + ': ' + report.status + '\n\n| Suite | Result |\n| --- | --- |\n' + rows +
        '\n\nCleanup: ' + report.cleanup + (report.error ? '\n\nSetup error: ' + report.error : '') + '\n');
    }
    console.log('\nCI ' + mode + ': ' + report.status + '; ' + report.results.filter(result => result.status === 'passed').length + '/' + report.results.length + ' suites passed; cleanup ' + report.cleanup);
  }
  process.exitCode = report.status === 'passed' ? 0 : controller.signal.aborted ? 130 : 1;
  return report;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {await main(process.argv[2]);} catch (error) {console.error(error.message); process.exitCode = 1;}
}
