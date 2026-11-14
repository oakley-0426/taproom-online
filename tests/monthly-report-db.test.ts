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
  const store = await import('../app/api/store/route');
  const catalog = await import('../app/api/catalog/route');
  const snapshot = await (await store.GET(request('developer'))).json();
  const beer = snapshot.state.beers[0];
  assert.ok(beer?.id);
  const postProfile = (id: string, revision: number, fields: Record<string,unknown>, key = randomUUID()) =>
    store.POST(new Request('http://localhost/api/store', {method:'POST',
      headers:{origin:'http://localhost',cookie:cookieName+'='+tokens.get(id),'Idempotency-Key':key},
      body:JSON.stringify({type:'beerProfileUpdate',revision,payload:{beerId:beer.id,...fields}})}));
  const fields = {style:'拉格',operatingRole:'新品试售'};
  assert.equal((await postProfile('staff',snapshot.revision,fields)).status,403);
  const unregistered = await postProfile('developer',snapshot.revision,{style:'拉格',styleLabel:'尚未登记的风格'});
  assert.equal(unregistered.status,400);
  const key=randomUUID();
  const written = await postProfile('developer',snapshot.revision,fields,key);
  assert.equal(written.status,200,await written.clone().text());
  const saved=await written.json();
  assert.deepEqual(saved.state.beers.find((b:{id:string})=>b.id===beer.id),{...beer,...fields});
  assert.deepEqual(saved.state.kegs,snapshot.state.kegs);
  const replay=await postProfile('developer',snapshot.revision,fields,key);
  assert.equal(replay.status,200);
  assert.equal((await replay.json()).revision,saved.revision);
  assert.equal((await postProfile('developer',snapshot.revision,{operatingRole:'轮换'})).status,409);
  assert.equal((await postProfile('developer',saved.revision,{brewery:'合成酒厂',abv:'0',origin:'中国'})).status,200);
  const sheet=await (await catalog.GET(request('developer'))).json();
  const linked=sheet.rows.find((row:{beerId:string})=>row.beerId===beer.id);
  assert.equal(linked.style,'拉格');
  assert.equal(linked.brewery,'合成酒厂');
  assert.equal(linked.values[1],'0');
  assert.equal(linked.origin,'中国');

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
