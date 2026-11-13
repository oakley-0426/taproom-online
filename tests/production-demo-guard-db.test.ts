import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Db, MongoClient} from 'mongodb';

// Direct original API handlers and real transactions; no Next server, .env file,
// provider, or operating database is used. A caller supplies a local synthetic RS.
const suppliedUri = process.env.MONGODB_URI;
assert(suppliedUri, 'Provide an explicit credential-free local synthetic replica-set URI.');
const target = new URL(suppliedUri);
assert.equal(target.protocol, 'mongodb:');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'Only a loopback synthetic MongoDB server is allowed.');
assert.equal(target.username, '', 'Synthetic test URIs must not contain credentials.');
assert.equal(target.password, '', 'Synthetic test URIs must not contain credentials.');
assert(target.searchParams.get('replicaSet'), 'A replica-set URI is required.');

const database = 'taproom_production_demo_guard_' + randomUUID().replaceAll('-', '');
const controlledKeys = ['MONGODB_DB', 'APP_DEPLOYMENT_ENV', 'NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV', 'APP_SESSION_COOKIE_NAME', 'APP_LAN_ORIGIN'] as const;
const previousEnvironment = new Map(controlledKeys.map(key => [key, process.env[key]]));
const previousFetch = globalThis.fetch;
process.env.MONGODB_DB = database;
// Keep build metadata explicitly synthetic. Runtime production must still reject
// demo, including when a test build is promoted without rebuilding its bundle.
process.env.NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV = 'test';
process.env.APP_DEPLOYMENT_ENV = 'test';
process.env.APP_SESSION_COOKIE_NAME = 'taproom_demo_guard_' + randomUUID().slice(0, 8);
process.env.APP_LAN_ORIGIN = '';
globalThis.fetch = async () => {throw Error('Demo API tests must not call external services.');};

