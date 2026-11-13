// Real production Next.js + Chromium + a disposable official MongoDB replica set.
// Build from the committed source with APP_DEPLOYMENT_ENV=test before running.
// No user configuration, external model, real media device, or user database.
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const require = createRequire(import.meta.url), execFile = promisify(execFileCallback);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uri = process.env.MONGODB_URI;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'developer UI tests require loopback MongoDB');
const database = 'taproom_developer_ui_' + randomUUID().replaceAll('-', '');
const evidence = path.resolve(process.env.DEVELOPER_UI_EVIDENCE_DIR || '/tmp/' + database);
await mkdir(evidence, {recursive: true, mode: 0o700});
const sourceCommit = (await execFile('git', ['rev-parse', 'HEAD'], {cwd: root})).stdout.trim();
const testSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const expectedEnvironment = process.env.EXPECTED_DEPLOYMENT_ENV || 'test';
const expectedSourceState = process.env.EXPECTED_SOURCE_STATE || 'clean';
const environmentLabels = {unmarked: '环境未标记', development: '开发环境', test: '测试环境', staging: '预发布环境', production: '正式环境'};
assert(environmentLabels[expectedEnvironment], 'expected environment must be an explicit public label');
const client = await new MongoClient(uri).connect(), db = client.db(database);
const {createIndexes} = await import('../scripts/mongo.mjs'); await createIndexes(db);
const hello = await db.admin().command({hello: 1}); assert(hello.setName && hello.isWritablePrimary, 'a writable replica set is required');
const listener = createServer(); await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const base = 'http://127.0.0.1:' + port;
// Synthetic, process-local values prove that arbitrary runtime environment data
// is not rendered, and cannot replace the build-time public identity.
const privateCanary = 'private-synthetic-' + randomUUID(), invalidPublicCanary = 'runtime-synthetic-' + randomUUID();
const serverLog = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root, env: {PATH: process.env.PATH || '', MONGODB_URI: uri, MONGODB_DB: database, NEXT_TELEMETRY_DISABLED: '1', TAPROOM_PRIVATE_TEST_MARKER: privateCanary, APP_DEPLOYMENT_ENV: invalidPublicCanary, NEXT_PUBLIC_TAPROOM_BUILD_COMMIT: invalidPublicCanary}, stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
const cases = [], browserErrors = [], externalRequests = [], leakedResponses = [], responseChecks = [], screenshots = [], responsiveChecks = [], focusChecks = [], reducedMotionChecks = [], disabledContrastChecks = [];
const names = {owner: 'ux_owner_' + randomUUID().slice(0, 8), staff: 'ux_staff_' + randomUUID().slice(0, 8)};
const passwords = {owner: randomUUID(), initial: randomUUID(), changed: randomUUID()};
const pages = [
  ['catalog', '订购资料工作表', '订购资料工作表'], ['posters', '海报设计', '每日上新海报'], ['taps', '酒头', '酒头一览'],
  ['boards', '黑板', '四块黑板'], ['stock', '库存', '冷库库存'], ['count', '周盘点', '每周盘点'], ['reports', '营业日报', '营业日报'],
  ['suppliers', '供应商', '供应商管理'], ['beers', '酒款资料库', '酒款资料库'], ['pricing', '酒价计算与录入', '酒价计算与录入'], ['feedback', '问题反馈', '问题反馈'],
  ['assistant', '上下枪助手', '上下枪助手'], ['team', '店员账号', '员工与岗位权限'], ['account', '我的账号', '我的账号'],
];
let browser, owner, staff, currentPage, staffId;
const nav = page => page.getByRole('navigation', {name: '系统导航', exact: true});
const navigationLabel = label => label === '上下枪助手' ? '语音助手' : label;
const entry = (page, label) => nav(page).locator('a,button').filter({hasText: new RegExp('^' + navigationLabel(label) + '(?:\\d+)?$')});
const identity = page => page.locator('[aria-label="版本与构建信息"]');
async function until(run, message, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {try {if (await run()) return;} catch (error) {last = error;} await new Promise(resolve => setTimeout(resolve, 100));}
  throw Error(message + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const started = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS developer UI: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
}
async function newPage() {
  const context = await browser.newContext({baseURL: base, viewport: {width: 1440, height: 1000}});
  await context.route('**/*', route => {
    const url = route.request().url();
    if (/^https?:/.test(url) && !url.startsWith(base + '/')) {externalRequests.push(new URL(url).origin); return route.abort('blockedbyclient');}
    return route.continue();
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => browserErrors.push(error.message));
  page.on('response', response => {
    if (!response.url().startsWith(base + '/') || !/javascript|json|text\//.test(response.headers()['content-type'] || '')) return;
    responseChecks.push(response.text().then(text => {if (text.includes(privateCanary) || text.includes(invalidPublicCanary)) leakedResponses.push(new URL(response.url()).pathname);}).catch(() => {}));
  });
  return page;
}
async function api(page, pathname, method = 'GET', body) {
  return page.evaluate(async ({pathname, method, body}) => {
    const response = await fetch(pathname, {method, headers: {'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID()}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    return {status: response.status, body: await response.json()};
  }, {pathname, method, body});
}
async function login(page, username, password) {
  currentPage = page; await page.goto('/'); await page.getByRole('button', {name: '登录', exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: '创建管理员并开始测试', exact: true}).count(), 0);
  await page.getByLabel('账号', {exact: true}).fill(username); await page.getByLabel('密码', {exact: true}).fill(password);
  const pending = page.waitForResponse(response => response.url() === base + '/api/auth' && response.request().method() === 'POST');
  await page.getByRole('button', {name: '登录', exact: true}).click(); assert.equal((await pending).status(), 200);
}
async function navigate(page, label, heading) {
  currentPage = page; await page.bringToFront(); await entry(page, label).click();
  if (label === '上下枪助手') {
    await page.locator('#assistant-demand').waitFor();
    const details=page.locator('details.assistant-local-tools');
    if(!await details.evaluate(element=>element.open))await details.locator('summary').click();
    await page.locator('#tc-demand').waitFor();
  }
  else await page.getByRole('heading', {name: heading, exact: true}).first().waitFor();
  await until(async () => (await nav(page).locator('[aria-current="page"]').innerText()).replace(/\s/g, '').replace(/\d+$/, '') === navigationLabel(label), 'selected navigation is ' + label);
}
async function assertIdentity(page, pageLabel) {
  const item = identity(page); await item.waitFor(); assert.equal(await item.count(), 1, pageLabel + ': one identity');
  assert.equal(await item.getAttribute('data-app-version'), version); assert.equal(await item.getAttribute('data-build-commit'), sourceCommit);
  assert.equal(await item.getAttribute('data-build-state'), expectedSourceState); assert.equal(await item.getAttribute('data-deployment-environment'), expectedEnvironment);
  for (const [selector, text] of [['.build-identity-version', 'V' + version], ['.build-identity-environment', environmentLabels[expectedEnvironment]]]) {
    const label = item.locator(selector); assert.equal((await label.innerText()).trim(), text);
    const bounds = await label.boundingBox(); assert(bounds && bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= page.viewportSize().width + 1 && bounds.y + bounds.height <= page.viewportSize().height + 1, pageLabel + ': public build label is visible in the viewport');
  }
  const summary = item.locator('summary'); assert.match(await summary.innerText(), new RegExp(sourceCommit.slice(0, 12)));
  const commitBounds = await summary.boundingBox(); assert(commitBounds && commitBounds.x >= -1 && commitBounds.y >= -1 && commitBounds.x + commitBounds.width <= page.viewportSize().width + 1 && commitBounds.y + commitBounds.height <= page.viewportSize().height + 1, pageLabel + ': commit summary is visible in the viewport');
  const text = await page.content(); assert(!text.includes(privateCanary) && !text.includes(invalidPublicCanary), pageLabel + ': no runtime environment marker in HTML');
}
async function assertLayout(page, label) {
  const geometry = await page.evaluate(() => ({document: document.documentElement.scrollWidth, viewport: innerWidth}));
  assert(geometry.document <= geometry.viewport, label + ': document horizontal overflow ' + JSON.stringify(geometry));
  responsiveChecks.push({page: label, width: page.viewportSize().width, ...geometry});
}
async function moduleReady(page, slug) {
  if (slug === 'posters') {await page.locator('.poster-loading').waitFor({state: 'hidden'}); await until(async () => await page.locator('.poster-rendering').count() === 0, 'poster preview finishes rendering');}
  if (slug === 'catalog') await until(async () => await page.locator('textarea').evaluateAll(inputs => inputs.some(input => input.value === '正常人')), 'shared worksheet master row renders');
  if (slug === 'team') await page.getByRole('heading', {name: '员工列表', exact: true}).waitFor();
  if (slug === 'account') await page.getByText(new RegExp('登录账号：' + names.owner)).waitFor();
  if (slug === 'feedback') await page.getByLabel('你刚才做了什么？', {exact: true}).waitFor();
}
async function capture(page, filename, label) {
  assert(await page.locator('input[type="password"]').evaluateAll(inputs => inputs.every(input => !input.value)), 'screenshots exclude filled password forms');
  await page.evaluate(async () => {await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode().catch(() => {}))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));});
  const bytes = await page.screenshot({path: path.join(evidence, filename), fullPage: true, animations: 'disabled'});
  screenshots.push({file: filename, page: label, route: new URL(page.url()).pathname + new URL(page.url()).search, viewport: page.viewportSize(), sha256: createHash('sha256').update(bytes).digest('hex'), sourceCommit, buildId, nativeChromiumScreenshot: true, imageEdits: false});
}
async function tabTo(page, target, label) {
  for (let count = 0; count < 100; count++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate(element => element === document.activeElement)) {
      const style = await target.evaluate(element => {const computed = getComputedStyle(element); return {outline: computed.outlineStyle, width: parseFloat(computed.outlineWidth), shadow: computed.boxShadow, focusVisible: element.matches(':focus-visible')};});
      assert(style.focusVisible && (style.width >= 2 && style.outline !== 'none' || style.shadow !== 'none'), label + ': keyboard focus is visibly marked'); focusChecks.push({target: label, ...style}); return;
    }
  }
  throw Error('Keyboard could not reach ' + label);
}
async function assertNavFocusContained(page, target, label) {
  const geometry = await target.evaluate(element => {
    const box = element.getBoundingClientRect(), area = element.closest('nav').getBoundingClientRect(), style = getComputedStyle(element), extent = parseFloat(style.outlineWidth) + Math.max(0, parseFloat(style.outlineOffset));
    return {left: box.left - extent, right: box.right + extent, top: box.top - extent, bottom: box.bottom + extent, navLeft: area.left, navRight: area.right, navTop: area.top, navBottom: area.bottom};
  });
  assert(geometry.left >= geometry.navLeft - 1 && geometry.right <= geometry.navRight + 1 && geometry.top >= geometry.navTop - 1 && geometry.bottom <= geometry.navBottom + 1, label + ': visible focus outline fits the scrolling navigation: ' + JSON.stringify(geometry));
  focusChecks.push({target: label, ...geometry});
}
async function businessSnapshot() {
  return Object.fromEntries(await Promise.all(['store_meta', 'beers', 'kegs', 'tap_sessions', 'keg_events', 'idempotency_requests'].map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}
const cssSeconds = value => Math.max(...value.split(',').map(part => parseFloat(part) / (part.trim().endsWith('ms') ? 1000 : 1)));

try {
  await until(async () => {if (server.exitCode !== null) throw Error('Next child exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'production server ready', 30000);
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
  owner = await newPage(); staff = await newPage();
  await scenario('first setup and initialized login retain the public build identity without repeating initialization', async () => {
    currentPage = owner; await owner.goto('/'); await owner.getByRole('button', {name: '创建管理员并开始测试', exact: true}).waitFor();
    // The original login banner/form is a naturally scrolling page. Its build
    // identity must be reachable; authenticated module identity stays in view.
    await identity(owner).scrollIntoViewIfNeeded();
    await assertIdentity(owner, '首次设置'); await capture(owner, 'login-setup-desktop.png', '首次设置');
    await owner.getByLabel('账号', {exact: true}).fill(names.owner); await owner.getByLabel('密码', {exact: true}).fill(passwords.owner);
    await owner.getByRole('button', {name: '创建管理员并开始测试', exact: true}).click(); await nav(owner).waitFor(); await assertIdentity(owner, '系统根入口');
    await owner.getByRole('button', {name: '退出登录', exact: true}).click(); await login(owner, names.owner, passwords.owner); await nav(owner).waitFor();
    assert.equal(await db.collection('users').countDocuments(), 1); assert.equal((await api(owner, '/api/auth')).body.setup, false);
  });
  await scenario('employee first password change and permission-filtered navigation remain enforced', async () => {
    const created = await api(owner, '/api/team', 'POST', {name: '界面验收员工（虚构）', username: names.staff, password: passwords.initial, templateId: 'staff', allow: [], deny: []});
    assert.equal(created.status, 200); staffId = created.body.id;
    await login(staff, names.staff, passwords.initial); await staff.waitForURL('**/account'); await nav(staff).waitFor();
    assert.equal(await nav(staff).locator('a,button').count(), 1); assert.equal((await api(staff, '/api/store')).status, 403);
    await staff.setViewportSize({width: 390, height: 844}); await assertIdentity(staff, '首次改密'); await assertLayout(staff, '首次改密'); await capture(staff, 'first-password-narrow.png', '员工首次改密');
    await staff.getByLabel('当前密码', {exact: true}).fill(passwords.initial); await staff.getByLabel('新密码', {exact: true}).fill(passwords.changed); await staff.getByLabel('再次输入新密码', {exact: true}).fill(passwords.changed);
    await staff.getByRole('button', {name: '修改密码', exact: true}).click(); await staff.getByRole('status').filter({hasText: '密码已修改'}).waitFor();
    assert.equal((await api(staff, '/api/account')).status, 401); await login(staff, names.staff, passwords.changed); await nav(staff).waitFor();
    assert.equal((await db.collection('users').findOne({_id: staffId})).mustChangePassword, false);
    for (const label of ['店员账号', '订购资料工作表', '供应商', '营业日报']) assert.equal(await entry(staff, label).count(), 0);
    await navigate(staff, '上下枪助手', '上下枪助手'); await assertIdentity(staff, '员工助手');
  });
  await scenario('all thirteen desktop modules show the same full version, commit and environment without changing business data', async () => {
    currentPage = owner; let state = await api(owner, '/api/store'); const day = state.body.state.businessDay;
    state = await api(owner, '/api/store', 'POST', {type: 'receive', revision: state.body.revision, payload: {beerId: 'fixed-normal', slot: 'A1', count: 2, liters: 20, produced: day, arrived: day, expires: '2099-01-01'}}); assert.equal(state.status, 200);
    state = await api(owner, '/api/store', 'POST', {type: 'mount', revision: state.body.revision, payload: {kegId: 'K-000001', tap: 1, scannedCode: 'K-000001', connectionConfirmed: true}}); assert.equal(state.status, 200);
    const before = await businessSnapshot(); await owner.goto('/'); await nav(owner).waitFor(); await assertIdentity(owner, '根入口桌面'); await capture(owner, '00-system-root-desktop.png', '系统根入口 / 酒头');
    for (const [index, [slug, label, heading]] of pages.entries()) {
      await navigate(owner, label, heading); await moduleReady(owner, slug); await assertIdentity(owner, label); await assertLayout(owner, label);
      await capture(owner, String(index + 1).padStart(2, '0') + '-' + slug + '-desktop.png', label);
    }
    assert.deepEqual(await businessSnapshot(), before);
  });
  await scenario('all thirteen phone modules retain visible identity and contained content, including key 320px views', async () => {
    await owner.setViewportSize({width: 390, height: 844}); await owner.goto('/'); await nav(owner).waitFor(); await assertIdentity(owner, '根入口窄屏'); await capture(owner, '14-system-root-narrow.png', '系统根入口 / 酒头');
    for (const [slug, label, heading] of pages) {
      await navigate(owner, label, heading); await moduleReady(owner, slug); await assertIdentity(owner, label + '窄屏'); await assertLayout(owner, label + '窄屏');
      const selected = nav(owner).locator('[aria-current="page"]');
      await until(async () => selected.evaluate(element => {const box = element.getBoundingClientRect(), area = element.parentElement.getBoundingClientRect(); return box.left >= area.left - 1 && box.right <= area.right + 1;}), label + ': selected phone entry is visible');
      await capture(owner, 'mobile-' + slug + '.png', label);
    }
    await owner.setViewportSize({width: 320, height: 740});
    for (const [label, heading] of [['酒头', '酒头一览'], ['上下枪助手', '上下枪助手'], ['我的账号', '我的账号'], ['店员账号', '员工与岗位权限']]) {await navigate(owner, label, heading); await assertIdentity(owner, label + '320px'); await assertLayout(owner, label + '320px');}
    await capture(owner, 'team-320.png', '店员账号 320px');
  });
  await scenario('keyboard users can navigate, reveal the full commit and return focus after closing a business dialog', async () => {
    currentPage = owner; await owner.setViewportSize({width: 1440, height: 1000}); await owner.goto('/'); await nav(owner).waitFor();
    const summary = identity(owner).locator('summary'); await tabTo(owner, summary, '构建详情'); await owner.keyboard.press('Enter');
    await identity(owner).locator('.build-identity-full-commit').waitFor(); assert.equal((await identity(owner).locator('.build-identity-full-commit').innerText()).trim(), sourceCommit); await owner.keyboard.press('Enter');
    await tabTo(owner, entry(owner, '我的账号'), '桌面最后一项账号导航'); await assertNavFocusContained(owner, entry(owner, '我的账号'), '桌面最后一项账号导航'); await assertIdentity(owner, '桌面导航滚至末项');
    await owner.keyboard.press('Enter'); await owner.getByRole('heading', {name: '我的账号', exact: true}).waitFor(); await assertIdentity(owner, '键盘进入账号页');
    await tabTo(owner, entry(owner, '库存'), '库存导航'); await owner.keyboard.press('Enter'); await owner.getByRole('heading', {name: '冷库库存', exact: true}).waitFor();
    const receive = owner.getByRole('button', {name: '酒桶入库', exact: true}); await tabTo(owner, receive, '酒桶入库'); await owner.keyboard.press('Enter');
    const dialog = owner.getByRole('dialog'); await dialog.waitFor();
    for (let index = 0; index < 18; index++) {await owner.keyboard.press('Tab'); assert(await dialog.evaluate(element => element.contains(document.activeElement)), 'business dialog traps keyboard focus');}
    const closeStarted = Date.now(); await owner.keyboard.press('Escape'); await dialog.waitFor({state: 'hidden'});
    await until(async () => receive.evaluate(element => element === document.activeElement), 'focus returns to the opener after the dialog unmounts', 1000);
    focusChecks.push({target: '关闭入库弹窗返回原按钮', milliseconds: Date.now() - closeStarted});
    await capture(owner, 'keyboard-focus-desktop.png', '键盘焦点');
    await owner.setViewportSize({width: 1024, height: 800}); await owner.goto('/'); await nav(owner).waitFor();
    const longLabel = entry(owner, '订购资料工作表');
    const textBounds = await longLabel.evaluate(element => {
      const text = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      if (!text) return null;
      const range = document.createRange(); range.selectNodeContents(text); const name = range.getBoundingClientRect(), box = element.getBoundingClientRect();
      return {left: name.left, right: name.right, itemLeft: box.left, itemRight: box.right, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth};
    });
    assert(textBounds && textBounds.left >= textBounds.itemLeft - 1 && textBounds.right <= textBounds.itemRight + 1 && textBounds.scrollWidth <= textBounds.clientWidth, '190px sidebar displays the complete long navigation label');
    await tabTo(owner, entry(owner, '我的账号'), '1024px最后一项账号导航'); await assertNavFocusContained(owner, entry(owner, '我的账号'), '1024px最后一项账号导航'); await assertIdentity(owner, '1024px侧栏末项焦点'); await assertLayout(owner, '1024px侧栏');
    await capture(owner, 'keyboard-sidebar-1024.png', '1024px 侧栏焦点'); await owner.setViewportSize({width: 1440, height: 1000});
  });
  await scenario('reduced motion disables transitions and hover movement while ordinary navigation stays usable', async () => {
    await owner.emulateMedia({reducedMotion: 'reduce'}); await owner.goto('/'); await nav(owner).waitFor(); assert(await owner.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
    const card = owner.locator('.tap-card').first(); await card.hover();
    for (const [label, locator] of [['酒头卡片', card], ['导航', entry(owner, '库存')], ['反馈入口', owner.getByTestId('feedback-widget-trigger')]]) {
      const style = await locator.evaluate(element => {const c = getComputedStyle(element); return {transition: c.transitionDuration, animation: c.animationDuration, transform: c.transform};});
      assert(cssSeconds(style.transition) <= 0.001 && cssSeconds(style.animation) <= 0.001, label + ': reduced animation duration');
      if (label === '酒头卡片') assert.equal(style.transform, 'none'); reducedMotionChecks.push({target: label, ...style});
    }
    assert.equal(await owner.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
    await navigate(owner, '上下枪助手', '上下枪助手'); await assertIdentity(owner, '减少动态效果'); await capture(owner, 'reduced-motion-assistant.png', '减少动态效果 / 助手');
  });
  await scenario('live permission reduction hides operation entries and keeps the public identity accessible', async () => {
    const user = await db.collection('users').findOne({_id: staffId});
    const result = await api(owner, '/api/team', 'PATCH', {action: 'grant', userId: staffId, version: user.permissionVersion, name: user.displayName, templateId: 'readonly', allow: ['inventory.view', 'beer.view'], deny: []}); assert.equal(result.status, 200);
    currentPage = staff; await staff.bringToFront(); await staff.getByRole('button', {name: '刷新数据', exact: true}).click();
    await until(async () => await staff.locator('.assistant-local-tools').count() === 0, 'revoked local execution disappears');
    assert.equal(await entry(staff, '上下枪助手').count(),1,'general entry remains for authorized view modules');
    assert.equal(await staff.locator('#tc-demand').count(), 0); assert.equal((await api(staff, '/api/tap-control')).status, 403); assert.equal((await api(staff, '/api/team')).status, 403);
    await assertIdentity(staff, '只读账号'); await navigate(staff, '库存', '冷库库存'); const disabled = staff.getByRole('button', {name: '酒桶入库', exact: true}); assert(await disabled.isDisabled());
    const colors = await disabled.evaluate(element => {const c = getComputedStyle(element); return {foreground: c.color, background: c.backgroundColor, opacity: Number(c.opacity)};});
    const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(channel => {const value = channel / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;}).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const light = luminance(colors.foreground), background = luminance(colors.background), ratio = (Math.max(light, background) + 0.05) / (Math.min(light, background) + 0.05);
    assert(colors.opacity >= 0.99 && ratio >= 4.5, 'disabled action remains legible with at least 4.5:1 actual CSS contrast'); disabledContrastChecks.push({...colors, ratio});
  });
  await scenario('public pages and browser responses expose no arbitrary runtime environment markers or external requests', async () => {
    await Promise.all(responseChecks); assert.deepEqual(leakedResponses, []); assert.deepEqual(externalRequests, []); assert.deepEqual(browserErrors, []);
    assert.equal((await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), buildId);
  });
} catch (error) {
  if (currentPage) {await currentPage.screenshot({path: path.join(evidence, 'failure.png'), fullPage: true}).catch(() => {}); await writeFile(path.join(evidence, 'failure-aria.txt'), await currentPage.locator('body').ariaSnapshot().catch(() => 'Unavailable'), {mode: 0o600});}
  console.error(error.stack); process.exitCode = 1;
} finally {
  const chromiumVersion = browser?.version(); await browser?.close(); server.kill('SIGTERM');
  await new Promise(resolve => {if (server.exitCode !== null) resolve(); else {server.once('exit', resolve); setTimeout(() => {server.kill('SIGKILL'); resolve();}, 5000).unref();}}); serverLog.end();
  assert(/^taproom_developer_ui_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); await client.close();
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify({schema: 'taproom-developer-experience-ui-v1', createdAt: new Date().toISOString(), sourceCommit, buildId, testSha256, version, expectedEnvironment, expectedSourceState, database, chromium: chromiumVersion, cases, screenshots, responsiveChecks, focusChecks, reducedMotionChecks, disabledContrastChecks, browserErrors, externalRequests, leakedResponses, syntheticEnvironmentCanaries: 2, cleanedUp: true, limitations: ['New developer experience scenarios; this does not replace or claim a rerun of the historical 59 browser cases.', 'Only synthetic cloud MongoDB data and Chromium desktop, 390px and selected 320px views; no user Mac, real database, physical phone or assistive technology was tested.', 'Before screenshots are copied historical evidence from 79d740a/build yDVyuhYm75pk5AYjUCTUc. This after run uses a different random synthetic fixture and is not a pixel-identical comparison.', 'No real model, paid request, transcription, OCR, user configuration, or actual environment secret was loaded. Runtime environment leak probes use generated synthetic markers only.']}, null, 2), {mode: 0o600});
  console.log(`Developer experience UI: ${cases.filter(item => item.status === 'passed').length} passed, ${cases.filter(item => item.status === 'failed').length} failed. Evidence: ${evidence}. Disposable database dropped.`);
}
