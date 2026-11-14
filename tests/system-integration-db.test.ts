import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Collection} from 'mongodb';

// One disposable loopback database for the actual production modules. Never load
// .env files, use a supplied business database, or send fixtures to a provider.
const uri = process.env.MONGODB_URI || '';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'system integration requires loopback MongoDB');
const database = 'taproom_system_integration_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_DB = database;
process.env.FEEDBACK_HANDLER_USER_IDS = 'owner';
process.env.FEEDBACK_WECOM_ENABLED = 'false';
const {getDb, getClient, createIndexes} = await import('../scripts/mongo.mjs');
const {initial} = await import('../lib/domain');
const {createSession, passwordHash} = await import('../lib/auth');
const {readStore} = await import('../db/store');
const store = await import('../app/api/store/route');
const catalog = await import('../app/api/catalog/route');
const tap = await import('../app/api/tap-control/route');
const feedback = await import('../app/api/feedback/route');
const detail = await import('../app/api/feedback/[id]/route');
const team = await import('../app/api/team/route');
const auth = await import('../app/api/auth/route');
const db = await getDb(), client = await getClient();
const base = 'http://localhost:3000', tokens: Record<string, string> = {};
const originalFetch = globalThis.fetch;
let externalCalls = 0;
globalThis.fetch = async () => {externalCalls++; throw Error('External traffic is prohibited in system integration tests');};

