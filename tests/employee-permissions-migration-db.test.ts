import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BSON, type Db} from 'mongodb';
import {backupCollections, captureBackup, writeBackup, readBackup, validateBackup, restoreBackup} from '../scripts/backup-store.mjs';
import {builtInTemplates} from '../lib/permissions';
import {initial} from '../lib/domain';
import {actor, createSession, passwordHash, verifyPassword} from '../lib/auth';
import {resolveUser} from '../lib/authorization';

// Every database and backup directory below belongs exclusively to this run.
const prefix = 'taproom_perm_mig_' + randomUUID().replaceAll('-', '').slice(0, 20);
const databases = new Set<string>(), directories = new Set<string>();
const configuredDatabase = process.env.MONGODB_DB;
process.env.MONGODB_DB = prefix + '_unused';
const {getClient, createIndexes} = await import('../scripts/mongo.mjs');
const client = await getClient();
const migrationScript = fileURLToPath(new URL('../scripts/migrate-employee-permissions.ts', import.meta.url));
const tsxLoader = import.meta.resolve('tsx');
const base = 'http://localhost:3000';
const req = (token: string) => new Request(base + '/api/account', {headers: {Cookie: 'taproom_session=' + token}});
const docs = (db: Db, name: string) => db.collection(name).find({}).sort({_id: 1}).toArray();
const serialize = (value: unknown) => BSON.EJSON.stringify(value, undefined, 0, {relaxed: false});

async function snapshot(db: Db) {
  const names = (await db.listCollections({}, {nameOnly: true}).toArray()).map(c => c.name).sort();
  return Object.fromEntries(await Promise.all(names.map(async name => [name, serialize(await docs(db, name))])));
}

