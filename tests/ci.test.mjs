import assert from 'node:assert/strict';
import {test} from 'node:test';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {ciEnvironment, rejectConfiguration, runCommand, runSuites} from '../scripts/ci.mjs';

test('CI never inherits database, model credentials, Node injection or user npm configuration', () => {
  const env = ciEnvironment({PATH: process.env.PATH, HOME: '/unchanged', MONGODB_URI: 'mongodb://business.invalid',
    SYSTEM_ASSISTANT_TOKENHUB_API_KEY: 'never-copy', NODE_OPTIONS: '--require=bad', NPM_CONFIG_USERCONFIG: '/private'}, '/synthetic');
  assert.equal(env.HOME, '/unchanged');
  assert.equal(env.MONGODB_URI, 'mongodb://127.0.0.1:1/');
  assert.match(env.MONGODB_DB, /^taproom_ci_[a-f0-9]{32}$/);
  assert.equal(env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY, undefined);
  assert.equal(env.NPM_CONFIG_USERCONFIG, '/synthetic/npm-user.conf');
  assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
  assert.match(env.NODE_OPTIONS, /ci-network-guard\.cjs/);
});
test('CI rejects actual configuration files including env variants', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taproom-ci-test-'));
  try {
    await fs.writeFile(path.join(directory, '.env.example'), '');
    await rejectConfiguration(directory);
    for (const name of ['.env.local', '.env.production', '.ENV', '.npmrc']) {
      await fs.writeFile(path.join(directory, name), '');
      await assert.rejects(rejectConfiguration(directory), /refuses actual/);
      await fs.unlink(path.join(directory, name));
    }
  } finally {await fs.rm(directory, {recursive: true, force: true});}
});
test('failed suite preserves command ordering, blocks its dependent command, continues later suites', async () => {
  const executed = [];
  const results = await runSuites([{name: 'failure', commands: [['fail'], ['dependent']]}, {name: 'later', commands: [['pass'], ['next']]}], async args => {
    executed.push(args[0]); return {status: args[0] === 'fail' ? 'failed' : 'passed'};
  });
  assert.deepEqual(executed, ['fail', 'pass', 'next']);
  assert.deepEqual(results.map(result => result.status), ['failed', 'passed']);
  assert.equal(results[0].commands[1].status, 'blocked');
});
test('timeout and failure produce non-passing results with retained logs', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'taproom-ci-test-'));
  try {
    const failed = await runCommand(process.execPath, ['-e', 'console.error("synthetic failure");process.exit(9)'],
      {env: {...process.env}, logfile: path.join(directory, 'failure.log'), echo: false});
    assert.equal(failed.status, 'failed'); assert.equal(failed.exitCode, 9);
    assert.match(await fs.readFile(path.join(directory, 'failure.log'), 'utf8'), /synthetic failure/);
    const timedOut = await runCommand(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'],
      {env: {...process.env}, logfile: path.join(directory, 'timeout.log'), timeoutMs: 100, echo: false});
    assert.equal(timedOut.status, 'failed'); assert.equal(timedOut.timedOut, true);
  } finally {await fs.rm(directory, {recursive: true, force: true});}
});
test('transport guard permits loopback mocks and rejects external TCP and DNS before I/O', () => {
  const guard = fileURLToPath(new URL('../scripts/ci-network-guard.cjs', import.meta.url));
  const code = `
    const assert=require('node:assert/strict'), net=require('node:net'), dns=require('node:dns'), http=require('node:http');
    assert.throws(()=>net.connect({host:'provider.example',port:443}), {code:'CI_NETWORK_BLOCKED'});
    dns.lookup('provider.example', error=>assert.equal(error.code,'CI_NETWORK_BLOCKED'));
    new dns.Resolver().resolve4('provider.example', error=>assert.equal(error.code,'CI_NETWORK_BLOCKED'));
    dns.promises.lookup('provider.example').then(()=>{throw Error('unexpected DNS success');},error=>assert.equal(error.code,'CI_NETWORK_BLOCKED'));
    import('node:net').then(({connect})=>assert.throws(()=>connect({host:'provider.example',port:443}), {code:'CI_NETWORK_BLOCKED'}));
    const server=http.createServer((request,response)=>response.end('mock'));
    server.listen(0,'127.0.0.1',async()=>{
      try { assert.equal(await (await fetch('http://127.0.0.1:'+server.address().port)).text(),'mock'); }
      catch(error){ console.error(error);process.exitCode=1; }
      finally {server.closeAllConnections();server.close();}
    });
  `;
  const result = spawnSync(process.execPath, ['--require', guard, '-e', code], {encoding: 'utf8', timeout: 10000});
  assert.equal(result.status, 0, result.stderr);
});
