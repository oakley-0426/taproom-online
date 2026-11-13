// Real Chromium against a production build and a disposable official MongoDB 8
// replica set. No environment file, real accounts or shop database is loaded.
// Build first, then run: node tests/feedback-widget-ui.test.mjs
// PLAYWRIGHT_MODULE/CHROMIUM_PATH/FEEDBACK_WIDGET_EVIDENCE_DIR are optional.
// Current-page PNG checks also require tesseract with the eng language installed.
import assert from 'node:assert/strict';
import {randomUUID, randomBytes, scryptSync, createHash} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';
import sharp from 'sharp';

const execFile = promisify(execFileCallback);
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const suffix = randomUUID().replaceAll('-', '');
const database = 'taproom_feedback_widget_ui_' + suffix;
const container = 'taproom-feedback-widget-' + suffix.slice(0, 12);
const evidence = path.resolve(process.env.FEEDBACK_WIDGET_EVIDENCE_DIR || path.join(root, 'outputs/feedback-widget-validation', suffix));
await mkdir(evidence, {recursive: true, mode: 0o700});
const parentCommit = (await execFile('git', ['rev-parse', 'HEAD'], {cwd: root})).stdout.trim();
const diff = (await execFile('git', ['diff', '--binary', 'HEAD'], {cwd: root, maxBuffer: 10 * 1024 * 1024})).stdout;
const sourcePaths = [...new Set(((await execFile('git', ['diff', '--name-only', 'HEAD'], {cwd: root})).stdout + (await execFile('git', ['ls-files', '--others', '--exclude-standard'], {cwd: root})).stdout).split('\n').filter(Boolean))];
const source = {parentCommit, localChanges: !!sourcePaths.length, buildId: (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), trackedDiffSha256: createHash('sha256').update(diff).digest('hex'), files: await Promise.all(sourcePaths.map(async relative => ({path: relative, sha256: createHash('sha256').update(await readFile(path.join(root, relative))).digest('hex')})))};
const password = randomUUID();
const usernames = {owner: 'widget_owner_' + suffix.slice(0, 8), worker: 'widget_employee_' + suffix.slice(0, 8), peer: 'widget_peer_' + suffix.slice(0, 8)};
const png = await sharp({create: {width: 48, height: 32, channels: 4, background: '#246b45'}}).png().toBuffer();
const cases = [], pageErrors = [], consoleMessages = [], screenshots = [], capturedPages = [], businessReferences = [], businessPosts = [], metrics = {};
const nativeDialogs = [];
const cleanup = {serverClosed: false, databaseDropped: false, mongoContainerRemoved: false};
let client, db, browser, server, serverLog, base, currentPage, owner, worker, peer, capturePage, containerCreated = false;
async function until(run, message, timeout = 15000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) {try {if (await run()) return;} catch (error) {last = error;} await new Promise(resolve => setTimeout(resolve, 100));}
  throw Error(message + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const started = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS feedback widget UI: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
}
async function newPage(viewport = {width: 1440, height: 1000}) {
  const context = await browser.newContext({baseURL: base, viewport});
  await context.addInitScript(() => {
    const probe = {created: [], revoked: [], displayMediaCalls: 0};
    window.__feedbackCaptureProbe = probe;
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {const url = create(blob); probe.created.push(url); return url;};
    URL.revokeObjectURL = url => {probe.revoked.push(url); return revoke(url);};
    if (navigator.mediaDevices?.getDisplayMedia) navigator.mediaDevices.getDisplayMedia = async () => {probe.displayMediaCalls++; throw Error('Screen-picker capture is outside this test contract');};
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => {if (message.type() === 'error' || message.type() === 'warning') consoleMessages.push({type: message.type(), text: message.text(), location: message.location()});});
  page.on('dialog', dialog => {nativeDialogs.push(dialog.message()); void dialog.dismiss();});
  page.on('request', request => {
    if (request.method() === 'POST' && /^\/api\/(store|suppliers|catalog)(\/|$)/.test(new URL(request.url()).pathname)) businessPosts.push({url: new URL(request.url()).pathname, at: Date.now()});
  });
  return page;
}
async function login(page, username) {
  currentPage = page; await page.goto('/');
  await page.getByLabel('账号', {exact: true}).fill(username); await page.getByLabel('密码', {exact: true}).fill(password);
  const pending = page.waitForResponse(response => response.url() === base + '/api/auth' && response.request().method() === 'POST').then(response => ({response}), error => ({error}));
  await page.getByRole('button', {name: '登录', exact: true}).click(); const result = await pending; if (result.error) throw result.error;
  assert.equal(result.response.status(), 200); await page.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
}
async function api(page, pathname, method = 'GET', body) {
  return page.evaluate(async ({pathname, method, body}) => {
    const response = await fetch(pathname, {method, headers: body === undefined ? {} : {'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID()}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    const text = await response.text(); let value; try {value = JSON.parse(text);} catch {value = text;} return {status: response.status, body: value};
  }, {pathname, method, body});
}
async function capture(page, filename, state) {
  await page.locator('.identity small').waitFor({state: 'attached'});
  await until(async () => await page.locator('input[type=password]').count() === 0, 'authenticated application view is ready before capture');
  assert.equal(await page.locator('input[type=password]').count(), 0, 'screenshots exclude login/password forms');
  const destination = path.join(evidence, filename);
  await page.screenshot({path: destination, fullPage: false, animations: 'disabled'});
  const dimensions = await sharp(destination).metadata();
  screenshots.push({file: filename, state, capturedAt: new Date().toISOString(), width: dimensions.width, height: dimensions.height, capture: 'complete browser viewport', page: new URL(page.url()).pathname, identity: await page.locator('.identity small').textContent()});
}
const trigger = page => page.getByTestId('feedback-widget-trigger');
const panel = page => page.getByRole('dialog', {name: '反馈问题', exact: true});
async function openWidget(page) {
  currentPage = page; await trigger(page).click(); await panel(page).waitFor(); assert.equal(await panel(page).count(), 1);
  return panel(page);
}
async function closeWidget(page) {
  await panel(page).getByRole('button', {name: '关闭反馈面板', exact: true}).click();
  await panel(page).waitFor({state: 'hidden'});
  await until(async () => await trigger(page).evaluate(element => element === document.activeElement), 'focus returns to the feedback trigger');
}
async function fillFeedback(page, what, actual, image = false) {
  const widget = panel(page);
  await widget.getByLabel('你刚才做了什么？', {exact: true}).fill(what);
  await widget.getByLabel('哪里不对？', {exact: true}).fill(actual);
  if (image) await widget.getByLabel(/^截图（可选）/).setInputFiles({name: 'fictional-widget-screenshot.png', mimeType: 'image/png', buffer: png});
}
async function submitFeedback(page) {
  const pending = page.waitForResponse(response => response.url() === base + '/api/feedback' && response.request().method() === 'POST').then(response => ({response}), error => ({error}));
  await panel(page).getByRole('button', {name: '提交反馈', exact: true}).click(); const result = await pending; if (result.error) throw result.error;
  assert.equal(result.response.status(), 200, await result.response.text()); return result.response.json();
}
async function cancelDraft(page) {
  await panel(page).getByRole('button', {name: '清空本次填写', exact: true}).click();
  assert(await panel(page).isVisible(), 'cancel clears the current draft and keeps the panel open');
  await until(async () => await panel(page).locator('textarea').evaluateAll(inputs => inputs.every(input => input.value === '')) && await panel(page).locator('input[type=file]').evaluate(input => input.files.length) === 0 && await panel(page).getByTestId('feedback-screenshot-preview').count() === 0, 'cancel finishes clearing description, screenshot and unsent reply');
}
async function businessSnapshot() {
  const names = ['store_meta', 'beers', 'kegs', 'tap_sessions', 'stocktakes', 'daily_reports', 'suppliers', 'catalog_research'];
  return Object.fromEntries(await Promise.all(names.map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}
function intersects(first, second) {
  return first && second && first.x < second.x + second.width && first.x + first.width > second.x && first.y < second.y + second.height && first.y + first.height > second.y;
}
async function assertLauncherLayout(page, businessDialog) {
  if (businessDialog) await businessDialog.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))));
  const entry = await trigger(page).boundingBox(); assert(entry);
  assert(entry.width >= 44 && entry.height >= 44, `feedback has a full touch target (${entry.width} × ${entry.height})`);
  const dot = await trigger(page).locator('.feedback-connection-dot').boundingBox(); assert(dot);
  assert(dot.x >= entry.x && dot.y >= entry.y && dot.x + dot.width <= entry.x + entry.width && dot.y + dot.height <= entry.y + entry.height, 'connection dot stays anchored within the feedback button');
  const descriptionId = await trigger(page).getAttribute('aria-describedby'); assert(descriptionId);
  const description = await page.locator(`[id="${descriptionId}"]`).textContent();
  assert.match(description, /反馈通知.*(?:已连接|连接暂停)/, 'connection state has an accessible text explanation');
  if (businessDialog) {
    const close = await businessDialog.getByRole('button', {name: '关闭', exact: true}).boundingBox(); assert(close);
    (metrics.launcherLayouts ||= []).push({viewport: page.viewportSize(), entry, close, gap: close.x - (entry.x + entry.width)});
    assert(close.width >= 44 && close.height >= 44, 'business close has a separate full touch target');
    assert(!intersects(entry, close), 'feedback and business close targets do not overlap');
    assert(close.x - (entry.x + entry.width) >= 8, 'feedback and business close have visible spacing');
    assert(Math.abs(close.y-entry.y)<=1,'feedback and business close float on the same line');
    assert.equal(await businessDialog.locator('[data-slot="dialog-floating-controls"]').evaluate(element=>element.getBoundingClientRect().height),0,'floating controls do not occupy a content row');
  }
}
async function feedbackCounts() {
  return {feedback: await db.collection('employee_feedback').countDocuments(), attachments: await db.collection('employee_feedback_attachments').countDocuments()};
}
async function businessReference(page, receive, filename) {
  const bytes = await page.screenshot({path: path.join(evidence, filename), fullPage: false, animations: 'disabled'});
  const box = await receive.boundingBox(); assert(box);
  businessReferences.push({file: filename, ...page.viewportSize(), sha256: createHash('sha256').update(bytes).digest('hex'), capture: 'native browser viewport before opening feedback; fictional unsaved business input'});
  return {bytes, filename, samples: [{x: Math.floor(box.x + 15), y: Math.floor(box.y + box.height * .75)}, {x: Math.floor(box.x + box.width * .75), y: Math.floor(box.y + box.height * .25)}]};
}
async function compareDialogBackground(actual, reference, metric) {
  const samples = [];
  for (const point of reference.samples) {
    const pixel = async bytes => [...await sharp(bytes).extract({left: point.x, top: point.y, width: 1, height: 1}).removeAlpha().raw().toBuffer()];
    const expected = await pixel(reference.bytes), captured = await pixel(actual);
    assert(expected.every(value => value > 220), 'the live reference sample is an unobstructed light dialog background');
    assert(expected.every((value, index) => Math.abs(value - captured[index]) < 30), 'local screenshot must preserve dialog background rather than introduce large opaque shadow rectangles');
    samples.push({...point, expected, captured});
  }
  metrics[metric] = {reference: reference.filename, samples};
}
async function exportPreview(page, image, filename, expectedMarker) {
  await until(async () => await image.evaluate(element => element.complete && element.naturalWidth > 0), 'screenshot preview decoded');
  const snapshot = await image.evaluate(async element => {
    const response = await fetch(element.src), blob = await response.blob();
    const data = await new Promise((resolve, reject) => {const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);});
    return {source: element.src, data};
  });
  const bytes = Buffer.from(snapshot.data.split(',')[1], 'base64'), filenamePath = path.join(evidence, filename);
  await writeFile(filenamePath, bytes, {mode: 0o600});
  const meta = await sharp(bytes).metadata(), stats = await sharp(bytes).stats(), viewport = page.viewportSize();
  assert.equal(meta.format, 'png'); assert.equal(meta.width, viewport.width); assert.equal(meta.height, viewport.height);
  assert(bytes.length > 10000 && stats.channels.some(channel => channel.stdev > 10), 'captured viewport contains actual varied page pixels');
  const text = (await execFile('tesseract', [filenamePath, 'stdout', '--psm', '11', '-l', 'eng'], {maxBuffer: 2 * 1024 * 1024})).stdout;
  const normalized = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  assert(normalized.includes(expectedMarker.replace(/[^A-Z0-9]/g, '')), 'actual image contains the expected visible page content; OCR: ' + text.slice(0, 1200));
  assert(!normalized.includes('FEEDBACKONLY9753'), 'feedback form and its contents must be excluded from the captured page');
  const item = {file: filename, width: meta.width, height: meta.height, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), expectedVisibleText: expectedMarker, businessMarkerRecognized: expectedMarker.startsWith('DEMO BATCH'), feedbackMarkerExcluded: true};
  capturedPages.push(item); return {...item, bytes, source: snapshot.source};
}
async function installCanvasBoundary(page, mode) {
  await page.evaluate(mode => {
    const original = HTMLCanvasElement.prototype.toBlob;
    window.__feedbackCanvasBoundary = {original, pending: [], mode};
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      original.call(this, blob => {
        if (mode === 'fail') callback(null);
        else window.__feedbackCanvasBoundary.pending.push(() => callback(blob));
      }, ...args);
    };
  }, mode);
}
async function releaseCanvasBoundary(page) {
  await page.evaluate(() => {
    const boundary = window.__feedbackCanvasBoundary; if (!boundary) return;
    HTMLCanvasElement.prototype.toBlob = boundary.original;
    for (const deliver of boundary.pending.splice(0)) deliver();
    delete window.__feedbackCanvasBoundary;
  });
}
const preview = page => panel(page).getByTestId('feedback-screenshot-preview').getByAltText('待提交截图预览', {exact: true});
async function captureCurrentPage(page) {
  await panel(page).getByTestId('feedback-capture-button').click();
  await preview(page).waitFor();
  await until(async () => await preview(page).evaluate(image => image.complete && image.naturalWidth > 0), 'current page screenshot is previewed');
}
async function canvasPending(page) {
  return page.evaluate(() => (window.__feedbackCanvasBoundary?.pending.length || 0) > 0);
}
async function imageUrlWasRevoked(page, url) {
  return page.evaluate(url => window.__feedbackCaptureProbe.revoked.includes(url), url);
}

