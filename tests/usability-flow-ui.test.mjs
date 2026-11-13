// Original production UI and HTTP APIs; disposable data on the explicitly isolated replica set.
// This script never builds, loads .env files, connects to a business database or permits provider calls.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {access, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const uri = process.env.MONGODB_URI;
assert(uri, 'explicit isolated MONGODB_URI required');
const mongoUrl = new URL(uri);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(mongoUrl.hostname) && mongoUrl.port === '27068', 'only the dedicated loopback MongoDB port 27068 is allowed');
for (const name of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development', '.env.development.local']) {
  let exists = true;
  try {await access(path.join(root, name));} catch {exists = false;}
  assert(!exists, 'isolated UI tests must not load ' + name);
}
const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
if (process.env.EXPECTED_BUILD_ID) assert.equal(buildId, process.env.EXPECTED_BUILD_ID);
const evidence = path.resolve(process.env.USABILITY_FLOW_UI_EVIDENCE_DIR || path.join(root, '.runtime/usability-flow-ui'));
await mkdir(evidence, {recursive: true, mode: 0o700});
const database = 'taproom_usability_flow_ui_' + randomUUID().replaceAll('-', '');
const cases = [], errors = [], externalRequests = [], providerRequests = [], mutations = [], contexts = [], confirmations = [], screenshots = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const yesterday = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
const suffix = randomUUID().slice(0, 8);
const ownerCredentials = {username: 'flow_owner_' + suffix, password: randomUUID()};
const workerCredentials = {username: 'flow_worker_' + suffix, password: randomUUID()};
let client, db, browser, server, log, owner, ownerCookies, currentPage, base, orderId, initialKegs;

async function until(run, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {if (await run()) return;} catch (error) {last = error;}
    await sleep(60);
  }
  throw Error(label + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const start = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - start}); console.log('PASS usability production flow: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - start, error: error.message}); throw error;}
}
async function api(page, url, method = 'GET', body) {
  assert(url.startsWith('/api/'), 'only original local APIs are allowed');
  const response = await page.request.fetch(base + url, {method, headers: {Origin: base, ...(body === undefined ? {} : {'Content-Type': 'application/json', 'Idempotency-Key': randomUUID()})}, ...(body === undefined ? {} : {data: body})});
  return {status: response.status(), body: await response.json()};
}
async function command(page, type, payload) {
  const current = await api(page, '/api/store'); assert.equal(current.status, 200);
  const result = await api(page, '/api/store', 'POST', {type, payload, revision: current.body.revision});
  assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body;
}
async function newPage({cookies = ownerCookies, width = 390} = {}) {
  const context = await browser.newContext({baseURL: base, viewport: {width, height: 900}, timezoneId: 'Asia/Shanghai'});
  contexts.push(context); if (cookies) await context.addCookies(cookies);
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== base) {externalRequests.push(url.origin); return route.abort('blockedbyclient');}
    if (request.method() === 'POST' && ['/api/system-assistant', '/api/tap-control', '/api/catalog/search', '/api/catalog/research', '/api/posters/copy'].some(prefix => url.pathname === prefix || url.pathname.startsWith(prefix + '/'))) {providerRequests.push(url.pathname); return route.abort('blockedbyclient');}
    if (['POST', 'PATCH', 'DELETE'].includes(request.method())) {
      let type;
      try {type = request.postDataJSON()?.type || request.postDataJSON()?.action;} catch {}
      mutations.push({path: url.pathname, method: request.method(), type, context: contexts.indexOf(context)});
    }
    return route.continue();
  });
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message)); currentPage = page; return page;
}
async function inventory(page) {
  currentPage = page; await page.goto('/?view=stock');
  await page.getByRole('heading', {name: '实物库存', exact: true}).waitFor();
  await page.getByRole('textbox', {name: '搜索库存', exact: true}).waitFor();
}
async function receiveDialog(page) {
  await page.getByRole('button', {name: '酒桶入库', exact: true}).click();
  const dialog = page.getByRole('dialog'); await dialog.getByRole('heading', {name: '酒桶入库', exact: true}).waitFor();
  await dialog.getByRole('combobox', {name: '选择已有酒款', exact: true}).selectOption('fixed-normal');
  return dialog;
}
async function confirmAction(page, action, accept) {
  const confirmation = page.waitForEvent('dialog');
  const clicked = action();
  const dialog = await confirmation;
  assert.equal(dialog.type(), 'confirm'); confirmations.push({message: dialog.message(), accepted: accept});
  if (accept) await dialog.accept(); else await dialog.dismiss();
  await clicked;
}
function storeResponse(page, type) {
  return page.waitForResponse(response => new URL(response.url()).pathname === '/api/store' && response.request().method() === 'POST' && response.request().postDataJSON()?.type === type);
}
async function capture(page, name) {
  assert.equal((await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), buildId, 'screenshots must use the frozen production build');
  await page.evaluate(async () => {await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));});
  const geometry = await page.evaluate(() => ({viewport: innerWidth, document: document.documentElement.scrollWidth}));
  assert(geometry.document <= geometry.viewport, name + ' has horizontal overflow: ' + JSON.stringify(geometry));
  await page.screenshot({path: path.join(evidence, name), fullPage: true, animations: 'disabled'});
  screenshots.push({file: name, buildId, ...geometry});
}

