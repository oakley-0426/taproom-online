import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const uri = new URL(process.env.MONGODB_URI || '');
assert.ok(['127.0.0.1','localhost','[::1]'].includes(uri.hostname));
const database = 'taproom_monthly_test_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_DB = database;
const {getDb, getClient} = await import('../scripts/mongo.mjs');
const {initializeStore} = await import('../db/store');
const {cookieName, createSession, revoke} = await import('../lib/auth');
const {GET} = await import('../app/api/monthly-report/route');
const db = await getDb();
try {
  await initializeStore();
  const tokens = new Map<string,string>();
  for (const id of ['admin','manager','staff','developer','supplier']) {
    await db.collection('users').insertOne({_id: id as any, username: id, role: ['admin','manager'].includes(id) ? 'admin' : 'staff',
      ...(id === 'developer' ? {accountType: 'developer'} : id === 'supplier' ? {realm: 'supplier'} : {})});
    tokens.set(id, await createSession(id));
  }
  const request = (id: string, query = '') => new Request('http://localhost/api/monthly-report' + query,
    {headers: {cookie: cookieName + '=' + (tokens.get(id) ?? '')}});
  for (const [id, code] of [['admin',403],['manager',403],['staff',403],['supplier',401],['anonymous',401]] as const) {
    const reply = await GET(request(id));
    assert.equal(reply.status, code);
    assert.match(reply.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(Object.keys(await reply.json()), ['message']);
  }
  const reply = await GET(request('developer'));
  assert.equal(reply.status, 200, await reply.clone().text());
  const report = await reply.json();
  assert.equal(report.month, report.currentMonth);
  assert.equal(report.supply.finished, 0);
  for (const invalid of ['?month=2026-13','?month=','?month=3000-01','?month=2025-01&month=2026-01']) {
    assert.equal((await GET(request('developer', invalid))).status, 400);
  }
  const dev = {_id: 'developer' as any};
  await db.collection('users').updateOne(dev, {$set: {accountType: 'internal'}});
  assert.equal((await GET(request('developer'))).status, 403);
  await db.collection('users').updateOne(dev, {$set: {accountType: 'developer', mustChangePassword: true}});
  assert.equal((await GET(request('developer'))).status, 403);
  await db.collection('users').updateOne(dev, {$set: {disabled: true}});
  assert.equal((await GET(request('developer'))).status, 401);
  await db.collection('users').updateOne(dev, {$set: {disabled: false, mustChangePassword: false}});
  await revoke(request('developer'));
  assert.equal((await GET(request('developer'))).status, 401);
  console.log('月报开发者读取、月份校验、角色隔离、身份撤销、首登改密及会话失效通过');
} finally {
  assert.equal(db.databaseName, database);
  await db.dropDatabase();
  await (await getClient()).close();
}