function request(path: string, body?: unknown, who = 'employee', key = randomUUID(), method = body === undefined ? 'GET' : 'POST') {
  const headers = new Headers({Origin: base, Host: 'localhost:3000', Cookie: 'taproom_session=' + (tokens[who] || ''), 'Idempotency-Key': key, 'X-Tap-Control-User-Id': who, 'X-Feedback-User-Id': who});
  if (body !== undefined && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
  return new Request(base + path, {method, headers, ...(body === undefined ? {} : {body: body instanceof FormData ? body : JSON.stringify(body)})});
}
async function json(response: Response, status = 200) {assert.equal(response.status, status, await response.clone().text()); return response.json();}
async function fixture() {
  assert.equal(db.databaseName, database);
  for (const collection of await db.collections()) await collection.deleteMany({});
  const state = initial('owner');state.beers[0].abv='5';
  await db.collection('store_meta').insertOne({_id: 'main' as any, owner: 'owner', businessDay: state.businessDay, closedDays: [], nextKeg: 1, revision: 0});
  await db.collection('beers').insertMany(state.beers.map((beer, order) => ({...beer, _id: beer.id as any, order})));
  for (const who of ['owner', 'employee', 'peer', 'developer']) {
    await db.collection('users').insertOne({_id: who as any, username: 'integration-' + who, displayName: '合成联动' + who, role: who === 'owner' ? 'admin' : 'staff', accountType:who==='developer'?'developer':'internal', templateId: 'staff', allow: ['catalog.view'], deny: [], permissionVersion: 0, passwordVersion: 0, passwordHash: passwordHash(randomUUID())});
    tokens[who] = await createSession(who);
  }
}
async function scenario(name: string, run: () => Promise<void>) {await test(name, {timeout: 30000}, async () => {await fixture(); await run();});}
async function snapshot() {
  return Object.fromEntries(await Promise.all(['store_meta', 'beers', 'kegs', 'tap_sessions', 'keg_events', 'idempotency_requests', 'catalog_research', 'catalog_hidden_beers', 'permission_audit', 'employee_feedback', 'employee_feedback_replies', 'employee_feedback_notifications'].map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}
async function catalogPage(who = 'owner') {return json(await catalog.GET(request('/api/catalog', undefined, who)));}
async function row(beerId = 'fixed-normal', who = 'owner') {const page = await catalogPage(who); const found = page.rows.find((entry: any) => entry.beerId === beerId); assert(found); return {page, row: found};}
async function saveCatalog(overrides: Record<string, unknown> = {}) {
  const current = await row(), beer = (await readStore('owner')).state.beers.find(entry => entry.id === 'fixed-normal')!;
  const body = {id: current.row.id, version: current.row.version, revision: current.page.revision, beerId: beer.id, values: current.row.values, supplierId: '', cupId: '', createBeer: false, details: {brewery: beer.brewery, style: beer.style, origin: beer.origin}, ...overrides};
  return {response: await catalog.POST(request('/api/catalog', body, 'developer')), body};
}
async function receive(beerId = 'fixed-normal', slot = 'A1', count = 1) {
  const current = await readStore('owner');
  const body = {type: 'receive', revision: current.revision, payload: {beerId, slot, count, liters: 20, produced: current.state.businessDay, arrived: current.state.businessDay, expires: '2099-01-01'}};
  return json(await store.POST(request('/api/store', body, 'owner')));
}
async function proposal(text = '把 K-000001 上枪到 1 号酒头') {
  const result = await json(await tap.POST(request('/api/tap-control', {mode: 'recognize', text}))); assert(result.proposal, JSON.stringify(result)); return result.proposal;
}
function confirmation(item: any) {return {mode: 'execute', token: item.token, confirmed: true, ...(item.action === 'mount' ? {scannedCode: item.kegId, connectionConfirmed: true} : {})};}
async function execute(item: any) {return tap.POST(request('/api/tap-control', confirmation(item)));}
function reportForm() {const form = new FormData(); form.set('what', '核对本次上枪'); form.set('actual', '请人工核对合成联动记录'); form.set('page', '/tap-control'); return form;}

try {
  await createIndexes(db);
  const hello = await db.admin().command({hello: 1}); assert(hello.setName && hello.isWritablePrimary, 'a real writable single-node replica set is required');
  await scenario('catalog, inventory and assistant share the same beer, keg, physical tap and current master values', async () => {
    const values = [...(await row()).row.values]; values[2] = '合成酒款主档说明';
    const saved = await saveCatalog({values}); const catalogResult = await json(saved.response); assert.equal(catalogResult.beerId, 'fixed-normal');
    assert.equal(await db.collection('beers').countDocuments(), 4); assert.equal(await db.collection('kegs').countDocuments(), 0, 'editing a master never receives physical stock');
    const receipt = await receive('fixed-normal', 'A1', 2); assert.deepEqual(receipt.result.ids, ['K-000001', 'K-000002']);
    const before = await snapshot(), item = await proposal();
    assert.equal(item.beerId, 'fixed-normal'); assert.equal(item.kegId, receipt.result.ids[0]); assert.equal(item.tap, 1); assert.equal(item.slot, 'A1'); assert.deepEqual(await snapshot(), before, 'recognition is read-only');
    await json(await execute(item));
    const inventory = await json(await store.GET(request('/api/store'))), worksheet = await row('fixed-normal', 'employee'), context = await json(await tap.GET(request('/api/tap-control')));
    assert.equal(inventory.revision, worksheet.page.revision); assert.equal(context.revision, inventory.revision);
    assert.equal(inventory.state.kegs.find((entry: any) => entry.id === item.kegId).beerId, item.beerId);
    const session = inventory.state.sessions.find((entry: any) => entry.kegId === item.kegId && !entry.end); assert.equal(session.tap, item.tap); assert.equal(session.slot, item.slot);
    assert.equal(worksheet.row.values[19], '01号上枪'); assert.equal(worksheet.row.values[20], 'A1'); assert.equal(worksheet.row.values[28], '1'); assert.equal(worksheet.row.values[29], '2'); assert.equal(worksheet.row.values[2], values[2]);
    assert.equal(new Set(worksheet.page.rows.map((entry: any) => entry.id)).size, worksheet.page.rows.length);
    const master = inventory.state.beers.find((entry: any) => entry.id === item.beerId);
    await json(await store.POST(request('/api/store', {type: 'beerSave', revision: inventory.revision, payload: {...master, imageUrl: master.imageUrl || '', name: '合成联动正常人'}}, 'developer')));
    assert.equal((await row()).row.values[0], '合成联动正常人');
    const removal = await proposal('1号酒头临时下枪，原因：联动复核'); assert.equal(removal.beerName, '合成联动正常人'); assert.equal(removal.beerId, item.beerId); assert.equal(removal.kegId, item.kegId);
    await json(await execute(removal)); assert.equal((await row()).row.values[19], '未上枪'); assert.equal((await row()).row.values[29], '2'); assert.equal(await db.collection('beers').countDocuments(), 4);
  });
  await scenario('employee identity is shared by team, authentication, feedback authorship and inventory audit; historical names remain snapshots', async () => {
    await receive(); const mounted = await proposal(); await json(await execute(mounted));
    const response = await json(await feedback.POST(request('/api/feedback', reportForm())));
    const persisted = await db.collection('employee_feedback').findOne({_id: response.feedback.id as any}); assert.equal(persisted!.reporterId, 'employee'); assert.deepEqual(persisted!.handlerUserIds, ['developer']);
    const staff = (await json(await team.GET(request('/api/team', undefined, 'owner')))).users.find((entry: any) => entry.id === persisted!.reporterId); assert(staff);
    assert.equal((await json(await auth.GET(request('/api/auth')))).user.id, staff.id);
    const renamed = await json(await team.PATCH(request('/api/team', {action: 'grant', userId: staff.id, version: staff.permissionVersion, name: '合成员工新名字', templateId: 'staff', allow: ['catalog.view'], deny: []}, 'owner', randomUUID(), 'PATCH'))); assert(renamed.ok);
    const current = (await json(await auth.GET(request('/api/auth')))).user; assert.equal(current.id, persisted!.reporterId); assert.equal(current.name, '合成员工新名字');
    const later = await json(await feedback.POST(request('/api/feedback', reportForm())));
    assert.equal((await db.collection('employee_feedback').findOne({_id: later.feedback.id as any}))!.reporterName, current.name);
    assert.equal((await db.collection('employee_feedback').findOne({_id: response.feedback.id as any}))!.reporterName, staff.name, 'the historical report name is not a second employee master');
    const audit = await db.collection('permission_audit').find({action: {$in: ['mount', 'feedback.submit']}}).toArray(); assert.equal(audit.length, 3); assert(audit.every((entry: any) => entry.actorId === persisted!.reporterId));
    assert.equal((await json(await feedback.GET(request('/api/feedback', undefined, 'peer')))).feedbacks.length, 0);
    await json(await detail.GET(request('/api/feedback/' + response.feedback.id, undefined, 'owner'), {params: Promise.resolve({id: response.feedback.id})}),404);
    assert.equal((await json(await detail.GET(request('/api/feedback/' + response.feedback.id, undefined, 'developer'), {params: Promise.resolve({id: response.feedback.id})}))).feedback.canHandle, true);
    assert.equal(await db.collection('users').countDocuments(), 4);
  });
  await scenario('original store and assistant compete at the actual Mongo commit boundary; one wins and only its retries replay', async () => {
    await receive(); const item = await proposal(), key = randomUUID();
    const body = {type: 'mount', revision: item.revision, payload: {kegId: item.kegId, tap: item.tap, reason: '', scannedCode: item.kegId, connectionConfirmed: true}};
    const original = Collection.prototype.findOneAndUpdate, entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let attempts = 0;
    Collection.prototype.findOneAndUpdate = async function (this: Collection, ...args: any[]) {
      if (this.dbName === database && this.collectionName === 'store_meta' && args[0]?.revision === item.revision && args[1]?.$inc?.revision === 1) {attempts++; if (attempts <= 2) {if (attempts === 2) entered.resolve(); await release.promise;}}
      return original.apply(this, args as any);
    } as typeof original;
    const pending = Promise.all([store.POST(request('/api/store', body, 'employee', key)), execute(item)]);
    let results: Response[], timer: ReturnType<typeof setTimeout> | undefined;
    try {await Promise.race([entered.promise, new Promise<never>((_, reject) => {timer = setTimeout(() => reject(Error('both real commit paths must reach the revision fence')), 10000);})]); release.resolve(); results = await pending;}
    finally {clearTimeout(timer); release.resolve(); Collection.prototype.findOneAndUpdate = original; await pending.catch(() => {});}
    assert.deepEqual(results.map(response => response.status).sort(), [200, 409]); assert(attempts >= 2);
    const beforeReplay = await snapshot();
    assert.equal((await store.POST(request('/api/store', body, 'employee', key))).status, results[0].status);
    assert.equal((await execute(item)).status, results[1].status); assert.deepEqual(await snapshot(), beforeReplay);
    assert.equal(await db.collection('tap_sessions').countDocuments({active: true}), 1); assert.equal(await db.collection('keg_events').countDocuments({type: 'mount'}), 1); assert.equal(await db.collection('permission_audit').countDocuments({action: 'mount'}), 1);
    const inventory = await json(await store.GET(request('/api/store'))), worksheet = await row('fixed-normal', 'employee'), context = await json(await tap.GET(request('/api/tap-control')));
    assert.equal(inventory.revision, item.revision + 1); assert.equal(context.revision, inventory.revision); assert.equal(worksheet.page.revision, inventory.revision); assert.equal(worksheet.row.values[19], '01号上枪'); assert.equal(worksheet.row.values[28], '0'); assert.equal(worksheet.row.values[29], '1');
  });
  await scenario('Mongo active-binding indexes independently reject attempted raw duplicate tap, keg, slot and beer writes', async () => {
    await receive(); await json(await execute(await proposal()));
    const binding = await db.collection('tap_sessions').findOne({active: true}); assert(binding);
    // Deliberately bypass routes to prove storage indexes. These are corruption
    // attempts with only one duplicated indexed value, not valid UI operations.
    for (const field of ['tap', 'kegId', 'slot', 'beerId']) {
      const id = randomUUID();
      const candidate: any = {...binding, _id: id, id, tap: 20, kegId: 'raw-keg-' + id, slot: 'raw-slot-' + id, beerId: 'raw-beer-' + id}; candidate[field] = binding[field];
      await assert.rejects(() => db.collection('tap_sessions').insertOne(candidate), (error: any) => error.code === 11000 && error.keyPattern?.[field] === 1);
      assert.equal(await db.collection('tap_sessions').countDocuments(), 1);
    }
    assert.equal((await readStore('owner')).state.sessions.length, 1); assert.equal((await row()).row.values[19], '01号上枪');
  });
  await scenario('reserved catalog projection IDs cannot be detached, rebound or used to create another master', async () => {
    const before = await snapshot();
    for (const change of [{beerId: ''}, {beerId: 'fixed-chat'}, {beerId: 'missing-beer'}, {createBeer: true}, {id: 'beer:missing-master', beerId: 'missing-master', createBeer: true}]) {
      const result = await saveCatalog(change); await json(result.response, 400); assert.deepEqual(await snapshot(), before);
    }
    const valid = await saveCatalog(); await json(valid.response); const page = await catalogPage(); assert.equal(page.rows.filter((entry: any) => entry.id === 'beer:fixed-normal').length, 1); assert.equal(await db.collection('beers').countDocuments(), 4);
  });
  await scenario('public APIs reject missing master references and old session IDs without partial business writes', async () => {
    const snap = await readStore('owner'), before = await snapshot();
    await json(await store.POST(request('/api/store', {type: 'receive', revision: snap.revision, payload: {beerId: 'missing-beer', slot: 'A1', count: 1, liters: 20, produced: snap.state.businessDay, arrived: snap.state.businessDay, expires: '2099-01-01'}}, 'owner')), 400);
    const missing = await saveCatalog({id: 'integration-unrelated-row', beerId: 'missing-beer'}); await json(missing.response, 400); assert.deepEqual(await snapshot(), before);
    const recognition = await json(await tap.POST(request('/api/tap-control', {mode: 'recognize', text: '把 K-999999 上枪到1号酒头'}))); assert(!recognition.proposal); assert(recognition.questions.length);
    await receive(); await json(await execute(await proposal())); const live = await readStore('owner'), mountedSnapshot = await snapshot();
    await json(await store.POST(request('/api/store', {type: 'temporary', revision: live.revision, payload: {kegId: 'K-000001', sessionId: randomUUID(), reason: '旧绑定不能操作'}})), 400); assert.deepEqual(await snapshot(), mountedSnapshot);
  });
  for (const corruption of [{beerId: 'missing-beer'}, {id: 'K-SHADOW'}]) await scenario('raw stored reference or stable-ID corruption fails closed in every dependent module: ' + Object.keys(corruption)[0], async () => {
    await receive(); await db.collection('kegs').updateOne({_id: 'K-000001' as any}, {$set: corruption}); const before = await snapshot();
    await assert.rejects(() => readStore('owner'));
    for (const response of [await store.GET(request('/api/store')), await catalog.GET(request('/api/catalog')), await tap.GET(request('/api/tap-control'))]) await json(response, 503);
    await json(await tap.POST(request('/api/tap-control', {mode: 'recognize', text: '把 K-000001 上枪到1号酒头'})), 503); assert.deepEqual(await snapshot(), before);
  });
  await scenario('a deleted account master invalidates existing sessions across all modules without deleting historical feedback', async () => {
    const submitted = await json(await feedback.POST(request('/api/feedback', reportForm()))); await db.collection('users').deleteOne({_id: 'employee' as any}); const before = await snapshot();
    assert.equal((await json(await auth.GET(request('/api/auth')))).user, null);
    for (const response of [await store.GET(request('/api/store')), await catalog.GET(request('/api/catalog')), await tap.GET(request('/api/tap-control')), await feedback.GET(request('/api/feedback'))]) await json(response, 401);
    assert.deepEqual(await snapshot(), before); assert.equal((await db.collection('employee_feedback').findOne({_id: submitted.feedback.id as any}))!.reporterId, 'employee');
    await json(await detail.GET(request('/api/feedback/' + submitted.feedback.id, undefined, 'owner'), {params: Promise.resolve({id: submitted.feedback.id})}),404);
    assert.equal((await json(await detail.GET(request('/api/feedback/' + submitted.feedback.id, undefined, 'developer'), {params: Promise.resolve({id: submitted.feedback.id})}))).feedback.id, submitted.feedback.id);
  });
  assert.equal(externalCalls, 0, 'no external model, transcription, image or remote business call occurred');
} finally {
  globalThis.fetch = originalFetch;
  assert.equal(db.databaseName, database); assert(/^taproom_system_integration_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); await client.close();
}
