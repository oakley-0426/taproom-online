// Real production Next.js, Chromium, isolated accounts, and disposable MongoDB.
// Build first. Run with MONGODB_URI and optional PLAYWRIGHT_MODULE/CHROMIUM_PATH.
import assert from 'node:assert/strict';
import {randomUUID, randomBytes, scryptSync} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uri = process.env.MONGODB_URI;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'feedback UI tests require a loopback MongoDB URI');
const database = 'taproom_feedback_ui_' + randomUUID().replaceAll('-', '');
const evidence = path.resolve(process.env.FEEDBACK_UI_EVIDENCE_DIR || '/tmp/' + database);
await mkdir(evidence, {recursive: true, mode: 0o700});
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const base = 'http://127.0.0.1:' + port;
const client = await new MongoClient(uri).connect(), db = client.db(database);
const {createIndexes} = await import('../scripts/mongo.mjs'); await createIndexes(db);
const serverLog = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  env: {...process.env, MONGODB_DB: database, FEEDBACK_HANDLER_USER_IDS: 'feedback-handler', NEXT_TELEMETRY_DISABLED: '1'},
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
const cases = [], pageErrors = [], metrics = {};
const password = randomUUID(), ownerName = 'feedback_owner_' + randomUUID().slice(0, 8);
const names = {worker: 'feedback_worker_' + randomUUID().slice(0, 8), peer: 'feedback_peer_' + randomUUID().slice(0, 8), handler: 'feedback_handler_' + randomUUID().slice(0, 8), unconfigured: 'feedback_other_' + randomUUID().slice(0, 8)};
const png = await sharp({create: {width: 48, height: 32, channels: 4, background: '#246b45'}}).png().toBuffer();
let browser, currentPage, owner, worker, peer, handler, unconfigured;
async function until(run, message, timeout = 15000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) {try {if (await run()) return;} catch (error) {last = error;} await new Promise(resolve => setTimeout(resolve, 100));}
  throw Error(message + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const started = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS feedback UI: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
}
async function newPage() {
  const context = await browser.newContext({baseURL: base, viewport: {width: 1440, height: 1000}});
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => pageErrors.push(error.message)); return page;
}
async function login(page, username) {
  currentPage = page; await page.goto('/');
  await page.getByLabel('账号', {exact: true}).fill(username); await page.getByLabel('密码', {exact: true}).fill(password);
  const response = page.waitForResponse(r => r.url() === base + '/api/auth' && r.request().method() === 'POST');
  await page.getByRole('button', {name: '登录', exact: true}).click(); assert.equal((await response).status(), 200);
  await page.goto('/feedback'); await page.getByRole('heading', {name: '问题反馈', exact: true}).waitFor();
}
async function api(page, pathname, method = 'GET', body) {
  return page.evaluate(async ({pathname, method, body}) => {
    const response = await fetch(pathname, {method, headers: body === undefined ? {} : {'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID()}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    const text = await response.text(); let value; try {value = JSON.parse(text);} catch {value = text;} return {status: response.status, body: value};
  }, {pathname, method, body});
}
async function fill(page, what, actual, image = false) {
  currentPage = page;
  await page.getByLabel('你刚才做了什么？', {exact: true}).fill(what);
  await page.getByLabel('哪里不对？', {exact: true}).fill(actual);
  if (image) await page.getByLabel(/^截图（可选）/).setInputFiles({name: 'isolated-feedback.png', mimeType: 'image/png', buffer: png});
}
async function submit(page) {
  const pending = page.waitForResponse(r => r.url() === base + '/api/feedback' && r.request().method() === 'POST');
  await page.getByRole('button', {name: '提交反馈', exact: true}).click();
  const response = await pending; assert.equal(response.status(), 200, await response.text()); return response.json();
}
async function open(page, item) {
  currentPage = page;
  await page.getByTestId('feedback-item-' + item.id).click();
  await page.getByTestId('feedback-request-id').filter({hasText: item.requestId}).waitFor();
}
async function markAllRead(page) {
  const unread = await api(page, '/api/feedback/notifications'); assert.equal(unread.status, 200);
  if (unread.body.notifications.length) assert.equal((await api(page, '/api/feedback/notifications', 'PATCH', {ids: unread.body.notifications.map(n => n.id)})).status, 200);
}
try {
  await until(async () => {if (server.exitCode !== null) throw Error('Next server exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'production server ready', 30000);
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
  owner = await newPage(); worker = await newPage(); peer = await newPage(); handler = await newPage(); unconfigured = await newPage();
  await scenario('setup isolated owner and independent employee/handler browser accounts', async () => {
    currentPage = owner; await owner.goto('/'); await owner.getByLabel('账号', {exact: true}).fill(ownerName); await owner.getByLabel('密码', {exact: true}).fill(password);
    await owner.getByRole('button', {name: '创建管理员', exact: true}).click(); await owner.getByRole('button', {name: '刷新数据', exact: true}).waitFor();
    for (const [kind, username] of Object.entries(names)) {
      const salt = randomBytes(16).toString('hex');
      await db.collection('users').insertOne({_id: kind === 'handler' ? 'feedback-handler' : 'feedback-' + kind, username, displayName: '反馈验收' + kind, role: 'staff', templateId: 'readonly', allow: kind === 'handler' ? ['feedback.handle', 'inventory.view'] : kind === 'unconfigured' ? ['feedback.handle'] : [], deny: [], passwordHash: salt + ':' + scryptSync(password, salt, 64).toString('hex'), permissionVersion: 0, passwordVersion: 0, mustChangePassword: false});
    }
    await login(worker, names.worker); await login(peer, names.peer); await login(handler, names.handler); await login(unconfigured, names.unconfigured);
  });
  let matched, unmatched;
  await scenario('employee screenshot submission receives documented automatic advice and handler notification within five seconds', async () => {
    await markAllRead(handler); await fill(worker, '保存资料', '保存时网络超时，不确定是否成功', true);
    await handler.goto('/'); await handler.getByRole('heading', {name: '酒头一览', exact: true}).waitFor(); await handler.bringToFront();
    metrics.foregroundConditions = await handler.evaluate(() => ({documentHidden: document.hidden, online: navigator.onLine}));
    assert.equal(metrics.foregroundConditions.documentHidden, false); assert.equal(metrics.foregroundConditions.online, true);
    const submittedAt = Date.now();
    matched = (await submit(worker)).feedback;
    await worker.getByText(/自动建议（根据使用说明/).waitFor();
    await handler.bringToFront();
    await handler.getByRole('button', {name: '问题反馈，1条未读', exact: true}).waitFor({timeout: 5000});
    metrics.notificationMilliseconds = Date.now() - Date.parse(matched.createdAt);
    metrics.submitToNotificationMilliseconds = Date.now() - submittedAt; assert(metrics.notificationMilliseconds <= 5000);
    await handler.goto('/feedback'); await handler.getByTestId('feedback-item-' + matched.id).waitFor();
    await open(handler, matched); await handler.getByLabel('反馈详情').getByText(matched.what, {exact: true}).waitFor();
    assert.equal((await api(handler, '/api/feedback/' + matched.id)).body.feedback.canHandle, true);
    assert.equal((await api(peer, '/api/feedback')).body.feedbacks.length, 0);
    assert.equal((await api(unconfigured, '/api/feedback')).body.feedbacks.length, 0);
    for (const page of [peer, unconfigured, owner]) {
      const detailResult = await api(page, '/api/feedback/' + matched.id); assert([403, 404].includes(detailResult.status));
      const attachment = await page.request.get('/api/feedback/' + matched.id + '/screenshot'); assert([403, 404].includes(attachment.status()));
    }
    assert.equal((await worker.request.get('/api/feedback/' + matched.id + '/screenshot')).status(), 200);
    assert.equal((await handler.request.get('/api/feedback/' + matched.id + '/screenshot')).status(), 200);
    await worker.screenshot({path: path.join(evidence, 'employee-guidance.png'), fullPage: true});
  });
  await scenario('unmatched report stays pending for a human and a lost submission response can be retried without duplicates', async () => {
    await fill(peer, 'ZXQ_' + randomUUID(), '未能解释的界面现象_' + randomUUID());
    let intercepted = false, firstKey, saved;
    await peer.route('**/api/feedback', async route => {
      if (route.request().method() === 'POST' && !intercepted) {
        intercepted = true; firstKey = route.request().headers()['idempotency-key'];
        const response = await route.fetch(); assert.equal(response.status(), 200); saved = await response.json(); await route.abort('failed');
      } else await route.continue();
    });
    await peer.getByRole('button', {name: '提交反馈', exact: true}).click();
    await until(async () => intercepted && saved && await peer.getByRole('button', {name: '提交反馈', exact: true}).isEnabled(), 'failed response leaves retry available');
    const pending = peer.waitForRequest(r => r.url() === base + '/api/feedback' && r.method() === 'POST');
    unmatched = (await submit(peer)).feedback;
    assert.equal((await pending).headers()['idempotency-key'], firstKey); assert.equal(unmatched.id, saved.feedback.id);
    await peer.unroute('**/api/feedback');
    assert.equal(await db.collection('employee_feedback').countDocuments({_id: unmatched.id}), 1);
    const result = (await api(peer, '/api/feedback/' + unmatched.id)).body;
    assert.equal(result.feedback.status, 'pending'); assert.equal(result.replies.find(reply => reply.kind === 'automatic').guidance.matched, false);
    await peer.getByText(/等待人工处理/).waitFor();
  });
  await scenario('offline handler reconnects and receives persisted unread notifications without cross-account leakage', async () => {
    await markAllRead(handler); await handler.context().setOffline(true);
    await fill(worker, '草稿未保存', '关闭前发现草稿未保存'); const created = (await submit(worker)).feedback;
    const persisted = await db.collection('employee_feedback_notifications').findOne({feedbackId: created.id}); assert(persisted, 'notification is persisted while browser is offline');
    await handler.context().setOffline(false); const started = Date.now(); await handler.bringToFront();
    await until(async () => await handler.getByTestId('feedback-item-' + created.id).count() === 1, 'handler polling reconnects and backfills existing feedback', 5000);
    metrics.reconnectMilliseconds = Date.now() - started;
    const result = await api(handler, '/api/feedback/notifications'); assert(result.body.notifications.some(n => n.feedbackId === created.id && !n.readAt));
    assert(!(await api(peer, '/api/feedback/notifications')).body.notifications.some(n => n.feedbackId === created.id));
    await markAllRead(handler); assert.equal((await api(handler, '/api/feedback/notifications')).body.unreadCount, 0);
  });
  await scenario('handler reply, request retest and employee confirmation complete the visible progress history', async () => {
    await open(handler, matched);
    await handler.getByLabel('处理回复', {exact: true}).fill('已按使用说明核对，请再次检查保存结果。');
    await handler.getByLabel(/^回复后状态/).selectOption('retest');
    let intercepted = false, saved, firstKey;
    await handler.route('**/api/feedback/' + matched.id, async route => {
      if (route.request().method() === 'PATCH' && !intercepted) {
        intercepted = true; firstKey = route.request().headers()['idempotency-key'];
        const response = await route.fetch(); assert.equal(response.status(), 200); saved = await response.json(); await route.abort('failed');
      } else await route.continue();
    });
    await handler.getByRole('button', {name: '发送回复', exact: true}).click();
    await until(async () => intercepted && saved && await handler.getByRole('button', {name: '发送回复', exact: true}).isEnabled(), 'lost reply response leaves retry available');
    await handler.getByRole('button', {name: '刷新反馈', exact: true}).click();
    await until(async () => await handler.getByTestId('feedback-current-status').innerText() === '待复测', 'fresh polling advances the visible version after the lost response');
    const retryRequest = handler.waitForRequest(r => r.url() === base + '/api/feedback/' + matched.id && r.method() === 'PATCH');
    const retryResponse = handler.waitForResponse(r => r.url() === base + '/api/feedback/' + matched.id && r.request().method() === 'PATCH');
    await handler.getByRole('button', {name: '发送回复', exact: true}).click();
    assert.equal((await retryRequest).headers()['idempotency-key'], firstKey); assert.equal((await retryResponse).status(), 200);
    await handler.unroute('**/api/feedback/' + matched.id);
    assert.equal(await db.collection('employee_feedback_replies').countDocuments({feedbackId: matched.id, kind: 'human'}), 1);
    await handler.getByText('已按使用说明核对，请再次检查保存结果。', {exact: true}).waitFor();
    await until(async () => (await api(worker, '/api/feedback/' + matched.id)).body.feedback.status === 'retest', 'employee sees retest state');
    await worker.reload(); await open(worker, matched);
    await worker.getByRole('button', {name: '复测通过，确认已解决', exact: true}).click();
    await until(async () => (await api(worker, '/api/feedback/' + matched.id)).body.feedback.status === 'resolved', 'employee confirms actual retest');
    const history = (await api(worker, '/api/feedback/' + matched.id)).body.replies;
    assert(history.some(reply => reply.kind === 'human')); assert(history.some(reply => reply.kind === 'status'));
    await worker.screenshot({path: path.join(evidence, 'employee-resolved.png'), fullPage: true});
    await handler.reload(); await open(handler, matched); await handler.screenshot({path: path.join(evidence, 'handler-history.png'), fullPage: true});
  });
  await scenario('revoking a handler grant removes already-open employee detail and attachment access', async () => {
    await handler.bringToFront(); await open(handler, unmatched);
    await db.collection('users').updateOne({_id: 'feedback-handler'}, {$set: {deny: ['feedback.handle']}, $inc: {permissionVersion: 1}});
    await until(async () => await handler.getByTestId('feedback-request-id').count() === 0, 'revoked handler detail is cleared after a fresh server response', 15000);
    // List and detail refresh independently; the detail's 404 can finish first.
    await until(async () => await handler.getByTestId('feedback-item-' + unmatched.id).count() === 0, 'revoked handler list entry is cleared after its fresh server response', 15000);
    assert.equal((await api(handler, '/api/feedback/notifications')).body.unreadCount, 0);
    assert([403, 404].includes((await handler.request.get('/api/feedback/' + matched.id + '/screenshot')).status()));
  });
  await scenario('employee feedback remains usable on a narrow screen and no browser runtime errors occur', async () => {
    await worker.setViewportSize({width: 390, height: 844}); await worker.reload(); await worker.getByRole('heading', {name: '问题反馈', exact: true}).waitFor();
    const dimensions = await worker.evaluate(() => ({width: document.documentElement.scrollWidth, viewport: innerWidth})); assert(dimensions.width <= dimensions.viewport, 'feedback page must not overflow the phone viewport');
    await worker.screenshot({path: path.join(evidence, 'employee-mobile.png'), fullPage: true}); assert.equal(pageErrors.length, 0, pageErrors.join('; '));
  });
  await scenario('switching account cookies in a second tab cannot submit an old employee draft or retain their detail', async () => {
    await worker.setViewportSize({width: 1440, height: 1000}); await worker.reload(); await open(worker, matched);
    await fill(worker, '旧员工尚未发送的草稿', '换账号时必须清除');
    const countBefore = await db.collection('employee_feedback').countDocuments();
    const switched = await worker.context().newPage(); switched.on('pageerror', error => pageErrors.push(error.message));
    try {
      await switched.goto('/feedback'); await switched.getByRole('button', {name: '退出登录', exact: true}).click();
      await switched.getByRole('button', {name: '登录', exact: true}).waitFor(); await login(switched, names.peer);
      currentPage = worker;
      const oldDraft = await worker.locator('.feedback-form-grid textarea').first().evaluateAll(elements => elements[0]?.value || '');
      if (oldDraft === '旧员工尚未发送的草稿') {
        metrics.crossTabGuardPath = 'old React form sends with changed cookie; server rejects 409';
        // Handle this concurrent wait immediately so locator failures still reach finally.
        const rejected = worker.waitForResponse(r => r.url() === base + '/api/feedback' && r.request().method() === 'POST').then(response => ({response}), error => ({error}));
        await worker.locator('.feedback-form-grid').evaluate(form => form.requestSubmit());
        const outcome = await rejected; if (outcome.error) throw outcome.error;
        assert.equal(outcome.response.status(), 409, 'old user ID cannot submit with the new account cookie');
      } else {
        // An immediate logout/identity refresh is also correct: confirm that the
        // old UI is gone, then exercise the guard through a real browser request.
        metrics.crossTabGuardPath = 'old UI cleared before submit; explicit browser fetch with old user ID rejects 409';
        assert.equal(oldDraft, ''); assert.equal(await worker.getByTestId('feedback-request-id').filter({hasText: matched.requestId}).count(), 0);
        const rejectedStatus = await worker.evaluate(async () => {
          const body = new FormData(); body.set('what', '旧员工尚未发送的草稿'); body.set('actual', '换账号时不得误发'); body.set('page', 'feedback');
          return (await fetch('/api/feedback', {method: 'POST', headers: {'X-Feedback-User-Id': 'feedback-worker', 'Idempotency-Key': crypto.randomUUID()}, body})).status;
        });
        assert.equal(rejectedStatus, 409, 'a real browser request cannot combine the old user ID with the new cookie');
      }
      await until(async () => {
        const draft = await worker.locator('.feedback-form-grid textarea').first().evaluateAll(elements => elements[0]?.value || '');
        return draft === '' && await worker.getByTestId('feedback-request-id').filter({hasText: matched.requestId}).count() === 0;
      }, 'account change clears the old employee draft and selected detail');
      assert.equal(await worker.getByTestId('feedback-item-' + matched.id).count(), 0);
      assert.equal(await db.collection('employee_feedback').countDocuments(), countBefore);
      assert.equal(pageErrors.length, 0, pageErrors.join('; '));
    } finally {await switched.close();}
  });
} catch (error) {
  if (currentPage) await currentPage.screenshot({path: path.join(evidence, 'failure.png'), fullPage: true}).catch(() => {});
  console.error(error.stack); process.exitCode = 1;
} finally {
  await browser?.close(); server.kill('SIGTERM');
  await new Promise(resolve => {if (server.exitCode !== null) resolve(); else {server.once('exit', resolve); setTimeout(() => {server.kill('SIGKILL'); resolve();}, 5000).unref();}});
  serverLog.end(); assert(/^taproom_feedback_ui_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); await client.close();
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify({database, chromium: browser?.version(), cases, metrics, browserErrors: pageErrors, cleanedUp: true, limitations: ['Chromium only; no physical phones or cross-device browser environment.', 'External corporate WeChat delivery is disabled; this suite verifies system notifications.']}, null, 2), {mode: 0o600});
  console.log(`Feedback browser scenarios: ${cases.filter(item => item.status === 'passed').length} passed, ${cases.filter(item => item.status === 'failed').length} failed. Evidence: ${evidence}. Random database dropped.`);
}
