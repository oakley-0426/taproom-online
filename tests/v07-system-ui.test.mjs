// V0.7 acceptance against a real production Next server and a disposable Mongo RS database.
// Browser input and all business records are synthetic; external requests are blocked.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {createRequire} from 'node:module';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {MongoClient} from 'mongodb';

const require = createRequire(import.meta.url), execFile = promisify(execFileCallback);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uri = process.env.MONGODB_URI;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'V0.7 browser acceptance requires explicit loopback MongoDB');
const database = 'taproom_v07_ui_' + randomUUID().replaceAll('-', '');
const evidence = path.resolve(process.env.V07_UI_EVIDENCE_DIR || path.join(root, 'docs/v0.7/screenshots'));
const supplementary = path.resolve(process.env.V07_UI_SUPPLEMENTARY_DIR || path.join(root, 'outputs/v0.7/browser-full-modules'));
await mkdir(evidence, {recursive: true});
await mkdir(supplementary, {recursive: true});
const sourceCommit = (await execFile('git', ['rev-parse', 'HEAD'], {cwd: root})).stdout.trim();
const sourceState = (await execFile('git', ['status', '--porcelain'], {cwd: root})).stdout.trim() ? 'dirty' : 'clean';
const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
if (process.env.EXPECTED_BUILD_ID) assert.equal(buildId, process.env.EXPECTED_BUILD_ID);
const testSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
assert.equal(version, '0.7.0', 'this suite accepts the integrated V0.7 package');
const client = await new MongoClient(uri).connect(), db = client.db(database);
const {createIndexes} = await import('../scripts/mongo.mjs');
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const base = 'http://127.0.0.1:' + port;
const serverLog = createWriteStream(path.join(supplementary, 'server.log'), {mode: 0o600});
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root,
  env: {PATH: process.env.PATH || '', MONGODB_URI: uri, MONGODB_DB: database, NEXT_TELEMETRY_DISABLED: '1', APP_DEPLOYMENT_ENV: 'test', FEEDBACK_WECOM_ENABLED: 'false'},
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
const cases = [], screenshots = [], browserErrors = [], externalRequests = [], contexts = [], navigationChecks = [];
const names = {owner: 'v07_owner_' + randomUUID().slice(0, 8), staff: 'v07_staff_' + randomUUID().slice(0, 8), readonly: 'v07_read_' + randomUUID().slice(0, 8), purchaseonly: 'v07_purchase_' + randomUUID().slice(0, 8)};
const passwords = {owner: randomUUID(), staff: randomUUID(), readonly: randomUUID(), purchaseonly: randomUUID(), changed: randomUUID()};
const labels = ['语音助手', '酒价计算与录入', '订购资料工作表', '海报设计', '酒头', '黑板', '库存', '周盘点', '营业日报', '供应商', '酒款资料库', '问题反馈', '店员账号', '我的账号'];
// Confirmed workbook dropdown dictionary only. These are not supplier business records.
const supplierLabels = ['壹田', '欧赐', '麦客', '楚门', '万多吉', '18号', '欧华', '惠同学', '玖璋', '啤迢客', 'Terry', '拖船酿造', '蜘蛛酿造', '潮白河精酿', '立吞', 'Overtone', '狸造', '自采供应商', '顽啤猴', '饮可 老莫'];
const headings = {'语音助手': '语音助手', '订购资料工作表': '订购资料工作表', '海报设计': '每日上新海报', '酒头': '酒头一览', '黑板': '四块黑板', '库存': '冷库库存', '周盘点': '每周盘点', '营业日报': '营业日报', '供应商': '供应商管理', '酒款资料库': '酒款资料库', '酒价计算与录入': '酒价计算与录入', '问题反馈': '问题反馈', '店员账号': '员工与岗位权限', '我的账号': '我的账号'};
let browser, owner, staff, readonly, purchaseonly, currentPage, cleanedUp = false;
const nav = page => page.getByRole('navigation', {name: '系统导航', exact: true});
const entries = page => nav(page).locator('a,button');
const entry = (page, label) => entries(page).filter({hasText: new RegExp('^' + label + '(?:\\d+)?$')});
async function until(run, message, timeout = 20000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) {
    try {if (await run()) return;} catch (error) {last = error;}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(message + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const started = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS V0.7 UI: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
}
async function newPage() {
  const context = await browser.newContext({baseURL: base, viewport: {width: 1440, height: 1000}}); contexts.push(context);
  await context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(base + '/')) {externalRequests.push(new URL(url).origin); return route.abort('blockedbyclient');}
    return route.continue();
  });
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('dialog', dialog => dialog.accept()); // Intentionally discard only this suite's synthetic unsaved form drafts.
  return page;
}
async function api(page, pathname, method = 'GET', body, key = randomUUID()) {
  return page.evaluate(async ({pathname, method, body, key}) => {
    const response = await fetch(pathname, {method, headers: {'Content-Type': 'application/json', 'Idempotency-Key': key}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    return {status: response.status, body: await response.json()};
  }, {pathname, method, body, key});
}
async function command(page, type, payload, key) {
  const state = await api(page, '/api/store'); assert.equal(state.status, 200);
  const response = await api(page, '/api/store', 'POST', {type, payload, revision: state.body.revision}, key);
  assert.equal(response.status, 200, JSON.stringify(response.body)); return response.body;
}
async function login(page, name, password) {
  currentPage = page; await page.goto('/');
  await page.getByLabel('账号', {exact: true}).fill(name); await page.getByLabel('密码', {exact: true}).fill(password);
  await page.getByRole('button', {name: '登录', exact: true}).click(); await nav(page).waitFor();
}
async function navigate(page, label) {
  currentPage = page; await page.bringToFront(); await entry(page, label).click();
  if (label === '语音助手') {await page.locator('#assistant-demand').waitFor(); await page.locator('summary').filter({hasText: '本地上下枪工具'}).click(); await page.locator('#tc-demand').waitFor();}
  else await page.getByRole('heading', {name: headings[label], exact: true}).first().waitFor();
  if (label === '订购资料工作表') await until(async () => await page.locator('textarea').evaluateAll(inputs => inputs.some(input => input.value === '正常人')), 'shared worksheet master rows loaded');
  if (label === '供应商') await page.getByText('V0.7合成月结供应商', {exact: true}).waitFor();
  if (label === '海报设计') {await page.locator('.poster-loading').waitFor({state: 'hidden'}); await until(async () => await page.locator('.poster-rendering').count() === 0, 'poster canvas rendered');}
  await until(async () => await nav(page).locator('[aria-current="page"]').count() === 1, 'one current module');
  assert.equal((await nav(page).locator('[aria-current="page"]').innerText()).replace(/\s/g, '').replace(/\d+$/, ''), label);
}
async function snapshot() {
  const names = ['store_meta', 'beers', 'purchases', 'kegs', 'tap_sessions', 'keg_events', 'idempotency_requests', 'catalog_research'];
  return Object.fromEntries(await Promise.all(names.map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}
async function capture(page, filename, label, directory = evidence) {
  assert.equal((await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), buildId, 'all evidence uses the same build');
  assert(await page.locator('input[type="password"]').evaluateAll(inputs => inputs.every(input => !input.value)), 'screenshots exclude filled password forms');
  await page.evaluate(async () => {await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode().catch(() => {}))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));});
  const target = path.join(directory, filename);
  const bytes = await page.screenshot({path: target, fullPage: true, animations: 'disabled'});
  const geometry = await page.evaluate(() => ({document: document.documentElement.scrollWidth, viewport: innerWidth}));
  assert(geometry.document <= geometry.viewport, label + ': document has no horizontal overflow ' + JSON.stringify(geometry));
  screenshots.push({file: path.relative(root, target), label, route: new URL(page.url()).pathname + new URL(page.url()).search, viewport: page.viewportSize(), documentWidth: geometry.document, viewportWidth: geometry.viewport, sourceCommit, sourceState, buildId, sha256: createHash('sha256').update(bytes).digest('hex'), nativeScreenshot: true, imageEdits: false});
}
async function assertNavigation(page, expected, role) {
  const actual = (await entries(page).allInnerTexts()).map(text => text.replace(/\s/g, '').replace(/\d+$/, ''));
  assert.deepEqual(actual, expected, role + ': permission filtered order');
  navigationChecks.push({role, width: page.viewportSize().width, labels: actual});
}

try {
  await createIndexes(db);
  const hello = await db.admin().command({hello: 1}); assert(hello.setName && hello.isWritablePrimary, 'real writable replica set required');
  await until(async () => {if (server.exitCode !== null) throw Error('Next server exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'production server ready', 30000);
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
  owner = await newPage(); staff = await newPage(); readonly = await newPage(); purchaseonly = await newPage();
  await scenario('V0.7 setup retains the existing default root while voice assistant is first in navigation', async () => {
    currentPage = owner; await owner.goto('/');
    await owner.getByLabel('账号', {exact: true}).fill(names.owner); await owner.getByLabel('密码', {exact: true}).fill(passwords.owner);
    await owner.getByRole('button', {name: '创建管理员并开始测试', exact: true}).click(); await nav(owner).waitFor();
    await owner.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
    await assertNavigation(owner, labels, 'owner');
    const identity = owner.locator('[aria-label="版本与构建信息"]');
    assert.equal(await identity.getAttribute('data-app-version'), '0.7.0');
    assert.equal(await identity.getAttribute('data-build-commit'), sourceCommit);
    assert.equal(await identity.getAttribute('data-deployment-environment'), 'test');
    await capture(owner, '00-system-root-empty.png', '首次完整系统根入口，首页仍为酒头', supplementary);
  });
  await scenario('synthetic fixtures share the existing master and inventory, without a model call', async () => {
    const state = (await api(owner, '/api/store')).body;
    await command(owner, 'receive', {beerId: 'fixed-normal', count: 2, liters: 20, slot: 'A1', produced: '', expires: '2099-01-01', arrived: '', batch: ''});
    await command(owner, 'mount', {kegId: 'K-000001', tap: 1, scannedCode: 'K-000001', connectionConfirmed: true});
    assert.equal(await db.collection('beers').countDocuments(), state.state.beers.length);
    assert.equal(await db.collection('kegs').countDocuments(), 2);
  });
  await scenario('employee forced password change and permission filtered voice-first navigation remain enforced', async () => {
    const created = await api(owner, '/api/team', 'POST', {name: 'V0.7合成员工', username: names.staff, password: passwords.staff, templateId: 'staff', allow: [], deny: []}); assert.equal(created.status, 200);
    await login(staff, names.staff, passwords.staff); await staff.waitForURL('**/account');
    assert.deepEqual((await entries(staff).allInnerTexts()).map(text => text.trim()), ['我的账号']);
    assert.equal((await api(staff, '/api/store')).status, 403);
    await staff.getByLabel('当前密码', {exact: true}).fill(passwords.staff); await staff.getByLabel('新密码', {exact: true}).fill(passwords.changed); await staff.getByLabel('再次输入新密码', {exact: true}).fill(passwords.changed);
    await staff.getByRole('button', {name: '修改密码', exact: true}).click(); await staff.getByRole('status').filter({hasText: '密码已修改'}).waitFor();
    await login(staff, names.staff, passwords.changed);
    const expected = labels.filter(label => !['订购资料工作表', '营业日报', '供应商', '店员账号'].includes(label));
    await assertNavigation(staff, expected, 'staff');
    const state = await api(staff, '/api/store'); assert.equal(state.status, 200);
    assert.deepEqual(state.body.state.purchases, []);
    const denied = await api(staff, '/api/store', 'POST', {type: 'purchaseCreate', revision: state.body.revision, payload: {beerId: 'fixed-normal', count: 1, liters: 20}});
    assert.equal(denied.status, 403, 'hidden procurement is also rejected server side');
    await navigate(staff, '语音助手');
    await capture(staff, '01-staff-voice-desktop.png', '员工权限下的语音助手', supplementary);
    await staff.setViewportSize({width: 390, height: 844}); await staff.goto('/'); await nav(staff).waitFor();
    await assertNavigation(staff, expected, 'staff');
    await navigate(staff, '语音助手');
    await capture(staff, '02-staff-voice-mobile.png', '390px员工导航语音入口首位');
    const bounds = await entries(staff).first().boundingBox(); assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
  });
  await scenario('read only account can see the general assistant without gaining tap or procurement actions', async () => {
    const created = await api(owner, '/api/team', 'POST', {name: 'V0.7合成只读', username: names.readonly, password: passwords.readonly, templateId: 'readonly', allow: ['inventory.view', 'beer.view'], deny: []}); assert.equal(created.status, 200);
    await login(readonly, names.readonly, passwords.readonly); await readonly.waitForURL('**/account');
    const changed = await api(readonly, '/api/account', 'PATCH', {currentPassword: passwords.readonly, newPassword: passwords.changed}); assert.equal(changed.status, 200);
    await login(readonly, names.readonly, passwords.changed);
    assert.equal(await entry(readonly, '语音助手').count(), 1, 'general assistant visibility is independent of tap/model write permission');
    assert.equal((await api(readonly, '/api/tap-control')).status, 403);
    await capture(readonly, '03-readonly-permissions.png', '只读账号权限过滤', supplementary);
  });
  await scenario('authenticated pricing API returns per row errors without writing a shared record or revision', async () => {
    const before = await snapshot(), configuration = await api(owner, '/api/pricing');
    assert.equal(configuration.status, 200); assert.equal(configuration.body.previewOnly, true);
    const input = {pricingMode: 'standard', ruleSetVersion: configuration.body.rules.version, purchaseCost: '1520', containerId: '20L', selectedCupId: 'C330'};
    const valid = await api(owner, '/api/pricing', 'POST', {input});
    assert.equal(valid.status, 200); assert.equal(valid.body.previewOnly, true); assert.equal(valid.body.preview.storePrice, '79');
    const invalid = await api(owner, '/api/pricing', 'POST', {input: {...input, containerId: '10L'}});
    assert.equal(invalid.status, 400); assert.equal(invalid.body.code, 'UNSUPPORTED_CONTAINER');
    const batch = await api(owner, '/api/pricing', 'POST', {inputs: [input, {...input, containerId: '10L'}]});
    assert.equal(batch.status, 200); assert.equal(batch.body.rows.length, 2);
    assert.equal(batch.body.rows[0].ok, true); assert.equal(batch.body.rows[1].ok, false);
    assert.deepEqual(await snapshot(), before);
  });
  await scenario('standard pricing requires manual cup confirmation and leaves shared records unchanged', async () => {
    await navigate(owner, '酒价计算与录入'); const before = await snapshot();
    await owner.getByLabel('进货价格（元）', {exact: true}).fill('1520');
    await owner.getByRole('button', {name: '计算预览', exact: true}).click();
    const preview = owner.getByRole('region', {name: '本次定价预览', exact: true});
    await preview.getByRole('group', {name: '选择门店杯型', exact: true}).waitFor();
    const choice = preview.getByRole('radio', {name: '选择 C330 世涛杯', exact: true}); assert.match(await choice.evaluate(element => element.closest('label').textContent), /¥\s*79(?!\d)/); await choice.check();
    assert(await owner.getByRole('button', {name: '下一步：录入信息', exact: true}).isDisabled());
    await capture(owner, '04-pricing-standard-preview.png', '标准价格1520 / 20L / C330 = 79，人工杯型确认');
    await owner.getByLabel('已人工核对并确认所选门店杯型', {exact: true}).check();
    await owner.getByRole('button', {name: '下一步：录入信息', exact: true}).click();
    await owner.getByLabel('关联已有酒款', {exact: true}).selectOption('fixed-normal');
    await owner.getByRole('button', {name: '确认本次关联', exact: true}).click();
    await owner.getByRole('status').filter({hasText: '关联与价格尚未保存到系统'}).waitFor();
    assert.deepEqual(await snapshot(), before);
    await capture(owner, '05-pricing-associated-existing.png', '关联原酒款，价格写回保持待确认');
  });
  await scenario('special pricing uses the unrounded discount value and independent persistent manual overrides', async () => {
    await owner.goto('/pricing'); await nav(owner).waitFor();
    await owner.getByRole('combobox', {name: '定价模式', exact: true}).selectOption('special');
    await owner.getByLabel('进货价格（元）', {exact: true}).fill('1018'); await owner.getByLabel('特殊计价系数', {exact: true}).fill('60');
    const before = await snapshot(); await owner.getByRole('button', {name: '计算预览', exact: true}).click();
    const preview = owner.getByRole('region', {name: '本次定价预览', exact: true});
    const special = which => preview.locator('.pricing-special-results>div').nth(which - 1).locator('strong');
    await special(1).waitFor(); assert.equal((await special(1).innerText()).replace(/\s/g, ''), '¥50'); assert.equal((await special(2).innerText()).replace(/\s/g, ''), '¥43');
    await owner.locator('summary').filter({hasText: /^人工售价设置/}).click();
    await owner.getByLabel('人工售价 1', {exact: true}).fill('100'); await owner.getByRole('button', {name: '采用人工售价 1', exact: true}).click();
    await owner.getByLabel('人工售价 2', {exact: true}).fill('90'); await owner.getByRole('button', {name: '采用人工售价 2', exact: true}).click();
    await owner.getByLabel('进货价格（元）', {exact: true}).fill('1200');
    await owner.getByRole('combobox', {name: '定价模式', exact: true}).selectOption('standard'); await owner.getByRole('combobox', {name: '定价模式', exact: true}).selectOption('special');
    await owner.getByRole('button', {name: '计算预览', exact: true}).click();
    await special(1).waitFor(); assert.equal((await special(1).innerText()).replace(/\s/g, ''), '¥100'); assert.equal((await special(2).innerText()).replace(/\s/g, ''), '¥90');
    await capture(owner, '06-pricing-special-overrides.png', '特殊价格独立覆盖在成本和模式切换后保留');
    if (!(await owner.locator('.pricing-manual-settings').evaluate(element => element.open))) await owner.locator('summary').filter({hasText: /^人工售价设置/}).click();
    await owner.getByRole('button', {name: '取消覆盖 1', exact: true}).click(); await owner.getByRole('button', {name: '计算预览', exact: true}).click();
    await special(1).waitFor(); assert.equal((await special(1).innerText()).replace(/\s/g, ''), '¥60'); assert.equal((await special(2).innerText()).replace(/\s/g, ''), '¥90');
    assert.deepEqual(await snapshot(), before);
  });
  await scenario('pricing first then new beer entry uses the same master without receiving physical inventory', async () => {
    await owner.goto('/pricing'); await nav(owner).waitFor();
    const masterCount = await db.collection('beers').countDocuments(), physicalCount = await db.collection('kegs').countDocuments();
    await owner.getByLabel('进货价格（元）', {exact: true}).fill('1000');
    await owner.getByRole('button', {name: '计算预览', exact: true}).click();
    await owner.getByRole('radio', {name: '选择 C400 标准杯', exact: true}).check();
    await owner.getByLabel('已人工核对并确认所选门店杯型', {exact: true}).check();
    await owner.getByRole('button', {name: '下一步：录入信息', exact: true}).click();
    await owner.getByRole('combobox', {name: '酒款来源', exact: true}).selectOption('new');
    await owner.getByLabel('酒名', {exact: true}).fill('V0.7合成定价录入酒款'); await owner.getByLabel('酒厂', {exact: true}).fill('V0.7合成酒厂');
    await owner.getByRole('button', {name: '保存新酒款主档', exact: true}).click();
    await owner.getByRole('status').filter({hasText: '新酒款主档已保存'}).waitFor();
    assert.equal(await db.collection('beers').countDocuments(), masterCount + 1);
    assert.equal(await db.collection('beers').countDocuments({name: 'V0.7合成定价录入酒款', brewery: 'V0.7合成酒厂'}), 1);
    assert.equal(await db.collection('kegs').countDocuments(), physicalCount);
    await capture(owner, 'pricing-new-shared-master.png', '先计算再录入原酒款库，不发布价格或增加实物', supplementary);
  });
  await scenario('procurement defaults do not rewrite suppliers and payment remains independent from physical receiving', async () => {
    const supplier = await api(owner, '/api/suppliers', 'POST', {name: 'V0.7合成月结供应商', contact: '', phone: '', wechat: '', orderCycle: '', orderCutoff: '', logistics: '', notes: '仅合成验收', leadMin: '', leadMax: '', beerIds: ['fixed-normal'], status: 'active', settlementTerms: 'monthly'});
    assert.equal(supplier.status, 200, JSON.stringify(supplier.body));
    await navigate(owner, '库存');
    const procurement = owner.getByRole('region', {name: '采购与到店收货', exact: true});
    await procurement.getByRole('button', {name: '登记采购', exact: true}).click();
    await procurement.getByRole('combobox', {name: '关联酒款 *', exact: true}).selectOption('fixed-normal');
    await until(async () => await procurement.getByRole('combobox', {name: '供应商 *', exact: true}).locator('option').filter({hasText: 'V0.7合成月结供应商'}).count() === 1, 'maintained synthetic supplier available');
    await procurement.getByRole('combobox', {name: '供应商 *', exact: true}).selectOption(supplier.body.id);
    assert.equal(await procurement.getByRole('combobox', {name: '本笔结算方式', exact: true}).inputValue(), 'monthly');
    await procurement.getByRole('combobox', {name: '本笔结算方式', exact: true}).selectOption('cash');
    await procurement.getByLabel('已核对本笔结算方式与供应商默认不同，确认仅本笔采用', {exact: true}).check();
    await procurement.getByRole('combobox', {name: '采购物流', exact: true}).selectOption('transit');
    await procurement.getByRole('combobox', {name: '本笔付款状态', exact: true}).selectOption('paid');
    await procurement.getByLabel('采购桶数 *', {exact: true}).fill('2');
    await procurement.getByLabel('期货（仅结算记录标签）', {exact: true}).check();
    await procurement.getByLabel('采购备注（选填）', {exact: true}).fill('v07-ui-independent-payment');
    const beforeKegs = await db.collection('kegs').find().sort({_id: 1}).toArray(), beforeMasters = await db.collection('beers').find().sort({_id: 1}).toArray();
    await procurement.getByRole('button', {name: '下一步：核对采购', exact: true}).click();
    await procurement.getByText('本次只登记店外采购，不新增店内酒桶。', {exact: true}).waitFor();
    assert.equal(await db.collection('purchases').countDocuments(), 0);
    await procurement.getByRole('button', {name: '确认登记店外采购', exact: true}).click();
    await until(async () => await db.collection('purchases').countDocuments() === 1, 'one outside purchase committed');
    let purchase = await db.collection('purchases').findOne({notes: 'v07-ui-independent-payment'});
    assert.equal(purchase.logistics, 'transit'); assert.equal(purchase.paymentStatus, 'paid');
    assert.equal(purchase.settlementTerms, 'cash'); assert.equal(purchase.defaultSettlementTerms, 'monthly'); assert.equal(purchase.futures, true);
    assert.deepEqual(purchase.receiptIds, []);
    for (const field of ['purchasePrice', 'produced', 'expires', 'arrived', 'batch']) assert.equal(purchase[field], '', field + ' stays optional');
    assert.deepEqual(await db.collection('kegs').find().sort({_id: 1}).toArray(), beforeKegs);
    const masterSupplier = await db.collection('suppliers').findOne({_id: supplier.body.id});
    assert.equal(masterSupplier.settlementTerms, 'monthly'); assert.equal(masterSupplier.version, 1);
    await capture(owner, 'supplier-default-override.png', '供应商月付默认与单笔现付确认', supplementary);
    await capture(owner, '08-procurement-paid-transit.png', '已付在途仍为店外；供应商单笔覆盖未回写');
    const card = procurement.locator('article').filter({hasText: 'v07-ui-independent-payment'});
    await card.getByRole('button', {name: '改为未付', exact: true}).click();
    await until(async () => (await db.collection('purchases').findOne({_id: purchase._id})).paymentStatus === 'unpaid', 'payment changed independently');
    assert.deepEqual(await db.collection('kegs').find().sort({_id: 1}).toArray(), beforeKegs);
    await card.getByRole('button', {name: '实际到店收货', exact: true}).click();
    await procurement.getByLabel('本次实际到货桶数', {exact: true}).fill('2');
    await procurement.getByRole('button', {name: '确认收货 2桶', exact: true}).waitFor();
    await capture(owner, '09-procurement-receipt-preview.png', '未付款采购实际收货预览；可空日期保持未知');
    assert.equal(await db.collection('kegs').countDocuments(), 2, 'receipt preview has not created physical stock');
    const pending = owner.waitForRequest(request => request.url() === base + '/api/store' && request.method() === 'POST' && request.postDataJSON().type === 'purchaseReceive');
    await procurement.getByRole('button', {name: '确认收货 2桶', exact: true}).click();
    const request = await pending;
    await until(async () => await db.collection('kegs').countDocuments() === 4, 'actual confirmed receipt creates exactly two kegs');
    purchase = await db.collection('purchases').findOne({_id: purchase._id});
    assert.equal(purchase.logistics, 'arrived'); assert.equal(purchase.paymentStatus, 'unpaid'); assert.equal(purchase.receiptIds.length, 2);
    for (const keg of await db.collection('kegs').find({purchaseId: purchase.id}).toArray()) {
      assert.equal(keg.beerId, 'fixed-normal'); for (const field of ['produced', 'expires', 'arrived', 'batch']) assert.equal(keg[field], '');
    }
    const replay = await api(owner, '/api/store', 'POST', request.postDataJSON(), request.headers()['idempotency-key']);
    assert.equal(replay.status, 200); assert.deepEqual(replay.body.result.ids, purchase.receiptIds);
    await command(owner, 'purchaseReceive', {purchaseId: purchase.id, confirmed: true, expectedUpdatedAt: purchase.updatedAt});
    assert.equal(await db.collection('kegs').countDocuments(), 4, 'same request retry and new request cannot duplicate a receipt');
    assert.deepEqual(await db.collection('beers').find().sort({_id: 1}).toArray(), beforeMasters);
    await owner.getByRole('button', {name: '刷新数据', exact: true}).click();
    await card.getByText('已生成 2 个店内桶号', {exact: false}).waitFor();
    await capture(owner, '10-procurement-unpaid-arrived.png', '未付已到店，收货幂等且库存实时刷新');
    assert.deepEqual((await api(staff, '/api/store')).body.state.purchases, [], 'staff cannot read new procurement after creation');
  });
  await scenario('purchase view alone does not expose physical inventory or supplier private fields', async () => {
    const created = await api(owner, '/api/team', 'POST', {name: 'V0.7仅采购查看', username: names.purchaseonly, password: passwords.purchaseonly, templateId: 'readonly', allow: ['purchase.view'], deny: []}); assert.equal(created.status, 200);
    await login(purchaseonly, names.purchaseonly, passwords.purchaseonly); await purchaseonly.waitForURL('**/account');
    const changed = await api(purchaseonly, '/api/account', 'PATCH', {currentPassword: passwords.purchaseonly, newPassword: passwords.changed}); assert.equal(changed.status, 200);
    await login(purchaseonly, names.purchaseonly, passwords.changed);
    await assertNavigation(purchaseonly, ['语音助手', '库存', '问题反馈', '我的账号'], 'purchase-only');
    const response = await api(purchaseonly, '/api/store'); assert.equal(response.status, 200);
    assert.equal(response.body.state.purchases.length, 1); assert.deepEqual(response.body.state.kegs, []); assert.deepEqual(response.body.state.sessions, []);
    assert.deepEqual(response.body.state.beers, []); assert.equal(response.body.state.nextKeg, 0);
    for (const field of ['supplierName', 'supplierId', 'supplierVersion', 'defaultSettlementTerms']) assert.equal(field in response.body.state.purchases[0], false);
    await navigate(purchaseonly, '库存');
    await purchaseonly.getByRole('region', {name: '采购与到店收货', exact: true}).waitFor();
    assert.equal(await purchaseonly.getByLabel('搜索库存', {exact: true}).count(), 0);
    assert.equal(await purchaseonly.locator('.stock-list').count(), 0);
    const denied = await api(purchaseonly, '/api/store', 'POST', {type: 'purchaseReceive', revision: response.body.revision, payload: {purchaseId: response.body.state.purchases[0].id, confirmed: true}});
    assert.equal(denied.status, 403);
    await capture(purchaseonly, 'purchase-only-permissions.png', '仅采购查看不暴露实际库存或供应商主资料', supplementary);
  });
  await scenario('worksheet purchase cost aliases mirror, remain optional and resolve legacy conflicts only after explicit save', async () => {
    await navigate(owner, '订购资料工作表');
    const inventoryBefore = await db.collection('kegs').find().sort({_id: 1}).toArray();
    const initial = (await api(owner, '/api/catalog')).body.rows.find(row => row.beerId === 'fixed-normal');
    const publishedBefore = [initial.values[11], initial.values[12], initial.values[13]];
    const cost = owner.getByLabel('第1行 采购价格', {exact: true}), alias = owner.getByLabel('第1行 进店价', {exact: true});
    const tableRow = owner.locator('.catalog-table tbody tr').first();
    const save = async () => {
      const pending = owner.waitForResponse(response => response.url() === base + '/api/catalog' && response.request().method() === 'POST' && response.request().postDataJSON().id === initial.id);
      await tableRow.getByRole('button', {name: '保存本行', exact: true}).click();
      const response = await pending; assert.equal(response.status(), 200, await response.text());
      await tableRow.getByRole('button', {name: '已保存', exact: true}).waitFor();
      return (await api(owner, '/api/catalog')).body.rows.find(row => row.id === initial.id);
    };
    await cost.fill('1234.50'); assert.equal(await alias.inputValue(), '1234.50');
    let saved = await save(); assert.equal(saved.values[15], '1234.5'); assert.equal(saved.values[25], '1234.5'); assert.equal(saved.purchasePrice, '1234.5');
    await alias.fill(''); assert.equal(await cost.inputValue(), '');
    saved = await save(); assert.equal(saved.values[15], ''); assert.equal(saved.values[25], ''); assert.equal(saved.purchasePrice, '');
    // This intentionally seeded historical conflict exists only in this suite's random synthetic database.
    await db.collection('catalog_research').updateOne({_id: initial.id}, {$set: {'values.15': '900', 'values.25': '901', purchasePrice: null}, $inc: {version: 1}});
    await owner.reload(); await owner.getByText('部分采购价格与进店价尚未统一', {exact: true}).waitFor();
    assert.equal(await cost.inputValue(), '900'); assert.equal(await alias.inputValue(), '901');
    const untouched = await db.collection('catalog_research').findOne({_id: initial.id}); assert.equal(untouched.values[15], '900'); assert.equal(untouched.values[25], '901');
    await tableRow.getByRole('button', {name: '统一采用进店价', exact: true}).click();
    assert.equal(await cost.inputValue(), '901'); assert.equal(await alias.inputValue(), '901');
    const beforeSave = await db.collection('catalog_research').findOne({_id: initial.id}); assert.equal(beforeSave.values[15], '900'); assert.equal(beforeSave.values[25], '901');
    await capture(owner, 'worksheet-explicit-cost-unification.png', '历史成本冲突仅在草稿选择，需明确保存', supplementary);
    saved = await save(); assert.equal(saved.purchasePrice, '901'); assert.deepEqual(saved.legacyPurchasePriceValues.values, ['900', '901']);
    assert.deepEqual([saved.values[11], saved.values[12], saved.values[13]], publishedBefore, 'cost alias changes do not publish selling prices');
    assert.deepEqual(await db.collection('kegs').find().sort({_id: 1}).toArray(), inventoryBefore);
  });
  await scenario('confirmed supplier dropdown labels preserve all twenty originals without importing business records', async () => {
    const before = await db.collection('suppliers').find().sort({_id: 1}).toArray(); assert.equal(before.length, 1, 'only this suite synthetic maintained supplier exists');
    await navigate(owner, '供应商');
    const dictionary = owner.getByRole('region', {name: '供应商标签字典', exact: true});
    const options = dictionary.getByRole('list', {name: '供应商标签选项', exact: true}).getByRole('listitem');
    await options.first().waitFor(); assert.equal(await options.count(), 20);
    assert.deepEqual(await options.evaluateAll(items => items.map(item => item.getAttribute('data-supplier-label'))), supplierLabels);
    assert((await options.allTextContents()).every(text => text.includes('未关联供应商资料')));
    await owner.getByRole('button', {name: '新增供应商', exact: true}).click();
    const select = owner.getByRole('combobox', {name: /^供应商标签（选填）/}); await select.waitFor();
    assert.deepEqual(await select.locator('option').allTextContents(), ['未关联标签', ...supplierLabels]);
    await select.selectOption('饮可 老莫'); assert.equal(await select.inputValue(), '饮可 老莫');
    assert.deepEqual(await db.collection('suppliers').find().sort({_id: 1}).toArray(), before, 'choosing a label does not create or rewrite a business supplier');
    await owner.getByRole('button', {name: '取消', exact: true}).click();
    assert.deepEqual(await db.collection('suppliers').find().sort({_id: 1}).toArray(), before);
  });
  await scenario('all full system modules render on desktop and 390px with the retained relative order', async () => {
    await owner.goto('/'); await nav(owner).waitFor(); const before = await snapshot();
    for (const [index, label] of labels.entries()) {
      await navigate(owner, label);
      const key = {'酒头': '11-system-taps.png', '黑板': '12-system-boards.png', '订购资料工作表': '13-complete-worksheet.png', '供应商': '14-supplier-default.png'}[label];
      await capture(owner, key || `desktop-${String(index).padStart(2, '0')}.png`, label, key ? evidence : supplementary);
    }
    await owner.setViewportSize({width: 390, height: 844}); await owner.goto('/'); await nav(owner).waitFor();
    await assertNavigation(owner, labels, 'owner');
    await navigate(owner, '语音助手');
    await capture(owner, '07-owner-voice-mobile.png', '390px管理员语音导航首位');
    for (const [index, label] of labels.entries()) {
      await navigate(owner, label); await capture(owner, `mobile-${String(index).padStart(2, '0')}.png`, label, supplementary);
    }
    assert.deepEqual(await snapshot(), before, 'browsing every module does not change stock, masters, procurement or prices');
  });
  assert.deepEqual(browserErrors, []); assert.deepEqual(externalRequests, []);
} catch (error) {
  console.error(error.stack); process.exitCode = 1;
  if (currentPage && !currentPage.isClosed()) {
    await currentPage.screenshot({path: path.join(supplementary, 'failure.png'), fullPage: true}).catch(() => {});
    await writeFile(path.join(supplementary, 'failure-aria.txt'), await currentPage.locator('body').ariaSnapshot().catch(() => 'Unavailable'));
  }
} finally {
  const chromiumVersion = browser?.version();
  for (const context of contexts) await context.close().catch(() => {}); await browser?.close();
  server.kill('SIGTERM');
  await new Promise(resolve => {if (server.exitCode !== null) resolve(); else {server.once('exit', resolve); setTimeout(() => {server.kill('SIGKILL'); resolve();}, 5000).unref();}});
  serverLog.end(); assert(/^taproom_v07_ui_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); cleanedUp = true; await client.close();
  const result = {schema: 'taproom-v07-system-ui-v1', createdAt: new Date().toISOString(), sourceCommit, sourceState, buildId, version, testSha256, chromium: chromiumVersion, database, cases, screenshots, navigationChecks, browserErrors, externalRequests, cleanedUp, limitations: ['All accounts and business records are synthetic in one disposable cloud MongoDB replica-set database.', 'Linux Chromium desktop and 390px viewport; no physical iPhone, Safari, real microphone, Tencent recognition accuracy or paid model call acceptance.', 'Pricing examples are synthetic algorithm checks, not authoritative regression from the unavailable original Excel/CSV.']};
  await writeFile(path.join(supplementary, 'results.json'), JSON.stringify(result, null, 2) + '\n');
  const {database: omittedDatabase, screenshots: allScreenshots, ...summary} = result;
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify({...summary, screenshots: allScreenshots.filter(item => item.file.startsWith(path.relative(root, evidence) + path.sep)), supplementaryEvidence: path.relative(root, supplementary) + ' (ignored; includes raw server log and full screenshot results)'}, null, 2) + '\n');
  console.log(`V0.7 system UI: ${cases.filter(item => item.status === 'passed').length} passed, ${cases.filter(item => item.status === 'failed').length} failed. ${screenshots.length} native screenshots. Synthetic database cleaned up: ${cleanedUp}.`);
}