async function fixture(label: string) {
  const name = prefix + '_' + label;
  databases.add(name);
  process.env.MONGODB_DB = name;
  const db = client.db(name), directory = await mkdtemp(join(tmpdir(), 'taproom-permission-migration-'));
  directories.add(directory);
  await createIndexes(db);
  const state = initial('admin'), password = 'Isolated-' + randomUUID(), hash = passwordHash(password);
  await db.collection('store_meta').insertOne({_id: 'main' as any, owner: state.owner, businessDay: state.businessDay, closedDays: [], nextKeg: 1, revision: 0});
  await db.collection('beers').insertMany(state.beers.map(beer => ({...beer, _id: beer.id as any})));
  await db.collection('users').insertMany([
    {_id: 'admin' as any, username: 'migration-owner', role: 'admin', passwordHash: hash, passwordVersion: 4},
    {_id: 'old-admin' as any, username: 'migration-admin', role: 'admin', passwordHash: hash},
    {_id: 'old-staff' as any, username: 'migration-staff', role: 'staff', passwordHash: hash, passwordVersion: 2, allow: ['inventory.assign'], deny: ['inventory.print'], displayName: '保留旧姓名'},
    {_id: 'disabled' as any, username: 'migration-disabled', role: 'staff', passwordHash: hash, disabled: true},
    {_id: 'assigned' as any, username: 'migration-assigned', role: 'staff', passwordHash: hash, templateId: 'staff', permissionVersion: 9, allow: ['supplier.view'], deny: ['tap.mount'], mustChangePassword: true},
  ]);
  await db.collection('permission_templates').insertOne({_id: 'staff' as any, name: '已定制店员', permissions: ['inventory.view', 'beer.view'], version: 7});
  const token = await createSession('old-staff', 2);
  return {name, db, directory, password, token};
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

function runMigration(f: Fixture, apply = false, gate?: string) {
  const env: NodeJS.ProcessEnv = {...process.env, MONGODB_DB: f.name};
  delete env.PERMISSION_MIGRATION_DB;
  if (gate !== undefined) env.PERMISSION_MIGRATION_DB = gate;
  return spawnSync(process.execPath, ['--import', tsxLoader, migrationScript, ...(apply ? ['--apply'] : [])], {
    cwd: f.directory, env, encoding: 'utf8', timeout: 30000,
  });
}
function plan(stdout: string) { return JSON.parse(stdout.slice(0, stdout.indexOf('\n}') + 2)); }
async function backupPaths(f: Fixture) {
  return (await readdir(join(f.directory, 'backups')).catch(() => [] as string[])).filter(p => p.endsWith('.jsonl')).map(p => join(f.directory, 'backups', p));
}
function target(f: Fixture, suffix: string) { const name = f.name + '_' + suffix; databases.add(name); return name; }
async function actors(db: Db) {
  return Object.fromEntries(await Promise.all((await docs(db, 'users')).map(async user => {
    const {permissionVersion: _version, ...resolved} = await resolveUser(db, user);
    return [String(user._id), resolved];
  })));
}
async function assertOldPasswordLogin(f: Fixture, username: string, expectedStatus: number) {
  const {POST} = await import('../app/api/auth/route');
  const response = await POST(new Request(base + '/api/auth', {method: 'POST', headers: {Origin: base, Host: 'localhost:3000'}, body: JSON.stringify({action: 'login', username, password: f.password})}));
  assert.equal(response.status, expectedStatus);
}

try {
  await test('migration dry-run reports legacy role mapping and writes neither database nor backup', async () => {
    const f = await fixture('dry'), before = await snapshot(f.db);
    const result = runMigration(f);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(plan(result.stdout), {database: f.name, mode: 'read-only', changes: [
      {id: 'admin', templateId: 'owner'}, {id: 'old-admin', templateId: 'legacy-admin'},
      {id: 'old-staff', templateId: 'legacy-staff'}, {id: 'disabled', templateId: 'legacy-staff'},
    ]});
    assert.deepEqual(await snapshot(f.db), before);
    assert.deepEqual(await backupPaths(f), []);
  });

  await test('migration --apply requires the exact target database gate before any write', async () => {
    const f = await fixture('gate'), before = await snapshot(f.db);
    for (const gate of [undefined, f.name + '_other']) {
      const result = runMigration(f, true, gate);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /PERMISSION_MIGRATION_DB/);
      assert.deepEqual(await snapshot(f.db), before);
      assert.deepEqual(await backupPaths(f), []);
    }
  });

  await test('migration preserves legacy account IDs, hashes, overrides, sessions and effective access', async () => {
    const f = await fixture('apply'), beforeUsers = await docs(f.db, 'users'), beforeActors = await actors(f.db);
    const beforeSessions = await docs(f.db, 'auth_sessions'), beforeTemplates = await docs(f.db, 'permission_templates');
    const sessionBefore = await actor(req(f.token));
    assert.equal(sessionBefore?.id, 'old-staff');
    const result = runMigration(f, true, f.name);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await actors(f.db), beforeActors);
    assert.deepEqual(await docs(f.db, 'auth_sessions'), beforeSessions);
    const sessionAfter = await actor(req(f.token));
    assert.equal(sessionAfter?.id, sessionBefore?.id);
    assert.deepEqual(sessionAfter?.permissions, sessionBefore?.permissions);
    for (const old of beforeUsers) {
      const current = await f.db.collection('users').findOne({_id: old._id});
      assert(current);
      for (const key of ['_id', 'username', 'role', 'passwordHash', 'passwordVersion', 'disabled', 'mustChangePassword', 'allow', 'deny', 'displayName']) {
        if (Object.hasOwn(old, key) || ['_id', 'username', 'role', 'passwordHash', 'passwordVersion', 'disabled', 'mustChangePassword'].includes(key)) assert.deepEqual(current[key], old[key], key);
      }
      assert(verifyPassword(f.password, current.passwordHash));
      assert.equal(current.permissionVersion, old.templateId ? old.permissionVersion : (old.permissionVersion || 0) + 1);
    }
    assert.deepEqual(await f.db.collection('permission_templates').findOne({_id: 'staff' as any}), beforeTemplates[0]);
    assert.deepEqual(await f.db.collection('users').findOne({_id: 'assigned' as any}), beforeUsers.find(u => String(u._id) === 'assigned'));
    const audit = await docs(f.db, 'permission_audit');
    assert.equal(audit.length, 1); assert.equal(audit[0].action, 'employee.migrate');
    assert(!serialize(audit).includes('passwordHash')); assert(!serialize(audit).includes(f.password));
    const paths = await backupPaths(f); assert.equal(paths.length, 1);
    assert.equal((await stat(paths[0])).mode & 0o777, 0o600);
    const archive = (await readFile(paths[0], 'utf8')).trimEnd().split('\n').map(line => BSON.EJSON.parse(line));
    assert.deepEqual(archive.filter(r => r.collection === 'users').map(r => r.document).sort((a, b) => a._id.localeCompare(b._id)), beforeUsers);
    assert.equal(await f.db.collection('permission_templates').countDocuments(), Object.keys(builtInTemplates).length);
    await assertOldPasswordLogin(f, 'migration-staff', 200);
    await assertOldPasswordLogin(f, 'migration-disabled', 401);
  });

  await test('repeated migration leaves accounts and customized templates unchanged', async () => {
    const f = await fixture('repeat');
    const first = runMigration(f, true, f.name); assert.equal(first.status, 0, first.stderr);
    const users = await docs(f.db, 'users'), templates = await docs(f.db, 'permission_templates'), sessions = await docs(f.db, 'auth_sessions');
    const second = runMigration(f, true, f.name); assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(plan(second.stdout).changes, []);
    assert.deepEqual(await docs(f.db, 'users'), users);
    assert.deepEqual(await docs(f.db, 'permission_templates'), templates);
    assert.deepEqual(await docs(f.db, 'auth_sessions'), sessions);
    // Explicit executions retain their own backup and audit, even when the plan is empty.
    assert.equal((await backupPaths(f)).length, 2);
    assert.equal(await f.db.collection('permission_audit').countDocuments(), 2);
  });

  await test('migration rejects missing or disabled owner without modifying the source', async () => {
    for (const disabled of [false, true]) {
      const f = await fixture(disabled ? 'disabledowner' : 'missingowner');
      if (disabled) await f.db.collection('users').updateOne({_id: 'admin' as any}, {$set: {disabled: true}});
      else await f.db.collection('store_meta').updateOne({_id: 'main' as any}, {$set: {owner: 'missing'}});
      const before = await snapshot(f.db), result = runMigration(f, true, f.name);
      assert.notEqual(result.status, 0); assert.match(result.stderr, /所有者账号不存在或已停用/);
      assert.deepEqual(await snapshot(f.db), before); assert.deepEqual(await backupPaths(f), []);
    }
  });

  await test('legacy owner with staff role can be backed up and migrated without privilege expansion', async () => {
    const f = await fixture('legacyowner');
    await f.db.collection('users').updateOne({_id: 'admin' as any}, {$set: {role: 'staff'}});
    const before = await actors(f.db), result = runMigration(f, true, f.name);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(await actors(f.db), before);
    assert.equal((await f.db.collection('users').findOne({_id: 'admin' as any}))?.templateId, 'legacy-owner');
    assert(!before.admin.permissions.includes('employee.create'));
    const path = (await backupPaths(f))[0], rollback = target(f, 'rollback');
    await restoreBackup(client, await readBackup(path), rollback);
    assert.deepEqual(await actors(client.db(rollback)), before);
    // A role conflict is accepted only for an existing owner; a broken reference is still rejected.
    await f.db.collection('store_meta').updateOne({_id: 'main' as any}, {$set: {owner: 'missing'}});
    await assert.rejects(() => captureBackup(f.db, client), /管理员账号缺失|所有者账号缺失/);
  });

  await test('migration applies the advertised compatibility plan for null and empty legacy template fields', async () => {
    const f = await fixture('empty');
    await f.db.collection('users').updateOne({_id: 'old-staff' as any}, {$set: {templateId: null}});
    await f.db.collection('users').updateOne({_id: 'old-admin' as any}, {$set: {templateId: ''}});
    const before = await actors(f.db), result = runMigration(f, true, f.name);
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await f.db.collection('users').findOne({_id: 'old-staff' as any}))?.templateId, 'legacy-staff');
    assert.equal((await f.db.collection('users').findOne({_id: 'old-admin' as any}))?.templateId, 'legacy-admin');
    assert.deepEqual(await actors(f.db), before);
    const rerun = runMigration(f); assert.equal(rerun.status, 0, rerun.stderr); assert.deepEqual(plan(rerun.stdout).changes, []);
  });

  await test('current complete backup restores permission data to a new database, never sessions or source changes', async () => {
    const f = await fixture('restore_current'), migrated = runMigration(f, true, f.name);
    assert.equal(migrated.status, 0, migrated.stderr);
    const before = await snapshot(f.db), beforeActors = await actors(f.db);
    const path = await writeBackup(await captureBackup(f.db, client), f.directory), payload = await readBackup(path);
    assert.equal(backupCollections.length,66);assert(backupCollections.includes('purchase_order_originals'));assert(backupCollections.includes('purchase_order_trash'));for(const name of ['preparation_drafts','preparation_sync_status','purchases','purchase_import_sources','lifecycle_plans','lifecycle_versions','lifecycle_assets','lifecycle_asset_data.files','lifecycle_asset_data.chunks','feishu_approval_sources','feishu_approval_versions','supplier_accounts','supplier_intake_submissions','supplier_intake_files'])assert(backupCollections.includes(name),`${name} must survive a complete restore`);
    assert.deepEqual(Object.keys(payload.manifest.counts), [...backupCollections]);
    assert(payload.manifest.counts.permission_templates > 0); assert(payload.manifest.counts.permission_audit > 0);
    assert(!Object.hasOwn(payload.manifest.counts, 'auth_sessions'));
    const destination = target(f, 'new'), report = await restoreBackup(client, payload, destination), restored = client.db(destination);
    assert.equal(report.target, destination);
    for (const name of backupCollections) assert.deepEqual(await docs(restored, name), await docs(f.db, name), name);
    assert.deepEqual(await actors(restored), beforeActors);
    assert.equal(await restored.collection('auth_sessions').countDocuments(), 0);
    assert.equal((await restored.collection('restore_status').findOne({_id: 'main' as any}))?.status, 'verified');
    assert.deepEqual(await snapshot(f.db), before);
    await assert.rejects(() => restoreBackup(client, payload, f.name), /拒绝/);
    await assert.rejects(() => restoreBackup(client, payload, destination), /已有集合/);
    process.env.MONGODB_DB = destination;
    assert.equal(await actor(req(f.token)), null);
    await assertOldPasswordLogin(f, 'migration-staff', 200);
    assert.deepEqual(await snapshot(f.db), before);
  });

  for (const oldCount of [23, 25, 29]) await test(`old ${oldCount}-collection v3 backup restores access and reports only missing newer collections`, async () => {
    const f = await fixture('restore' + oldCount);
    if (oldCount === 23) {
      await f.db.collection('permission_templates').deleteMany({});
      await f.db.collection('users').deleteOne({_id: 'assigned' as any});
    } else {
      const migrated = runMigration(f, true, f.name);
      assert.equal(migrated.status, 0, migrated.stderr);
    }
    const before = await snapshot(f.db), beforeActors = await actors(f.db);
    const original = await writeBackup(await captureBackup(f.db, client), f.directory);
    const records = (await readFile(original, 'utf8')).trimEnd().split('\n').map(line => BSON.EJSON.parse(line));
    const omitted = backupCollections.slice(oldCount);
    const legacyRecords = records.slice(0, -1).filter(record => !omitted.includes(record.collection));
    legacyRecords[0].collections = backupCollections.filter(name => !omitted.includes(name));
    const body = legacyRecords.map(serialize).join('\n') + '\n';
    const footer = {manifest: {counts: Object.fromEntries(Object.entries(records.at(-1).manifest.counts).filter(([name]) => !omitted.includes(name))), sha256: createHash('sha256').update(body).digest('hex')}};
    const path = join(f.directory, `legacy-${oldCount}.jsonl`);
    await writeFile(path, body + serialize(footer) + '\n', {mode: 0o600});
    const payload = await readBackup(path), summary = validateBackup(payload);
    assert.deepEqual(summary.missing, omitted);
    const destination = target(f, 'new'), report = await restoreBackup(client, payload, destination), restored = client.db(destination);
    assert.deepEqual(report.missing, omitted);
    assert.deepEqual((await restored.collection('restore_status').findOne({_id: 'main' as any}))?.missingLegacyCollections, omitted);
    for (const name of backupCollections) assert.deepEqual(await docs(restored, name), await docs(f.db, name), name);
    assert.deepEqual(await actors(restored), beforeActors);
    if (oldCount === 23) {
      assert.equal(await restored.collection('permission_templates').countDocuments(), 0);
      assert.equal(await restored.collection('permission_audit').countDocuments(), 0);
    } else {
      assert(await restored.collection('permission_templates').countDocuments() > 0);
      assert(await restored.collection('permission_audit').countDocuments() > 0);
    }
    for (const name of backupCollections.slice(25)) assert.equal(await restored.collection(name).countDocuments(), 0);
    process.env.MONGODB_DB = destination;
    assert.equal(await actor(req(f.token)), null);
    await assertOldPasswordLogin(f, 'migration-staff', 200);
    assert.deepEqual(await snapshot(f.db), before);
  });
} finally {
  for (const name of databases) {
    assert(name.startsWith(prefix + '_'));
    await client.db(name).dropDatabase();
  }
  await client.close();
  for (const directory of directories) await rm(directory, {recursive: true, force: true});
  if (configuredDatabase === undefined) delete process.env.MONGODB_DB;
  else process.env.MONGODB_DB = configuredDatabase;
}
