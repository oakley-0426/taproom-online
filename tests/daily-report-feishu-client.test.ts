import assert from 'node:assert/strict';
import test from 'node:test';
import {DailyReportFeishuError, listDailyReportChats, sendDailyReportMessage} from '../lib/daily-report-feishu-client';

const chat = 'oc_synthetic';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const uuid = 'synthetic-close-id';
const respond = (data: unknown, status = 200) => Response.json(data, {status});

test('日报飞书群聊客户端（隔离合成传输）', async context => {
  process.env.FEISHU_APPROVAL_ENABLED = 'true';
  process.env.FEISHU_APP_ID = 'synthetic-app';
  process.env.FEISHU_APP_SECRET = 'synthetic-secret';
  process.env.FEISHU_TENANT_KEY = 'synthetic-tenant';
  let requests = 0;
  let upload = (_init: RequestInit): Response => respond({code: 0, data: {image_key: 'img_synthetic'}});
  let serve = (_url: URL, _init: RequestInit): Response => respond({code: 0, data: {}});
  context.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.ok(init.signal instanceof AbortSignal);
    if (url.origin === 'https://accounts.feishu.cn')
      return respond({code: 0, access_token: 'synthetic-test-token', expires_in: 3600});
    assert.equal(url.origin, 'https://open.feishu.cn');
    requests++;
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer synthetic-test-token');
    if (url.pathname === '/open-apis/im/v1/images') {
      assert.equal(init.method, 'POST');
      assert.ok(init.body instanceof FormData);
      assert.equal(new Headers(init.headers).get('Content-Type'), null, 'fetch generates multipart boundary');
      assert.equal(init.body.get('image_type'), 'message');
      const file = init.body.get('image');
      assert.ok(file instanceof Blob && file.type === 'image/png');
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
      return upload(init);
    }
    return serve(url, init);
  });

  await context.test('固定发群接口、投递编号、仅图片消息与回执', async () => {
    serve = (url, init) => {
      assert.equal(url.pathname, '/open-apis/im/v1/messages');
      assert.equal(url.searchParams.get('receive_id_type'), 'chat_id');
      assert.equal(init.method, 'POST');
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body, {receive_id: chat, uuid, msg_type: 'image', content: JSON.stringify({image_key: 'img_synthetic'})});
      return respond({code: 0, data: {chat_id: chat, message_id: 'om_synthetic'}});
    };
    await sendDailyReportMessage(chat, png, uuid);
  });

  await context.test('列表仅读取正常群的名称和 ID，正确保留分页标记', async () => {
    const cursor = 'next+group/&user=other';
    serve = (url, init) => {
      assert.equal(url.pathname, '/open-apis/im/v1/chats');
      assert.equal(init.method, 'GET');
      assert.equal(url.searchParams.get('page_token'), cursor);
      assert.equal(url.searchParams.has('user'), false);
      return respond({code: 0, data: {has_more: true, page_token: 'next2', items: [
        {chat_id: chat, name: '门店群', description: 'private', tenant_key: 'private'},
        {chat_id: 'oc_archived', name: '旧群', chat_status: 'dissolved'},
      ]}});
    };
    assert.deepEqual(await listDailyReportChats(cursor), {chats: [{id: chat, name: '门店群'}], nextPageToken: 'next2'});
  });

  await context.test('空群列表与异常分页分别显示', async () => {
    serve = () => respond({code: 0, data: {items: [], has_more: false}});
    assert.deepEqual(await listDailyReportChats(), {chats: [], nextPageToken: ''});
    serve = () => respond({code: 0, data: {items: [], has_more: true}});
    await assert.rejects(listDailyReportChats(), /响应不完整/);
  });

  await context.test('校验接收者、投递编号、分页与应用配置，拒绝时无网络请求', async () => {
    const before = requests;
    await assert.rejects(sendDailyReportMessage('ou_synthetic', png, uuid), /有效/);
    await assert.rejects(sendDailyReportMessage(chat, png, 'a'.repeat(51)), /有效/);
    await assert.rejects(listDailyReportChats('bad\ncursor'), /分页/);
    process.env.FEISHU_APPROVAL_ENABLED = 'false';
    try { await assert.rejects(listDailyReportChats(), /尚未加载/); }
    finally { process.env.FEISHU_APPROVAL_ENABLED = 'true'; }
    assert.equal(requests, before);
  });

  await context.test('图片或上传失败时不发送群消息，可安全重试', async () => {
    const before = requests;
    let messages = 0;
    serve = () => { messages++; return respond({code: 0, data: {message_id: 'om_unexpected'}}); };
    await assert.rejects(sendDailyReportMessage(chat, Buffer.from('test'), uuid), /PNG/);
    assert.equal(requests, before);
    const okUpload = upload;
    for (const failed of [
      () => respond({code: 99991672, msg: 'PRIVATE'}, 403),
      () => { throw new TypeError('PRIVATE'); },
      () => respond({code: 0, data: {image_key: ''}}),
    ]) {
      upload = failed;
      await assert.rejects(sendDailyReportMessage(chat, png, uuid), (error: unknown) =>
        error instanceof DailyReportFeishuError && !error.deliveryUnknown && !error.message.includes('PRIVATE'));
    }
    assert.equal(messages, 0);
    upload = okUpload;
  });

  await context.test('已拒收、丢失回执与无查看群权限都有各自的脱敏错误', async () => {
    const isError = (unknown: boolean, match: RegExp) => (error: unknown) =>
      error instanceof DailyReportFeishuError && error.deliveryUnknown === unknown &&
      match.test(error.message) && !error.message.includes('PRIVATE');
    serve = () => respond({code: 230002, msg: 'PRIVATE-ID/TOKEN'}, 400);
    await assert.rejects(sendDailyReportMessage(chat, png, uuid), isError(false, /加入/));
    serve = () => respond({code: 99991672, msg: 'PRIVATE-ID/TOKEN'}, 403);
    await assert.rejects(listDailyReportChats(), isError(false, /im:chat:read/));
    serve = () => respond({code: 230049, msg: 'PRIVATE-ID/TOKEN'}, 400);
    await assert.rejects(sendDailyReportMessage(chat, png, uuid), isError(true, /回执/));
    serve = () => { throw new TypeError('PRIVATE network address'); };
    await assert.rejects(sendDailyReportMessage(chat, png, uuid), isError(true, /回执/));
    serve = () => respond({code: 0, data: {chat_id: chat}});
    await assert.rejects(sendDailyReportMessage(chat, png, uuid), isError(true, /回执/));
    serve = () => new Response('PRIVATE-ID/TOKEN', {headers: {'Content-Length': String(3 * 1024 * 1024)}});
    await assert.rejects(sendDailyReportMessage(chat, png, uuid), isError(true, /回执/));
  });
});
