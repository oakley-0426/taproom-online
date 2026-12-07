import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash, randomUUID} from 'node:crypto';
import {GridFSBucket} from 'mongodb';
import sharp from 'sharp';
import type {Permission} from '../lib/permissions';

// This suite only uses disposable local databases. It never accepts a supplied DB name.
assert.match(process.env.MONGODB_URI || '', /^mongodb:\/\/(127\.0\.0\.1|localhost)(:|\/)/);
const databaseName = 'taproom_permission_acceptance_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_DB = databaseName;
const {getDb, getClient, createIndexes} = await import('../scripts/mongo.mjs');
const db = await getDb(), client = await getClient();
const {actor, createSession, passwordHash} = await import('../lib/auth');
const {authorizeCommit, PermissionError} = await import('../lib/authorization');
const {initial, command} = await import('../lib/domain');
const {readStore, saveStore} = await import('../db/store');
const {builtInTemplates,staffOperationPermissions,staffOperationsPolicyVersion} = await import('../lib/permissions');
const team = await import('../app/api/team/route');
const store = await import('../app/api/store/route');
const catalog = await import('../app/api/catalog/route');
const suppliers = await import('../app/api/suppliers/route');
const files = await import('../app/api/catalog/files/route');
const download = await import('../app/api/catalog/files/[id]/route');
const images = await import('../app/api/beer-images/[id]/route');
const search = await import('../app/api/catalog/search/route');
const review = await import('../app/api/catalog/review/route');
const material = await import('../app/api/catalog/material/route');
const copy = await import('../app/api/posters/copy/route');
const base = 'http://localhost:3000';
let ownerToken: string;
const req = (path: string, method = 'GET', body?: unknown, token = ownerToken) => new Request(base + path, {
  method, headers: {Origin: base, Host: 'localhost:3000', Cookie: 'taproom_session=' + token, 'Idempotency-Key': randomUUID()},
  ...(body === undefined ? {} : {body: JSON.stringify(body)}),
});
const patch = (body: unknown, token = ownerToken) => team.PATCH(req('/api/team', 'PATCH', body, token));
async function fixture() {
  assert.equal(db.databaseName, databaseName);
  for (const collection of await db.collections()) await collection.deleteMany({});
  const state = initial('boss');
  await db.collection('store_meta').insertOne({_id: 'main' as any, owner: 'boss', businessDay: state.businessDay, closedDays: [], nextKeg: 1, revision: 0});
  await db.collection('beers').insertMany(state.beers.map((beer, order) => ({...beer, _id: beer.id as any, order})));
  await db.collection('users').insertOne({_id: 'boss' as any, username: 'boss', role: 'admin', passwordHash: passwordHash(randomUUID())});
  ownerToken = await createSession('boss');
}
async function user(id: string, allow: Permission[] = [], templateId = 'readonly', extra: Record<string, unknown> = {}) {
  await db.collection('users').insertOne({_id: id as any, username: id, role: 'staff', templateId, allow, deny: [], permissionVersion: 0, passwordVersion: 0, ...extra});
  return createSession(id);
}
async function grant(id: string, allow: Permission[], deny: Permission[] = [], templateId = 'staff') {
  const current = await db.collection('users').findOne({_id: id as any});
  return patch({action: 'grant', userId: id, version: current!.permissionVersion || 0, name: id, templateId, allow, deny});
}
async function expectStatus(response: Response, status: number) {
  assert.equal(response.status, status, await response.clone().text());
}
const receipt = (day: string) => ({beerId: 'fixed-normal', produced: day, expires: '2099-01-01', arrived: day, liters: 20, count: 1});
async function businessSnapshot() {
  const names = ['store_meta', 'beers', 'kegs', 'tap_sessions', 'keg_events', 'daily_reports', 'stocktakes', 'idempotency_requests', 'catalog_research', 'suppliers', 'permission_audit'];
  return Promise.all(names.map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()]));
}
async function scenario(name: string, run: () => Promise<void>) {
  await test(name, {timeout: 30000}, async () => {await fixture(); await run();});
}

