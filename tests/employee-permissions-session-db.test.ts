import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';

assert.match(process.env.MONGODB_URI || '', /^mongodb:\/\/(127\.0\.0\.1|localhost)(:|\/)/);
const database = 'taproom_permission_sessions_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_DB = database;
const {getDb, getClient, createIndexes} = await import('../scripts/mongo.mjs');
const {actor, createSession, passwordHash, verifyPassword} = await import('../lib/auth');
const account = await import('../app/api/account/route');
const auth = await import('../app/api/auth/route');
const team = await import('../app/api/team/route');
const db = await getDb(), client = await getClient(), base = 'http://localhost:3000';
const request = (path: string, method: string, token: string, body?: unknown) => new Request(base + path, {
  method, headers: {Origin: base, Host: 'localhost:3000', Cookie: 'taproom_session=' + token},
  ...(body === undefined ? {} : {body: JSON.stringify(body)}),
});
async function fixture(mustChangePassword = false) {
  assert.equal(db.databaseName, database);
  for (const collection of await db.collections()) await collection.deleteMany({});
  const password = randomUUID(), replacement = randomUUID();
  await db.collection('store_meta').insertOne({_id: 'main' as any, owner: 'boss'});
  await db.collection('users').insertMany([
    {_id: 'boss' as any, username: 'boss', role: 'admin', passwordHash: passwordHash(randomUUID()), passwordVersion: 0, permissionVersion: 0},
    {_id: 'worker' as any, username: 'worker', role: 'staff', templateId: 'readonly', passwordHash: passwordHash(password), passwordVersion: 0, permissionVersion: 0, mustChangePassword},
  ]);
  return {password, replacement, ownerToken: await createSession('boss'), workerToken: await createSession('worker')};
}
async function workerSnapshot() {
  return {
    user: await db.collection('users').findOne({_id: 'worker' as any}),
    sessions: await db.collection('auth_sessions').find({userId: 'worker'}).sort({_id: 1}).toArray(),
    audits: await db.collection('permission_audit').find({target: 'worker'}).sort({_id: 1}).toArray(),
  };
}

try {
  await createIndexes(db);
  for (const cancellation of ['owner revokes all sessions', 'employee logs out the current session'] as const) {
    await test(`Password change: ${cancellation} while the authenticated request is reading its body`, {timeout: 30000}, async () => {
      const f = await fixture();
      const changeRequest = request('/api/account', 'PATCH', f.workerToken, {currentPassword: f.password, newPassword: f.replacement});
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      const readBody = changeRequest.text.bind(changeRequest);
      changeRequest.text = async () => {entered.resolve(); await release.promise; return readBody();};
      const pending = account.PATCH(changeRequest);
      await entered.promise; // actor() has already accepted this session; no write has begun.
      let before: Awaited<ReturnType<typeof workerSnapshot>>;
      try {
        const response = cancellation === 'owner revokes all sessions'
          ? await team.PATCH(request('/api/team', 'PATCH', f.ownerToken, {action: 'revoke', userId: 'worker', version: 0}))
          : await auth.POST(request('/api/auth', 'POST', f.workerToken, {action: 'logout'}));
        assert.equal(response.status, 200, await response.text());
        assert.equal(await actor(request('/api/account', 'GET', f.workerToken)), null);
        before = await workerSnapshot();
      } finally {release.resolve();}
      const response = await pending;
      assert.equal(response.status, 401, `An already revoked password-change request returned ${response.status}`);
      assert.match(response.headers.get('set-cookie') || '', /Max-Age=0/);
      assert.deepEqual(await workerSnapshot(), before!, 'The rejected request must not modify the account, sessions, or audit');
      assert.equal(await db.collection('permission_audit').countDocuments({action: 'employee.password-change'}), 0);
      const worker = (await workerSnapshot()).user!;
      assert(verifyPassword(f.password, worker.passwordHash));
      assert(!verifyPassword(f.replacement, worker.passwordHash));
    });
  }
  await test('Password change: a valid first-login session with no business grants can change its password and revokes both device sessions', {timeout: 30000}, async () => {
    const f = await fixture(true), otherToken = await createSession('worker');
    const initial = await actor(request('/api/account', 'GET', f.workerToken));
    assert(initial?.mustChangePassword); assert.deepEqual(initial.permissions, []);
    const response = await account.PATCH(request('/api/account', 'PATCH', f.workerToken, {currentPassword: f.password, newPassword: f.replacement}));
    assert.equal(response.status, 200, await response.text());
    assert.match(response.headers.get('set-cookie') || '', /Max-Age=0/);
    const worker = (await workerSnapshot()).user!;
    assert.equal(worker.mustChangePassword, false); assert.equal(worker.passwordVersion, 1);
    assert(verifyPassword(f.replacement, worker.passwordHash)); assert(!verifyPassword(f.password, worker.passwordHash));
    for (const token of [f.workerToken, otherToken]) assert.equal(await actor(request('/api/account', 'GET', token)), null);
    assert.equal(await db.collection('auth_sessions').countDocuments({userId: 'worker'}), 0);
    const audits = await db.collection('permission_audit').find({action: 'employee.password-change'}).toArray();
    assert.equal(audits.length, 1); assert.equal(audits[0].target, 'worker');
    const serialized = JSON.stringify(audits);
    assert(!serialized.includes(f.password)); assert(!serialized.includes(f.replacement)); assert(!serialized.includes('passwordHash'));
  });
} finally {
  assert.equal(db.databaseName, database);
  await db.dropDatabase();
  await client.close();
}