try {
  await execFile('docker', ['run', '--detach', '--name', container, '--publish', '127.0.0.1::27017', '--label', 'taproom.task=feedback-widget-ui', 'mongo:8.0', 'mongod', '--replSet', 'widget-rs', '--bind_ip_all']); containerCreated = true;
  const address = (await execFile('docker', ['port', container, '27017/tcp'])).stdout.trim(); assert.match(address, /^127\.0\.0\.1:\d+$/);
  await until(async () => {try {await execFile('docker', ['exec', container, 'mongosh', '--quiet', '--eval', 'db.adminCommand({ping:1})']); return true;} catch {return false;}}, 'official Mongo ready', 30000);
  await execFile('docker', ['exec', container, 'mongosh', '--quiet', '--eval', 'rs.initiate({_id:"widget-rs",members:[{_id:0,host:"localhost:27017"}]})']);
  const uri = 'mongodb://' + address + '/?replicaSet=widget-rs&directConnection=true';
  client = await new MongoClient(uri, {serverSelectionTimeoutMS: 10000}).connect(); db = client.db(database);
  await until(async () => (await client.db('admin').command({hello: 1})).isWritablePrimary, 'replica set primary');
  const {createIndexes} = await import('../scripts/mongo.mjs'); await createIndexes(db);
  const listener = createServer(); await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port; await new Promise(resolve => listener.close(resolve)); base = 'http://127.0.0.1:' + port;
  serverLog = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root, env: {...process.env, MONGODB_URI: uri, MONGODB_DB: database, FEEDBACK_HANDLER_USER_IDS: 'admin', FEEDBACK_WECOM_ENABLED: 'false', NEXT_TELEMETRY_DISABLED: '1'}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
  await until(async () => {if (server.exitCode !== null) throw Error('Next exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'production server ready', 30000);
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
  owner = await newPage(); worker = await newPage(); peer = await newPage();
  await scenario('isolated fictional users sign in without automatically opening feedback', async () => {
    currentPage = owner; await owner.goto('/'); await owner.getByLabel('账号', {exact: true}).fill(usernames.owner); await owner.getByLabel('密码', {exact: true}).fill(password);
    await owner.getByRole('button', {name: '创建管理员并开始测试', exact: true}).click(); await owner.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
    await db.collection('users').updateOne({_id: 'admin'}, {$set: {displayName: '演示管理员（虚构）', allow: ['feedback.handle']}});
    for (const id of ['worker', 'peer']) {
      const salt = randomBytes(16).toString('hex');
      await db.collection('users').insertOne({_id: 'widget-' + id, username: usernames[id], displayName: id === 'worker' ? '演示员工（虚构）' : '演示同事（虚构）', role: 'staff', templateId: 'staff', allow: id === 'worker' ? ['inventory.receive', 'catalog.view', 'catalog.edit'] : [], deny: [], passwordHash: salt + ':' + scryptSync(password, salt, 64).toString('hex'), permissionVersion: 0, passwordVersion: 0, mustChangePassword: false});
    }
    for (const [index, beer] of (await db.collection('beers').find().toArray()).entries()) await db.collection('beers').updateOne({_id: beer._id}, {$set: {name: '演示' + (index + 1) + '号酒款', brewery: '虚构演示酒厂'}});
    await owner.reload(); await login(worker, usernames.worker); await login(peer, usernames.peer);
    for (const page of [owner, worker, peer]) {await trigger(page).waitFor(); assert.equal(await panel(page).count(), 0, 'feedback never opens just because the page loads');}
  });
  await scenario('desktop feedback stays collapsed on normal and standalone module pages', async () => {
    for (const route of ['/', '/catalog', '/posters', '/account', '/team']) {
      await owner.goto(route); await trigger(owner).waitFor(); assert.equal(await panel(owner).count(), 0, route + ' starts collapsed');
    }
    await owner.goto('/'); await owner.getByRole('heading', {name: '酒头一览', exact: true}).waitFor(); await trigger(owner).waitFor(); await capture(owner, '01-desktop-collapsed.png', '1440px desktop: default collapsed feedback entry on the real application');
    const widget = await trigger(owner).boundingBox(), receive = await owner.getByRole('button', {name: '酒桶入库', exact: true}).boundingBox();
    assert(widget.x >= 0 && widget.y >= 0 && widget.x + widget.width <= 1440 && widget.y + widget.height <= 1000); assert(!intersects(widget, receive), 'collapsed entry does not cover the receive action');
    await assertLauncherLayout(owner);
  });
  await scenario('zero unread hides the badge and larger real counts remain readable within the viewport', async () => {
    assert.equal(await trigger(owner).locator('.feedback-unread').count(), 0, 'zero unread has no numeric badge');
    await owner.bringToFront();
    const notifications = '**/api/feedback/notifications';
    const handler = async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch(), data = await response.json();
      return route.fulfill({response, json: {...data, notifications: [], unreadCount: 123456}});
    };
    await owner.route(notifications, handler);
    try {
      await owner.evaluate(() => window.dispatchEvent(new Event('taproom:feedback-refresh')));
      await until(async () => await trigger(owner).locator('.feedback-unread').count() === 1 && await trigger(owner).locator('.feedback-unread').textContent() === '123456', 'badge displays the exact unread count');
      await assertLauncherLayout(owner);
      const badge = await trigger(owner).locator('.feedback-unread').boundingBox(); assert(badge);
      assert(badge.x >= 0 && badge.x + badge.width <= owner.viewportSize().width, 'larger count stays within the viewport');
    } finally {
      await owner.unroute(notifications, handler);
      await owner.evaluate(() => window.dispatchEvent(new Event('taproom:feedback-refresh')));
    }
    await until(async () => await trigger(owner).locator('.feedback-unread').count() === 0, 'restored zero count removes the badge');
  });
  await scenario('repeat open/close, keyboard focus trap and Escape preserve the page and return focus', async () => {
    currentPage = worker;
    for (let count = 0; count < 3; count++) {await openWidget(worker); await closeWidget(worker);}
    for (let count = 0; count < 3; count++) {
      await openWidget(worker); await panel(worker).getByRole('button', {name: '关闭反馈面板', exact: true}).click();
      await trigger(worker).click(); await panel(worker).waitFor(); await worker.waitForTimeout(150);
      assert(await panel(worker).isVisible(), 'immediate reopen survives the previous delayed popstate'); await closeWidget(worker);
    }
    const widget = await openWidget(worker);
    for (let count = 0; count < 24; count++) {
      await worker.keyboard.press(count % 4 === 0 ? 'Shift+Tab' : 'Tab');
      assert(await widget.evaluate(element => element.contains(document.activeElement)), 'Tab focus must stay in the modal feedback panel');
    }
    await worker.keyboard.press('Escape'); await panel(worker).waitFor({state: 'hidden'});
    await until(async () => await trigger(worker).evaluate(element => element === document.activeElement), 'Escape returns focus to trigger');
    await worker.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
  });
  await scenario('ordinary close, outside click and browser Back retain feedback drafts; Forward never opens it automatically', async () => {
    await openWidget(worker); await fillFeedback(worker, '尚未提交的演示反馈', '关闭后需要继续填写', true);
    await closeWidget(worker); await openWidget(worker);
    assert.equal(await panel(worker).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '尚未提交的演示反馈');
    assert.equal(await panel(worker).locator('input[type=file]').evaluate(input => input.files.length), 1);
    await worker.mouse.click(10, 150); await panel(worker).waitFor({state: 'hidden'});
    await openWidget(worker); assert.equal(await panel(worker).getByLabel('哪里不对？', {exact: true}).inputValue(), '关闭后需要继续填写');
    await worker.goBack(); await panel(worker).waitFor({state: 'hidden'}); await worker.goForward(); assert.equal(await panel(worker).count(), 0, 'history Forward leaves the widget collapsed');
    const confirmations = nativeDialogs.length;
    await worker.getByRole('button', {name: '黑板', exact: true}).click(); await worker.getByRole('heading', {name: '四块黑板', exact: true}).waitFor();
    await openWidget(worker); assert.equal(await panel(worker).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '尚未提交的演示反馈');
    assert.equal(await panel(worker).getByLabel(/^问题发生页面/).inputValue(), 'taps', 'an existing draft retains its original issue page');
    await panel(worker).getByTestId('feedback-widget-page').filter({hasText: '黑板'}).waitFor();
    assert.equal(nativeDialogs.length, confirmations, 'SPA navigation preserves the feedback draft without discarding the main page');
    await cancelDraft(worker);
    assert.equal(await panel(worker).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '');
    assert.equal(await panel(worker).getByLabel('哪里不对？', {exact: true}).inputValue(), '');
    assert.equal(await panel(worker).locator('input[type=file]').evaluate(input => input.files.length), 0);
    await closeWidget(worker);
    await worker.getByRole('heading', {name: '四块黑板', exact: true}).waitFor(); assert.equal(await panel(worker).count(), 0);
    await openWidget(worker); assert.equal(await panel(worker).getByLabel(/^问题发生页面/).inputValue(), 'boards'); await closeWidget(worker);
    await worker.getByRole('button', {name: '酒头', exact: true}).click();
  });
  let supplierFeedback;
  await scenario('opening and cancelling feedback preserves a separate unsaved supplier form without business requests', async () => {
    await owner.goto('/?view=suppliers'); await owner.getByRole('button', {name: '新增供应商', exact: true}).click();
    await owner.getByLabel('供应商名称 *', {exact: true}).fill('未提交的虚构供应商'); await owner.getByLabel('联系人', {exact: true}).fill('虚构演示联系人');
    const before = await businessSnapshot(), posts = businessPosts.length, confirmations = nativeDialogs.length;
    await openWidget(owner); assert.equal(await panel(owner).getByLabel(/^问题发生页面/).inputValue(), 'suppliers');
    await fillFeedback(owner, '保存资料', '保存时版本冲突，先核对怎样处理'); supplierFeedback = (await submitFeedback(owner)).feedback;
    assert.equal(supplierFeedback.page, 'suppliers'); assert.equal(supplierFeedback.appVersion, appVersion);
    await closeWidget(owner);
    assert.equal(await owner.getByLabel('供应商名称 *', {exact: true}).inputValue(), '未提交的虚构供应商'); assert.equal(await owner.getByLabel('联系人', {exact: true}).inputValue(), '虚构演示联系人');
    await openWidget(owner); await fillFeedback(owner, '取消的反馈草稿', '这不是供应商表单'); await cancelDraft(owner); await closeWidget(owner);
    assert.equal(await owner.getByLabel('供应商名称 *', {exact: true}).inputValue(), '未提交的虚构供应商');
    assert.deepEqual(await businessSnapshot(), before); assert.equal(businessPosts.length, posts); assert.equal(nativeDialogs.length, confirmations, 'feedback opening/closing does not trigger the main unsaved-form navigation guard');
    await owner.getByLabel('供应商名称 *', {exact: true}).fill(''); await owner.getByLabel('联系人', {exact: true}).fill(''); await owner.locator('.supplier-form').getByRole('button', {name: '取消', exact: true}).click();
    await owner.goto('/');
  });
  let submitted;
  await scenario('nested feedback preserves the real receive dialog, accepts a screenshot and never submits inventory', async () => {
    currentPage = worker; await worker.bringToFront();
    await worker.getByRole('button', {name: '酒桶入库', exact: true}).click();
    const receive = worker.getByRole('dialog', {name: '酒桶入库', exact: true}); await receive.getByLabel('批次（选填）', {exact: true}).fill('只暂存的演示批次-不提交');
    await receive.evaluate(element => {element.scrollTop = 0;}); await assertLauncherLayout(worker, receive);
    await capture(worker, '14-desktop-business-feedback-controls.png', '1440px: feedback entry and independent business close target inside the receive dialog');
    const before = await businessSnapshot(), posts = businessPosts.length;
    const desktopNext = receive.getByRole('button', {name: '下一步：核对信息', exact: true}); await desktopNext.scrollIntoViewIfNeeded();
    await assertLauncherLayout(worker, receive);
    const desktopEntry = await trigger(worker).boundingBox(), desktopNextBox = await desktopNext.boundingBox();
    metrics.desktopReceiveTrigger = desktopEntry; metrics.desktopReceiveNext = desktopNextBox;
    assert(desktopEntry.x >= 0 && desktopEntry.y >= 0 && desktopEntry.x + desktopEntry.width <= 1440 && desktopEntry.y + desktopEntry.height <= 1000);
    assert(!intersects(desktopEntry, desktopNextBox), 'desktop nested trigger does not cover the original receive action');
    for (const method of ['close', 'Escape', 'Back']) {
      await openWidget(worker);
      if (method === 'close') await closeWidget(worker);
      else if (method === 'Escape') {await worker.keyboard.press('Escape'); await panel(worker).waitFor({state: 'hidden'});}
      else {await worker.goBack(); await panel(worker).waitFor({state: 'hidden'});}
      await receive.waitFor(); assert.equal(await receive.getByLabel('批次（选填）', {exact: true}).inputValue(), '只暂存的演示批次-不提交', method + ' preserves the original receive dialog and input');
    }
    await openWidget(worker); await fillFeedback(worker, '保存资料', '保存时网络超时，不确定是否成功', true);
    assert.equal(await panel(worker).getByLabel(/^问题发生页面/).inputValue(), 'taps');
    const oldNotifications = await api(owner, '/api/feedback/notifications');
    if (oldNotifications.body.notifications.length) assert.equal((await api(owner, '/api/feedback/notifications', 'PATCH', {ids: oldNotifications.body.notifications.map(item => item.id)})).status, 200);
    await owner.bringToFront(); metrics.notificationConditions = await owner.evaluate(() => ({documentHidden: document.hidden, online: navigator.onLine}));
    assert.equal(metrics.notificationConditions.documentHidden, false); assert.equal(metrics.notificationConditions.online, true);
    await until(async () => await trigger(owner).getAttribute('aria-label') === '反馈问题，0条未读', 'handler starts with no unread notifications');
    let intercepted = false, saved, firstKey, releaseResponse;
    const heldResponse = new Promise(resolve => {releaseResponse = resolve;});
    const loseResponse = async route => {
      if (route.request().method() === 'POST' && !intercepted) {
        intercepted = true; firstKey = route.request().headers()['idempotency-key'];
        const response = await route.fetch(); assert.equal(response.status(), 200); saved = await response.json();
        await heldResponse; await route.abort('failed');
      } else await route.continue();
    };
    await worker.route('**/api/feedback', loseResponse);
    try {
      await panel(worker).getByRole('button', {name: '提交反馈', exact: true}).click(); await until(async () => !!saved, 'server commits feedback before the response is lost');
      await closeWidget(worker); await owner.bringToFront();
      await until(async () => await trigger(owner).getAttribute('aria-label') === '反馈问题，1条未读', 'new floating entry displays the persisted notification', 5000);
      metrics.notificationMilliseconds = Date.now() - Date.parse(saved.feedback.createdAt); assert(metrics.notificationMilliseconds <= 5000);
      assert.equal(await panel(owner).count(), 0, 'a new floating notification never opens feedback automatically');
      await openWidget(worker); releaseResponse();
      await until(async () => await panel(worker).getByRole('button', {name: '提交反馈', exact: true}).isEnabled(), 'closed and reopened widget retains a retryable failed submission');
      assert.equal(await panel(worker).locator('input[type=file]').evaluate(input => input.files.length), 1, 'parking preserves the pending screenshot');
      const retriedRequest = worker.waitForRequest(request => request.url() === base + '/api/feedback' && request.method() === 'POST').then(request => ({request}), error => ({error}));
      submitted = (await submitFeedback(worker)).feedback;
      const retried = await retriedRequest; if (retried.error) throw retried.error;
      assert.equal(retried.request.headers()['idempotency-key'], firstKey); assert.equal(submitted.id, saved.feedback.id);
      assert.equal(await db.collection('employee_feedback').countDocuments({reporterId: 'widget-worker'}), 1);
      assert.equal(await db.collection('employee_feedback_attachments').countDocuments({_id: submitted.id}), 1);
      metrics.closeDuringSubmitRetriedSameKey = true;
    } finally {releaseResponse(); await worker.unroute('**/api/feedback', loseResponse);}
    assert.equal(submitted.page, 'taps'); assert.equal(submitted.appVersion, appVersion); assert.equal(submitted.hasScreenshot, true);
    await panel(worker).getByText(/自动建议（根据使用说明/).waitFor(); await panel(worker).locator('.feedback-source summary').click();
    await capture(worker, '02-desktop-open-with-business-dialog.png', '1440px desktop: saved feedback, automatic guidance and original receive dialog kept underneath');
    await closeWidget(worker); await receive.waitFor(); assert.equal(await receive.getByLabel('批次（选填）', {exact: true}).inputValue(), '只暂存的演示批次-不提交');
    assert.deepEqual(await businessSnapshot(), before); assert.equal(businessPosts.length, posts, 'feedback forms never submit the surrounding business form');
    await receive.getByRole('button', {name: '关闭', exact: true}).click(); await receive.waitFor({state: 'hidden'});
  });
  await scenario('persisted progress and unread notifications remain isolated and never automatically open the widget', async () => {
    const detail = await api(owner, '/api/feedback/' + submitted.id); assert.equal(detail.status, 200);
    assert.equal(await panel(owner).count(), 0);
    const changed = await api(owner, '/api/feedback/' + submitted.id, 'PATCH', {action: 'reply', text: '已核对演示记录，请按使用说明复测。', status: 'retest', version: detail.body.feedback.version}); assert.equal(changed.status, 200);
    assert.equal(await panel(worker).count(), 0, 'a new persisted notification cannot pop open the panel');
    await openWidget(worker); await panel(worker).getByTestId('feedback-item-' + submitted.id).click();
    await panel(worker).getByText('已核对演示记录，请按使用说明复测。', {exact: true}).waitFor();
    assert.equal(await panel(worker).getByTestId('feedback-current-status').innerText(), '待复测');
    await panel(worker).getByLabel('复测说明（可选）', {exact: true}).fill('取消的复测说明草稿'); await cancelDraft(worker);
    assert.equal(await panel(worker).getByTestId('feedback-current-status').innerText(), '待复测', 'cancelling unsent text preserves submitted progress');
    await panel(worker).getByLabel('复测说明（可选）', {exact: true}).fill('已按说明核对演示资料，使用正常。');
    const pending = worker.waitForResponse(response => response.url() === base + '/api/feedback/' + submitted.id && response.request().method() === 'PATCH').then(response => ({response}), error => ({error}));
    await panel(worker).getByRole('button', {name: '复测通过，确认已解决', exact: true}).click(); const result = await pending; if (result.error) throw result.error; assert.equal(result.response.status(), 200);
    await until(async () => await panel(worker).getByTestId('feedback-current-status').innerText() === '已解决', 'employee confirms resolved'); await closeWidget(worker);
    await openWidget(peer); assert.equal(await panel(peer).getByTestId('feedback-item-' + submitted.id).count(), 0); assert.equal(await panel(peer).getByTestId('feedback-item-' + supplierFeedback.id).count(), 0);
    const forbidden = await api(peer, '/api/feedback/' + submitted.id); assert([403, 404].includes(forbidden.status));
    assert([403, 404].includes((await peer.request.get('/api/feedback/' + submitted.id + '/screenshot')).status())); await closeWidget(peer);
  });
  await scenario('390px collapsed and open layouts keep key actions reachable without horizontal overflow', async () => {
    currentPage = worker; await worker.setViewportSize({width: 390, height: 844}); await worker.goto('/'); await trigger(worker).waitFor();
    await assertLauncherLayout(worker);
    assert.equal(await panel(worker).count(), 0); const entry = await trigger(worker).boundingBox(), receive = await worker.getByRole('button', {name: '酒桶入库', exact: true}).boundingBox();
    assert(entry.x >= 0 && entry.y >= 0 && entry.x + entry.width <= 390 && entry.y + entry.height <= 844); assert(!intersects(entry, receive), 'mobile collapsed trigger leaves receive action unobscured');
    await capture(worker, '03-mobile-collapsed.png', '390px mobile viewport: feedback stays collapsed without covering the receive action');
    const posts = businessPosts.length;
    await worker.getByRole('button', {name: '酒桶入库', exact: true}).click(); const receiveDialog = worker.getByRole('dialog', {name: '酒桶入库', exact: true});
    await assertLauncherLayout(worker, receiveDialog);
    await capture(worker, '15-mobile-business-feedback-controls.png', '390px: feedback entry, status and independent business close target inside the receive dialog');
    await receiveDialog.getByLabel('批次（选填）', {exact: true}).fill('窄屏暂存批次-不提交');
    const next = receiveDialog.getByRole('button', {name: '下一步：核对信息', exact: true}); await next.scrollIntoViewIfNeeded();
    await assertLauncherLayout(worker, receiveDialog);
    const nestedEntry = await trigger(worker).boundingBox(), nextBox = await next.boundingBox();
    metrics.mobileReceiveTrigger = nestedEntry; metrics.mobileReceiveNext = nextBox;
    assert(nestedEntry.x >= 0 && nestedEntry.y >= 0 && nestedEntry.x + nestedEntry.width <= 390 && nestedEntry.y + nestedEntry.height <= 844, 'nested mobile trigger remains in the viewport after dialog scroll');
    assert(!intersects(nestedEntry, nextBox), 'nested trigger does not overlap the original receive action');
    await openWidget(worker); const box = await panel(worker).boundingBox(); assert(box.x >= -1 && box.y >= -1 && box.x + box.width <= 391 && box.y + box.height <= 845);
    const dimensions = await worker.evaluate(() => ({width: document.documentElement.scrollWidth, viewport: innerWidth})); assert(dimensions.width <= dimensions.viewport);
    await capture(worker, '04-mobile-open.png', '390px mobile viewport: open feedback side panel with working close, cancel and submission controls');
    await fillFeedback(worker, '窄屏反馈草稿', '关闭后仍能继续编辑'); await worker.keyboard.press('Escape'); await panel(worker).waitFor({state: 'hidden'});
    await openWidget(worker); assert.equal(await panel(worker).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '窄屏反馈草稿');
    await cancelDraft(worker); await closeWidget(worker);
    await receiveDialog.waitFor(); assert.equal(await receiveDialog.getByLabel('批次（选填）', {exact: true}).inputValue(), '窄屏暂存批次-不提交'); assert.equal(businessPosts.length, posts);
    await receiveDialog.getByRole('button', {name: '关闭', exact: true}).click();
    assert.equal(pageErrors.length, 0, pageErrors.join('; '));
  });
  await scenario('standalone feedback captures its safety-labelled file input, excludes the local filename and preserves unsent descriptions', async () => {
    const page = await newPage(); await login(page, usernames.worker); await page.goto('/feedback');
    const form = page.getByRole('region', {name: '提交使用问题', exact: true});
    const before = await feedbackCounts(), businessBefore = await businessSnapshot();
    await form.getByLabel('你刚才做了什么？', {exact: true}).fill('CAPTURE FILE 2468');
    await form.getByLabel('哪里不对？', {exact: true}).fill('保留描述、选择的文件和真实失败提示');
    const file = form.locator('input[type=file]');
    assert.match(await file.evaluate(input => [...input.labels].map(label => label.textContent).join(' ')), /密码.*密钥/);
    await file.setInputFiles({name: 'synthetic-private-filename.png', mimeType: 'image/png', buffer: png});
    const selected = await file.inputValue(); assert(selected.endsWith('synthetic-private-filename.png'));
    const image = page.getByTestId('feedback-screenshot-preview').getByAltText('待提交截图预览', {exact: true});
    await image.waitFor(); const uploaded = await image.getAttribute('src');
    await form.getByTestId('feedback-capture-button').click();
    await until(async () => await form.getByTestId('feedback-capture-button').isEnabled() && await image.getAttribute('src') !== uploaded, 'standalone capture replaces the uploaded preview');
    assert.equal(await file.inputValue(), '', 'the completed preview replaces the pending upload through the original UI');
    const captured = await exportPreview(page, image, '16-standalone-feedback-capture.png', 'CAPTURE FILE 2468');
    const text = (await execFile('tesseract', [path.join(evidence, captured.file), 'stdout', '--psm', '11', '-l', 'eng'])).stdout;
    assert(!text.toLowerCase().replace(/\s/g, '').includes('synthetic-private-filename'), 'capture does not include the selected local filename');
    const original = await image.getAttribute('src');
    await installCanvasBoundary(page, 'fail');
    try {
      await form.getByTestId('feedback-capture-button').click();
      await page.getByRole('alert').filter({hasText: '截取未完成，已保留问题和原有截图'}).waitFor();
      assert.equal(await image.getAttribute('src'), original);
      assert.equal(await form.getByLabel('你刚才做了什么？', {exact: true}).inputValue(), 'CAPTURE FILE 2468');
      assert.equal(await form.getByLabel('哪里不对？', {exact: true}).inputValue(), '保留描述、选择的文件和真实失败提示');
    } finally {await releaseCanvasBoundary(page);}
    assert.deepEqual(await feedbackCounts(), before); assert.deepEqual(await businessSnapshot(), businessBefore);
    metrics.standaloneCapture = {fileControlSafetyLabel: true,localFilenameExcluded: true,descriptionPreserved: true,encodingFailurePreservesPreview: true};
    await page.context().close();
  });
  let desktopCapture;
  await scenario('desktop page capture previews actual business pixels, excludes feedback, supports remove and retake, then persists only on submit', async () => {
    capturePage = await newPage(); await login(capturePage, usernames.worker);
    await capturePage.getByRole('button', {name: '酒桶入库', exact: true}).click();
    // The underlying modal is intentionally aria-hidden while feedback owns the
    // focus scope; DOM-only scroll measurements must include that hidden role.
    const receive = capturePage.getByRole('dialog', {name: '酒桶入库', exact: true, includeHidden: true});
    await receive.getByLabel('批次（选填）', {exact: true}).fill('DEMO BATCH 2468');
    const reference = await businessReference(capturePage, receive, '12-desktop-business-reference.png');
    const before = await feedbackCounts(), posts = businessPosts.length;
    await openWidget(capturePage); await fillFeedback(capturePage, '填写了演示入库批次（FEEDBACK ONLY 9753）', '保存时网络超时，不确定是否成功');
    const businessScroll = await receive.evaluate(element => element.scrollTop);
    await captureCurrentPage(capturePage);
    assert.equal(await receive.evaluate(element => element.scrollTop), businessScroll, 'capturing does not move the real business dialog scroll position');
    const first = await exportPreview(capturePage, preview(capturePage), '06-page-capture-desktop.png', 'DEMO BATCH 2468');
    await compareDialogBackground(first.bytes, reference, 'desktopDialogBackgroundPreserved');
    assert.deepEqual(await feedbackCounts(), before, 'capture and preview do not write feedback or attachments');
    await panel(capturePage).getByTestId('feedback-screenshot-preview').evaluate(element => element.scrollIntoView({block: 'center', inline: 'nearest'}));
    await capture(capturePage, '05-desktop-capture-preview-ui.png', 'Actual current-page capture button and local preview, with the unsaved business dialog retained underneath');
    await panel(capturePage).getByTestId('feedback-screenshot-remove').click();
    await until(async () => await preview(capturePage).count() === 0, 'remove deletes the local pending screenshot');
    await until(async () => await imageUrlWasRevoked(capturePage, first.source), 'remove revokes the preview blob URL');
    await captureCurrentPage(capturePage); const replaced = await preview(capturePage).getAttribute('src');
    assert.equal(await panel(capturePage).getByTestId('feedback-capture-button').innerText(), '重新截取页面');
    await panel(capturePage).getByTestId('feedback-capture-button').click();
    await until(async () => await preview(capturePage).getAttribute('src') !== replaced, 'retake replaces the local image');
    await until(async () => await imageUrlWasRevoked(capturePage, replaced), 'retake revokes the superseded preview');
    assert.deepEqual(await feedbackCounts(), before, 'remove and retake still perform no database writes');
    desktopCapture = (await submitFeedback(capturePage)).feedback;
    assert.equal(desktopCapture.hasScreenshot, true); assert.deepEqual(await feedbackCounts(), {feedback: before.feedback + 1, attachments: before.attachments + 1});
    const response = await capturePage.request.get('/api/feedback/' + desktopCapture.id + '/screenshot'); assert.equal(response.status(), 200); assert.equal(response.headers()['content-type'], 'image/png');
    const bytes = await response.body(), meta = await sharp(bytes).metadata(), stored = await db.collection('employee_feedback_attachments').findOne({_id: desktopCapture.id});
    assert.equal(meta.width, 1440); assert.equal(meta.height, 1000); assert.equal(meta.exif, undefined); assert.equal(meta.xmp, undefined);
    assert.equal(stored.sha256, createHash('sha256').update(bytes).digest('hex')); assert.equal(stored.mimeType, 'image/png');
    await writeFile(path.join(evidence, '07-server-normalized-capture.png'), bytes, {mode: 0o600});
    metrics.domCaptureServerPersistence = {feedbackId: desktopCapture.id, requestId: desktopCapture.requestId, width: meta.width, height: meta.height, bytes: bytes.length, sha256: stored.sha256};
    assert([403, 404].includes((await peer.request.get('/api/feedback/' + desktopCapture.id + '/screenshot')).status()));
    await closeWidget(capturePage); await receive.waitFor(); assert.equal(await receive.getByLabel('批次（选填）', {exact: true}).inputValue(), 'DEMO BATCH 2468');
    assert.equal(businessPosts.length, posts); await receive.getByRole('button', {name: '关闭', exact: true}).click();
  });
  await scenario('a real canvas encoding failure preserves the question and original manual screenshot without database writes', async () => {
    const before = await feedbackCounts(); await openWidget(capturePage); await fillFeedback(capturePage, 'FEEDBACK ONLY 9753', '截图失败也保留原问题', true);
    await preview(capturePage).waitFor(); const original = await preview(capturePage).getAttribute('src');
    await installCanvasBoundary(capturePage, 'fail');
    try {
      await panel(capturePage).getByTestId('feedback-capture-button').click(); await panel(capturePage).getByRole('alert').filter({hasText: '截取未完成，已保留问题和原有截图'}).waitFor();
      assert.equal(await preview(capturePage).getAttribute('src'), original); assert.equal(await panel(capturePage).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), 'FEEDBACK ONLY 9753');
      assert.equal(await panel(capturePage).getByLabel('哪里不对？', {exact: true}).inputValue(), '截图失败也保留原问题'); assert.deepEqual(await feedbackCounts(), before);
    } finally {await releaseCanvasBoundary(capturePage);}
    await cancelDraft(capturePage); await until(async () => await imageUrlWasRevoked(capturePage, original), 'cancel revokes original manual preview'); await closeWidget(capturePage);
  });
  await scenario('a plainly labelled API key is masked while an adjacent non-sensitive fixture remains readable', async () => {
    const before = await feedbackCounts(); await openWidget(capturePage); await fillFeedback(capturePage, 'FEEDBACK ONLY 9753', '测试明确敏感字段的本地遮挡');
    await capturePage.evaluate(() => {
      const fixture = document.createElement('div'); fixture.id = 'capture-sensitive-fixture'; fixture.style.cssText = 'position:fixed;left:270px;top:230px;width:290px;padding:12px;background:white;color:black;z-index:5';
      for (const [text, value] of [['API key', 'DEMOSECRET8642'], ['Visible field', 'DEMO PUBLIC 2468']]) {
        const label = document.createElement('label'), input = document.createElement('input'); label.textContent = text; label.style.cssText = 'display:block;margin-bottom:12px'; input.value = value; input.style.cssText = 'display:block;width:260px;font-size:18px;color:black;background:white'; label.appendChild(input); fixture.appendChild(label);
      }
      document.body.appendChild(fixture);
    });
    try {
      assert.equal(await capturePage.locator('#capture-sensitive-fixture input').first().inputValue(), 'DEMOSECRET8642');
      await captureCurrentPage(capturePage); const image = await exportPreview(capturePage, preview(capturePage), '11-sensitive-field-capture.png', 'DEMO PUBLIC 2468');
      const text = (await execFile('tesseract', [path.join(evidence, image.file), 'stdout', '--psm', '11', '-l', 'eng'])).stdout.toUpperCase().replace(/[^A-Z0-9]/g, '');
      assert(!text.includes('DEMOSECRET8642'), 'the fake API key value is absent from actual rendered image pixels'); assert.deepEqual(await feedbackCounts(), before);
      metrics.explicitApiKeyLabelMasked = true;
    } finally {await capturePage.evaluate(() => document.getElementById('capture-sensitive-fixture')?.remove());}
    await cancelDraft(capturePage); await closeWidget(capturePage);
  });
  await scenario('external visible images and local redirects fail conservatively without capture-driven external requests', async () => {
    await openWidget(capturePage); await fillFeedback(capturePage, 'FEEDBACK ONLY 9753', '外部素材失败时保留原图', true); await preview(capturePage).waitFor();
    const original = await preview(capturePage).getAttribute('src'), before = await feedbackCounts(); let externalRequests = 0, redirectRequests = 0, redirectMode = false;
    const externalRequestEvents = [];
    const observeRequest = request => {if (new URL(request.url()).origin === 'https://capture-fixture.invalid') externalRequestEvents.push(request.url());};
    capturePage.on('request', observeRequest);
    const external = async route => {externalRequests++; await route.abort('blockedbyclient');};
    const local = async route => {
      if (redirectMode) {redirectRequests++; await route.fulfill({status: 302, headers: {Location: 'https://capture-fixture.invalid/redirect-target.png', 'Cache-Control': 'no-store'}, body: ''});}
      else await route.fulfill({status: 200, contentType: 'image/png', headers: {'Cache-Control': 'no-store'}, body: png});
    };
    await capturePage.route('https://capture-fixture.invalid/**', external); await capturePage.route('**/__feedback-capture-resource.png', local);
    try {
      // These DOM additions are adversarial test fixtures only. They are removed
      // before any deliverable UI screenshot, and all remote requests are blocked.
      await capturePage.evaluate(() => {
        const image = document.createElement('img'); image.id = 'capture-test-resource'; image.style.cssText = 'position:fixed;left:250px;top:300px;width:48px;height:32px'; image.src = 'https://capture-fixture.invalid/visible.png'; document.body.appendChild(image);
      });
      await until(async () => externalRequests === 1, 'original external fixture request is explicitly intercepted'); const baseline = externalRequests, eventBaseline = externalRequestEvents.length;
      assert.equal(eventBaseline, 1, 'the direct external fixture is observable as a browser request before capture');
      await panel(capturePage).getByTestId('feedback-capture-button').click(); await panel(capturePage).getByRole('alert').filter({hasText: '截取未完成，已保留问题和原有截图'}).waitFor();
      assert.equal(externalRequests, baseline, 'capture never requests the remote image'); assert.equal(await preview(capturePage).getAttribute('src'), original);
      assert.equal(externalRequestEvents.length, eventBaseline, 'capture adds no external browser request events');
      await capturePage.evaluate(() => {document.getElementById('capture-test-resource').remove(); const image = document.createElement('img'); image.id = 'capture-test-resource'; image.style.cssText = 'position:fixed;left:250px;top:300px;width:48px;height:32px'; image.src = '/__feedback-capture-resource.png'; document.body.appendChild(image);});
      await until(async () => await capturePage.locator('#capture-test-resource').evaluate(image => image.complete && image.naturalWidth > 0), 'same-origin fixture is initially loaded');
      redirectMode = true;
      await panel(capturePage).getByTestId('feedback-capture-button').click(); await until(async () => redirectRequests > 0, 'capture actually attempts the same-origin resource before rejecting its redirect'); await until(async () => await panel(capturePage).getByTestId('feedback-capture-button').isEnabled(), 'redirect failure is handled');
      await panel(capturePage).getByRole('alert').filter({hasText: '截取未完成，已保留问题和原有截图'}).waitFor();
      assert.equal(externalRequests, baseline, 'a same-origin 302 cannot be followed into an external host'); assert.equal(await preview(capturePage).getAttribute('src'), original);
      assert.equal(externalRequestEvents.length, eventBaseline, 'redirect:error prevents an external browser request, including redirected requests that do not reenter routing');
      assert.equal(await panel(capturePage).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), 'FEEDBACK ONLY 9753'); assert.deepEqual(await feedbackCounts(), before);
      metrics.captureExternalRequests = externalRequestEvents.length - eventBaseline; metrics.localRedirectBlocked = true;
    } finally {
      capturePage.off('request', observeRequest);
      await capturePage.evaluate(() => document.getElementById('capture-test-resource')?.remove()); await capturePage.unroute('https://capture-fixture.invalid/**', external); await capturePage.unroute('**/__feedback-capture-resource.png', local);
    }
    await cancelDraft(capturePage); await closeWidget(capturePage);
  });
  await scenario('closing or cancelling while a real image encoder is delayed cannot apply late capture results', async () => {
    const before = await feedbackCounts(); await openWidget(capturePage); await fillFeedback(capturePage, 'FEEDBACK ONLY 9753', '关闭或取消后不得回填旧截图', true);
    await preview(capturePage).waitFor(); const original = await preview(capturePage).getAttribute('src');
    await installCanvasBoundary(capturePage, 'hold');
    try {
      await panel(capturePage).getByTestId('feedback-capture-button').click(); await until(async () => await canvasPending(capturePage), 'real rendered canvas is waiting to encode');
      await closeWidget(capturePage); await openWidget(capturePage); await releaseCanvasBoundary(capturePage);
      await until(async () => await panel(capturePage).getByTestId('feedback-capture-button').isEnabled(), 'closed capture is cancelled');
      assert.equal(await preview(capturePage).getAttribute('src'), original, 'closing retains the previous image rather than applying the late replacement');
      assert.equal(await panel(capturePage).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), 'FEEDBACK ONLY 9753');
      await installCanvasBoundary(capturePage, 'hold'); await panel(capturePage).getByTestId('feedback-capture-button').click(); await until(async () => await canvasPending(capturePage), 'second real capture is waiting');
      await cancelDraft(capturePage); await releaseCanvasBoundary(capturePage);
      await until(async () => await panel(capturePage).getByTestId('feedback-capture-button').isEnabled(), 'cancelled capture settles');
      assert.equal(await preview(capturePage).count(), 0); assert.equal(await panel(capturePage).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '');
      assert(await imageUrlWasRevoked(capturePage, original)); assert.deepEqual(await feedbackCounts(), before);
      metrics.lateCaptureCloseAndCancelIsolated = true;
    } finally {await releaseCanvasBoundary(capturePage);}
    await closeWidget(capturePage);
  });
  await scenario('390px page capture contains the currently visible business input without feedback overlay pixels', async () => {
    await capturePage.setViewportSize({width: 390, height: 844}); await capturePage.goto('/'); await capturePage.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
    await capturePage.getByRole('button', {name: '酒桶入库', exact: true}).click(); const receive = capturePage.getByRole('dialog', {name: '酒桶入库', exact: true, includeHidden: true});
    await receive.getByLabel('批次（选填）', {exact: true}).fill('DEMO BATCH 1357'); await receive.getByLabel('批次（选填）', {exact: true}).scrollIntoViewIfNeeded();
    const reference = await businessReference(capturePage, receive, '13-mobile-business-reference.png');
    const before = await feedbackCounts(); await openWidget(capturePage); await fillFeedback(capturePage, '填写了演示入库批次（FEEDBACK ONLY 9753）', '仅截取当前可见业务页面，确认预览后再提交'); const businessScroll = await receive.evaluate(element => element.scrollTop); await captureCurrentPage(capturePage);
    assert.equal(await receive.evaluate(element => element.scrollTop), businessScroll);
    const image = await exportPreview(capturePage, preview(capturePage), '09-page-capture-mobile.png', 'DEMO BATCH 1357'); await compareDialogBackground(image.bytes, reference, 'mobileDialogBackgroundPreserved'); assert.deepEqual(await feedbackCounts(), before);
    await panel(capturePage).getByTestId('feedback-screenshot-preview').evaluate(element => element.scrollIntoView({block: 'center', inline: 'nearest'})); await capture(capturePage, '08-mobile-capture-preview-ui.png', '390px: current-page capture, local screenshot preview, remove and retake controls');
    await cancelDraft(capturePage); await closeWidget(capturePage); await receive.waitFor(); assert.equal(await receive.getByLabel('批次（选填）', {exact: true}).inputValue(), 'DEMO BATCH 1357');
    await receive.getByRole('button', {name: '关闭', exact: true}).click();
  });
  await scenario('a scrolled page capture matches the visible tap position without moving the live window', async () => {
    await capturePage.setViewportSize({width: 1440, height: 1000}); await capturePage.goto('/'); await capturePage.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
    await capturePage.evaluate(() => window.scrollTo(0, 600)); await until(async () => await capturePage.evaluate(() => window.scrollY > 0), 'main page has a nonzero scroll offset');
    const visible = await capturePage.locator('.tap-card').evaluateAll(cards => {
      const card = cards.find(element => {const box = element.getBoundingClientRect(); return box.top >= 80 && box.bottom <= innerHeight;});
      if (!card) return null;
      const box = card.getBoundingClientRect(); return {tap: card.querySelector('.tap-no').textContent.replace(/\D/g, ''), x: box.x, y: box.y, width: box.width, height: box.height, scrollY};
    });
    assert(visible && Number(visible.tap) > 1); const before = await feedbackCounts();
    await openWidget(capturePage); await fillFeedback(capturePage, 'FEEDBACK ONLY 9753', '确认截取的是当前滚动后的可见窗口'); const scrollBefore = await capturePage.evaluate(() => ({x: scrollX, y: scrollY}));
    await captureCurrentPage(capturePage); const image = await exportPreview(capturePage, preview(capturePage), '10-page-capture-scrolled.png', visible.tap);
    const tsv = (await execFile('tesseract', [path.join(evidence, image.file), 'stdout', '--psm', '11', '-l', 'eng', 'tsv'], {maxBuffer: 2 * 1024 * 1024})).stdout;
    const words = tsv.trim().split('\n').slice(1).map(line => {const fields = line.split('\t'); return {x: Number(fields[6]), y: Number(fields[7]), text: (fields[11] || '').replace(/[oO]/g, '0')};});
    assert(words.some(word => word.text === visible.tap && word.x >= visible.x && word.x <= visible.x + 100 && word.y >= visible.y && word.y <= visible.y + 80), 'the captured tap number is at its current viewport position, rather than the document top');
    assert.deepEqual(await capturePage.evaluate(() => ({x: scrollX, y: scrollY})), scrollBefore); assert.deepEqual(await feedbackCounts(), before);
    metrics.scrolledCapture = {...visible, image: image.file, windowPreserved: true, viewportPositionRecognized: true};
    await cancelDraft(capturePage); await closeWidget(capturePage); assert.deepEqual(await capturePage.evaluate(() => ({x: scrollX, y: scrollY})), scrollBefore);
  });
  await scenario('an account change revokes the old image preview and rejects a delayed real canvas result', async () => {
    await capturePage.setViewportSize({width: 1440, height: 1000}); await openWidget(capturePage); await fillFeedback(capturePage, 'FEEDBACK ONLY 9753', '账号切换不能带走旧截图', true);
    await preview(capturePage).waitFor(); const original = await preview(capturePage).getAttribute('src'), before = await feedbackCounts();
    await installCanvasBoundary(capturePage, 'hold'); const switched = await capturePage.context().newPage();
    try {
      await panel(capturePage).getByTestId('feedback-capture-button').click(); await until(async () => await canvasPending(capturePage), 'old-account capture is waiting');
      await switched.goto('/');
      const status = await switched.evaluate(async ({username, password}) => (await fetch('/api/auth', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'login', username, password})})).status, {username: usernames.peer, password}); assert.equal(status, 200);
      await capturePage.bringToFront(); await capturePage.evaluate(() => window.dispatchEvent(new Event('focus')));
      await until(async () => await capturePage.getByText('演示同事（虚构）', {exact: true}).count() === 1, 'new account is active');
      await releaseCanvasBoundary(capturePage); assert.equal(await panel(capturePage).count(), 0); await openWidget(capturePage);
      assert.equal(await preview(capturePage).count(), 0); assert.equal(await panel(capturePage).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), ''); assert(await imageUrlWasRevoked(capturePage, original));
      assert.deepEqual(await feedbackCounts(), before); assert.equal(await capturePage.evaluate(() => window.__feedbackCaptureProbe.displayMediaCalls), 0);
      metrics.lateCaptureAccountIsolation = true; await closeWidget(capturePage);
    } finally {await releaseCanvasBoundary(capturePage); await switched.close();}
  });
  await scenario('reopening after a handler grant is revoked never exposes cached employee content while fresh reads are delayed', async () => {
    currentPage = owner; await owner.goto('/'); await owner.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
    await openWidget(owner); await panel(owner).getByTestId('feedback-item-' + submitted.id).click();
    await panel(owner).getByTestId('feedback-request-id').filter({hasText: submitted.requestId}).waitFor();
    await fillFeedback(owner, '管理员本人尚未提交的演示草稿', '撤销处理权限后仍保留本人未发内容', true); await closeWidget(owner);
    await db.collection('users').updateOne({_id: 'admin'}, {$set: {deny: ['feedback.handle']}, $inc: {permissionVersion: 1}});
    let releaseReads;
    const heldReads = new Promise(resolve => {releaseReads = resolve;});
    const delayed = async route => {if (route.request().method() === 'GET') await heldReads; await route.continue().catch(() => {});};
    await owner.route('**/api/feedback**', delayed);
    try {
      await openWidget(owner);
      assert.equal(await panel(owner).getByTestId('feedback-item-' + submitted.id).count(), 0, 'no stale employee list item is painted before reauthorization');
      assert.equal(await panel(owner).getByTestId('feedback-request-id').count(), 0, 'no stale detail is painted while new reads are held');
      assert.equal(await panel(owner).getByText('已核对演示记录，请按使用说明复测。', {exact: true}).count(), 0);
      assert.equal(await panel(owner).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '管理员本人尚未提交的演示草稿');
      assert.equal(await panel(owner).locator('input[type=file]').evaluate(input => input.files.length), 1);
      releaseReads(); await owner.unroute('**/api/feedback**', delayed);
      await until(async () => {const result = await api(owner, '/api/feedback'); return result.status === 200 && !result.body.feedbacks.some(item => item.id === submitted.id);}, 'fresh response filters the revoked handler scope');
      assert.equal((await api(owner, '/api/feedback/' + submitted.id)).status, 404);
      assert.equal(await panel(owner).getByTestId('feedback-item-' + submitted.id).count(), 0);
      assert.equal(await panel(owner).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), '管理员本人尚未提交的演示草稿', 'draft ownership is independent of server-side handler caches');
      metrics.closedReopenReauthorizationWithHeldReads = true;
      await cancelDraft(owner); await closeWidget(owner);
    } finally {releaseReads(); await owner.unroute('**/api/feedback**', delayed);}
  });
  await scenario('a cookie account switch clears the previous user widget draft and selected history', async () => {
    await worker.setViewportSize({width: 1440, height: 1000}); await openWidget(worker);
    await panel(worker).getByTestId('feedback-item-' + submitted.id).click(); await fillFeedback(worker, '旧账号专属未发草稿', '换账号后不能保留'); await closeWidget(worker);
    const switched = await worker.context().newPage();
    try {
      await switched.goto('/');
      const status = await switched.evaluate(async ({username, password}) => (await fetch('/api/auth', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'login', username, password})})).status, {username: usernames.peer, password});
      assert.equal(status, 200); await worker.bringToFront(); await worker.evaluate(() => window.dispatchEvent(new Event('focus')));
      await until(async () => await worker.getByText('演示同事（虚构）', {exact: true}).count() === 1, 'the original page observes the changed account');
      assert.equal(await panel(worker).count(), 0, 'changing identity leaves feedback collapsed'); await openWidget(worker);
      assert.equal(await panel(worker).getByLabel('你刚才做了什么？', {exact: true}).inputValue(), ''); assert.equal(await panel(worker).getByLabel('哪里不对？', {exact: true}).inputValue(), '');
      assert.equal(await panel(worker).getByTestId('feedback-item-' + submitted.id).count(), 0); assert.equal(await panel(worker).getByTestId('feedback-request-id').count(), 0);
      await closeWidget(worker); assert.equal(pageErrors.length, 0, pageErrors.join('; '));
    } finally {await switched.close();}
  });
} catch (error) {
  if (currentPage) await writeFile(path.join(evidence, 'failure-dom.json'), JSON.stringify(await currentPage.evaluate(() => {
    const attributes = element => ({tag: element.tagName, id: element.id, className: element.className, attributes: Object.fromEntries([...element.attributes].filter(attribute => /^(aria-|data-aria|data-feedback|data-state|hidden|inert)/.test(attribute.name)).map(attribute => [attribute.name, attribute.value]))});
    return [...document.querySelectorAll('[data-feedback-widget="panel"] textarea')].map(textarea => {
      const ancestors = []; for (let element = textarea; element; element = element.parentElement) ancestors.push(attributes(element));
      return {outerHTML: textarea.outerHTML, labelHTML: [...textarea.labels].map(label => label.outerHTML), ancestors};
    });
  }), null, 2), {mode: 0o600}).catch(() => {});
  if (currentPage) await currentPage.screenshot({path: path.join(evidence, 'failure.png'), fullPage: true}).catch(() => {});
  console.error(error.stack); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server) {
    server.kill('SIGTERM');
    await new Promise(resolve => {if (server.exitCode !== null) resolve(); else {server.once('exit', resolve); setTimeout(() => {server.kill('SIGKILL'); resolve();}, 5000).unref();}});
    cleanup.serverClosed = true;
  }
  serverLog?.end();
  if (db) {assert(/^taproom_feedback_widget_ui_[a-f0-9]{32}$/.test(database)); cleanup.databaseDropped = await db.dropDatabase();}
  await client?.close();
  if (containerCreated) {await execFile('docker', ['rm', '--force', '--volumes', container]); cleanup.mongoContainerRemoved = true;}
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify({source, database, chromium: browser?.version(), cases, metrics, screenshots, capturedPages, businessReferences, businessPosts, nativeDialogs, browserErrors: pageErrors, consoleMessages, cleanup, limitations: ['Chromium only; no physical mobile device or operating-system background notifications.', 'Every account and inventory record is fictional; no real shop data or configuration is loaded.']}, null, 2), {mode: 0o600});
  await writeFile(path.join(evidence, 'capture-manifest.json'), JSON.stringify({source, screenshots, capturedPages, businessReferences, fictionalAccountsAndData: true, imageEdits: false, browserErrors: pageErrors, cleanup}, null, 2), {mode: 0o600});
  console.log(`Feedback widget browser scenarios: ${cases.filter(item => item.status === 'passed').length} passed, ${cases.filter(item => item.status === 'failed').length} failed. Evidence: ${evidence}. Cleanup: ${JSON.stringify(cleanup)}`);
}