try {
  await createIndexes(db);
  await scenario('API bypass: a read-only session fails 22 inventory command permission checks, including separate discard/return', async () => {
    const token = await user('readonly');
    const before = await businessSnapshot();
    const types = ['receive', 'print', 'assign', 'kegEdit', 'mount', 'finish', 'pause', 'resume', 'temporary', 'abnormal', 'inventoryHold', 'dispose', 'countStart', 'countScan', 'countEnd', 'close', 'open', 'beerSave', 'beerImage', 'beerLabel', 'demo'];
    for (const type of types) await expectStatus(await store.POST(req('/api/store', 'POST', {type, payload: {}, revision: 0}, token)), 403);
    await expectStatus(await store.POST(req('/api/store', 'POST', {type: 'dispose', payload: {destination: 'returned'}, revision: 0}, token)), 403);
    assert.deepEqual(await businessSnapshot(), before);
  });
  await scenario('API bypass: read-only sessions cannot edit catalog/suppliers, call search/model, upload/index, or manage staff', async () => {
    const token = await user('readonly', ['catalog.view', 'supplier.view']);
    const before = await businessSnapshot();
    const responses = [
      await catalog.POST(req('/api/catalog', 'POST', {action: 'supplier', name: 'forbidden'}, token)),
      await suppliers.POST(req('/api/suppliers', 'POST', {}, token)),
      await search.POST(req('/api/catalog/search', 'POST', {name: 'Test Beer', preview: true}, token)),
      await review.POST(req('/api/catalog/review', 'POST', {revision: 0, rows: [{id: 'row', version: 0, keys: ['field:0']}]}, token)),
      await material.POST(req('/api/catalog/material', 'POST', {}, token)),
      await copy.POST(req('/api/posters/copy', 'POST', {}, token)),
      await files.POST(req('/api/catalog/files', 'POST', {}, token)),
      await download.POST(req('/api/catalog/files/' + '0'.repeat(64), 'POST', {}, token), {params: Promise.resolve({id: '0'.repeat(64)})}),
      await team.GET(req('/api/team', 'GET', undefined, token)),
      await team.POST(req('/api/team', 'POST', {}, token)),
    ];
    for (const response of responses) await expectStatus(response, 403);
    assert.deepEqual(await businessSnapshot(), before);
  });
  await scenario('Read-only accounts can inherit or receive model access without permission to edit business data', async () => {
    const token = await user('reader');
    await expectStatus(await grant('reader', ['model.call'], [], 'readonly'), 200);
    assert.deepEqual((await actor(req('/api/account', 'GET', undefined, token)))?.permissions, ['model.call']);
    await expectStatus(await grant('reader', [], [], 'readonly'), 200);
    await expectStatus(await patch({action: 'template', templateId: 'readonly', version: 0, permissions: ['model.call']}), 200);
    assert.deepEqual((await actor(req('/api/account', 'GET', undefined, token)))?.permissions, ['model.call']);
    await expectStatus(await patch({action: 'template', templateId: 'readonly', version: 1, permissions: ['model.call', 'purchase.edit']}), 400);
    await expectStatus(await grant('reader', ['inventory.receive'], [], 'readonly'), 400);
    const before = await businessSnapshot();
    await expectStatus(await store.POST(req('/api/store', 'POST', {type: 'receive', payload: {}, revision: 0}, token)), 403);
    await expectStatus(await copy.POST(req('/api/posters/copy', 'POST', {}, token)), 403);
    assert.deepEqual(await businessSnapshot(), before);
  });
  await scenario('Atomic receive: missing create-beer, image, or assignment grants leave all business collections unchanged', async () => {
    const token = await user('receiver', ['inventory.receive'], 'staff');
    const {state} = await readStore('boss'), before = await businessSnapshot();
    for (const extra of [{beerId: '', name: 'New Beer', brewery: 'Test Brewery'}, {imageUrl: '/api/beer-images/' + randomUUID()}, {slot: 'A1'}]) {
      await expectStatus(await store.POST(req('/api/store', 'POST', {type: 'receive', payload: {...receipt(state.businessDay), ...extra}, revision: 0}, token)), 403);
      assert.deepEqual(await businessSnapshot(), before);
    }
    await expectStatus(await store.POST(req('/api/store', 'POST', {type: 'receive', payload: receipt(state.businessDay), revision: 0}, token)), 200);
    assert.equal(await db.collection('kegs').countDocuments(), 1);
  });
  await scenario('Atomic worksheet: catalog-only grant cannot create a master or mutate supplier capabilities', async () => {
    const token = await user('editor', ['catalog.edit', 'catalog.view'], 'staff');
    const values = Array(30).fill(''); values[0] = 'New Beer';values[1]='5'; values[4] = '未知';
    const body = {id: randomUUID(), version: 0, revision: 0, values, createBeer: true, details: {brewery: 'Test Brewery', style: '待分类', origin: '未知'}};
    let before = await businessSnapshot();
    await expectStatus(await catalog.POST(req('/api/catalog', 'POST', body, token)), 403);
    assert.deepEqual(await businessSnapshot(), before);
    await expectStatus(await grant('editor', ['catalog.edit', 'catalog.view', 'beer.edit']), 403);
    await expectStatus(await grant('editor', [], ['supplier.edit'], 'manager'), 200);
    await db.collection('suppliers').insertOne({_id: 'supplier' as any, name: 'Supplier', status: 'active', beerIds: [], version: 1});
    before = await businessSnapshot();
    await expectStatus(await catalog.POST(req('/api/catalog', 'POST', {...body, supplierId: 'supplier'}, token)), 403);
    assert.deepEqual(await businessSnapshot(), before);
  });
  await scenario('Verified owners, managers and developers maintain shared beer and worksheet data', async () => {
    const writes:Permission[]=['beer.edit','beer.image','beer.label','catalog.edit','beer.receive-create'];
    const staff=await user('worker',[...writes,'catalog.view','beer.view','inventory.receive'],'staff');
    const viewer=await user('viewer',[...writes,'catalog.view'],'readonly');
    const manager=await user('manager',[],'manager');
    const developer=await user('developer',[],'developer',{accountType:'developer'});
    const patchOption=(name:string,token:string)=>catalog.POST(req('/api/catalog','POST',{action:'classification',kind:'brewery',name},token));
    const before=await businessSnapshot();
    for(const token of [staff,viewer]){
      const read=await catalog.GET(req('/api/catalog','GET',undefined,token));await expectStatus(read,200);
      assert.equal((await read.json()).admin,false);
      await expectStatus(await patchOption('Forbidden',token),403);
      for(const type of ['beerSave','beerLabel','beerImage'])
        await expectStatus(await store.POST(req('/api/store','POST',{type,revision:0,payload:{}},token)),403);
    }
    assert.deepEqual(await businessSnapshot(),before);
    for(const [name,token] of [['Manager',manager],['Developer',developer],['Owner',ownerToken]]){
      const read=await catalog.GET(req('/api/catalog','GET',undefined,token));await expectStatus(read,200);
      assert.equal((await read.json()).admin,true);
      await expectStatus(await patchOption(name,token),200);
    }
    await expectStatus(await patch({action:'template',templateId:'staff',version:0,permissions:writes}),403);
    const {state}=await readStore('boss');
    await expectStatus(await store.POST(req('/api/store','POST',{type:'receive',revision:0,payload:receipt(state.businessDay)},staff)),200);
  });
  await scenario('Server projection: catalog, supplier and inventory responses exclude seeded sensitive data', async () => {
    const token = await user('viewer', ['catalog.view', 'supplier.view', 'report.view']);
    await db.collection('suppliers').insertOne({_id: 'supplier' as any, name: 'Visible Supplier', contact: 'SECRET_CONTACT', phone: 'SECRET_PHONE', wechat: 'SECRET_WECHAT', notes: 'SECRET_NOTES'});
    const values = Array(30).fill(''); values[0] = 'Visible Beer';
    for (const index of [16, 17, 18, 19, 20, 21, 22, 23, 24, 27, 28, 29]) values[index] = 'SECRET_' + index;
    await db.collection('catalog_research').insertOne({_id: 'row' as any, values, supplierId: 'supplier', sources: [{label: 'SECRET_SOURCE', url: '/secret'}], evidence: [{quote: 'SECRET_QUOTE'}], review: {note: 'SECRET_REVIEW'}, mediaCandidates: [{label: 'SECRET_MEDIA'}]});
    const catalogResult = await catalog.GET(req('/api/catalog', 'GET', undefined, token));
    await expectStatus(catalogResult, 200);
    assert(!JSON.stringify(await catalogResult.json()).includes('SECRET'));
    const supplierResult = await suppliers.GET(req('/api/suppliers', 'GET', undefined, token));
    await expectStatus(supplierResult, 200);
    assert(!JSON.stringify(await supplierResult.json()).includes('SECRET'));
    const storeResult = await store.GET(req('/api/store', 'GET', undefined, token));
    await expectStatus(storeResult, 200);
    const {state} = await storeResult.json();
    for (const key of ['beers', 'kegs', 'sessions', 'events', 'counts', 'reports']) assert.deepEqual(state[key], []);
    assert.equal(state.nextKeg, 0); assert.equal(state.owner, undefined); assert.equal(state.processed, undefined);
    await expectStatus(await files.GET(req('/api/catalog/files', 'GET', undefined, token)), 403);
  });
  await scenario('Image bytes: view permission yields a thumbnail; original download separately requires files.read', async () => {
    const token = await user('image-viewer', ['beer.view']);
    const id = randomUUID(), bytes = await sharp({create: {width: 800, height: 800, channels: 4, background: '#336699'}}).png().toBuffer();
    await db.collection('beer_images').insertOne({_id: id as any, mime: 'image/png', width: 800, height: 800, size: bytes.length, base64: bytes.toString('base64'), filename: 'test.png'});
    const get = (query = '') => images.GET(req('/api/beer-images/' + id + query, 'GET', undefined, token), {params: Promise.resolve({id})});
    await expectStatus(await get('?download=1'), 403);
    const preview = await get(); await expectStatus(preview, 200); assert.equal(preview.headers.get('content-type'), 'image/webp');
    const previewMeta = await sharp(Buffer.from(await preview.arrayBuffer())).metadata(); assert(previewMeta.width! <= 360); assert(previewMeta.height! <= 200);
    await expectStatus(await grant('image-viewer', ['beer.view', 'files.read'], [], 'readonly'), 200);
    const original = await get('?download=1'); await expectStatus(original, 200); assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
  });
  await scenario('Owner protection: reset, disable, revoke and grant cannot target the owner, even from the owner session', async () => {
    const before = await db.collection('users').findOne({_id: 'boss' as any});
    for (const action of ['reset', 'disable', 'revoke', 'grant']) {
      await expectStatus(await patch({action, userId: 'boss', version: 0, password: randomUUID(), disabled: true, name: 'changed', templateId: 'staff', allow: [], deny: []}), 403);
    }
    const after = await db.collection('users').findOne({_id: 'boss' as any});
    assert.deepEqual(after, before); assert(await actor(req('/api/account')));
    assert.equal(await db.collection('permission_audit').countDocuments(), 0);
  });
  await scenario('Manager ceiling: manager cannot grant beyond own scope, delegate staff management, edit templates or manage seniors', async () => {
    const management: Permission[] = ['employee.view', 'employee.create', 'employee.grant', 'employee.reset', 'employee.disable', 'employee.managers', 'template.edit'];
    const manager = await user('manager', [...management,...staffOperationPermissions], 'manager', {deny: ['inventory.receive']});
    await user('subordinate', [], 'staff'); await user('peer', [], 'manager');
    await user('legacy-admin', [], 'staff', {templateId: undefined, role: 'admin'});
    const before = await db.collection('users').countDocuments();
    for (const [templateId, allow] of [['staff', ['inventory.receive']], ['staff', ['employee.view']], ['manager', []]] as const) {
      await expectStatus(await team.POST(req('/api/team', 'POST', {username: 'forbidden', name: 'Forbidden', password: randomUUID(), templateId, allow, deny: []}, manager)), 403);
    }
    for (const id of ['boss', 'manager', 'peer', 'legacy-admin']) await expectStatus(await patch({action: 'reset', userId: id, version: 0, password: randomUUID()}, manager), 403);
    await expectStatus(await patch({action: 'grant', userId: 'subordinate', version: 0, name: 'Subordinate', templateId: 'staff', allow: ['employee.view'], deny: []}, manager), 403);
    await expectStatus(await patch({action: 'template', templateId: 'staff', version: 0, permissions: []}, manager), 403);
    assert.equal(await db.collection('users').countDocuments(), before);
    await expectStatus(await patch({action: 'grant', userId: 'subordinate', version: 0, name: 'Allowed', templateId: 'staff', allow: [], deny: []}, manager), 200);
  });
  await scenario('Concurrent grants: two updates at the same employee version produce exactly one success and one conflict', async () => {
    await user('worker', [], 'staff');
    const result = await Promise.all(['A', 'B'].map(name => patch({action: 'grant', userId: 'worker', version: 0, name, templateId: 'staff', allow: [], deny: []})));
    assert.deepEqual(result.map(response => response.status).sort(), [200, 409]);
    const saved = await db.collection('users').findOne({_id: 'worker' as any}); assert.equal(saved!.permissionVersion, 1);
    assert.equal(await db.collection('permission_audit').countDocuments({action: 'employee.grant', target: 'worker'}), 1);
  });
  for (const action of ['grant', 'template', 'revoke'] as const) await scenario(`Real snapshot race: ${action} commits while a receive transaction is staged; retried transaction cannot publish`, async () => {
    const token = await user('worker', action === 'template' ? [] : ['inventory.receive'], 'staff');
    if (action === 'template') await db.collection('permission_templates').insertOne({_id: 'staff' as any, permissions: [...builtInTemplates.staff.permissions, 'inventory.receive'], version: 0});
    const me = await actor(req('/api/store', 'GET', undefined, token)); assert(me);
    const before = await readStore('boss');
    const next = command(before.state, 'receive', receipt(before.state.businessDay), me);
    next.state.processed.push({key: 'acceptance-receive', hash: 'test', result: next.result});
    const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(); let attempts = 0;
    const pending = saveStore(next.state, before.revision, async (transactionDb, session) => {
      attempts++;
      if (attempts === 1) {entered.resolve(); await release.promise;}
      await authorizeCommit(transactionDb, session, me, ['inventory.receive']);
    });
    const rejected = assert.rejects(pending, PermissionError);
    await entered.promise;
    try {
      const response = action === 'grant' ? await grant('worker', [], ['inventory.receive'])
        : action === 'template' ? await patch({action: 'template', templateId: 'staff', version: 0, permissions: builtInTemplates.staff.permissions})
        : await patch({action: 'revoke', userId: 'worker', version: 0});
      await expectStatus(response, 200);
    } finally {release.resolve();}
    await rejected;
    assert(attempts >= 2, 'A real Mongo write conflict must retry the staged transaction');
    assert.deepEqual(await readStore('boss'), before, 'revision, kegs, events and idempotency record must all roll back');
    if (action === 'revoke') assert.equal(await actor(req('/api/store', 'GET', undefined, token)), null);
  });
  await scenario('New template race: concurrent first employee creation and role edit leave the new employee under the final template', async () => {
    const responses = await Promise.all([
      team.POST(req('/api/team', 'POST', {username: 'new-worker', name: 'New Worker', password: randomUUID(), templateId: 'staff', allow: [], deny: []})),
      patch({action: 'template', templateId: 'staff', version: 0, permissions: ['beer.view'],staffOperationsPolicyVersion}),
    ]);
    for (const response of responses) await expectStatus(response, 200);
    const worker = await db.collection('users').findOne({username: 'new-worker'}); assert(worker);
    const token = await createSession(String(worker._id));
    assert.deepEqual((await actor(req('/api/account', 'GET', undefined, token)))!.permissions, ['beer.view']);
  });
  await scenario('Old template clients preserve unseen staff operations; a current client can explicitly remove them', async () => {
    const token=await user('worker',[],'staff');
    const oldClient=(version:number)=>patch({action:'template',templateId:'staff',version,permissions:['beer.view']});
    await expectStatus(await oldClient(0),200);
    const permissions=async()=>(await actor(req('/api/account','GET',undefined,token)))!.permissions;
    assert.deepEqual((await permissions()).slice().sort(),[...staffOperationPermissions,'beer.view'].sort(),'an old tab cannot revoke grants it never displayed');
    await expectStatus(await oldClient(1),200);
    assert.deepEqual((await permissions()).slice().sort(),[...staffOperationPermissions,'beer.view'].sort(),'repeated old-client saves still preserve these grants');
    await expectStatus(await patch({action:'template',templateId:'staff',version:2,permissions:['beer.view'],staffOperationsPolicyVersion}),200);
    assert.deepEqual(await permissions(),['beer.view'],'a current permission editor can deliberately revoke both defaults');
  });
  await scenario('Session lifecycle: disabling and enabling never revives old device sessions; reset invalidates newly created sessions', async () => {
    const old1 = await user('worker', [], 'staff'), old2 = await createSession('worker');
    await expectStatus(await patch({action: 'disable', userId: 'worker', version: 0, disabled: true}), 200);
    await expectStatus(await patch({action: 'disable', userId: 'worker', version: 1, disabled: false}), 200);
    for (const token of [old1, old2]) assert.equal(await actor(req('/api/account', 'GET', undefined, token)), null);
    const current = await createSession('worker', 2); assert(await actor(req('/api/account', 'GET', undefined, current)));
    await expectStatus(await patch({action: 'reset', userId: 'worker', version: 2, password: randomUUID()}), 200);
    assert.equal(await actor(req('/api/account', 'GET', undefined, current)), null);
    assert.equal(await db.collection('auth_sessions').countDocuments({userId: 'worker'}), 0);
    assert.equal((await db.collection('users').findOne({_id: 'worker' as any}))!.mustChangePassword, true);
  });
  await scenario('File download: intact GridFS stream matches original; files.read revocation interrupts an in-progress stream', async () => {
    const token = await user('reader', ['files.read']), bytes = Buffer.alloc(4 * 1024 * 1024, 65), id = createHash('sha256').update(bytes).digest('hex');
    const bucket = new GridFSBucket(db, {bucketName: 'catalog_file_data', chunkSizeBytes: 32 * 1024});
    const upload = bucket.openUploadStream('test.txt');
    await new Promise<void>((resolve, reject) => {upload.once('finish', resolve); upload.once('error', reject); upload.end(bytes);});
    await db.collection('catalog_files').insertOne({_id: id as any, fileId: upload.id, name: 'test.txt', mime: 'text/plain', size: bytes.length});
    const get = () => download.GET(req('/api/catalog/files/' + id, 'GET', undefined, token), {params: Promise.resolve({id})});
    const intact = await get(); await expectStatus(intact, 200); assert.deepEqual(Buffer.from(await intact.arrayBuffer()), bytes);
    const ongoing = await get(), reader = ongoing.body!.getReader();
    const first = await reader.read(); assert(!first.done); let received = first.value.length;
    await expectStatus(await grant('reader', [], ['files.read'], 'readonly'), 200);
    await assert.rejects(async () => {while (true) {const chunk = await reader.read(); if (chunk.done) break; received += chunk.value.length;}}, /权限已撤销/);
    assert(received < bytes.length, 'Revocation must prevent delivery of the complete original');
    await expectStatus(await get(), 403);
  });
} finally {
  assert.equal(db.databaseName, databaseName);
  await db.dropDatabase();
  await client.close();
}
