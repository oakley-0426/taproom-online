// Production Next routes, Chromium and disposable replica-set transactions.
// The provider output is an explicit synthetic upstream fixture. This suite is
// business/UI regression evidence, never real provider, search or ASR acceptance.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {startSyntheticSystemModelHarness, syntheticToolResponse} from './v07-experience-ui.test.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const execFile = promisify(execFileCallback), require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const uri = process.env.MONGODB_URI;
assert(uri && new URL(uri).hostname === '127.0.0.1', 'explicit loopback synthetic MongoDB required');
const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
assert(process.env.EXPECTED_BUILD_ID, 'frozen production build ID required');
assert.equal(buildId, process.env.EXPECTED_BUILD_ID);
const outputRoot = path.join(root, 'outputs/voice-business');
const evidence = path.resolve(process.env.VOICE_BUSINESS_UI_EVIDENCE_DIR || path.join(outputRoot, 'browser-' + Date.now()));
const releaseEvidenceRoot=path.join(root,'outputs/v098-qa');
assert(evidence.startsWith(outputRoot+path.sep)||['voice','final-voice'].some(name=>evidence===path.join(releaseEvidenceRoot,name)),'evidence must stay in ignored voice-business outputs or the explicit v098 voice QA directory');
await mkdir(evidence, {recursive: true, mode: 0o700});
const sourceCommit = (await execFile('git', ['rev-parse', 'HEAD'], {cwd: root})).stdout.trim();
const sourceState = (await execFile('git', ['status', '--porcelain'], {cwd: root})).stdout.trim() ? 'dirty' : 'clean';
const testSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
const database = 'taproom_voice_business_ui_' + randomUUID().replaceAll('-', '');
const client = await new MongoClient(uri).connect(), db = client.db(database);
const {createIndexes} = await import('../scripts/mongo.mjs');
await createIndexes(db);
const hello = await db.admin().command({hello: 1});
assert(hello.isWritablePrimary && hello.setName, 'actual writable Mongo replica set required');
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
assert.notEqual(port, 3113, 'do not use the operating service port');
const base = 'http://127.0.0.1:' + port;
const harness = await startSyntheticSystemModelHarness({evidenceDirectory: path.join(evidence, 'model-harness')});
const log = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
const server = spawn(process.execPath, ['--import', harness.preloadPath, 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  env: {PATH: process.env.PATH || '', MONGODB_URI: uri, MONGODB_DB: database, NEXT_TELEMETRY_DISABLED: '1', APP_DEPLOYMENT_ENV: 'test', V084_DEVELOPMENT_SERVICE_MODE:'synthetic', V084_DEVELOPMENT_BUILD_ID:buildId, FEEDBACK_WECOM_ENABLED: 'false', FEISHU_APPROVAL_ENABLED:'false', ...harness.environment, SYSTEM_ASSISTANT_ENABLED: 'true', SYSTEM_ASSISTANT_MODEL_SOURCE: 'research', TENCENT_TOKENHUB_API_KEY: 'synthetic-no-network-marker', TENCENT_RESEARCH_MODEL: 'deepseek/deepseek-v4-flash-vision-exp'},
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(log); server.stderr.pipe(log);
await writeFile(path.join(evidence,'runtime.json'),JSON.stringify({syntheticOnly:true,database,port,serverPid:server.pid,sourceCommit,buildId},null,2)+'\n',{mode:0o600});
const cases = [], businessGroups = [], screenshots = [], browserErrors = [], externalRequests = [], contexts = [], pages = new Map();
const businessCollections = ['store_meta', 'beers', 'purchases', 'kegs', 'tap_sessions', 'keg_events', 'idempotency_requests'];
const statusNames = {ready: '未开桶', active: '上枪中', partial: '余酒待用', hold: '异常待处理', empty: '已售罄'};
const ownerIdentity = {username: 'voice_business_owner_' + randomUUID().slice(0, 8), password: randomUUID()};
const future = '2099-01-01';
const fixtures = {}, orders = {};
let browser, owner, tapObserver, stockObserver, procurementObserver, ownerCookies, currentPage, runtimeIdentity, cleanedUp = false;
const input = page => page.locator('#assistant-demand');
const submit = page => page.getByRole('button', {name: '核对并预览', exact: true});
const confirm = page => page.getByRole('button', {name: /^确认执行(?:全部\s*\d+\s*项)?$/});
const resultRegion = page => page.getByRole('region', {name: '本次操作结果', exact: true});
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function until(run, label, milliseconds = 20000) {
  const deadline = Date.now() + milliseconds; let last;
  while (Date.now() < deadline) {try {if (await run()) return;} catch (error) {last = error;} await delay(50);}
  throw Error(label + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const started = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS voice business UI: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
}
async function snapshot() {
  return Object.fromEntries(await Promise.all(businessCollections.map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function writeBusinessSnapshots(number, before, after) {
  const filename = 'group-' + String(number).padStart(2, '0') + '-business-documents.json';
  await writeFile(path.join(evidence, filename), JSON.stringify({syntheticDataOnly: true, before, after}, null, 2) + '\n', {mode: 0o600});
  return filename;
}
async function api(page, pathname, method = 'GET', body) {
  return page.evaluate(async ({pathname, method, body}) => {
    const key = crypto.randomUUID(), headers = {'Content-Type': 'application/json', 'Idempotency-Key': key};
    if (pathname === '/api/system-assistant' && method !== 'GET') {
      const account = await (await fetch('/api/account')).json();
      headers['X-System-Assistant-User-Id'] = account.user.id; headers['X-System-Assistant-Request-Id'] = key;
    }
    const response = await fetch(pathname, {method, headers, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    return {status: response.status, body: await response.json()};
  }, {pathname, method, body});
}
async function command(type, payload) {
  const state = await api(owner, '/api/store'); assert.equal(state.status, 200);
  const response = await api(owner, '/api/store', 'POST', {type, payload, revision: state.body.revision});
  assert.equal(response.status, 200, JSON.stringify(response.body)); return response.body;
}
async function newPage({cookies = ownerCookies, width = 1440} = {}) {
  const context = await browser.newContext({baseURL: base, viewport: {width, height: width === 390 ? 844 : 1000}});
  contexts.push(context); if (cookies) await context.addCookies(cookies);
  const state = {requests: [], dropNextExecute: false, lastCommitted: null};
  await context.route('**/*', async route => {
    const request = route.request(), url = request.url();
    if (/^https?:/.test(url) && !url.startsWith(base + '/')) {externalRequests.push(new URL(url).origin); return route.abort('blockedbyclient');}
    if (new URL(url).pathname !== '/api/system-assistant' || request.method() !== 'POST') return route.continue();
    const body = request.postDataJSON(); state.requests.push(body);
    if (body.mode === 'execute' && state.dropNextExecute) {
      state.dropNextExecute = false;
      const response = await route.fetch(); state.lastCommitted = {status: response.status(), body: await response.json()};
      return route.abort('failed');
    }
    return route.continue();
  });
  const page = await context.newPage(); pages.set(page, state); page.setDefaultTimeout(20000);
  page.on('pageerror', error => browserErrors.push(error.message)); page.on('dialog', dialog => dialog.accept());
  currentPage = page; return page;
}
function model(operations) {
  harness.setResponder(() => ({status: 200, body: syntheticToolResponse('plan_operations', {operations})}));
}
function responseFor(page, mode) {
  const pending=page.waitForResponse(response => new URL(response.url()).pathname === '/api/system-assistant' && response.request().method() === 'POST' && response.request().postDataJSON().mode === mode);
  void pending.catch(()=>{});return pending;
}
async function recognize(page, text, operations, {fresh = true} = {}) {
  currentPage = page; if (fresh) {await page.goto('/tap-control'); await input(page).waitFor();}
  model(operations); await input(page).fill(text);
  const pending = responseFor(page, 'recognize'); await submit(page).click();
  const response = await pending, body = await response.json();
  assert.equal(response.status(), 200, JSON.stringify(body)); return body;
}
async function assertProposal(page, body, operations, before) {
  assert(body.proposal, JSON.stringify(body));
  const proposal = body.proposal;
  assert.equal(proposal.command.type, 'assistantBatch'); assert(Array.isArray(proposal.actions));
  assert.equal(proposal.actions.length, operations.length);
  assert.deepEqual(proposal.actions.map(action => action.tool), operations.map(operation => operation.action));
  assert.deepEqual(proposal.actions.map(action => action.index), operations.map((_, index) => index + 1));
  for (const action of proposal.actions) {assert(action.id && action.summary && action.impact.length);}
  await page.getByRole('heading', {name: '核对本次操作', exact: true}).waitFor();
  if (operations.length > 1) assert.equal((await confirm(page).innerText()).replace(/\s+/g, ' ').trim(), '确认执行全部 ' + operations.length + ' 项');
  const text = await page.locator('.tc-proposal').innerText();
  for (const action of proposal.actions) assert(text.includes(action.summary), 'each proposed operation is visible before execution');
  assert.deepEqual(await snapshot(), before, 'recognition and preview never write business data');
  return proposal;
}
async function physicalChecks(page, proposal) {
  const checks = proposal.confirmations || [];
  if (!checks.length) {assert.equal(await confirm(page).isDisabled(), false); return;}
  assert(await confirm(page).isDisabled(), 'physical checks are initially mandatory');
  for (let index = 0; index < checks.length; index++) {
    const check = checks[index], action = proposal.actions.find(item => item.id === check.actionId); assert(action);
    assert.equal(await page.getByLabel(new RegExp('^第 ' + action.index + ' 项现场酒桶编号')).count(),0,'the signed keg needs no duplicate typing');
    const connected = page.getByLabel('第 ' + action.index + ' 项：已核对酒桶与酒头，完成实际接桶及必要的管路处理', {exact: true});
    await connected.check();
    if (index < checks.length - 1) assert(await confirm(page).isDisabled(), 'every operation requires its own physical check');
  }
  assert.equal(await confirm(page).isDisabled(), false);
}
async function execute(page, {double = false} = {}) {
  const pending = responseFor(page, 'execute');
  if (double) await confirm(page).evaluate(button => {button.click(); button.click();}); else await confirm(page).click();
  const response = await pending, body = await response.json();
  assert.equal(response.status(), 200, JSON.stringify(body)); assert(Array.isArray(body.result.actions));
  await resultRegion(page).waitFor();
  for (const action of body.result.actions) assert((await resultRegion(page).innerText()).includes(action.message || action.summary));
  return body;
}
async function synchronizeObservers(revision) {
  for (const page of [tapObserver, stockObserver, procurementObserver]) {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await until(async () => (await page.locator('.main-foot').innerText()).includes('版本 ' + revision), 'existing business page refreshes to the committed revision');
  }
}
async function assertBusinessPages(after, revision) {
  await synchronizeObservers(revision);
  async function assertTaps() {
    const state = (await api(owner, '/api/store')).body.state;
    for (let tap = 1; tap <= 20; tap++) {
      const session = state.sessions.find(item => item.tap === tap && !item.end);
      const card = tapObserver.locator('.tap-card').nth(tap - 1);
      if (session) {
        const keg = state.kegs.find(item => item.id === session.kegId), beer = state.beers.find(item => item.id === keg.beerId);
        assert((await card.innerText()).includes(beer.name), 'tap ' + tap + ' shows the committed beer');
        assert(!(await card.getAttribute('class')).split(' ').includes('empty'));
      } else assert((await card.getAttribute('class')).split(' ').includes('empty'), 'released tap ' + tap + ' becomes empty');
    }
  }
  async function assertStock() {
    await stockObserver.getByRole('button', {name: '全部含历史', exact: true}).click();
    await until(async () => await stockObserver.locator('.stock-row').count() === after.kegs.length, 'inventory lists every committed keg');
    for(const group of await stockObserver.locator('details.stock-group').all())if(!await group.evaluate(element=>element.open))await group.locator(':scope > summary').click();
    for (const keg of after.kegs) {
      const row = stockObserver.locator('.stock-row').filter({hasText: keg._id}); assert.equal(await row.count(), 1);
      if (statusNames[keg.status]) assert((await row.innerText()).includes(statusNames[keg.status]), 'inventory has the committed status for ' + keg._id);
    }
    assert.equal(await stockObserver.getByRole('article', {name: /^订购明细 /}).count(), 0, 'physical inventory does not embed purchase orders');
  }
  async function assertPurchases() {
    for (const purchase of after.purchases) {
      const card = procurementObserver.getByRole('article', {name: '订购明细 ' + purchase._id, exact: true});
      assert.match(await card.innerText(), new RegExp('订购\\s*' + purchase.count + '\\s*桶'));
      assert.match(await card.innerText(), new RegExp('已收\\s*' + purchase.receiptIds.length + '\\s*桶'));
      assert.match(await card.innerText(), new RegExp('未收\\s*' + (purchase.count - purchase.receiptIds.length) + '\\s*桶'));
    }
  }
  await assertTaps(); await assertStock(); await assertPurchases();
  await tapObserver.reload(); await stockObserver.reload(); await procurementObserver.reload();
  await tapObserver.getByRole('heading', {name: '酒头与在售', exact: true}).waitFor();
  await stockObserver.getByRole('heading', {name: '实物库存', exact: true}).waitFor();
  await procurementObserver.getByRole('heading', {name: '订购单', exact: true}).waitFor();
  await assertTaps(); await assertStock(); await assertPurchases();
  assert.deepEqual(await snapshot(), after, 'refresh preserves every committed business document');
}
async function capture(page, filename) {
  currentPage = page; assert.equal((await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), buildId);
  await page.evaluate(async () => {await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));});
  const geometry = await page.evaluate(() => ({documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth}));
  assert(geometry.documentWidth <= geometry.viewportWidth, 'business flow fits the viewport');
  const bytes = await page.screenshot({path: path.join(evidence, filename), fullPage: true, animations: 'disabled'});
  screenshots.push({file: filename, viewport: page.viewportSize(), ...geometry, buildId, sha256: createHash('sha256').update(bytes).digest('hex'), nativeScreenshot: true, imageEdits: false});
}
async function businessGroup(number, instruction, operations, check, {loseResponse = false, double = false, page = owner} = {}) {
  await scenario(String(number).padStart(2, '0') + ' ' + instruction, async () => {
    const before = await snapshot(), calls = harness.requests.length;
    const body = await recognize(page, instruction, operations), proposal = await assertProposal(page, body, operations, before);
    assert.equal(harness.requests.length, calls + 1, 'recognition uses the actual provider adapter and explicit synthetic upstream');
    await physicalChecks(page, proposal); assert.deepEqual(await snapshot(), before);
    if (number === 7) await capture(page, 'multiple-mounts-with-every-physical-check.png');
    const state = pages.get(page), priorExecutions = state.requests.filter(item => item.mode === 'execute').length;
    let response, once;
    if (loseResponse) {
      state.dropNextExecute = true;
      if (double) await confirm(page).evaluate(button => {button.click(); button.click();}); else await confirm(page).click();
      await page.getByRole('alert').filter({hasText: /执行结果尚未确认|执行结果.*未知/}).first().waitFor();
      assert.equal(state.lastCommitted.status, 200); once = await snapshot();
      assert.notEqual(digest(once), digest(before), 'response loss occurs after a real committed transaction');
      assert.equal(await resultRegion(page).count(), 0, 'lost response is not presented as success'); assert(await input(page).isDisabled());
      for (const check of proposal.confirmations || []) {
        const action = proposal.actions.find(item => item.id === check.actionId);
        assert(await page.getByLabel('第 ' + action.index + ' 项：已核对酒桶与酒头，完成实际接桶及必要的管路处理', {exact: true}).isDisabled(), 'unknown execution retains the locked physical confirmation');
      }
      await capture(page, 'committed-but-response-lost-keeps-same-confirmation.png');
      response = await execute(page);
      assert.deepEqual(await snapshot(), once, 'same-token retry adds no business effect');
      const requests = state.requests.filter(item => item.mode === 'execute').slice(priorExecutions);
      assert.equal(requests.length, 2); assert.deepEqual(requests[0], requests[1], 'retry retains identical token and physical confirmations');
    } else {
      response = await execute(page, {double});
      assert.equal(state.requests.filter(item => item.mode === 'execute').length, priorExecutions + 1, 'one human confirmation creates one execution request');
    }
    const after = await snapshot(); assert.notEqual(digest(before), digest(after), 'confirmed operation writes real business data');
    assert.equal(response.result.actions.length, operations.length); await check(before, after, proposal, response);
    if (number === 1) await capture(page, 'confirmed-mount-business-result.png');
    if (number === 10) await capture(page, 'mobile-same-beer-replacement-business-result.png');
    await assertBusinessPages(after, response.revision);
    const replay = await api(page, '/api/system-assistant', 'POST', {mode: 'execute', token: proposal.token, confirmed: true, ...(proposal.confirmations?.length ? {confirmations: proposal.confirmations.map(check => ({actionId: check.actionId, scannedCode: check.kegId, connectionConfirmed: true}))} : {})});
    assert.equal(replay.status, 200, JSON.stringify(replay.body)); assert.deepEqual(await snapshot(), after, 'replaying a successful confirmation is idempotent');
    businessGroups.push({number, instruction, operations, status: 'passed', provider: 'explicit synthetic upstream; production provider adapter', understoodActions: proposal.actions.map(({id, index, tool, summary, impact}) => ({id, index, tool, summary, impact})), businessDocuments: await writeBusinessSnapshots(number, before, after), beforeSha256: digest(before), afterSha256: digest(after), confirmedWrite: true, relatedPagesSynchronized: true, refreshPersistent: true, repeatedConfirmationIdempotent: true, responseLossRetry: loseResponse});
  });
}
async function receiveFixture(beerId, slot, count = 1) {
  return (await command('receive', {beerId, slot, count, liters: 20, expires: future, produced: '', arrived: '', batch: ''})).result.ids;
}
async function createOrder(beerId, count, liters = 20) {
  return (await command('purchaseCreate', {beerId, supplierId: 'voice-synthetic-supplier', supplierVersion: 1, count, liters, expires: future, logistics: 'transit', settlementTerms: 'monthly', defaultSettlementTerms: 'monthly', paymentStatus: 'unpaid'})).result.purchaseId;
}
const activeAt = (documents, tap) => documents.tap_sessions.find(item => item.tap === tap && !item.end);

try {
  await until(async () => {if (server.exitCode !== null) throw Error('production Next process exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'isolated production system is ready', 30000);
  runtimeIdentity=await(await fetch(base+'/api/runtime')).json();assert.equal(runtimeIdentity.buildId,buildId);assert.equal(runtimeIdentity.commit,process.env.EXPECTED_SOURCE_COMMIT);assert.equal(runtimeIdentity.serviceMode,'synthetic');
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
  await scenario('initialize synthetic shared masters, physical kegs, orders and independent live business pages', async () => {
    owner = await newPage({cookies: null}); await owner.goto('/');
    await owner.getByLabel('账号', {exact: true}).fill(ownerIdentity.username); await owner.getByLabel('密码', {exact: true}).fill(ownerIdentity.password);
    await owner.getByRole('button', {name: '创建管理员', exact: true}).click(); await owner.getByRole('navigation', {name: '系统导航', exact: true}).waitFor();
    ownerCookies = await owner.context().cookies();
    await db.collection('suppliers').insertOne({_id: 'voice-synthetic-supplier', business_id: 'voice-synthetic-supplier', name: '语音合成供应商', status: 'active', version: 1, settlementTerms: 'monthly'});
    fixtures.porter = (await command('beerSave', {name: '语音合成波特', brewery: '语音合成酒厂', style: '波特', origin: '欧洲', abv:'5', tags: []})).result.beerId;
    fixtures.lager = (await command('beerSave', {name: '语音合成拉格', brewery: '语音合成酒厂', style: '拉格', origin: '欧洲', abv:'5', tags: []})).result.beerId;
    [fixtures.normal] = await receiveFixture('fixed-normal', 'A1'); [fixtures.chat] = await receiveFixture('fixed-chat', 'A2'); [fixtures.east] = await receiveFixture('fixed-east', 'A3');
    await command('mount', {kegId: fixtures.chat, tap: 2, scannedCode: fixtures.chat, connectionConfirmed: true});
    orders.normal = await createOrder('fixed-normal', 2); orders.maao = await createOrder('fixed-maao', 3, 30);
    tapObserver = await newPage(); await tapObserver.goto('/?view=taps'); await tapObserver.getByRole('heading', {name: '酒头与在售', exact: true}).waitFor();
    stockObserver = await newPage(); await stockObserver.goto('/?view=stock'); await stockObserver.getByRole('heading', {name: '实物库存', exact: true}).waitFor();
    procurementObserver = await newPage(); await procurementObserver.goto('/orders'); await procurementObserver.getByRole('heading', {name: '订购单', exact: true}).waitFor();
  });
  await businessGroup(1, '1号上枪正常人', [{action: 'mount', tap: 1, beer: '正常人'}], async (before, after) => {
    assert.equal(activeAt(after, 1).kegId, fixtures.normal); assert.equal(after.kegs.length, before.kegs.length);
  });
  await businessGroup(2, '1号正常人已售罄，下枪', [{action: 'finish', tap: 1}], async (before, after) => {
    assert(!activeAt(after, 1)); assert.equal(after.kegs.find(item => item._id === fixtures.normal).status, 'empty');
  });
  await businessGroup(3, '2号下枪换跳东湖', [{action: 'replace', tap: 2, beer: '跳东湖'}], async (before, after, proposal) => {
    assert.equal(activeAt(after, 2).kegId, fixtures.east); assert.equal(after.kegs.find(item => item._id === fixtures.chat).status, 'empty');
    assert.equal(proposal.command.payload.commands.filter(item => item.type === 'finish').length, 1); assert.equal(proposal.confirmations.length, 1);
  });
  await businessGroup(4, '正常人的订购单整单全部到货了', [{action: 'receive', beer: '正常人', source: 'purchase', wholeOrder: true}], async (before, after) => {
    const order = after.purchases.find(item => item._id === orders.normal); assert.equal(order.receiptIds.length, 2); assert.equal(order.logistics, 'arrived'); assert.equal(order.paymentStatus, 'unpaid');
    assert.equal(after.kegs.length - before.kegs.length, 2);
  });
  await businessGroup(5, '马傲五星拉格订购单这次实际只到了1桶', [{action: 'receive', beer: '马傲五星拉格', source: 'purchase', count: 1}], async (before, after) => {
    const order = after.purchases.find(item => item._id === orders.maao); assert.equal(order.receiptIds.length, 1); assert.equal(order.logistics, 'transit'); assert.equal(order.count, 3);
    assert.equal(after.kegs.find(item => item._id === order.receiptIds[0]).liters, 30);
  });
  await businessGroup(6, '聊天记录直接入库1桶，每桶20升；语音合成波特直接入库1桶，每桶20升，到期都是2099-01-01', [{action: 'receive', beer: '聊天记录', source: 'direct', count: 1, liters: 20, expires: future}, {action: 'receive', beer: '语音合成波特', source: 'direct', count: 1, liters: 20, expires: future}], async (before, after) => {
    assert.equal(after.kegs.length - before.kegs.length, 2); assert.equal(after.beers.length, before.beers.length); assert.deepEqual(after.purchases, before.purchases);
  }, {double: true});
  await businessGroup(7, '1号上枪正常人，5号上枪语音合成波特', [{action: 'mount', beer: '正常人', tap: 1}, {action: 'mount', beer: '语音合成波特', tap: 5}], async (before, after, proposal) => {
    assert.equal(proposal.confirmations.length, 2); assert(activeAt(after, 1)); assert(activeAt(after, 5)); assert.equal(after.kegs.length, before.kegs.length);
  });
  await businessGroup(8, '语音合成拉格直接入库1桶20升，到期2099-01-01，然后上到6号酒头', [{action: 'receive', beer: '语音合成拉格', source: 'direct', count: 1, liters: 20, expires: future}, {action: 'mount', beer: '语音合成拉格', tap: 6}], async (before, after, proposal) => {
    assert.equal(after.kegs.length - before.kegs.length, 1); const session = activeAt(after, 6); assert(session);
    assert.equal(session.kegId, proposal.confirmations[0].kegId); assert.equal(after.kegs.find(item => item._id === session.kegId).beerId, fixtures.lager);
  });
  await scenario('09 missing actual quantity and capacity are asked together and the completed conversation actually receives stock', async () => {
    const before = await snapshot(), operations = [{action: 'receive', beer: '聊天记录', source: 'direct'}];
    const first = await recognize(owner, '聊天记录直接入库', operations); assert(first.conversation); assert.equal(first.proposal, undefined);
    const questions = first.conversation.questions.join(' '); assert.match(questions, /数量|几桶|桶数/); assert.match(questions, /容量|多少升|升数/);
    assert.deepEqual(await snapshot(), before);
    const completed = [{action: 'receive', beer: '聊天记录', source: 'direct', count: 2, liters: 20}];
    const body = await recognize(owner, '本次实收2桶，每桶20升', completed, {fresh: false});
    const proposal = await assertProposal(owner, body, completed, before);
    assert.equal(pages.get(owner).requests.filter(item => item.mode === 'recognize').at(-1).conversationToken, first.conversation.token);
    const response = await execute(owner), after = await snapshot();
    assert.equal(after.kegs.length - before.kegs.length, 2); await assertBusinessPages(after, response.revision);
    const replay = await api(owner, '/api/system-assistant', 'POST', {mode: 'execute', token: proposal.token, confirmed: true});
    assert.equal(replay.status, 200, JSON.stringify(replay.body)); assert.deepEqual(await snapshot(), after);
    businessGroups.push({number: 9, instruction: '聊天记录直接入库 → 本次实收2桶，每桶20升', operations: completed, status: 'passed', questions: first.conversation.questions, understoodActions: proposal.actions.map(({id, index, tool, summary, impact}) => ({id, index, tool, summary, impact})), businessDocuments: await writeBusinessSnapshots(9, before, after), beforeSha256: digest(before), afterSha256: digest(after), confirmedWrite: true, relatedPagesSynchronized: true, refreshPersistent: true, repeatedConfirmationIdempotent: true, missingInformationAskedTogether: true});
  });
  const mobile = await newPage({width: 390});
  await businessGroup(10, '1号正常人已经卖完，换同款新桶', [{action: 'replace', tap: 1, sameBeer: true}], async (before, after) => {
    assert.notEqual(activeAt(after, 1).kegId, activeAt(before, 1).kegId); assert.equal(after.kegs.length, before.kegs.length);
    assert.equal(after.kegs.find(item => item._id === activeAt(before, 1).kegId).status, 'empty');
  }, {loseResponse: true, double: true, page: mobile});
  await mobile.context().close();
  await scenario('cancelling a multi-action preview never writes and clears every execution control', async () => {
    const page = await newPage({width: 390}), before = await snapshot();
    const operations = [{action: 'receive', beer: '聊天记录', source: 'direct', count: 1, liters: 20}, {action: 'finish', tap: 5}];
    const body = await recognize(page, '聊天记录直接入库1桶20升，5号已售罄下枪', operations); await assertProposal(page, body, operations, before); await capture(page, 'mobile-multiple-operations-before-cancel.png');
    await page.getByRole('button', {name: '取消预览', exact: true}).click(); assert.equal(await confirm(page).count(), 0); assert.deepEqual(await snapshot(), before);
    assert.equal(pages.get(page).requests.filter(item => item.mode === 'execute').length, 0); await page.context().close();
  });
  await scenario('a real revision conflict blocks the stale batch without partial effects', async () => {
    const body = await recognize(owner, '聊天记录直接入库1桶20升', [{action: 'receive', beer: '聊天记录', source: 'direct', count: 1, liters: 20}]);
    await command('receive', {beerId: 'fixed-maao', count: 1, liters: 20, expires: future}); const before = await snapshot();
    const response = await api(owner, '/api/system-assistant', 'POST', {mode: 'execute', token: body.proposal.token, confirmed: true});
    assert.equal(response.status, 409, JSON.stringify(response.body)); assert.deepEqual(await snapshot(), before);
    await owner.evaluate(() => window.dispatchEvent(new Event('focus'))); await until(async () => await confirm(owner).count() === 0, 'stale UI confirmation is removed');
  });
  await scenario('the actual server rejects a signed batch after its employee loses receipt permission', async () => {
    const identity = {username: 'voice_business_staff_' + randomUUID().slice(0, 8), initialPassword: randomUUID(), password: randomUUID()};
    const grants = ['inventory.view', 'inventory.receive', 'beer.view', 'model.call'];
    const created = await api(owner, '/api/team', 'POST', {name: '语音合成收货员工', username: identity.username, password: identity.initialPassword, templateId: 'staff', allow: grants, deny: []});
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const page = await newPage({cookies: null});
    async function login(password) {await page.goto('/'); await page.getByLabel('账号', {exact: true}).fill(identity.username); await page.getByLabel('密码', {exact: true}).fill(password); await page.getByRole('button', {name: '登录', exact: true}).click();}
    await login(identity.initialPassword); await page.waitForURL('**/account');
    assert.equal((await api(page, '/api/account', 'PATCH', {currentPassword: identity.initialPassword, newPassword: identity.password})).status, 200);
    await login(identity.password); await page.getByRole('navigation', {name: '系统导航', exact: true}).waitFor();
    const body = await recognize(page, '聊天记录直接入库1桶20升', [{action: 'receive', beer: '聊天记录', source: 'direct', count: 1, liters: 20}]); assert(body.proposal);
    const userId = (await api(page, '/api/account')).body.user.id, employee = (await api(owner, '/api/team')).body.users.find(item => item.id === userId); assert(employee);
    const revoked = await api(owner, '/api/team', 'PATCH', {action: 'grant', userId, version: employee.permissionVersion, name: employee.name, templateId: 'staff', allow: grants, deny: ['inventory.receive']});
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body)); const before = await snapshot();
    const blocked = await api(page, '/api/system-assistant', 'POST', {mode: 'execute', token: body.proposal.token, confirmed: true});
    assert([403, 409].includes(blocked.status), JSON.stringify(blocked.body)); assert.deepEqual(await snapshot(), before);
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await until(async () => await confirm(page).count() === 0, 'revoked permission removes the original UI confirmation'); await page.context().close();
  });
  assert.equal(businessGroups.length, 10, 'all ten business groups were actually committed');
  assert.deepEqual(browserErrors, []); assert.deepEqual(externalRequests, []); assert.deepEqual(harness.errors, []);
} catch (error) {
  process.exitCode = 1; console.error(error.stack);
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({path: path.join(evidence, 'failure.png'), fullPage: true}).catch(() => {});
    await writeFile(path.join(evidence, 'failure-aria.txt'), await currentPage.locator('body').ariaSnapshot().catch(() => 'unavailable'));
  }
} finally {
  const chromiumVersion = browser?.version();
  for (const context of contexts) await context.close().catch(() => {}); await browser?.close();
  server.kill('SIGTERM'); await new Promise(resolve => {if (server.exitCode !== null) resolve(); else {server.once('exit', resolve); setTimeout(() => {server.kill('SIGKILL'); resolve();}, 5000).unref();}}); log.end();
  await harness.close(); assert(/^taproom_voice_business_ui_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); cleanedUp = true; await client.close();
  const result = {schema: 'taproom-voice-business-ui-v1', createdAt: new Date().toISOString(), sourceCommit, sourceState, buildId, runtimeIdentity, testSha256, chromium: chromiumVersion, database, port, cases, businessGroups, screenshots, syntheticModelRequests: harness.requests.length, browserErrors, externalRequests, cleanedUp,
    limitations: ['This is explicit synthetic provider/UI regression, not real model understanding, live search or ASR acceptance.', 'A fresh loopback Mongo replica-set database contains only generated test accounts, shared beer masters, kegs and orders; the operating database and port 3113 are never opened.', 'The actual production Next provider adapter, signed proposals, permission checks, confirmation route, store transactions and Chromium UI execute. Only official fixed-host model HTTP responses are replaced by a test-process upstream harness before network access.', 'Response loss and duplicate browser clicks are isolated simulations around actual committed transactions. Every business group executes and checks related tap/inventory/order views, refresh persistence and idempotent replay.', 'Linux Chromium desktop and 390px coverage does not verify a physical microphone, iPhone/Safari, real speech accuracy or paid provider availability.']};
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify(result, null, 2) + '\n', {mode: 0o600});
  console.log('Voice business UI: ' + cases.filter(item => item.status === 'passed').length + ' passed, ' + cases.filter(item => item.status === 'failed').length + ' failed; ' + businessGroups.length + '/10 committed business groups; cleaned up ' + cleanedUp + '; evidence ' + evidence);
}
