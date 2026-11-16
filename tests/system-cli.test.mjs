import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {cleanEnvironment, compilePlan, parseArguments, targetScripts} from '../scripts/system.mjs';

assert.equal(parseArguments([]).action, 'check');
assert.equal(parseArguments(['start', '--offline-install', '--public-npm-cache', '/explicit/public-cache']).offlineInstall, true);
assert.equal(parseArguments(['health', '--configured-env', '--json']).json, true);
for (const args of [['health'], ['check', '--offline-install'], ['start', '--unknown'], ['install', '--offline-install', '--offline-install'], ['install', '--public-npm-cache'], ['health', '--configured-env', '--uri', 'never-accept-uri-on-command-line']]) {
  assert.throws(() => parseArguments(args));
}
const source = new Proxy({PATH: '/fake/bin', HOME: '/fake/home', MONGODB_URI: 'unused-real-source', TENCENT_TOKENHUB_API_KEY: 'never-copy', NODE_OPTIONS: '--require=never', APP_DEPLOYMENT_ENV: 'production'}, {
  get(target, key) {if (['MONGODB_URI', 'TENCENT_TOKENHUB_API_KEY', 'NODE_OPTIONS', 'APP_DEPLOYMENT_ENV'].includes(key)) throw Error('unapproved environment read'); return target[key];},
});
const env = cleanEnvironment(source, {state: '/isolated/state', uri: 'mongodb://127.0.0.1:27038/?replicaSet=synthetic', database: 'synthetic_only'});
assert.equal(env.HOME, '/fake/home');
assert.equal(env.MONGODB_DB, 'synthetic_only');
assert.equal(env.APP_DEPLOYMENT_ENV, 'test');
assert.equal(env.NEXT_TELEMETRY_DISABLED, '1');
assert.equal(env.NPM_CONFIG_USERCONFIG, path.join('/isolated/state', 'npm-user.conf'));
assert(!Object.hasOwn(env, 'TENCENT_TOKENHUB_API_KEY'));
assert(!Object.hasOwn(env, 'NODE_OPTIONS'));
assert(!Object.hasOwn(env, 'NPM_CONFIG_REGISTRY'));

const makefile = await readFile(new URL('../Makefile', import.meta.url), 'utf8');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const plan = compilePlan(makefile, pkg.scripts);
assert.deepEqual(plan.basic, targetScripts(makefile, 'test'));
assert(plan.basic.includes('test:feedback'));
assert(plan.basic.includes('test:system-cli'));
assert(plan.database.some(item => item.name === 'test:data-health-db'));
assert.deepEqual(plan.database.find(item => item.name === 'test:order-approval-db')?.commands, [['--import', 'tsx', 'tests/order-payment-approvals-db.test.ts'], ['--import', 'tsx', 'tests/feishu-identity-db.test.ts']]);
assert.deepEqual(plan.database.find(item => item.name === 'test:purchase-import-db')?.commands, [['--import', 'tsx', 'tests/purchase-import-db.test.ts'], ['--import', 'tsx', 'tests/purchase-import-master-db.test.ts']]);
const search = plan.database.find(item => item.name === 'test:search-db');
assert.deepEqual(search.commands.map(args => args.at(-1)), ['tests/catalog-search-db.test.ts', 'tests/catalog-auto-search-db.test.ts']);
assert(plan.database.every(item => item.commands.every(args => !args.some(arg => arg.startsWith('--env-file')))));
for (const fixture of ['test:\n\t@echo bypass\n', 'test:\n\t@bash scripts/run-npm.sh one\n\t@bash scripts/run-npm.sh one\n']) assert.throws(() => targetScripts(fixture, 'test'));
const isolatedDbMakefile = 'test:\n\t@bash scripts/run-npm.sh one\ntest-db:\n\t@bash scripts/run-npm.sh two\n';
assert.deepEqual(compilePlan(isolatedDbMakefile, {one: 'node tests/basic.mjs', two: 'node --import tsx tests/explicit-db.ts && node --env-file=.env.local --import tsx tests/legacy-db.mjs'}).database, [{name: 'two', commands: [['--import', 'tsx', 'tests/explicit-db.ts'], ['--import', 'tsx', 'tests/legacy-db.mjs']]}]);
for (const command of [
  'node --env-file=.env.local --import tsx tests/db.ts && arbitrary-command',
  'node --import tsx tests/db.ts && arbitrary-command',
  'node --env-file=.env.production --import tsx tests/db.ts',
  'node --env-file-if-exists=.env.local --import tsx tests/db.ts',
  'node --import another-loader tests/db.ts',
  'node --import tsx --test tests/one-db.ts tests/two-db.ts',
  'node --import tsx tests/../outside.ts',
  'MONGODB_URI=unapproved node --import tsx tests/db.ts',
  'node --import tsx tests/db.ts; arbitrary-command',
]) assert.throws(() => compilePlan(isolatedDbMakefile, {one: 'node tests/basic.mjs', two: command}));
console.log('PASS: developer CLI explicit arguments, secret-free child environment, complete current-worktree plan, legacy/explicit-env DB command ordering and unsupported-recipe rejection. No database or external provider was used.');