let client: MongoClient | undefined;
let db: Db | undefined;
try {
  const {getClient, getDb, createIndexes} = await import('../scripts/mongo.mjs');
  client = await getClient();
  db = await getDb();
  assert.equal(db!.databaseName, database);
  const hello = await db!.admin().command({hello: 1});
  assert.equal(hello.setName, target.searchParams.get('replicaSet'));
  assert.equal(hello.isWritablePrimary, true);
  await createIndexes(db);
  const {initial, slots} = await import('../lib/domain');
  const {actor, cookieName, createSession, passwordHash} = await import('../lib/auth');
  const {readStore} = await import('../db/store');
  const store = await import('../app/api/store/route');
  const base = 'http://127.0.0.1:3197';
  const ownerId = 'synthetic-owner';
  const fixedBeers = initial(ownerId).beers;
  let ownerToken = '', administratorToken = '', readonlyToken = '';

  function request(token: string | null = ownerToken, origin = base, key = randomUUID(), revision = 0) {
    return new Request(base + '/api/store', {
      method: 'POST',
      headers: {Origin: origin, Host: new URL(base).host, 'Content-Type': 'application/json', 'Idempotency-Key': key, ...(token ? {Cookie: cookieName + '=' + token} : {})},
      body: JSON.stringify({type: 'demo', payload: {}, revision}),
    });
  }
  async function fixture() {
    assert.equal(db!.databaseName, database);
    for (const collection of await db!.collections()) await collection.deleteMany({});
    const state = initial(ownerId);
    await db!.collection('store_meta').insertOne({_id: 'main' as any, owner: ownerId, businessDay: state.businessDay, closedDays: [], nextKeg: 1, revision: 0});
    await db!.collection('beers').insertMany(state.beers.map((beer, order) => ({...beer, _id: beer.id as any, order})));
    await db!.collection('users').insertMany([
      {_id: ownerId as any, username: ownerId, role: 'admin', passwordHash: passwordHash(randomUUID()), passwordVersion: 0, permissionVersion: 0},
      {_id: 'synthetic-administrator' as any, username: 'synthetic-administrator', role: 'admin', allow: ['demo.load'], passwordHash: passwordHash(randomUUID()), passwordVersion: 0, permissionVersion: 0},
      {_id: 'synthetic-readonly' as any, username: 'synthetic-readonly', role: 'staff', templateId: 'readonly', allow: [], deny: [], passwordHash: passwordHash(randomUUID()), passwordVersion: 0, permissionVersion: 0},
    ]);
    ownerToken = await createSession(ownerId);
    administratorToken = await createSession('synthetic-administrator');
    readonlyToken = await createSession('synthetic-readonly');
    for (const token of [ownerToken, administratorToken]) assert((await actor(request(token)))!.permissions.includes('demo.load'), 'Production rejection must not be caused by a missing grant.');
  }
  async function snapshot() {
    const names = (await db!.collections()).map(collection => collection.collectionName).sort();
    return Promise.all(names.map(async name => [name, await db!.collection(name).find({}).sort({_id: 1}).toArray()]));
  }
  async function rejectWithoutWrites(response: Response, status: number, before: Awaited<ReturnType<typeof snapshot>>) {
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    assert.equal(body.executionStatus, 'rejected');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await snapshot(), before, 'Rejected demo must not change business records, revision, idempotency, audit, users, or sessions.');
  }

  await test('runtime production rejects demo for the owner and an explicitly authorized administrator without any write', async () => {
    process.env.APP_DEPLOYMENT_ENV = 'production';
    await fixture();
    const before = await snapshot();
    for (const token of [ownerToken, administratorToken]) await rejectWithoutWrites(await store.POST(request(token)), 403, before);
    const unchanged = await readStore(ownerId);
    assert.equal(unchanged.revision, 0);
    assert.equal(unchanged.state.kegs.length, 0);
    assert.deepEqual(unchanged.state.beers, fixedBeers);
    assert.equal(await db!.collection('idempotency_requests').countDocuments(), 0);
    assert.equal(await db!.collection('permission_audit').countDocuments(), 0);
  });

  for (const environment of ['test', 'development']) {
    await test(environment + ' preserves the original demo, fixed IDs, twenty sales slots, binding invariants, and idempotent replay', async () => {
      process.env.APP_DEPLOYMENT_ENV = environment;
      await fixture();
      const key = randomUUID(), response = await store.POST(request(ownerToken, base, key));
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      const saved = await readStore(ownerId), state = saved.state;
      assert.equal(saved.revision, 1);
      assert.equal(state.kegs.length, 35);
      assert.equal(state.sessions.filter(session => !session.end).length, 16);
      assert.equal(await db!.collection('tap_sessions').countDocuments({active: true}), 16);
      assert.equal(slots.length, 20);
      assert.deepEqual([...new Set(state.kegs.map(keg => keg.slot))].sort(), slots.map(slot => slot.id).sort());
      for (const beer of fixedBeers) assert.deepEqual(state.beers.find(item => item.id === beer.id), beer, 'A fixed shared beer must retain its ID and data.');
      const active = state.sessions.filter(session => !session.end);
      for (const values of [active.map(session => session.tap), active.map(session => session.kegId), active.map(session => session.slot), active.map(session => state.kegs.find(keg => keg.id === session.kegId)!.beerId)]) assert.equal(new Set<string | number>(values).size, active.length);
      assert.equal(state.processed.length, 1);
      assert.equal(state.processed[0].key, ownerId + ':' + key);
      assert.equal(await db!.collection('permission_audit').countDocuments({action: 'demo'}), 1);
      const after = await snapshot(), replay = await store.POST(request(ownerToken, base, key));
      assert.equal(replay.status, 200, await replay.clone().text());
      assert.deepEqual(await snapshot(), after, 'A repeated successful demo must not write again.');
      process.env.APP_DEPLOYMENT_ENV = 'production';
      await rejectWithoutWrites(await store.POST(request(ownerToken, base, key)), 403, after);
    });
  }

  for (const environment of ['production', 'test', 'development']) {
    await test(environment + ' retains unauthenticated, read-only and cross-origin rejection without writes', async () => {
      process.env.APP_DEPLOYMENT_ENV = environment;
      await fixture();
      const before = await snapshot();
      await rejectWithoutWrites(await store.POST(request(null)), 401, before);
      await rejectWithoutWrites(await store.POST(request(readonlyToken)), 403, before);
      await rejectWithoutWrites(await store.POST(request(ownerToken, 'https://untrusted.example')), 403, before);
    });
  }
} finally {
  try {
    if (db) {
      assert.equal(db.databaseName, database);
      assert.match(database, /^taproom_production_demo_guard_[a-f0-9]{32}$/);
      await db.dropDatabase();
    }
  } finally {
    try {await client?.close();} finally {
      for (const [key, value] of previousEnvironment) if (value === undefined) delete process.env[key]; else process.env[key] = value;
      globalThis.fetch = previousFetch;
    }
  }
}
