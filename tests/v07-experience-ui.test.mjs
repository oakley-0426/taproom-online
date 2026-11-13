// Browser acceptance for the experience-refinement branch. Synthetic data only.
// Exports a TEST-PROCESS fetch harness; importing this file does not run the suite.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, execFile as execFileCallback} from 'node:child_process';
import {createRequire} from 'node:module';
import {promisify} from 'node:util';
import {createServer as createHttpServer} from 'node:http';
import {createServer as createTcpServer} from 'node:net';
import {createWriteStream} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {MongoClient} from 'mongodb';

/** Official response envelope, with explicitly synthetic model output. */
export function syntheticToolResponse(name, args, id = 'synthetic-call') {
  return {choices: [{index: 0, finish_reason: 'tool_calls', message: {role: 'assistant', content: null, tool_calls: [{id, type: 'function', function: {name, arguments: JSON.stringify(args)}}]}}]};
}

/**
 * Only the test Node process receives --import preloadPath. Production code has
 * no test provider switch or arbitrary model URL. Requests to fixed official
 * TokenHub URLs are intercepted BEFORE DNS/socket access and forwarded to this
 * loopback harness without authorization headers. All other external fetches
 * fail. Callers must still supply explicit synthetic-only runtime settings.
 */
export async function startSyntheticSystemModelHarness({evidenceDirectory, responder} = {}) {
  assert(evidenceDirectory, 'an explicit ignored test output directory is required');
  const directory = path.resolve(evidenceDirectory);
  assert(directory.includes(path.sep + 'outputs' + path.sep), 'test preload must stay in ignored outputs');
  await mkdir(directory, {recursive: true});
  const requests = [], errors = [];
  let respond = responder || (() => ({status: 503, body: {error: {code: 'synthetic_fixture_not_selected'}}}));
  const server = createHttpServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/model') {response.writeHead(404); response.end(); return;}
      let raw = ''; for await (const chunk of request) {raw += chunk; if (Buffer.byteLength(raw) > 2_000_000) throw Error('synthetic model fixture request too large');}
      const value = JSON.parse(raw);
      assert(['https://tokenhub.tencentmaas.com/v1/chat/completions', 'https://tokenhub-intl.tencentmaas.com/v1/chat/completions'].includes(value.target));
      const record = {target: value.target, body: JSON.parse(value.body), receivedAt: Date.now()}; requests.push(record);
      const result = await respond(record);
      if (response.destroyed) return;
      response.writeHead(result.status || 200, {'Content-Type': 'application/json'}); response.end(JSON.stringify(result.body));
    } catch (error) {
      errors.push(error.message); if (!response.destroyed) {response.writeHead(500, {'Content-Type': 'application/json'}); response.end(JSON.stringify({error: {code: 'synthetic_harness_error'}}));}
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/model';
  const preloadPath = path.join(directory, 'synthetic-model-fetch-preload.mjs');
  const source = `// Generated test-only preload. Never loaded by production startup.\nconst nativeFetch = globalThis.fetch;\nconst endpoint = process.env.TAPROOM_SYNTHETIC_MODEL_HARNESS_URL;\nif (!endpoint || new URL(endpoint).hostname !== '127.0.0.1') throw Error('Explicit loopback synthetic model harness required');\nconst official = new Set(['https://tokenhub.tencentmaas.com/v1/chat/completions','https://tokenhub-intl.tencentmaas.com/v1/chat/completions']);\nglobalThis.fetch = async function syntheticModelFetch(input, options = {}) {\n  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;\n  if (official.has(url)) {\n    const body = options.body === undefined && input instanceof Request ? await input.clone().text() : options.body;\n    if (typeof body !== 'string') throw Error('Synthetic model harness requires JSON text');\n    return nativeFetch(endpoint, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target:url,body}),signal:options.signal,redirect:'error'});\n  }\n  const parsed = new URL(url);\n  if (['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)) return nativeFetch(input,options);\n  throw Error('External fetch blocked by explicit synthetic model test preload');\n};\n`;
  await writeFile(preloadPath, source, {mode: 0o600});
  return {preloadPath, environment: {TAPROOM_SYNTHETIC_MODEL_HARNESS_URL: endpoint}, requests, errors, setResponder: next => {respond = next;}, close: () => new Promise(resolve => {server.close(resolve); server.closeAllConnections();})};
}