try {
  client = await new MongoClient(uri).connect(); db = client.db(database);
  const {createIndexes} = await import('../scripts/mongo.mjs'); await createIndexes(db);
  const hello = await db.admin().command({hello: 1}); assert(hello.isWritablePrimary && hello.setName, 'isolated writable replica set required');
  const listener = createServer(); await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port; await new Promise(resolve => listener.close(resolve)); base = 'http://127.0.0.1:' + port;
  log = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root, env: {PATH: process.env.PATH || '', MONGODB_URI: uri, MONGODB_DB: database, NEXT_TELEMETRY_DISABLED: '1', APP_DEPLOYMENT_ENV: 'test', APP_SECURE_COOKIES: 'false', FEISHU_APPROVAL_ENABLED: 'false', FEEDBACK_WECOM_ENABLED: 'false', SYSTEM_ASSISTANT_ENABLED: 'false', TAP_CONTROL_TENCENT_ENABLED: 'false'}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let spawnError; server.on('error', error => {spawnError = error;}); server.stdout.pipe(log); server.stderr.pipe(log);
  await until(async () => {if (spawnError) throw spawnError; if (server.exitCode !== null) throw Error('owned production server exited'); return (await fetch(base + '/api/auth')).status === 200;}, 'isolated production server ready', 30000);
  browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH || process.env.CHROME_PATH ? {executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_PATH} : {})});
  owner = await newPage({cookies: null});
  const setup = await api(owner, '/api/auth', 'POST', {action: 'setup', ...ownerCredentials}); assert.equal(setup.status, 200, JSON.stringify(setup.body));
  ownerCookies = await owner.context().cookies();
  await db.collection('suppliers').insertOne({_id: 'synthetic-flow-supplier', name: '合成来源供应商', status: 'active', beerIds: ['fixed-normal'], version: 1, settlementTerms: 'monthly'});
  orderId = (await command(owner, 'purchaseCreate', {beerId: 'fixed-normal', supplierId: 'synthetic-flow-supplier', count: 3, liters: 20, logistics: 'transit', futures: false, purchasePrice: ''})).result.purchaseId;
  initialKegs = (await command(owner, 'receive', {beerId: 'fixed-normal', count: 2, liters: 20, expires: '2099-01-01', slot: 'A1'})).result.ids;

  await scenario('dirty independent-intake inputs survive cancelled order routing and cancelled dialog close', async () => {
    await inventory(owner); const dialog = await receiveDialog(owner);
    await dialog.getByLabel('批次（选填）', {exact: true}).fill('synthetic-preserved-batch');
    await dialog.getByLabel('进货价格（选填，元/桶）', {exact: true}).fill('88.80');
    await confirmAction(owner, () => dialog.getByRole('button', {name: '按此订单收货', exact: true}).click(), false);
    assert.equal(await dialog.getByLabel('批次（选填）', {exact: true}).inputValue(), 'synthetic-preserved-batch');
    assert.equal(await dialog.getByLabel('进货价格（选填，元/桶）', {exact: true}).inputValue(), '88.80');
    assert.notEqual(new URL(owner.url()).pathname, '/orders');
    await confirmAction(owner, () => owner.keyboard.press('Escape'), false);
    assert(await dialog.isVisible());
    assert.equal(await dialog.getByLabel('批次（选填）', {exact: true}).inputValue(), 'synthetic-preserved-batch');
    await capture(owner, '01-cancelled-source-and-close.png');
    await owner.setViewportSize({width: 1280, height: 1000}); await capture(owner, '01-intake-source-desktop-1280.png'); await owner.setViewportSize({width: 390, height: 900});
  });

  await scenario('accepting the order source opens that exact order in the original receipt form', async () => {
    await confirmAction(owner, () => owner.getByRole('dialog').getByRole('button', {name: '按此订单收货', exact: true}).click(), true);
    const receipt = owner.getByRole('form', {name: '采购实际收货', exact: true}); await receipt.waitFor();
    assert.equal(new URL(owner.url()).pathname, '/orders'); assert.match(await receipt.innerText(), new RegExp(orderId));
    assert.equal(await receipt.getByRole('spinbutton', {name: '本次实际到货桶数', exact: true}).inputValue(), '');
    assert.equal((await api(owner, '/api/store')).body.state.purchases.find(item => item.id === orderId).receiptIds.length, 0);
    await receipt.getByRole('button', {name: '取消收货', exact: true}).click(); await receipt.waitFor({state: 'hidden'});
  });

  await scenario('an outstanding order requires explicit independent intake and does not lose order progress', async () => {
    await inventory(owner); const dialog = await receiveDialog(owner);
    const before = (await api(owner, '/api/store')).body.state;
    const postedBefore = mutations.filter(item => item.type === 'receive').length;
    await dialog.getByRole('button', {name: '下一步：核对信息', exact: true}).click();
    await dialog.getByText('请选择已有订单办理收货，或明确确认本次独立入库。', {exact: true}).waitFor();
    assert.equal(mutations.filter(item => item.type === 'receive').length, postedBefore);
    assert.equal((await api(owner, '/api/store')).body.state.kegs.length, before.kegs.length);
    await dialog.getByRole('checkbox', {name: '本次独立入库，不抵扣已有订单（已核对来源）', exact: true}).check();
    await dialog.getByRole('button', {name: '下一步：核对信息', exact: true}).click();
    const received = storeResponse(owner, 'receive'), printed = storeResponse(owner, 'print');
    await dialog.getByRole('button', {name: '确认入库并准备标签', exact: true}).click();
    const response = await received; assert.equal(response.status(), 200, await response.text());
    assert.equal((await printed).status(), 200); await owner.getByRole('dialog').getByRole('heading', {name: '单桶标签', exact: true}).waitFor();
    const after = (await api(owner, '/api/store')).body.state;
    assert.equal(after.kegs.length, before.kegs.length + 1);
    assert.deepEqual(after.purchases.find(item => item.id === orderId).receiptIds, before.purchases.find(item => item.id === orderId).receiptIds);
    await owner.keyboard.press('Escape'); await owner.getByRole('dialog').waitFor({state: 'hidden'});
  });

  await scenario('closed-day employee preflight rejects without sending a receipt or entering unknown lock', async () => {
    const created = await api(owner, '/api/team', 'POST', {name: '合成无补录权限员工', ...workerCredentials, templateId: 'staff', allow: ['purchase.view', 'purchase.receive', 'inventory.receive', 'supplier.view'], deny: ['history.write']}); assert.equal(created.status, 200, JSON.stringify(created.body));
    await command(owner, 'close', {day: today});
    const worker = await newPage({cookies: null}); currentPage = worker;
    assert.equal((await api(worker, '/api/auth', 'POST', {action: 'login', ...workerCredentials})).status, 200);
    const newPassword = randomUUID();
    assert.equal((await api(worker, '/api/account', 'PATCH', {currentPassword: workerCredentials.password, newPassword})).status, 200);
    assert.equal((await api(worker, '/api/auth', 'POST', {action: 'login', username: workerCredentials.username, password: newPassword})).status, 200);
    const identity = (await api(worker, '/api/store')).body.me;
    assert(identity.permissions.includes('purchase.receive') && identity.permissions.includes('inventory.receive') && !identity.permissions.includes('history.write'));
    await worker.goto('/orders?receivePurchaseId=' + encodeURIComponent(orderId));
    const receipt = worker.getByRole('form', {name: '采购实际收货', exact: true}); await receipt.waitFor();
    await receipt.getByRole('spinbutton', {name: '本次实际到货桶数', exact: true}).fill('1');
    await receipt.getByRole('textbox', {name: '营业结束后的补录原因', exact: true}).fill('合成闭店权限核查');
    const before = (await api(owner, '/api/store')).body, posts = mutations.filter(item => item.type === 'purchaseReceive').length;
    await receipt.getByRole('button', {name: '确认收货 1 桶', exact: true}).click();
    await worker.getByText('未获此操作授权，本次尚未提交。', {exact: true}).first().waitFor();
    assert.equal(mutations.filter(item => item.type === 'purchaseReceive').length, posts, 'local rejection must not send a request');
    assert.equal(await receipt.getByRole('alert', {name: '采购收货结果未确认', exact: true}).count(), 0);
    assert.equal(await receipt.getByRole('button', {name: '重试本次相同收货操作', exact: true}).count(), 0);
    assert(await receipt.getByRole('spinbutton', {name: '本次实际到货桶数', exact: true}).isEnabled());
    await receipt.getByRole('spinbutton', {name: '本次实际到货桶数', exact: true}).fill('2');
    assert.deepEqual((await api(owner, '/api/store')).body, before, 'rejection must not change stock, orders, reports or revision');
    await capture(worker, '02-client-rejection-remains-editable.png');
    await worker.context().close(); currentPage = owner;
  });

  await scenario('yesterday-closed fixture defaults the new business day to a legal Shanghai date', async () => {
    const original = await db.collection('store_meta').findOne({_id: 'main'});
    // Explicit synthetic date fixture only; never apply it to a configured or business database.
    await db.collection('store_meta').updateOne({_id: 'main'}, {$set: {businessDay: yesterday, closedDays: [yesterday]}, $inc: {revision: 1}});
    try {
      await owner.goto('/?view=reports'); await owner.getByRole('heading', {name: '营业日报', exact: true}).waitFor();
      await owner.getByRole('button', {name: '开始新营业日', exact: true}).click();
      const dialog = owner.getByRole('dialog'), day = dialog.getByLabel('新营业日', {exact: true}); await day.waitFor();
      assert.equal(await day.inputValue(), today); assert.equal(await day.getAttribute('min'), today); assert.equal(await day.getAttribute('max'), today);
      assert(await dialog.getByRole('button', {name: '确认开始新营业日', exact: true}).isEnabled());
      await owner.keyboard.press('Escape'); await dialog.waitFor({state: 'hidden'});
    } finally {await db.collection('store_meta').updateOne({_id: 'main'}, {$set: {businessDay: original.businessDay, closedDays: original.closedDays}, $inc: {revision: 1}});}
  });

  await scenario('count success clears each location and confirmation, exposes differences and opens the exact keg', async () => {
    await owner.goto('/?view=count'); await owner.getByRole('heading', {name: '每周盘点', exact: true}).waitFor();
    const started = storeResponse(owner, 'countStart'); await owner.getByRole('button', {name: '开始本次盘点', exact: true}).click(); assert.equal((await started).status(), 200);
    const form = owner.locator('.count-observation-form'), code = form.getByRole('textbox', {name: '扫描或输入本桶桶号', exact: true}), location = form.getByRole('combobox', {name: '本桶实物所在位置', exact: true}); await form.waitFor();
    const before = (await api(owner, '/api/store')).body.state;
    await code.fill(initialKegs[0]); assert.equal(await location.inputValue(), '');
    assert(await form.getByRole('checkbox').isDisabled()); await location.selectOption('5'); await form.getByRole('checkbox').check();
    const scanned = storeResponse(owner, 'countScan'); await form.getByRole('button', {name: '记录本桶实物核对', exact: true}).click(); assert.equal((await scanned).status(), 200);
    await until(async () => await code.inputValue() === '' && await location.inputValue() === '' && !await form.getByRole('checkbox').isChecked(), 'successful count clears code, location and confirmation');
    const row = owner.locator('.count-review-row').filter({hasText: initialKegs[0]}); await row.waitFor();
    assert.match(await row.innerText(), /账面：冷库/); assert.match(await row.innerText(), /实见：5号酒头/); assert.match(await row.innerText(), /位置不符/);
    await row.getByRole('button').click(); const detail = owner.getByRole('dialog'); await detail.getByRole('heading', {name: '酒桶详情', exact: true}).waitFor(); assert.match(await detail.innerText(), new RegExp(initialKegs[0]));
    await owner.keyboard.press('Escape'); await detail.waitFor({state: 'hidden'});
    await code.fill(initialKegs[1]); assert.equal(await location.inputValue(), ''); assert(await form.getByRole('checkbox').isDisabled());
    await location.selectOption('cold'); await form.getByRole('checkbox').check(); const scannedAgain = storeResponse(owner, 'countScan'); await form.getByRole('button', {name: '记录本桶实物核对', exact: true}).click(); assert.equal((await scannedAgain).status(), 200);
    await until(async () => await code.inputValue() === '' && await location.inputValue() === '', 'the next keg also starts with no inherited location');
    await capture(owner, '03-count-difference-and-clean-next-entry.png');
    await owner.setViewportSize({width: 1280, height: 1000}); await capture(owner, '03-count-difference-desktop-1280.png'); await owner.setViewportSize({width: 390, height: 900});
    await owner.getByRole('button', {name: '完成盘点并核查差异', exact: true}).click(); const ended = storeResponse(owner, 'countEnd'); await owner.getByRole('button', {name: '确认结束并保存差异', exact: true}).click(); assert.equal((await ended).status(), 200);
    const history = owner.locator('.count-history').first(); await history.locator('summary').first().click(); await history.locator('.count-review-row').filter({hasText: initialKegs[0]}).waitFor();
    const after = (await api(owner, '/api/store')).body.state;
    assert.deepEqual(after.kegs, before.kegs); assert.deepEqual(after.sessions, before.sessions, 'counting does not adjust inventory or bindings');
  });

  await scenario('payment confirmation names its exact purchase line and keeps independent status dimensions', async () => {
    await owner.goto('/orders');
    const card = owner.getByRole('article', {name: '订购明细 ' + orderId, exact: true}); await card.waitFor();
    assert.match(await card.locator('.purchase-statuses').innerText(), /收货/);
    assert.match(await card.locator('.purchase-statuses').innerText(), /物流/);
    assert.match(await card.locator('.purchase-statuses').innerText(), /付款/);
    const before = (await api(owner, '/api/store')).body;
    await card.getByRole('button', {name: '查看详情', exact: true}).click();
    await card.getByRole('button', {name: '标记已付', exact: true}).click();
    const review = owner.getByRole('region', {name: '付款状态核对', exact: true}); await review.waitFor();
    assert.match(await review.innerText(), /正常人/); assert.match(await review.innerText(), /合成来源供应商/);
    assert.match(await review.innerText(), new RegExp(orderId)); assert.match(await review.innerText(), /只修改本条明细/);
    assert.match(await review.innerText(), /物流与收货进度不变/);
    await capture(owner, '04-line-payment-mobile-390.png');
    await owner.setViewportSize({width: 1280, height: 1000}); await capture(owner, '04-line-payment-desktop-1280.png');
    await review.getByRole('button', {name: '取消', exact: true}).click();
    assert.deepEqual((await api(owner, '/api/store')).body, before, 'opening and cancelling payment review must not change the order');
  });

  await scenario('worksheet separates its task heading and keeps a reachable mobile save action without auto-submitting', async () => {
    await owner.goto('/catalog'); await owner.getByRole('heading', {name: '酒款资料工作表', exact: true}).waitFor();
    await owner.getByRole('heading', {name: '收集与核对酒款资料', exact: true}).waitFor();
    const row = owner.locator('.catalog-table tbody tr').first(); await row.waitFor();
    await capture(owner, '05-worksheet-desktop-1280.png');
    const before = (await api(owner, '/api/store')).body;
    await row.getByRole('textbox').nth(1).fill('5.5');
    await owner.setViewportSize({width: 390, height: 900});
    const pending = owner.getByRole('region', {name: '待保存修改', exact: true}); await pending.waitFor();
    const save = pending.getByRole('button', {name: /^保存.+这一行$/}); assert(await save.isEnabled());
    const box = await save.boundingBox(); assert(box && box.height >= 44, 'mobile save action preserves the existing touch size');
    const edit=pending.getByRole('button',{name:'编辑酒款',exact:true}),launcher=owner.getByTestId('feedback-widget-trigger');
    await until(()=>edit.evaluate(element=>{
      const a=element.getBoundingClientRect(),trigger=document.querySelector('[data-testid="feedback-widget-trigger"]'),b=trigger?.getBoundingClientRect();
      return b&&!(a.x<b.right&&a.right>b.x&&a.y<b.bottom&&a.bottom>b.y)&&document.elementFromPoint(a.right-2,a.y+a.height/2)?.closest('button')===element;
    }),'mobile worksheet edit button is clear of the feedback launcher');
    const launcherBox=await launcher.boundingBox();assert(launcherBox&&launcherBox.x>=0&&launcherBox.y>=0&&launcherBox.x+launcherBox.width<=390&&launcherBox.y+launcherBox.height<=900,'feedback remains fully reachable');
    await capture(owner, '05-worksheet-mobile-save-390.png');
    const editBox=await edit.boundingBox();await edit.click({position:{x:editBox.width-2,y:editBox.height/2}});
    const editor=owner.getByRole('form',{name:'酒款录入设置',exact:true});await editor.waitFor();await editor.getByRole('button',{name:'收起酒款录入设置',exact:true}).click();await editor.waitFor({state:'hidden'});
    assert(await pending.isVisible(),'opening the cleared edit action preserves the pending draft');
    assert.deepEqual((await api(owner, '/api/store')).body, before, 'editing a local worksheet draft must not submit or change physical stock');
  });

  assert.equal((await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), buildId, 'production build stayed frozen');
  assert.deepEqual(errors, [], 'no browser runtime errors'); assert.deepEqual(externalRequests, [], 'no external browser requests'); assert.deepEqual(providerRequests, [], 'no provider endpoint calls');
} catch (error) {
  if (currentPage && !currentPage.isClosed()) try {await currentPage.screenshot({path: path.join(evidence, 'failure.png'), fullPage: true, animations: 'disabled'});} catch {}
  throw error;
} finally {
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify({buildId, database, cases, errors, externalRequests, providerRequests, mutations, confirmations, screenshots, scope: 'Frozen production build and original APIs with synthetic accounts; dedicated loopback replica set, no external services, no physical camera or business data.'}, null, 2) + '\n', {mode: 0o600});
  for (const context of contexts) await context.close().catch(() => {}); await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    server.kill('SIGTERM'); await until(() => server.exitCode !== null || server.signalCode !== null, 'owned server stopped', 10000).catch(async () => {server.kill('SIGKILL'); await until(() => server.exitCode !== null || server.signalCode !== null, 'owned server killed', 5000);});
  }
  log?.end(); assert(database.startsWith('taproom_usability_flow_ui_')); if (db) await db.dropDatabase(); await client?.close();
}
