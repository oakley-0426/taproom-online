import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import sharp from 'sharp';
import {APP_VERSION} from '../lib/version';

// Never accept a caller-supplied database or a remote MongoDB service.
const uri = process.env.MONGODB_URI || '';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'feedback tests require a loopback MongoDB URI');
const database = 'taproom_feedback_db_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_DB = database;
process.env.FEEDBACK_HANDLER_USER_IDS = 'handler';
const {getDb, getClient, createIndexes} = await import('../scripts/mongo.mjs');
const {createSession, passwordHash, actor} = await import('../lib/auth');
const feedback = await import('../app/api/feedback/route');
const detail = await import('../app/api/feedback/[id]/route');
const screenshot = await import('../app/api/feedback/[id]/screenshot/route');
const notifications = await import('../app/api/feedback/notifications/route');
const service = await import('../lib/feedback-db');
const db = await getDb(), client = await getClient();
const base = 'http://localhost:3000';
const png = await sharp({create: {width: 8, height: 8, channels: 4, background: '#246b45'}}).png().toBuffer();
const tokens: Record<string, string> = {};
function request(path: string, method = 'GET', body?: unknown, who = 'worker', key = randomUUID()) {
  return new Request(base + path, {method, headers: {Origin: base, Host: 'localhost:3000', Cookie: 'taproom_session=' + (tokens[who] || ''), 'Idempotency-Key': key}, ...(body === undefined ? {} : {body: body instanceof FormData ? body : JSON.stringify(body)})});
}
async function expectStatus(response: Response, status: number) {
  assert.equal(response.status, status, await response.clone().text());
  return response;
}
function form({what = '保存资料', actual = '保存时网络超时，不确定是否成功', page = '/', image = true, mime = 'image/png', bytes = png}: {what?: string; actual?: string; page?: string; image?: boolean; mime?: string; bytes?: Uint8Array} = {}) {
  const body = new FormData(); body.set('what', what); body.set('actual', actual); body.set('page', page);
  if (image) body.set('screenshot', new Blob([new Uint8Array(bytes)], {type: mime}), 'test-screenshot.png');
  return body;
}
async function submit(options: Parameters<typeof form>[0] = {}, who = 'worker', key = randomUUID()) {
  const response = await feedback.POST(request('/api/feedback', 'POST', form(options), who, key));
  await expectStatus(response, 200); return response.json();
}
async function read(id: string, who = 'worker') {
  const response = await detail.GET(request('/api/feedback/' + id, 'GET', undefined, who), {params: Promise.resolve({id})});
  await expectStatus(response, 200); return response.json();
}
async function patch(id: string, body: unknown, who = 'handler', key = randomUUID()) {
  return detail.PATCH(request('/api/feedback/' + id, 'PATCH', body, who, key), {params: Promise.resolve({id})});
}
async function notice(who = 'handler') {
  const response = await notifications.GET(request('/api/feedback/notifications', 'GET', undefined, who));
  await expectStatus(response, 200); return response.json();
}
async function fixture() {
  assert.equal(db.databaseName, database);
  for (const collection of await db.collections()) await collection.deleteMany({});
  process.env.FEEDBACK_HANDLER_USER_IDS = 'handler';
  await db.collection('store_meta').insertOne({_id: 'main' as any, owner: 'owner', revision: 0});
  for (const id of ['owner', 'worker', 'peer', 'handler', 'unconfigured', 'ungranted']) {
    await db.collection('users').insertOne({_id: id as any, username: id, displayName: id, role: id === 'owner' ? 'admin' : 'staff', templateId: 'readonly', accountType:id==='handler'?'developer':'internal', allow: ['handler', 'unconfigured'].includes(id) ? ['feedback.handle'] : [], deny: [], permissionVersion: 0, passwordVersion: 0, passwordHash: passwordHash(randomUUID())});
    tokens[id] = await createSession(id);
  }
}
async function scenario(name: string, run: () => Promise<void>) {
  await test(name, {timeout: 30000}, async () => {await fixture(); await run();});
}
async function snapshot() {
  const names: string[] = (await db.listCollections().toArray()).map((c: {name: string}) => c.name).filter((name: string) => name.startsWith('employee_feedback') || name === 'permission_audit');
  return Object.fromEntries(await Promise.all(names.map(async (name: string) => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}

try {
  await createIndexes(db);
  if (!(await db.listCollections({name: 'employee_feedback_notifications'}).toArray()).length) await db.createCollection('employee_feedback_notifications');
  const hello = await db.admin().command({hello: 1}); assert(hello.setName && hello.isWritablePrimary, 'a real writable replica set is required');
  await scenario('atomic submission stores a source-traceable automatic suggestion and only necessary server metadata', async () => {
    const result = await submit({page: '/?token=SECRET_QUERY#fragment'});
    assert(result.feedback.id && result.feedback.requestId); assert.equal(result.feedback.status, 'pending');
    assert.equal(result.feedback.page, '/'); assert.equal(result.feedback.appVersion, APP_VERSION);
    assert.equal(result.feedback.hasScreenshot, true); assert.equal(result.feedback.handlerCount, 1);
    assert.equal(result.feedback.awaitingAssignment, false);
    assert(result.replies.some((reply: any) => reply.kind === 'automatic'));
    const automatic = result.replies.find((reply: any) => reply.kind === 'automatic');
    assert.match(automatic.text, /自动|建议/); assert(automatic.guidance?.source?.commit, 'matched guidance records its source commit');
    assert(automatic.guidance.source.path && automatic.guidance.source.sha256 && automatic.guidance.source.excerpt);
    const stored = JSON.stringify(await snapshot());
    assert(!stored.includes('SECRET_QUERY')); for (const token of Object.values(tokens)) assert(!stored.includes(token));
    const handler = await notice(); assert.equal(handler.unreadCount, 1); assert.equal(handler.notifications[0].feedbackId, result.feedback.id);
    assert.equal((await notice('peer')).unreadCount, 0);
  });
  await scenario('unmatched descriptions explicitly retain pending human handling and never mutate business collections', async () => {
    const before = await db.collection('store_meta').findOne({_id: 'main' as any});
    const result = await submit({what: 'ZXQ_' + randomUUID(), actual: '无法识别的界面现象_' + randomUUID(), image: false});
    assert.equal(result.feedback.status, 'pending'); assert.equal(result.feedback.hasScreenshot, false);
    const automatic = result.replies.find((reply: any) => reply.kind === 'automatic');
    assert(automatic); assert.equal(automatic.guidance?.matched, false); assert.equal(automatic.guidance?.source, null);
    assert.match(automatic.text, /人工|处理人员|无法确认|不能确认/);
    assert.deepEqual(await db.collection('store_meta').findOne({_id: 'main' as any}), before);
  });
  await scenario('concurrent submission retries create exactly one feedback, screenshot, automatic reply and notification', async () => {
    const key = randomUUID();
    const responses = await Promise.all(Array.from({length: 4}, () => feedback.POST(request('/api/feedback', 'POST', form(), 'worker', key))));
    for (const response of responses) await expectStatus(response, 200);
    const results = await Promise.all(responses.map(response => response.json()));
    assert.equal(new Set(results.map(result => result.feedback.id)).size, 1);
    assert.equal(await db.collection('employee_feedback').countDocuments(), 1);
    assert.equal(await db.collection('employee_feedback_attachments').countDocuments(), 1);
    assert.equal(await db.collection('employee_feedback_replies').countDocuments({kind: 'automatic'}), 1);
    assert.equal((await notice()).unreadCount, 1);
    await expectStatus(await feedback.POST(request('/api/feedback', 'POST', form({actual: 'changed'}), 'worker', key)), 409);
    const peer = await submit({}, 'peer', key); assert.notEqual(peer.feedback.id, results[0].feedback.id, 'idempotency is scoped to the author');
  });
  await scenario('ordinary employees and nonconfigured owners or permission holders cannot read other feedback or screenshot bytes', async () => {
    const {feedback: created} = await submit();
    for (const who of ['peer', 'owner', 'unconfigured', 'ungranted']) {
      const listed = await feedback.GET(request('/api/feedback', 'GET', undefined, who)); await expectStatus(listed, 200);
      assert(!(await listed.json()).feedbacks.some((entry: any) => entry.id === created.id));
      const options = {params: Promise.resolve({id: created.id})};
      assert([403, 404].includes((await detail.GET(request('/api/feedback/' + created.id, 'GET', undefined, who), options)).status));
      assert([403, 404].includes((await screenshot.GET(request('/api/feedback/' + created.id + '/screenshot', 'GET', undefined, who), options)).status));
      assert([403, 404].includes((await patch(created.id, {action: 'reply', text: 'forbidden', version: created.version}, who)).status));
    }
    for (const who of ['worker', 'handler']) {
      const response = await screenshot.GET(request('/api/feedback/' + created.id + '/screenshot', 'GET', undefined, who), {params: Promise.resolve({id: created.id})});
      await expectStatus(response, 200); assert.equal(response.headers.get('content-type'), 'image/png'); assert((await response.arrayBuffer()).byteLength > 0);
      assert.match(response.headers.get('cache-control') || '', /no-store|private/);
    }
    await expectStatus(await detail.GET(request('/api/feedback/' + created.id, 'GET', undefined, 'anonymous'), {params: Promise.resolve({id: created.id})}), 401);
  });
  await scenario('all developers read historical/unassigned feedback; old handler configuration cannot authorize others', async () => {
    const {feedback:item}=await submit();process.env.FEEDBACK_HANDLER_USER_IDS='unconfigured';
    assert.equal((await read(item.id,'handler')).feedback.canHandle,true);
    for(const who of ['unconfigured','owner','peer'])await expectStatus(await detail.GET(request('/api/feedback/'+item.id,'GET',undefined,who),{params:Promise.resolve({id:item.id})}),404);
    await db.collection('users').updateOne({_id:'unconfigured' as any},{$set:{accountType:'developer'},$inc:{permissionVersion:1}});
    assert.equal((await read(item.id,'unconfigured')).feedback.canHandle,true);
    assert.equal((await read(item.id)).feedback.canDispatch,false);
    await expectStatus(await patch(item.id,{action:'dispatch',version:1},'worker'),403);
  });
  await scenario('developer reply and closure are version protected and idempotent; submitters have no reply or status actions',async()=>{
    let {feedback:item}=await submit({image:false});
    for(const action of ['reply','status','retest','dispatch','claim','assign'])await expectStatus(await patch(item.id,{action,text:'本人不能处理',status:'resolved',version:item.version},'worker'),403);
    let r=await patch(item.id,{action:'reply',text:'排查并修复',status:'retest',version:1});await expectStatus(r,200);item=(await r.json()).feedback;
    assert.equal(item.status,'retest');assert.equal((await read(item.id)).feedback.canRetest,false);
    await expectStatus(await patch(item.id,{action:'status',status:'resolved',version:1}),409);
    const key=randomUUID(),input={action:'reply',text:'验证完成并结案',status:'resolved',version:item.version};
    r=await patch(item.id,input,'handler',key);await expectStatus(r,200);const done=await r.json();assert.equal(done.feedback.status,'resolved');
    const replay=await patch(item.id,input,'handler',key);await expectStatus(replay,200);assert.equal((await replay.json()).feedback.version,done.feedback.version);
    await expectStatus(await patch(item.id,{...input,text:'changed'},'handler',key),409);
    const stored=await read(item.id);assert(stored.replies.some((x:any)=>x.text==='验证完成并结案'));
    assert.equal(await db.collection('permission_audit').countDocuments({action:'feedback.reply'}),2);
  });
  await scenario('notifications persist across readers, are scoped to each user and marking read is idempotent', async () => {
    const created = await submit({image: false}); const first = await notice(); assert.equal(first.unreadCount, 1);
    assert.equal((await notice()).notifications[0].id, first.notifications[0].id, 'a fresh connection replays persisted notifications');
    assert([403, 404].includes((await notifications.PATCH(request('/api/feedback/notifications', 'PATCH', {ids: first.notifications.map((n: any) => n.id)}, 'peer'))).status));
    assert.equal((await notice()).unreadCount, 1);
    for (let count = 0; count < 2; count++) await expectStatus(await notifications.PATCH(request('/api/feedback/notifications', 'PATCH', {ids: first.notifications.map((n: any) => n.id)}, 'handler')), 200);
    assert.equal((await notice()).unreadCount, 0);
    await expectStatus(await patch(created.feedback.id, {action: 'reply', text: '请确认', status: 'processing', version: created.feedback.version}), 200);
    assert.equal((await notice('worker')).unreadCount, 1); assert.equal((await notice('peer')).unreadCount, 0);
  });
  await scenario('revoked sessions and removed grants stop feedback reads, writes, attachments and notifications', async () => {
    const {feedback: item} = await submit();
    const staleWorker = await actor(request('/api/feedback')); assert(staleWorker);
    await db.collection('users').updateOne({_id: 'handler' as any}, {$set: {accountType: 'internal'}, $inc: {permissionVersion: 1}});
    assert([403, 404].includes((await screenshot.GET(request('/api/feedback/' + item.id + '/screenshot', 'GET', undefined, 'handler'), {params: Promise.resolve({id: item.id})})).status));
    assert.equal((await notice()).unreadCount, 0);
    await db.collection('users').updateOne({_id: 'worker' as any}, {$set: {disabled: true}});
    await expectStatus(await feedback.GET(request('/api/feedback')), 401);
    await expectStatus(await feedback.POST(request('/api/feedback', 'POST', form({image: false}))), 401);
    await assert.rejects(() => service.createFeedback(staleWorker, {what: '过期请求', actual: '撤销后不得提交', page: '/'}, randomUUID()));
    assert.equal(await db.collection('employee_feedback').countDocuments(), 1, 'the transaction commit fence rejects an actor captured before revocation');
  });
  await scenario('attachment types, size, invalid bytes and cross-origin writes are rejected before persistence', async () => {
    for (const options of [{mime: 'image/svg+xml', bytes: Buffer.from('<svg/>')}, {mime: 'text/html', bytes: Buffer.from('<html/>')}, {mime: 'image/png', bytes: Buffer.from('not a png')}, {mime: 'image/png', bytes: Buffer.alloc(5 * 1024 * 1024 + 1)}]) {
      const response = await feedback.POST(request('/api/feedback', 'POST', form(options))); assert([400, 413, 415].includes(response.status), await response.text());
    }
    const foreign = new Request(base + '/api/feedback', {method: 'POST', headers: {Origin: 'https://attacker.invalid', Host: 'localhost:3000', Cookie: 'taproom_session=' + tokens.worker, 'Idempotency-Key': randomUUID()}, body: form({image: false})});
    await expectStatus(await feedback.POST(foreign), 403);
    const missingKey = request('/api/feedback', 'POST', form({image: false})); missingKey.headers.delete('Idempotency-Key');
    await expectStatus(await feedback.POST(missingKey), 400);
    const wrongIdentity = request('/api/feedback', 'POST', form({image: false})); wrongIdentity.headers.set('X-Feedback-User-Id', 'peer');
    await expectStatus(await feedback.POST(wrongIdentity), 409);
    await expectStatus(await feedback.POST(request('/api/feedback', 'POST', form({what: 'password=should_never_be_saved', image: false}))), 400);
    assert.equal(await db.collection('employee_feedback').countDocuments(), 0);
    assert.equal(await db.collection('employee_feedback_attachments').countDocuments(), 0);
  });
  await scenario('initial-password restrictions, stale account identity and actual streamed byte budgets reject writes', async () => {
    const {feedback: item} = await submit({image: false});
    const mismatch = request('/api/feedback/' + item.id, 'PATCH', {action: 'reply', text: 'wrong account', version: item.version}); mismatch.headers.set('X-Feedback-User-Id', 'peer');
    await expectStatus(await detail.PATCH(mismatch, {params: Promise.resolve({id: item.id})}), 409);
    const oversized = request('/api/feedback/' + item.id, 'PATCH', {action: 'reply', text: 'x'.repeat(17 * 1024), version: item.version});
    await expectStatus(await detail.PATCH(oversized, {params: Promise.resolve({id: item.id})}), 413);
    const headers = request('/api/feedback').headers; headers.set('Content-Type', 'multipart/form-data; boundary=isolated-budget');
    const body = new ReadableStream<Uint8Array>({start(controller) {for (let count = 0; count < 7; count++) controller.enqueue(new Uint8Array(1024 * 1024)); controller.close();}});
    const streamed = new Request(base + '/api/feedback', {method: 'POST', headers, body, duplex: 'half'} as RequestInit);
    assert.equal(streamed.headers.get('Content-Length'), null); await expectStatus(await feedback.POST(streamed), 413);
    await db.collection('users').updateOne({_id: 'worker' as any}, {$set: {mustChangePassword: true}});
    await expectStatus(await feedback.GET(request('/api/feedback')), 403);
    await expectStatus(await feedback.POST(request('/api/feedback', 'POST', form({image: false}))), 403);
    assert.equal(await db.collection('employee_feedback').countDocuments(), 1);
    assert.equal((await read(item.id, 'handler')).feedback.version, item.version);
    assert.equal(await db.collection('employee_feedback_replies').countDocuments(), 1);
  });
  await scenario('a notification storage failure rolls back feedback, screenshot, automatic reply and idempotency records together', async () => {
    const before = await snapshot();
    await db.command({collMod: 'employee_feedback_notifications', validator: {$jsonSchema: {bsonType: 'object', required: ['force_validation_failure']}}, validationLevel: 'strict'});
    try {
      const response = await feedback.POST(request('/api/feedback', 'POST', form())); assert(response.status >= 500, await response.text());
      assert.deepEqual(await snapshot(), before, 'failed delivery persistence must roll back the complete submission');
    } finally {await db.command({collMod: 'employee_feedback_notifications', validator: {}, validationLevel: 'off'});}
  });
  await scenario('automatic guidance failure falls back to human handling without losing the feedback', async () => {
    const user = await actor(request('/api/feedback')); assert(user);
    const result = await service.createFeedback(user, {what: '提交故障', actual: '建议生成器失败时也必须保存', page: '/'}, randomUUID(), {guidance: () => {throw Error('isolated guidance failure');}});
    assert(result.feedback.id); assert.equal(result.feedback.status, 'pending');
    assert.equal(await db.collection('employee_feedback').countDocuments(), 1);
    assert.equal((await notice()).unreadCount, 1);
    const automatic = result.replies.find((reply: any) => reply.kind === 'automatic'); assert(automatic); assert.match(automatic.text, /人工|处理人员|无法确认|不能确认/);
  });
} finally {
  assert(/^taproom_feedback_db_[a-f0-9]{32}$/.test(database));
  await db.dropDatabase(); await client.close();
}