async function runExperienceTests() {
  const require = createRequire(import.meta.url), execFile = promisify(execFileCallback);
  const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const uri = process.env.MONGODB_URI;
  assert(uri && new URL(uri).hostname === '127.0.0.1', 'explicit synthetic loopback MongoDB required');
  const database = 'taproom_v07_experience_' + randomUUID().replaceAll('-', '');
  const evidence = path.resolve(process.env.EXPERIENCE_UI_EVIDENCE_DIR || path.join(root, 'docs/v0.7-experience/screenshots/after'));
  const raw = path.resolve(process.env.EXPERIENCE_UI_RESULTS_DIR || path.join(root, 'outputs/v0.7-experience/experience-ui'));
  await mkdir(evidence, {recursive: true}); await mkdir(raw, {recursive: true});
  const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
  assert.notEqual(buildId, 'qvf4bhhKkxwREFbWR3-Uc', 'do not accept the old delivery build as the new experience');
  if (process.env.EXPECTED_BUILD_ID) assert.equal(buildId, process.env.EXPECTED_BUILD_ID);
  const sourceCommit = (await execFile('git', ['rev-parse', 'HEAD'], {cwd: root})).stdout.trim();
  const sourceState = (await execFile('git', ['status', '--porcelain'], {cwd: root})).stdout.trim() ? 'dirty' : 'clean';
  const testSha256 = createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
  const client = await new MongoClient(uri).connect(), db = client.db(database);
  const {createIndexes} = await import('../scripts/mongo.mjs'); await createIndexes(db);
  const hello = await db.admin().command({hello: 1}); assert(hello.isWritablePrimary && hello.setName, 'real writable replica set required');
  const cases = [], screenshots = [], browserErrors = [], hydrationErrors = [], externalRequests = [], contexts = [], servers = [], navigationChecks = [], journeyChecks = [], geometryChecks = [];
  const identities = Object.fromEntries(['owner', 'staff', 'readonly', 'inventoryonly', 'noaccess'].map(kind => [kind, {username: 'experience_' + kind + '_' + randomUUID().slice(0, 8), initialPassword: randomUUID(), password: randomUUID()}]));
  const labels = ['语音助手', '酒价计算与录入', '订购资料工作表', '海报设计', '酒头', '黑板', '库存', '周盘点', '营业日报', '供应商', '酒款资料库', '问题反馈', '店员账号', '我的账号'];
  const navigation = page => page.getByRole('navigation', {name: '系统导航', exact: true});
  const entries = page => navigation(page).locator('a,button');
  let browser, owner, staff, readonly, inventoryonly, noaccess, activeBase, currentPage, harness, modelOwner, cleanedUp = false;
  async function until(run, message, timeout = 20000) {
    const deadline = Date.now() + timeout; let last;
    while (Date.now() < deadline) {try {if (await run()) return;} catch (error) {last = error;} await new Promise(resolve => setTimeout(resolve, 100));}
    throw Error(message + (last ? ': ' + last.message : ''));
  }
  async function scenario(name, run) {
    const started = Date.now(); try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS experience UI: ' + name);}
    catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
  }
  async function startApplication({modelHarness, enableModel = false} = {}) {
    const listener = createTcpServer(); await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve)); const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
    const base = 'http://127.0.0.1:' + port, id = servers.length;
    const log = createWriteStream(path.join(raw, 'server-' + id + '.log'), {mode: 0o600});
    const environment = {PATH: process.env.PATH || '', MONGODB_URI: uri, MONGODB_DB: database, NEXT_TELEMETRY_DISABLED: '1', APP_DEPLOYMENT_ENV: 'test', FEEDBACK_WECOM_ENABLED: 'false'};
    if (modelHarness) Object.assign(environment, modelHarness.environment);
    if (enableModel) {assert(modelHarness, 'enabled models require the external-network-blocking test preload'); Object.assign(environment, {SYSTEM_ASSISTANT_ENABLED: 'true', SYSTEM_ASSISTANT_MODEL_SOURCE: 'research', TENCENT_TOKENHUB_API_KEY: 'synthetic-no-network-marker', TENCENT_RESEARCH_MODEL: 'deepseek/deepseek-v4-flash-vision-exp'});}
    const args = [...(modelHarness ? ['--import', modelHarness.preloadPath] : []), 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)];
    const child = spawn(process.execPath, args, {cwd: root, env: environment, stdio: ['ignore', 'pipe', 'pipe']}); child.stdout.pipe(log); child.stderr.pipe(log); servers.push({child, log, base});
    await until(async () => {if (child.exitCode !== null) throw Error('Next child exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'production application ready', 30000);
    return base;
  }
  async function newPage(base = activeBase, options = {}) {
    const context = await browser.newContext({baseURL: base, viewport: {width: 1440, height: 1000}, ...options}); contexts.push(context);
    await context.route('**/*', route => {const url = route.request().url(); if (/^https?:/.test(url) && !url.startsWith(base + '/')) {externalRequests.push(new URL(url).origin); return route.abort('blockedbyclient');} return route.continue();});
    const page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => browserErrors.push(error.message)); page.on('console', message => {if (message.type() === 'error' && /hydrat|#418/i.test(message.text())) hydrationErrors.push(message.text());}); page.on('dialog', dialog => dialog.accept()); return page;
  }
  async function api(page, pathname, method = 'GET', body, key = randomUUID()) {
    return page.evaluate(async ({pathname, method, body, key}) => {const headers = {'Content-Type': 'application/json', 'Idempotency-Key': key}; if (pathname === '/api/system-assistant' && method !== 'GET') {const account = await (await fetch('/api/account')).json(); headers['X-System-Assistant-User-Id'] = account.user.id; headers['X-System-Assistant-Request-Id'] = key;} const response = await fetch(pathname, {method, headers, ...(body === undefined ? {} : {body: JSON.stringify(body)})}); const text = await response.text(); let value; try {value = JSON.parse(text);} catch {value = text;} return {status: response.status, body: value};}, {pathname, method, body, key});
  }
  async function command(page, type, payload) {const state = await api(page, '/api/store'); const response = await api(page, '/api/store', 'POST', {type, payload, revision: state.body.revision}); assert.equal(response.status, 200, JSON.stringify(response.body)); return response.body;}
  async function login(page, identity, initial = false) {currentPage = page; await page.goto('/'); await page.getByLabel('账号', {exact: true}).fill(identity.username); await page.getByLabel('密码', {exact: true}).fill(initial ? identity.initialPassword : identity.password); await page.getByRole('button', {name: '登录', exact: true}).click(); await navigation(page).waitFor();}
  async function employee(kind, templateId, allow = []) {const response = await api(owner, '/api/team', 'POST', {name: '合成体验' + kind, username: identities[kind].username, password: identities[kind].initialPassword, templateId, allow, deny: []}); assert.equal(response.status, 200); const page = await newPage(); await login(page, identities[kind], true); await page.waitForURL('**/account'); const changed = await api(page, '/api/account', 'PATCH', {currentPassword: identities[kind].initialPassword, newPassword: identities[kind].password}); assert.equal(changed.status, 200); await login(page, identities[kind]); return page;}
  async function snapshot() {return Object.fromEntries(await Promise.all(['store_meta', 'beers', 'purchases', 'kegs', 'tap_sessions', 'keg_events', 'idempotency_requests', 'catalog_research', 'suppliers'].map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));}
  const confirmedJourneyStart='2026-10-05T13:39:37.000Z';
  async function assertJourney(page,label) {
    const journey=page.getByRole('complementary',{name:'开发历程',exact:true});await journey.waitFor();
    await until(async()=>await journey.getAttribute('data-journey-status')==='running','confirmed project journey has hydrated');
    const observation=await journey.evaluate(element=>({now:Date.now(),text:element.querySelector(':scope > span').textContent,startedAt:element.querySelector('time')?.getAttribute('datetime'),title:element.title}));
    assert.equal(observation.startedAt,confirmedJourneyStart);assert.match(observation.title,/2026\/10\/05 21:39:37.*UTC\+8/);assert(!observation.text.includes('第一版'));
    const match=/^项目历程 · 已经过 ([\d,]+) 小时 ([0-5]\d) 分 ([0-5]\d) 秒$/.exec(observation.text);assert(match,observation.text);
    const hours=Number(match[1].replaceAll(',','')),minutes=Number(match[2]),seconds=Number(match[3]),elapsedSeconds=hours*3_600+minutes*60+seconds,currentSeconds=Math.floor((observation.now-Date.parse(confirmedJourneyStart))/1_000);
    assert(elapsedSeconds>=currentSeconds-2&&elapsedSeconds<=currentSeconds,'elapsed seconds use the fixed absolute start and stay within two seconds of the current clock');
    const journeyBounds = await journey.boundingBox(); assert(journeyBounds && journeyBounds.y === 0 && journeyBounds.height === 32 && journeyBounds.x >= 0 && journeyBounds.x + journeyBounds.width <= page.viewportSize().width);
    const textBounds=await journey.locator(':scope > span').boundingBox();assert(textBounds&&textBounds.x>=0&&textBounds.x+textBounds.width<=page.viewportSize().width&&textBounds.height<=24,'journey text fits its unchanged 32px bar on mobile');
    journeyChecks.push({page:label,width:page.viewportSize().width,status:'running',hours,minutes,seconds,elapsedSeconds,startedAt:observation.startedAt,height:journeyBounds.height});
    return {elapsedSeconds,startedAt:observation.startedAt,observedAt:observation.now,text:observation.text};
  }
  async function assertJourneyAndLayout(page, label) {
    await assertJourney(page,label);
    if(page.viewportSize().width>700){
      const caption=page.locator('.system-sidebar .wordmark > span'); await caption.waitFor();
      const captionGeometry=await caption.evaluate(element=>{const range=document.createRange();range.selectNodeContents(element);const box=range.getBoundingClientRect();return {width:box.width,height:box.height,writingMode:getComputedStyle(element).writingMode};});
      assert(captionGeometry.width>=80&&captionGeometry.height<=30&&captionGeometry.writingMode==='horizontal-tb', 'brand caption stays on a horizontal line '+JSON.stringify(captionGeometry));
      geometryChecks.push({page:label,viewportWidth:page.viewportSize().width,caption:captionGeometry});
    }
    const pricingCost=page.getByLabel('进货价格（元）',{exact:true});
    if(await pricingCost.count()){
      const paddingLeft=await pricingCost.evaluate(element=>Number.parseFloat(getComputedStyle(element).paddingLeft));
      assert(paddingLeft>=36,'cost input reserves at least 36px for its currency symbol; got '+paddingLeft);
      geometryChecks.push({page:label,viewportWidth:page.viewportSize().width,costInputPaddingLeft:paddingLeft});
    }
    const feedback=page.getByTestId('feedback-widget-trigger'); await feedback.waitFor();
    assert.match(await feedback.getAttribute('aria-label'),/^反馈问题，\d+条未读$/);
    const feedbackBounds=await feedback.boundingBox(); assert(feedbackBounds&&Math.abs(feedbackBounds.width-46)<.5&&Math.abs(feedbackBounds.height-46)<.5,'feedback launcher stays a compact 46px accessible control');
    if(page.viewportSize().width===390)assert(Math.abs(page.viewportSize().height-feedbackBounds.y-feedbackBounds.height-12)<1,'mobile launcher stays 12px above the viewport bottom');
    if(await pricingCost.count()){
      const primary=await page.getByRole('button',{name:'计算预览',exact:true}).boundingBox();
      assert(primary&&!(primary.x<feedbackBounds.x+feedbackBounds.width&&primary.x+primary.width>feedbackBounds.x&&primary.y<feedbackBounds.y+feedbackBounds.height&&primary.y+primary.height>feedbackBounds.y),'feedback launcher does not cover the calculation action');
    }
    geometryChecks.push({page:label,viewportWidth:page.viewportSize().width,feedbackLauncher:{width:feedbackBounds.width,height:feedbackBounds.height}});
    const dimensions = await page.evaluate(() => ({documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth})); assert(dimensions.documentWidth <= dimensions.viewportWidth, label + ' has no document overflow ' + JSON.stringify(dimensions));
    return dimensions;
  }
  async function capture(page, file, label) {
    currentPage = page; assert.equal((await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim(), buildId);
    assert(await page.locator('input[type="password"]').evaluateAll(inputs => inputs.every(input => !input.value)), 'screenshots exclude filled password forms');
    await page.evaluate(async () => {await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode().catch(() => {}))); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));});
    const dimensions = await assertJourneyAndLayout(page, label);
    const bytes = await page.screenshot({path: path.join(evidence, file), fullPage: true, animations: 'disabled'});
    screenshots.push({file, label, viewport: page.viewportSize(), ...dimensions, buildId, sourceCommit, sourceState, sha256: createHash('sha256').update(bytes).digest('hex'), nativeScreenshot: true, imageEdits: false});
  }
  async function assertNavigation(page, expected, role) {const actual = (await entries(page).allInnerTexts()).map(text => text.replace(/\s/g, '').replace(/\d+$/, '')); assert.deepEqual(actual, expected); navigationChecks.push({role, width: page.viewportSize().width, labels: actual});}
  async function feedbackAccess(page){
    const trigger=page.getByTestId('feedback-widget-trigger'); await trigger.click(); await page.getByTestId('feedback-widget-dialog').waitFor(); assert.equal(await trigger.getAttribute('aria-expanded'),'true');
    await page.getByRole('button',{name:'关闭反馈面板',exact:true}).click(); await page.getByTestId('feedback-widget-dialog').waitFor({state:'hidden'}); await until(async()=>await trigger.getAttribute('aria-expanded')==='false','feedback panel closes without losing the launcher');
  }
  const cost = page => page.getByLabel('进货价格（元）', {exact: true});
  const calculate = page => page.getByRole('button', {name: '计算预览', exact: true}).click();
  const cups = page => page.getByRole('group', {name: '选择门店杯型', exact: true});
  const cup = (page, id) => page.getByRole('radio', {name: new RegExp('^选择 ' + id + ' ')});
  const confirmCup = page => page.getByLabel('已人工核对并确认所选门店杯型', {exact: true});
  const next = page => page.getByRole('button', {name: '下一步：录入信息', exact: true});
  async function freshPricing(page) {currentPage = page; await page.goto('/pricing'); await cost(page).waitFor();}
  async function selectedPricing(page, value = '1520', id = 'C330') {await cost(page).fill(value); await calculate(page); await cup(page, id).check(); await confirmCup(page).check();}
  async function assistant(page) {currentPage = page; await page.goto('/tap-control'); await page.locator('#assistant-demand').waitFor();}
  async function recognize(page, text, expectedStatus = 200) {
    currentPage = page; await page.locator('#assistant-demand').fill(text);
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/system-assistant' && response.request().method() === 'POST' && response.request().postDataJSON().mode === 'recognize');
    await page.getByRole('button', {name: '确认文字并预览', exact: true}).click();
    const response = await pending; assert.equal(response.status(), expectedStatus); return response.json();
  }
  try {
    harness = await startSyntheticSystemModelHarness({evidenceDirectory: path.join(raw, 'model-harness')});
    activeBase = await startApplication({modelHarness: harness}); browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']}); owner = await newPage();
    await scenario('new branch setup and baseline fixtures retain the original complete system and default home', async () => {
      currentPage = owner; await owner.goto('/'); await owner.getByLabel('账号', {exact: true}).fill(identities.owner.username); await owner.getByLabel('密码', {exact: true}).fill(identities.owner.password); await owner.getByRole('button', {name: '创建管理员并开始测试', exact: true}).click(); await navigation(owner).waitFor();
      await command(owner, 'receive', {beerId: 'fixed-normal', count: 2, liters: 20, slot: 'A1', produced: '', expires: '2099-01-01', arrived: '', batch: ''}); await command(owner, 'mount', {kegId: 'K-000001', tap: 1, scannedCode: 'K-000001', connectionConfirmed: true}); await owner.reload(); await owner.getByRole('heading', {name: '酒头一览', exact: true}).waitFor();
      await assertNavigation(owner, labels, 'owner'); await capture(owner, '01-system-desktop.png', '改造后完整系统默认酒头页');
    });
    await scenario('confirmed project journey updates each second and survives refresh and browser timezones with unchanged mobile geometry',async()=>{
      const beforeTick=await assertJourney(owner,'milestone before automatic update');
      await until(async()=>await owner.getByRole('complementary',{name:'开发历程',exact:true}).locator(':scope > span').textContent()!==beforeTick.text,'project journey automatically updates its displayed seconds',3500);
      const before=await assertJourney(owner,'milestone after automatic update');assert(before.elapsedSeconds>beforeTick.elapsedSeconds,'automatic update advances the displayed elapsed seconds');
      await owner.reload();await navigation(owner).waitFor();const after=await assertJourney(owner,'milestone after refresh');assert.equal(after.startedAt,before.startedAt);assert(after.elapsedSeconds>=before.elapsedSeconds&&after.elapsedSeconds-before.elapsedSeconds<=Math.ceil((after.observedAt-before.observedAt)/1_000)+2,'refresh keeps the elapsed time tied to the same project origin');
      for(const timezoneId of ['UTC','America/Los_Angeles','Asia/Tokyo']){const page=await newPage(activeBase,{timezoneId,viewport:{width:390,height:844}});await page.goto('/');await assertJourney(page,'milestone timezone '+timezoneId);if(timezoneId==='UTC'){await page.setViewportSize({width:320,height:844});await assertJourney(page,'milestone narrow 320px');}await page.close();}
    });
    await scenario('pricing first screen has cost and container without a selected cup or beer association', async () => {
      await freshPricing(owner); assert.equal(await owner.getByRole('radio').count(), 0); assert.equal(await owner.getByRole('combobox', {name: '门店杯型', exact: true}).count(), 0); assert.equal(await owner.getByLabel('关联已有酒款', {exact: true}).count(), 0); assert.equal(await owner.getByRole('combobox', {name: '酒款来源', exact: true}).count(), 0);
      assert.equal(await cost(owner).inputValue(), ''); await capture(owner, '02-pricing-first-desktop.png', '先输入进货价与规格，无预选杯型或酒款'); await feedbackAccess(owner);
      await owner.setViewportSize({width:390,height:844}); await capture(owner, '06-pricing-first-390.png', '改造后 酒价计算与录入 390'); await feedbackAccess(owner); await owner.setViewportSize({width:1440,height:1000});
    });
    await scenario('four explicit cup price cards precede membership CAN results and the second step', async () => {
      const before = await snapshot(); await cost(owner).fill('1520'); await calculate(owner); assert.equal(await cups(owner).getByRole('radio').count(), 4); assert.equal(await cups(owner).getByRole('radio', {checked: true}).count(), 0); assert.equal(await owner.getByRole('radio', {name: /C440/}).count(), 0);
      for (const [id, price] of [['C330', '79'], ['C355', '82'], ['C375', '91'], ['C400', '101']]) assert.match(await cup(owner, id).evaluate(element => element.closest('label').textContent), new RegExp('¥\\s*' + price + '(?![0-9])'));
      assert.equal(await owner.getByText('过期会员提档价', {exact: true}).count(), 0); assert.equal(await owner.getByText('易拉罐价', {exact: true}).count(), 0); assert.equal(await owner.getByLabel('关联已有酒款', {exact: true}).count(), 0); await capture(owner, '09-four-cup-prices-unselected.png', '四种杯型价格均无预选');
      await cup(owner, 'C330').check(); await owner.getByLabel('所选杯型价格', {exact: true}).waitFor(); await owner.getByText('过期会员提档价', {exact: true}).waitFor(); await owner.getByText('易拉罐价', {exact: true}).waitFor(); assert(await next(owner).isDisabled()); await capture(owner, '10-selected-cup-dependent-prices.png', '选杯后显示会员与CAN，仍需人工杯型确认');
      await confirmCup(owner).check(); await next(owner).click(); await owner.getByLabel('关联已有酒款', {exact: true}).waitFor(); assert.equal(await owner.getByLabel('关联已有酒款', {exact: true}).inputValue(), ''); await capture(owner, '11-second-step-association.png', '第二步才出现同库关联与新增'); assert.deepEqual(await snapshot(), before);
    });
    await scenario('return cost container and mode changes invalidate the cup selection and confirmation', async () => {
      const before = await snapshot(); await owner.getByRole('button', {name: '返回调整酒价', exact: true}).click(); assert.equal(await cups(owner).count(), 0); assert.equal(await owner.getByLabel('关联已有酒款', {exact: true}).count(), 0);
      await selectedPricing(owner); await cost(owner).fill('1600'); assert.equal(await cups(owner).count(), 0); await calculate(owner); assert.equal(await cups(owner).getByRole('radio', {checked: true}).count(), 0);
      await cup(owner, 'C355').check(); await confirmCup(owner).check(); await owner.getByRole('combobox', {name: '桶规格', exact: true}).selectOption('30L'); assert.equal(await cups(owner).count(), 0); await calculate(owner); assert.equal(await cups(owner).getByRole('radio', {checked: true}).count(), 0);
      await cup(owner, 'C400').check(); await confirmCup(owner).check(); await owner.getByRole('combobox', {name: '定价模式', exact: true}).selectOption('special'); assert.equal(await cups(owner).count(), 0); await owner.getByRole('combobox', {name: '定价模式', exact: true}).selectOption('standard'); await calculate(owner); assert.equal(await cups(owner).getByRole('radio', {checked: true}).count(), 0);
      await cost(owner).fill('629.1'); await calculate(owner); await owner.getByRole('alert').filter({hasText: '有效进货价'}).waitFor(); assert.equal(await cups(owner).count(), 0); assert.deepEqual(await snapshot(), before);
    });
    await scenario('second-step association remains preview only and new beer uses the same shared master without stock', async () => {
      await freshPricing(owner); const before = await snapshot(); await selectedPricing(owner); await next(owner).click(); await owner.getByLabel('关联已有酒款', {exact: true}).selectOption('fixed-normal'); await owner.getByRole('button', {name: '确认本次关联', exact: true}).click(); await owner.getByRole('status').filter({hasText: '关联与价格尚未保存到系统'}).waitFor(); assert.deepEqual(await snapshot(), before);
      await freshPricing(owner); await selectedPricing(owner, '1000', 'C400'); await next(owner).click(); await owner.getByRole('combobox', {name: '酒款来源', exact: true}).selectOption('new'); await owner.getByLabel('酒名', {exact: true}).fill('体验改造合成新酒'); await owner.getByLabel('酒厂', {exact: true}).fill('体验合成酒厂'); await owner.getByRole('button', {name: '保存新酒款主档', exact: true}).click(); await owner.getByRole('status').filter({hasText: '新酒款主档已保存'}).waitFor(); assert.equal(await db.collection('beers').countDocuments(), before.beers.length + 1); assert.deepEqual(await db.collection('kegs').find().sort({_id: 1}).toArray(), before.kegs); const original = await db.collection('beers').findOne({_id: 'fixed-normal'}); assert.deepEqual(original, before.beers.find(beer => beer._id === 'fixed-normal'));
    });
    await scenario('domain view permissions reveal the assistant without granting model or inventory write permission', async () => {
      staff = await employee('staff', 'staff'); readonly = await employee('readonly', 'readonly', ['beer.view']); inventoryonly = await employee('inventoryonly', 'readonly', ['inventory.view']); noaccess = await employee('noaccess', 'readonly');
      await assertNavigation(staff, labels.filter(label => !['订购资料工作表', '营业日报', '供应商', '店员账号'].includes(label)), 'staff'); await assertNavigation(readonly, ['语音助手', '酒价计算与录入', '海报设计', '酒款资料库', '问题反馈', '我的账号'], 'beer-view-only'); await assertNavigation(inventoryonly, ['语音助手', '酒头', '黑板', '库存', '周盘点', '问题反馈', '我的账号'], 'inventory-view-only'); await assertNavigation(noaccess, ['问题反馈', '我的账号'], 'no-domain-view');
      const response = await api(inventoryonly, '/api/store'); assert.equal(response.status, 200); assert.equal((await api(inventoryonly, '/api/store', 'POST', {type: 'receive', revision: response.body.revision, payload: {beerId: 'fixed-normal', liters: 20, count: 1}})).status, 403);
      await freshPricing(readonly); await selectedPricing(readonly); await next(readonly).click(); await until(async()=>readonly.getByRole('option', {name:'新增到酒款资料库',exact:true}).evaluate(element=>element.disabled), 'read-only new master option is disabled');
      const readonlyState=await api(readonly,'/api/store'); assert.equal((await api(readonly,'/api/store','POST',{type:'beerSave',revision:readonlyState.body.revision,payload:{name:'禁止只读新增',brewery:'合成'}})).status,403);
    });
    await scenario('unconfigured main assistant reports actual 503 and does not substitute local recognition or send upstream', async () => {
      await assistant(owner); const before = await snapshot(), calls = harness.requests.length;
      const context = await api(owner, '/api/system-assistant'); assert.equal(context.status, 200); assert.equal(context.body.capabilities.text, false); assert.equal(context.body.capabilities.model.configured, false);
      await owner.getByRole('status').filter({hasText: '模型服务未配置或当前账号无调用权限'}).waitFor(); await owner.locator('#assistant-demand').fill('打开库存'); assert(await owner.getByRole('button', {name: '确认文字并预览', exact: true}).isDisabled());
      const response = await api(owner, '/api/system-assistant', 'POST', {mode: 'recognize', text: '打开库存'}); assert.equal(response.status, 503); assert.equal(harness.requests.length, calls); assert.deepEqual(await snapshot(), before);
      await owner.locator('#assistant-demand').fill(''); await owner.locator('#assistant-tab-audio').click(); await capture(owner, '03-voice-desktop.png', '未配置统一助手明确不可用，未录音或调用腾讯');
    });
    await scenario('all full-system pages retain the same confirmed project journey without hydration or 390px overflow', async () => {
      await owner.goto('/'); await navigation(owner).waitFor(); const before = await snapshot();
      const headings = {'订购资料工作表': '订购资料工作表', '海报设计': '每日上新海报', '酒头': '酒头一览', '黑板': '四块黑板', '库存': '冷库库存', '周盘点': '每周盘点', '营业日报': '营业日报', '供应商': '供应商管理', '酒款资料库': '酒款资料库', '问题反馈': '问题反馈', '店员账号': '员工与岗位权限', '我的账号': '我的账号'};
      for (const width of [1440, 390]) {
        await owner.setViewportSize({width, height: width === 390 ? 844 : 1000});
        for (const label of labels) {
          currentPage = owner; await entries(owner).filter({hasText: new RegExp('^' + label + '(?:\\d+)?$')}).click();
          if (label === '语音助手') await owner.locator('#assistant-demand').waitFor(); else if (label === '酒价计算与录入') await cost(owner).waitFor(); else await owner.getByRole('heading', {name: headings[label], exact: true}).first().waitFor();
          if (label === '订购资料工作表') await until(async () => owner.locator('textarea').evaluateAll(inputs => inputs.some(input => input.value === '正常人')), 'worksheet master rows ready');
          if (label === '海报设计') {await owner.locator('.poster-loading').waitFor({state: 'hidden'}); await until(async () => await owner.locator('.poster-rendering').count() === 0, 'poster canvas ready');}
          await owner.evaluate(() => scrollTo(0, 0)); await assertJourneyAndLayout(owner, label + ' ' + width); await assertNavigation(owner, labels, 'owner');
          const file = width === 1440 && label === '订购资料工作表' ? '04-worksheet-desktop.png' : width === 390 ? {'酒头': '05-system-390.png', '语音助手': '07-voice-390.png', '酒款资料库': '08-beer-library-390.png'}[label] : undefined;
          if (file) {if (label === '语音助手') await owner.locator('#assistant-tab-audio').click(); await capture(owner, file, '改造后 ' + label + ' ' + width);}
        }
      }
      assert.deepEqual(await snapshot(), before);
      await freshPricing(owner); await cost(owner).fill('1520'); await calculate(owner); assert.equal(await cups(owner).getByRole('radio', {checked: true}).count(), 0); await cup(owner, 'C330').check(); await capture(owner, '13-pricing-cards-390.png', '390px四杯价格卡与选杯后的关联价格');
      await owner.setViewportSize({width: 1440, height: 1000});
    });
    await scenario('synthetic model tool calls navigate and query through the real restricted production route', async () => {
      const modelBase = await startApplication({modelHarness: harness, enableModel: true}); modelOwner = await newPage(modelBase); await login(modelOwner, identities.owner); await assistant(modelOwner);
      harness.setResponder(() => ({status: 200, body: syntheticToolResponse('navigate', {page: 'pricing'})})); const before = await snapshot(); const route = new URL(modelOwner.url()).pathname;
      const navigationResult = await recognize(modelOwner, '打开酒价计算页面'); assert.equal(navigationResult.navigation.href, '/pricing'); assert.equal(new URL(modelOwner.url()).pathname, route, 'navigation suggestions do not navigate without a click'); assert.equal(await modelOwner.getByRole('button', {name: '确认执行', exact: true}).count(), 0); assert.deepEqual(await snapshot(), before);
      await modelOwner.getByRole('region', {name: '页面建议', exact: true}).getByRole('link', {name: '酒价计算与录入', exact: true}).click(); await cost(modelOwner).waitFor();
      await assistant(modelOwner); harness.setResponder(() => ({status: 200, body: syntheticToolResponse('query_inventory', {kegId: 'K-000001'})})); const queried = await recognize(modelOwner, '查询 K-000001 当前状态'); assert.equal(queried.query.result.total, 1); assert.equal(queried.query.result.rows[0].id, 'K-000001'); assert.equal(queried.query.result.rows[0].tap, 1); await modelOwner.getByRole('region', {name: '查询结果', exact: true}).waitFor(); assert.deepEqual(await snapshot(), before);
      assert(harness.requests.every(request => request.target === 'https://tokenhub.tencentmaas.com/v1/chat/completions'));
    });
    await scenario('non-tap model write has zero preview effects and one confirmed shared-master transaction despite replays', async () => {
      await assistant(modelOwner); harness.setResponder(() => ({status: 200, body: syntheticToolResponse('create_beer', {name: '模型工具合成新酒', brewery: '模型合成酒厂'})}));
      const before = await snapshot(), audits = await db.collection('permission_audit').countDocuments(); const proposal = (await recognize(modelOwner, '新增酒款：模型合成酒厂的模型工具合成新酒')).proposal; assert(proposal?.token && proposal.tool === 'create_beer'); assert.equal(proposal.command.type, 'beerSave'); assert.deepEqual(await snapshot(), before); assert.equal(await db.collection('permission_audit').countDocuments(), audits);
      await modelOwner.getByRole('heading', {name: '核对本次操作', exact: true}).waitFor(); await capture(modelOwner, '12-model-nontap-signed-preview.png', '明确模拟模型工具返回，真实服务端非上下枪签名预览，尚未写入');
      const pending = modelOwner.waitForResponse(response => new URL(response.url()).pathname === '/api/system-assistant' && response.request().method() === 'POST' && response.request().postDataJSON().mode === 'execute'); await modelOwner.getByRole('button', {name: '确认执行', exact: true}).click(); const response = await pending; assert.equal(response.status(), 200);
      assert.equal(await db.collection('beers').countDocuments({name: '模型工具合成新酒', brewery: '模型合成酒厂'}), 1); assert.equal(await db.collection('beers').countDocuments(), before.beers.length + 1); assert.deepEqual(await db.collection('kegs').find().sort({_id: 1}).toArray(), before.kegs);
      const committed = await snapshot(); assert.equal(committed.store_meta[0].revision, before.store_meta[0].revision + 1); const committedAuditCount = await db.collection('permission_audit').countDocuments(); assert.equal(committedAuditCount, audits + 1);
      const replays = await Promise.all([api(modelOwner, '/api/system-assistant', 'POST', {mode: 'execute', token: proposal.token, confirmed: true}), api(modelOwner, '/api/system-assistant', 'POST', {mode: 'execute', token: proposal.token, confirmed: true})]); assert(replays.every(item => item.status === 200)); assert.deepEqual(await snapshot(), committed); assert.equal(await db.collection('permission_audit').countDocuments(), committedAuditCount);
    });
    await scenario('multiple tools injected fields and high-risk requests cannot become arbitrary writes', async () => {
      await assistant(modelOwner); const before = await snapshot(), users = await db.collection('users').find().project({_id: 1, templateId: 1, allow: 1, deny: 1, disabled: 1, permissionVersion: 1}).sort({_id: 1}).toArray();
      const doubled = syntheticToolResponse('create_beer', {name: '禁止多动作', brewery: '合成'}); doubled.choices[0].message.tool_calls.push(syntheticToolResponse('navigate', {page: 'team'}).choices[0].message.tool_calls[0]); harness.setResponder(() => ({status: 200, body: doubled})); await recognize(modelOwner, '同时新增酒款并修改员工', 503); assert.deepEqual(await snapshot(), before);
      harness.setResponder(() => ({status: 200, body: syntheticToolResponse('create_beer', {name: '禁止注入', brewery: '合成', confirmed: true, revision: 999})})); await recognize(modelOwner, '合成参数注入检查', 503); assert.deepEqual(await snapshot(), before);
      harness.setResponder(() => ({status: 200, body: syntheticToolResponse('navigate', {page: 'team'})})); const highRisk = await recognize(modelOwner, '我要修改员工权限'); assert.equal(highRisk.navigation.href, '/team'); assert.equal(highRisk.proposal, undefined); assert.equal(await modelOwner.getByRole('button', {name: '确认执行', exact: true}).count(), 0); assert.equal(new URL(modelOwner.url()).pathname, '/tap-control'); assert.deepEqual(await snapshot(), before); assert.deepEqual(await db.collection('users').find().project({_id: 1, templateId: 1, allow: 1, deny: 1, disabled: 1, permissionVersion: 1}).sort({_id: 1}).toArray(), users);
    });
    await scenario('view-only assistant visibility does not authorize model calls or invoke the synthetic upstream', async () => {
      const before = await snapshot(), calls = harness.requests.length; const denied = await api(inventoryonly, '/api/system-assistant', 'POST', {mode: 'recognize', text: '新增任意酒桶'}); assert.equal(denied.status, 403); assert.equal(harness.requests.length, calls); assert.deepEqual(await snapshot(), before);
    });
    await scenario('model timeout ends without auto-retry preview or business writes', async () => {
      await assistant(modelOwner); let release;
      harness.setResponder(() => new Promise(resolve => {release = () => resolve({status: 503, body: {error: {code: 'synthetic_cancelled_after_timeout'}}});})); const before = await snapshot(), calls = harness.requests.length;
      await modelOwner.locator('#assistant-demand').fill('合成上游超时检查'); await modelOwner.getByRole('button',{name:'确认文字并预览',exact:true}).click();
      await modelOwner.getByRole('alert').filter({hasText:/超时/}).waitFor({timeout:20000});
      assert.equal(harness.requests.length, calls + 1); assert.equal(await modelOwner.getByRole('heading', {name: '核对本次操作', exact: true}).count(), 0); assert.deepEqual(await snapshot(), before); release?.();
    });
    assert.deepEqual(browserErrors, []); assert.deepEqual(hydrationErrors, []); assert.deepEqual(externalRequests, []);
    assert.deepEqual(harness.errors, []);
  } catch (error) {
    process.exitCode = 1; console.error(error.stack); if (currentPage && !currentPage.isClosed()) {await currentPage.screenshot({path: path.join(raw, 'failure.png'), fullPage: true}).catch(() => {}); await writeFile(path.join(raw, 'failure-aria.txt'), await currentPage.locator('body').ariaSnapshot().catch(() => 'Unavailable'));}
  } finally {
    const chromiumVersion = browser?.version(); for (const context of contexts) await context.close().catch(() => {}); await browser?.close();
    for (const {child, log} of servers) {child.kill('SIGTERM'); await new Promise(resolve => {if (child.exitCode !== null) resolve(); else {child.once('exit', resolve); setTimeout(() => {child.kill('SIGKILL'); resolve();}, 5000).unref();}}); log.end();}
    await harness?.close(); assert(/^taproom_v07_experience_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); cleanedUp = true; await client.close();
    const result = {schema: 'taproom-v07-experience-ui-v1', createdAt: new Date().toISOString(), buildId, sourceCommit, sourceState, testSha256, chromium: chromiumVersion, cases, screenshots, navigationChecks, journeyChecks, geometryChecks, browserErrors, hydrationErrors, externalRequests, cleanedUp, syntheticModelRequests: harness?.requests.length || 0, limitations: ['This is the new refinement run; historical V0.7 browser totals are not carried forward.', 'Only synthetic data and Linux Chromium desktop/390px; no physical microphone, Safari/iPhone, real Tencent account, paid model call or business data.', 'Model successes, when present, use only the explicit test-process fixed-host fetch preload; production routes, validation, signatures, permissions and Mongo transactions remain real.']};
    await writeFile(path.join(raw, 'results.json'), JSON.stringify(result, null, 2) + '\n'); await writeFile(path.join(evidence, 'results.json'), JSON.stringify(result, null, 2) + '\n'); console.log(`Experience UI: ${cases.filter(item => item.status === 'passed').length} passed, ${cases.filter(item => item.status === 'failed').length} failed; ${screenshots.length} screenshots; synthetic database cleaned up ${cleanedUp}.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runExperienceTests();
