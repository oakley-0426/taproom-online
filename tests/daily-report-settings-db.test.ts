import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import type {Db} from 'mongodb';

const uri = process.env.MONGODB_URI;
assert.ok(uri && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(uri).hostname), '需要显式提供回环测试副本集');
const database = 'taproom_daily_report_settings_' + randomUUID().replaceAll('-', '');
process.env.MONGODB_DB = database;
const {getDb, getClient, createIndexes} = await import('../scripts/mongo.mjs');
const {createSession, cookieName} = await import('../lib/auth');
const api = await import('../app/api/daily-report-notifications/route');
const db: Db = await getDb(), client = await getClient();
assert.equal(db.databaseName, database);
const origin = 'http://localhost:3000';
const path = origin + '/api/daily-report-notifications';
const tokens: Record<string, string> = {};
const owner = 'owner';
const reader = 'reader';
const exampleGroup = 'oc_synthetic_store';
const config = (version: number, chatId = exampleGroup, enabled = true) => ({
  action: 'save', enabled, chatId, version, userId: owner,
});
function get(user: string, query = '') {
  return api.GET(new Request(path + query, {headers: {Cookie: cookieName + '=' + (tokens[user] || '')}}));
}
function post(user: string, body: unknown, source = origin) {
  return api.POST(new Request(path, {method: 'POST', headers: {
    Host: 'localhost:3000', Origin: source, Cookie: cookieName + '=' + (tokens[user] || ''), 'Content-Type': 'application/json',
  }, body: JSON.stringify(body)}));
}
async function expectStatus(response: Response, status: number) {
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  assert.match(response.headers.get('Cache-Control') || '', /no-store/);
  return payload;
}
const settings = db.collection<{_id: string; enabled: boolean; chatId: string; version: number}>('daily_report_settings');
const deliveries = db.collection<{_id: string; [key: string]: unknown}>('daily_report_deliveries');

try {
  await createIndexes(db);
  await db.collection<{_id: string; owner: string}>('store_meta').insertOne({_id: 'main', owner});
  const users = db.collection<{_id: string; username: string; role: string; templateId?: string; allow?: string[]}>('users');
  await users.insertMany([
    {_id: owner, username: owner, role: 'admin'},
    {_id: reader, username: reader, role: 'staff', templateId: 'readonly', allow: ['report.view']},
    {_id: 'ungranted', username: 'ungranted', role: 'staff', templateId: 'readonly'},
  ]);
  for (const user of [owner, reader, 'ungranted']) tokens[user] = await createSession(user);

  await test('匿名、无权限、只读员工、账号切换和跨域请求无法改设群、获取群列表或安排重试', async () => {
    const starter = {enabled: false, chatId: '', version: 0, admin: true};
    assert.deepEqual(await expectStatus(await get(owner), 200), starter);
    assert.deepEqual(await expectStatus(await get(reader), 200), {enabled: false, admin: false});
    for (const query of ['', '?view=chats', '?view=deliveries']) {
      await expectStatus(await get('anonymous', query), 401);
      await expectStatus(await get('ungranted', query), 403);
    }
    await expectStatus(await get(reader, '?view=chats'), 403);
    for (const action of [config(0), {action: 'retry', reportId: 'report-a', userId: owner}]) {
      await expectStatus(await post('anonymous', action), 401);
      await expectStatus(await post(reader, {...action, userId: reader}), 403);
      await expectStatus(await post(owner, {...action, userId: reader}), 403);
      await expectStatus(await post(owner, action, 'https://other.invalid'), 403);
    }
    await expectStatus(await post(owner, config(0, 'ou_synthetic')), 400);
    await expectStatus(await post(owner, config(0, '')), 400);
    assert.equal(await settings.countDocuments(), 0);
  });

  await test('管理员并发首次保存和并发修改时，只接受一个对应版本；员工只能读开关', async () => {
    for (let version = 0; version < 2; version++) {
      const answers = await Promise.all([
        post(owner, config(version, 'oc_team_a_' + version)), post(owner, config(version, 'oc_team_b_' + version)),
      ]);
      assert.deepEqual(answers.map(r => r.status).sort(), [200, 409]);
      const winner = await expectStatus(answers.find(r => r.status === 200)!, 200);
      assert.equal(winner.version, version + 1);
      assert.deepEqual(await expectStatus(await get(owner), 200), winner);
      assert.deepEqual(await expectStatus(await get(reader), 200), {enabled: true, admin: false});
      const repeated = await expectStatus(await post(owner, config(winner.version, winner.chatId)), 200);
      assert.deepEqual(repeated, winner);
      const persisted = await settings.findOne({_id: 'feishu'});
      assert.equal(persisted?.chatId, winner.chatId);
      assert.equal(persisted?.version, winner.version);
    }
    await expectStatus(await post(owner, config(0)), 409);
    assert.ok(await db.collection('permission_audit').countDocuments({action: 'dailyReport.settings'}) >= 2);
  });

  await test('重试要求管理员、同源、相同配置版本和明确失败；可读员工看不到接收群和去重标识', async () => {
    const saved = await expectStatus(await post(owner, config(2)), 200);
    const job = {day: '2026-11-13', version: 1, createdAt: new Date(), chatId: exampleGroup, uuid: randomUUID(),
      settingsVersion: saved.version, dueAt: new Date(), detail: '飞书明确拒绝', status: 'failed'};
    await deliveries.insertMany([
      {...job, _id: 'failed'}, {...job, _id: 'sent', status: 'sent'},
      {...job, _id: 'uncertain', status: 'uncertain'}, {...job, _id: 'old', settingsVersion: 1},
    ]);
    const retry = (reportId: string) => ({action: 'retry', reportId, userId: owner});
    await expectStatus(await post(owner, retry('failed'), 'https://other.invalid'), 403);
    await expectStatus(await post(reader, {...retry('failed'), userId: reader}), 403);
    assert.equal((await deliveries.findOne({_id: 'failed'}))?.status, 'failed');
    for (const id of ['absent', 'sent', 'uncertain', 'old']) await expectStatus(await post(owner, retry(id)), 409);
    const receipt = await expectStatus(await get(reader, '?view=deliveries'), 200);
    assert.equal(receipt.deliveries.length, 4);
    assert.ok(!JSON.stringify(receipt).includes(exampleGroup) && !JSON.stringify(receipt).includes(job.uuid));
    await expectStatus(await post(owner, retry('failed')), 200);
    assert.equal((await deliveries.findOne({_id: 'failed'}))?.status, 'pending');
    await expectStatus(await post(owner, retry('failed')), 409);
    await expectStatus(await post(owner, config(saved.version, '', false)), 200);
    assert.deepEqual(await expectStatus(await get(reader), 200), {enabled: false, admin: false});
  });
} finally {
  await db.dropDatabase();
  await client.close();
}
