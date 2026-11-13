// Production Next.js + a fresh loopback MongoDB replica-set database + Chromium.
// Build first. No request mocks, model calls, real media devices, or user database.
// Optional: PLAYWRIGHT_MODULE, CHROMIUM_PATH, SYSTEM_NAV_UI_EVIDENCE_DIR.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MongoClient} from 'mongodb';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uri = process.env.MONGODB_URI;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'navigation UI tests require a loopback MongoDB URI');
const database = 'taproom_system_navigation_ui_' + randomUUID().replaceAll('-', '');
const evidence = path.resolve(process.env.SYSTEM_NAV_UI_EVIDENCE_DIR || '/tmp/' + database);
await mkdir(evidence, {recursive: true, mode: 0o700});
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const base = 'http://127.0.0.1:' + port;
const client = await new MongoClient(uri).connect(), db = client.db(database);
const {createIndexes} = await import('../scripts/mongo.mjs');
await createIndexes(db);
const hello = await db.admin().command({hello: 1});
assert(hello.setName && hello.isWritablePrimary, 'a real writable replica set is required');
const buildId = (await readFile(path.join(root, '.next/BUILD_ID'), 'utf8')).trim();
const serverLog = createWriteStream(path.join(evidence, 'server.log'), {mode: 0o600});
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: root, env: {...Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL','SYSTEMROOT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])), NODE_ENV:'production',MONGODB_URI:uri,MONGODB_DB:database,NEXT_TELEMETRY_DISABLED:'1',APP_DEPLOYMENT_ENV:'test',V084_DEVELOPMENT_SERVICE_MODE:'synthetic',V084_DEVELOPMENT_BUILD_ID:buildId,SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',POSTER_COPY_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'}, stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
const cases = [], pageErrors = [], externalRequests = [], mediaRequests = [], narrowNavigation = [];
const names = Object.fromEntries(['owner', 'staff', 'readonly', 'noaccess'].map(kind => [kind, 'nav_' + kind + '_' + randomUUID().slice(0, 8)]));
const passwords = {owner: randomUUID(), initial: randomUUID(), changed: randomUUID(), readonly: randomUUID(), noaccess: randomUUID()};
const primaryEntries = [
  ['语音工作台','语音工作台'], ['订购单','订购单'], ['订购日历','订购日历'], ['酒款准备','酒款信息确认'], ['酒板概况','酒板概况'], ['营业日报','营业日报'],
];
const moreEntries = [
  ['接续准备','接续准备'], ['酒头与在售','酒头与在售'], ['准备与到货总览','订购单 · 准备与到货总览'],
  ['批量资料维护','酒款数据库 · 批量资料维护'], ['销售位视图','酒头与在售'], ['周盘点','每周盘点'],
  ['酒款资料库','酒款数据库'], ['总库存','实物库存'], ['临时算价','临时算价'], ['独立海报编辑','每日上新海报'],
  ['问题反馈','问题反馈'], ['我的账号','我的账号'],
];
const managementEntries=[['供应商','供应商管理'],['员工与权限','员工与岗位权限'],['系统管理','系统管理']];
const entries = [...primaryEntries, ...moreEntries,...managementEntries];
const aliases = {'上下枪助手':'语音工作台','酒头':'酒头与在售','黑板':'销售位视图','库存':'总库存','实物库存':'总库存','酒款数据库':'酒款资料库','订购资料工作表':'批量资料维护','营业日报与结束营业':'营业日报','店员账号':'员工与权限','酒价计算与录入':'临时算价','海报设计':'独立海报编辑','采购与到货':'准备与到货总览'};
let browser, owner, staff, readonly, noaccess, currentPage, staffId, readonlyId, noaccessId;
const nav = page => page.getByRole('navigation', {name: '系统导航', exact: true});
const navigationLabel = label => aliases[label] || label;
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const entry = (page, label) => {
  const name=navigationLabel(label);
  return nav(page).locator('a.nav-item,button.nav-item').filter({hasText:new RegExp('^'+escaped(name)+'(?:\\d+|[?…])?$')});
};
async function assertOwnerNavigation(page) {
  assert.equal(await nav(page).locator('.system-navigation-primary>.nav-item').count(),6,'six core entry points stay in the main navigation');
  assert.deepEqual((await nav(page).locator('.system-navigation-primary .system-navigation-title').allTextContents()).map(value=>value.trim()),primaryEntries.map(item=>item[0]));
  assert.deepEqual((await nav(page).locator('.system-more-panel .system-navigation-title').allTextContents()).map(value=>value.trim()),moreEntries.map(item=>item[0]),'More retains the authorized secondary modules; management modules are in the topbar hub');
  assert.equal(primaryEntries.length+moreEntries.length+managementEntries.length,21,'all original modules, succession and owner management remain reachable');
}
async function until(run, message, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try {if (await run()) return;} catch (error) {last = error;}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(message + (last ? ': ' + last.message : ''));
}
async function scenario(name, run) {
  const started = Date.now();
  try {await run(); cases.push({name, status: 'passed', milliseconds: Date.now() - started}); console.log('PASS system navigation UI: ' + name);}
  catch (error) {cases.push({name, status: 'failed', milliseconds: Date.now() - started, error: error.message}); throw error;}
}
async function newPage() {
  const context = await browser.newContext({baseURL: base, viewport: {width: 1440, height: 1000}});
  await context.route('**/*', route => {
    const request = route.request(), url = request.url();
    if (/^https?:/.test(url) && !url.startsWith(base + '/')) {externalRequests.push(url); return route.abort('blockedbyclient');}
    if (url === base + '/api/tap-control' && request.method() === 'POST') {
      const body = request.postDataJSON();
      if (body.mode === 'audio' || body.mode === 'image' || 'audio' in body || 'image' in body) mediaRequests.push(body.mode);
    }
    return route.continue();
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => pageErrors.push(error.message));
  return page;
}
async function api(page, pathname, method = 'GET', body, identity) {
  return page.evaluate(async ({pathname, method, body, identity}) => {
    const response = await fetch(pathname, {method, headers: {'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...(identity ? {'X-Tap-Control-User-Id': identity} : {})}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    const text = await response.text(); let value; try {value = JSON.parse(text);} catch {value = text;}
    return {status: response.status, body: value};
  }, {pathname, method, body, identity});
}
async function login(page, username, password) {
  currentPage = page; await page.bringToFront(); await page.goto('/');
  await page.getByRole('button', {name: '登录', exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: '创建管理员', exact: true}).count(), 0);
  await page.getByLabel('账号', {exact: true}).fill(username); await page.getByLabel('密码', {exact: true}).fill(password);
  const pending = page.waitForResponse(response => response.url() === base + '/api/auth' && response.request().method() === 'POST');
  await page.getByRole('button', {name: '登录', exact: true}).click();
  assert.equal((await pending).status(), 200);
}
async function navigate(page, label, heading, local=true) {
  currentPage=page;await page.bringToFront();
  const name=navigationLabel(label),spec=entries.find(item=>item[0]===name),parent=spec?.[2];
  if(managementEntries.some(item=>item[0]===name)){
    await page.getByRole('link',{name:'系统管理',exact:true}).first().click();
    await page.getByRole('heading',{name:'系统管理',exact:true}).first().waitFor();
    if(name!=='系统管理')await page.getByRole('navigation',{name:'系统管理模块',exact:true}).getByRole('button',{name:name==='供应商'?'供应商管理':'员工与权限',exact:true}).click();
    if(name==='供应商')await page.getByLabel('搜索供应商',{exact:true}).waitFor();
    if(name==='员工与权限')await page.getByRole('heading',{name:'员工列表',exact:true}).waitFor();
    assert.equal(await nav(page).getByText(name,{exact:true}).count(),0,'managed modules have no duplicate sidebar entry');
    return;
  }
  if(parent)await navigate(page,parent,entries.find(item=>item[0]===parent)?.[1],local);
  const target=entry(page,name);
  if(!parent&&!await target.isVisible()){
    const toggle=nav(page).getByRole('button',{name:'更多',exact:true});
    if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
    await target.waitFor({state:'visible'});
  }
  await target.click();
  if(name==='语音工作台'){if(local)await openLocal(page);else await page.locator('#assistant-demand').waitFor();}
  else await page.getByRole('heading',{name:spec?.[1]||heading,exact:true}).first().waitFor();
  const selectedLabel=parent||name;
  await until(async()=>{
    const selected=nav(page).locator('.nav-item[aria-current="page"]');
    return await selected.count()===1&&new RegExp('^'+escaped(selectedLabel)+'(?:\\d+|[?…])?$').test((await selected.textContent()).replace(/\s/g,''));
  },'current business navigation is '+name);
}
async function openLocal(page) {
  await page.locator('#assistant-demand').waitFor();
  const details=page.locator('details.assistant-local-tools');
  if(!await details.evaluate(element=>element.open))await details.locator('summary').click();
  await page.locator('#tc-demand').waitFor();
}
async function businessSnapshot() {
  return Object.fromEntries(await Promise.all(['store_meta', 'beers', 'kegs', 'tap_sessions', 'keg_events', 'idempotency_requests', 'permission_audit'].map(async name => [name, await db.collection(name).find().sort({_id: 1}).toArray()])));
}
async function recognize(page, text) {
  currentPage = page; await page.bringToFront(); await page.locator('#tc-demand').fill(text);
  const [response]=await Promise.all([page.waitForResponse(response=>response.url()===base+'/api/tap-control'&&response.request().method()==='POST'&&response.request().postDataJSON().mode==='recognize'),page.locator('details.assistant-local-tools').getByRole('button',{name:'预览操作',exact:true}).click()]); assert.equal(response.status(), 200, await response.text());
  return (await response.json()).proposal;
}
async function confirm(page, proposal) {
  if (proposal.action === 'mount') {

    await page.getByLabel('已核对酒桶与酒头，完成实际接桶及必要的管路处理', {exact: true}).check();
  }
  const [response]=await Promise.all([page.waitForResponse(response=>response.url()===base+'/api/tap-control'&&response.request().method()==='POST'&&response.request().postDataJSON().mode==='execute'),page.getByRole('button',{name:'确认并执行'+proposal.label,exact:true}).click()]); assert.equal(response.status(), 200, await response.text());
  await page.getByRole('heading', {name: '核对本次操作', exact: true}).waitFor({state: 'hidden'});
  return response.json();
}
async function grant(userId, templateId, allow = []) {
  const user = await db.collection('users').findOne({_id: userId});
  const result = await api(owner, '/api/team', 'PATCH', {action: 'grant', userId, version: user.permissionVersion || 0, name: user.displayName, templateId, allow, deny: []});
  assert.equal(result.status, 200, JSON.stringify(result.body));
}
async function sharedState(status, live) {
  const store = await api(owner, '/api/store'), catalog = await api(owner, '/api/catalog'), helper = await api(owner, '/api/tap-control');
  for (const response of [store, catalog, helper]) assert.equal(response.status, 200, JSON.stringify(response.body));
  const keg = store.body.state.kegs.find(item => item.id === 'K-000001');
  assert.equal(keg.beerId, 'fixed-normal'); assert.equal(keg.slot, 'A1'); assert.equal(keg.status, status);
  const beer = store.body.state.beers.find(item => item.id === keg.beerId), row = catalog.body.rows.find(item => item.beerId === beer.id);
  assert.equal(beer.name, '正常人'); assert.equal(row.id, 'beer:fixed-normal'); assert.equal(row.values[0], beer.name);
  assert.equal(row.values[19], live ? '01号上枪' : '未上枪'); assert.equal(row.values[20], 'A1'); assert.equal(row.values[29], '2');
  const binding = store.body.state.sessions.filter(item => !item.end);
  assert.equal(binding.length, live ? 1 : 0);
  if (live) {assert.equal(binding[0].kegId, keg.id); assert.equal(binding[0].tap, 1); assert.equal(binding[0].slot, 'A1');}
  assert.equal(catalog.body.revision, store.body.revision); assert.equal(helper.body.revision, store.body.revision);
  assert.equal((await db.collection('kegs').findOne({_id: keg.id})).beerId, beer.id);
  assert.equal(await db.collection('beers').countDocuments({_id: beer.id}), 1);
  assert.equal(await db.collection('kegs').countDocuments(), 2);
  assert.equal(await db.collection('catalog_research').countDocuments(), 0, 'reading a projected master row cannot create a second master');
  return {revision: store.body.revision, keg, beer, binding: binding[0]};
}

try {
  await until(async () => {if (server.exitCode !== null) throw Error('Next server exited'); try {return (await fetch(base + '/api/auth')).status === 200;} catch {return false;}}, 'production server ready', 30000);
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
  owner = await newPage(); staff = await newPage(); readonly = await newPage(); noaccess = await newPage();
  await scenario('first setup is offered once and initialized owner login does not repeat it', async () => {
    currentPage = owner; await owner.goto('/');
    await owner.getByText('首次使用，请创建管理员账号', {exact: true}).waitFor();
    await owner.getByLabel('账号', {exact: true}).fill(names.owner); await owner.getByLabel('密码', {exact: true}).fill(passwords.owner);
    await owner.getByRole('button', {name: '创建管理员', exact: true}).click(); await nav(owner).waitFor();
    assert.equal(await db.collection('users').countDocuments(), 1);
    await owner.getByRole('button', {name: '退出登录', exact: true}).click();
    await login(owner, names.owner, passwords.owner); await nav(owner).waitFor();
    assert.equal(await db.collection('users').countDocuments(), 1);
    assert.equal(!!(await db.collection('users').findOne({username: names.owner})).mustChangePassword, false);
    for (const route of ['/account', '/team']) {
      await owner.getByRole('button', {name: '退出登录', exact: true}).click();
      await owner.goto(route); await owner.getByRole('button', {name: '登录', exact: true}).waitFor();
      assert.equal(await owner.getByRole('button', {name: '创建管理员', exact: true}).count(), 0);
      await owner.getByLabel('账号', {exact: true}).fill(names.owner); await owner.getByLabel('密码', {exact: true}).fill(passwords.owner);
      const signedIn = owner.waitForResponse(response => response.url() === base + '/api/auth' && response.request().method() === 'POST');
      await owner.getByRole('button', {name: '登录', exact: true}).click(); assert.equal((await signedIn).status(), 200);
      await nav(owner).waitFor(); assert.equal(new URL(owner.url()).pathname, route);
      if (route === '/account') {
        await until(async () => await owner.getByRole('button', {name: '修改密码', exact: true}).isEnabled(), 'direct account login reloads the actual account form');
        await owner.getByText(new RegExp('登录账号：' + names.owner)).waitFor();
      } else await owner.getByRole('heading', {name: '员工列表', exact: true}).waitFor();
    }
  });
  await scenario('assistant has complete owner navigation, including account and team pages with return paths', async () => {
    await owner.goto('/tap-control'); await openLocal(owner);
    await assertOwnerNavigation(owner);
    await owner.screenshot({path: path.join(evidence, 'owner-assistant-desktop.png'), fullPage: true});
    for (const [label, heading] of entries) {
      await navigate(owner, label, heading);
      await assertOwnerNavigation(owner);
      if (label !== '语音工作台') await navigate(owner, '语音工作台', '语音工作台');
    }
    assert.equal((await api(owner, '/api/store')).body.state.kegs.length, 0, 'navigation alone cannot create inventory');
  });
  await scenario('legacy business URLs reach their retained modules and select the new parent without writes',async()=>{
    const before=await businessSnapshot();
    for(const [url,heading,parent]of[
      ['/procurement','订购单 · 准备与到货总览','准备与到货总览'],
      ['/catalog','酒款数据库 · 批量资料维护','批量资料维护'],
      ['/?view=boards','酒头与在售','销售位视图'],
      ['/?view=stock','实物库存','实物库存'],
      ['/orders','订购单','订购单'],
    ]){
      currentPage=owner;await owner.goto(url);await owner.getByRole('heading',{name:heading,exact:true}).first().waitFor();
      assert.equal(await entry(owner,parent).getAttribute('aria-current'),'page',url+' selects its business parent');
      await assertOwnerNavigation(owner);
    }
    assert.deepEqual(await businessSnapshot(),before,'old URLs only read existing state');
  });
  await scenario('employee first password change remains mandatory and is not requested after successful relogin', async () => {
    for (const [kind, templateId, allow] of [['staff', 'staff', []], ['readonly', 'readonly', ['inventory.view', 'beer.view', 'catalog.view']], ['noaccess', 'readonly', []]]) {
      const response = await api(owner, '/api/team', 'POST', {name: '导航验收' + kind, username: names[kind], password: passwords[kind] || passwords.initial, templateId, allow, deny: []});
      assert.equal(response.status, 200, JSON.stringify(response.body));
      if (kind === 'staff') staffId = response.body.id; else if (kind === 'readonly') readonlyId = response.body.id; else noaccessId = response.body.id;
    }
    await login(staff, names.staff, passwords.initial); await staff.waitForURL('**/account'); await nav(staff).waitFor();
    assert.equal(await nav(staff).locator('.nav-item:not(.system-more-toggle)').count(),1,'forced password change exposes only account, with More as a disclosure');
    assert.equal((await api(staff, '/api/store')).status, 403);
    await staff.getByLabel('当前密码', {exact: true}).fill(passwords.initial); await staff.getByLabel('新密码', {exact: true}).fill(passwords.changed); await staff.getByLabel('再次输入新密码', {exact: true}).fill(passwords.changed);
    await staff.getByRole('button', {name: '修改密码', exact: true}).click(); await staff.getByRole('status').filter({hasText: '密码已修改'}).waitFor();
    assert.equal((await api(staff, '/api/account')).status, 401);
    await login(staff, names.staff, passwords.changed); await nav(staff).waitFor();
    assert.equal(new URL(staff.url()).pathname, '/'); assert.equal((await db.collection('users').findOne({_id: staffId})).mustChangePassword, false);
    await navigate(staff, '语音工作台', '语音工作台'); await staff.locator('#tc-demand').waitFor();
    await navigate(staff, '我的账号', '我的账号'); await navigate(staff, '酒头与在售', '酒头与在售');
    assert.equal(new URL(staff.url()).pathname, '/'); assert.equal(await staff.getByText('密码已修改，请使用新密码登录。', {exact: true}).count(), 0);
  });
  await scenario('real receive and signed assistant review share stable objects and do not write before confirmation', async () => {
    const before = await api(owner, '/api/store'), day = before.body.state.businessDay;
    const received = await api(owner, '/api/store', 'POST', {type: 'receive', revision: before.body.revision, payload: {beerId: 'fixed-normal', slot: 'A1', count: 2, liters: 20, produced: day, arrived: day, expires: '2099-01-01'}});
    assert.equal(received.status, 200, JSON.stringify(received.body)); assert.deepEqual(received.body.result.ids, ['K-000001', 'K-000002']);
    const state = await sharedState('ready', false), snapshot = await businessSnapshot();
    await navigate(staff, '语音工作台', '语音工作台');
    const proposal = await recognize(staff, '把 K-000001 上枪到 1 号酒头');
    assert(proposal.token); assert.equal(proposal.kegId, 'K-000001'); assert.equal(proposal.beerId, 'fixed-normal'); assert.equal(proposal.tap, 1); assert.equal(proposal.slot, 'A1'); assert.equal(proposal.revision, state.revision);
    await staff.getByText('K-000001', {exact: true}).first().waitFor(); await staff.getByText('fixed-normal', {exact: true}).waitFor();
    assert(await staff.getByRole('button', {name: '确认并执行上枪', exact: true}).isDisabled());
    const refreshed = staff.waitForResponse(response => response.url() === base + '/api/store' && response.request().method() === 'GET');
    await staff.getByRole('button', {name: '刷新数据', exact: true}).click(); assert.equal((await refreshed).status(), 200);
    await staff.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await staff.getByRole('button', {name: '确认并执行上枪', exact: true}).waitFor();
    assert.deepEqual(await businessSnapshot(), snapshot);
    await staff.screenshot({path: path.join(evidence, 'staff-mount-confirmation-desktop.png'), fullPage: true});
    await confirm(staff, proposal);
    const mounted = await sharedState('active', true); assert.equal(mounted.revision, state.revision + 1);
    assert.equal(await db.collection('permission_audit').countDocuments({action: 'mount'}), 1);
  });
  await scenario('mounted and temporarily removed keg stays consistent in taps, inventory, master library and worksheet', async () => {
    const mounted = await sharedState('active', true);
    await navigate(staff, '酒头与在售', '酒头与在售');
    const firstTap = staff.locator('.tap-card').first(); assert.match(await firstTap.innerText(), /正常人/); assert.match(await firstTap.innerText(), /在售/);
    await firstTap.click(); const detail = staff.getByRole('dialog'); await detail.getByText(/K-000001 · 20 L/).waitFor(); await detail.getByText('酒板 A1',{exact:true}).waitFor(); await staff.keyboard.press('Escape');
    await navigate(staff, '实物库存', '实物库存'); await staff.getByRole('button', {name: '上枪中', exact: true}).click();
    const stockGroup=staff.locator('details.stock-group').filter({hasText:'K-000001'});if(!await stockGroup.evaluate(element=>element.open))await stockGroup.locator('summary').click();assert.match(await stockGroup.locator('summary').innerText(),/正常人/);const row=stockGroup.locator('.stock-row').filter({hasText:'K-000001'});await row.waitFor(); assert.match(await row.innerText(), /酒板 A1/);
    await navigate(staff, '酒款数据库', '酒款数据库'); const beer = staff.locator('.supplier-card').filter({has: staff.getByRole('heading', {name: '正常人', exact: true})});
    await beer.getByText('店内实物 2 桶 · 整桶 1 桶', {exact: true}).waitFor();
    currentPage = owner; await owner.goto('/catalog'); await owner.getByRole('heading',{name:'酒款数据库 · 批量资料维护',exact:true}).first().waitFor();
    await until(async () => await owner.locator('input,textarea').evaluateAll(inputs => inputs.some(input => input.value === '正常人')), 'worksheet renders the shared master name');
    await navigate(staff, '语音工作台', '语音工作台'); const proposal = await recognize(staff, '1号酒头临时下枪，原因：导航联动验收'); assert.equal(proposal.kegId, mounted.keg.id);
    await confirm(staff, proposal); const removed = await sharedState('partial', false); assert.equal(removed.keg.firstAt, mounted.keg.firstAt);
    await navigate(staff, '酒头与在售', '酒头与在售'); assert.match(await staff.locator('.tap-card').first().innerText(), /空闲/);
    await navigate(staff, '实物库存', '实物库存'); await staff.getByRole('button', {name: '余酒', exact: true}).click();
    const returnedGroup=staff.locator('details.stock-group').filter({hasText:'K-000001'});if(!await returnedGroup.evaluate(element=>element.open))await returnedGroup.locator('summary').click();const returned=returnedGroup.locator('.stock-row').filter({hasText:'K-000001'});await returned.waitFor(); assert.match(await returned.innerText(), /冷库/); assert.match(await returned.innerText(), /余酒待用/);
    assert.equal(await db.collection('keg_events').countDocuments({type: 'temporary'}), 1);
  });
  await scenario('staff, readonly and ungranted accounts see only authorized system entries', async () => {
    for (const hidden of ['批量资料维护','营业日报与结束营业','供应商','员工与权限','订购单']) assert.equal(await entry(staff, hidden).count(), 0);
    await navigate(staff, '问题反馈', '问题反馈'); assert.equal((await api(staff, '/api/team')).status, 403);
    for (const [page, kind, id] of [[readonly, 'readonly', readonlyId], [noaccess, 'noaccess', noaccessId]]) {
      // Create and complete real first-password-change transactions for these
      // accounts too; no database flags bypass their initial-password policy.
      await login(page, names[kind], passwords[kind]); await page.waitForURL('**/account');
      const changed = await api(page, '/api/account', 'PATCH', {currentPassword: passwords[kind], newPassword: passwords.changed}); assert.equal(changed.status, 200);
      await login(page, names[kind], passwords.changed); await nav(page).waitFor();
      for (const hidden of ['员工与权限','营业日报与结束营业','供应商']) assert.equal(await entry(page, hidden).count(), 0, kind + ': ' + hidden);
      assert.equal(await entry(page, '上下枪助手').count(),kind==='readonly'?1:0,'unified entry follows view permissions without granting tap actions');
      assert.equal((await api(page, '/api/tap-control')).status, 403); assert.equal((await api(page, '/api/team')).status, 403);
      assert.equal((await db.collection('users').findOne({_id: id})).mustChangePassword, false);
    }
    assert.equal(await entry(readonly,'库存').count(),1);assert.equal(await entry(readonly,'酒款资料库').count(),1);await navigate(readonly,'酒款资料库','酒款数据库');assert.equal(await entry(readonly,'订购资料工作表').count(),1,'the permitted full worksheet remains reachable under the master database');
    await navigate(readonly, '实物库存', '实物库存'); assert(await readonly.getByRole('button', {name: '酒桶入库', exact: true}).isDisabled());
    assert.deepEqual((await nav(noaccess).locator('.nav-item:not(.system-more-toggle) .system-navigation-title').allTextContents()).map(text=>text.trim()),['问题反馈','我的账号']);
    await noaccess.goto('/tap-control'); await noaccess.getByRole('heading', {name: '当前账号没有此模块的查看权限', exact: true}).waitFor(); assert.equal(await noaccess.locator('#tc-demand').count(), 0);
  });
  await scenario('purchase viewing reaches the second core orders entry without inventory or mutation grants', async () => {
    const supplierId='navigation-order-supplier';
    await db.collection('suppliers').insertOne({_id:supplierId,name:'导航合成供应商',status:'active',beerIds:['fixed-normal'],version:1,settlementTerms:'monthly'});
    const source=await api(owner,'/api/store');
    const created=await api(owner,'/api/store','POST',{type:'purchaseCreate',revision:source.body.revision,payload:{beerId:'fixed-normal',supplierId,liters:20,count:2,logistics:'transit',purchasePrice:''}});
    assert.equal(created.status,200,JSON.stringify(created.body));
    const purchaseId=created.body.result.purchaseId;
    await grant(noaccessId,'readonly',['purchase.view']);
    const before=await businessSnapshot();
    currentPage=noaccess;await noaccess.goto('/orders');
    await noaccess.getByRole('heading',{name:'订购单',exact:true}).first().waitFor();
    assert.equal(await entry(noaccess,'订购单').getAttribute('aria-current'),'page');
    assert.deepEqual((await nav(noaccess).locator('.system-navigation-primary .system-navigation-title').allTextContents()).map(text=>text.trim()),['语音工作台','订购单'],'orders are the second permitted main entry');assert.equal(await entry(noaccess,'酒款准备').count(),0,'purchase-only access does not expose preparation without its other read dependencies');
    assert.equal(await entry(noaccess,'库存').count(),0);
    const visible=await api(noaccess,'/api/store');assert.equal(visible.status,200);
    assert(visible.body.state.purchases.some(item=>item.id===purchaseId),'existing orders are visible with purchase.view alone');
    for(const key of ['kegs','sessions','events','counts','reports','beers'])assert.deepEqual(visible.body.state[key],[],key+' remains protected');
    assert.equal(visible.body.state.purchases[0].supplierName,undefined,'order viewing does not grant supplier access');
    for(const type of ['purchaseCreate','purchaseUpdate','purchasePayment','purchaseReceive']){
      const rejected=await api(noaccess,'/api/store','POST',{type,revision:visible.body.revision,payload:{purchaseId,confirmed:true,paymentStatus:'paid'}});
      assert.equal(rejected.status,403,type+' requires separate mutation permissions');
    }
    await noaccess.reload();await noaccess.getByRole('heading',{name:'订购单',exact:true}).first().waitFor();
    assert.equal(new URL(noaccess.url()).pathname,'/orders');
    assert.equal(await entry(noaccess,'订购单').getAttribute('aria-current'),'page');
    assert.deepEqual(await businessSnapshot(),before,'viewing and rejected commands do not change inventory or master data');
  });
  await scenario('revoking tap permissions clears local execution while the permitted unified entry remains read only', async () => {
    await navigate(staff, '语音工作台', '语音工作台'); await recognize(staff, '把 K-000001 上枪到 1 号酒头');
    await grant(staffId, 'readonly', ['inventory.view', 'beer.view']); const before = await businessSnapshot();
    await staff.bringToFront(); await staff.getByRole('button', {name: '刷新数据', exact: true}).click();
    await until(async () => await staff.locator('.assistant-local-tools').count() === 0, 'local execution disappears after actual permission refresh');
    assert.equal(await entry(staff, '上下枪助手').count(),1,'general entry remains available for authorized view modules');
    assert.equal(await staff.getByRole('button', {name: /^确认并执行/}).count(), 0); assert.equal(await staff.locator('#tc-demand').count(), 0);
    assert.equal((await api(staff, '/api/tap-control')).status, 403); assert.deepEqual(await businessSnapshot(), before);
    await staff.screenshot({path: path.join(evidence, 'permission-revoked-desktop.png'), fullPage: true});
  });
  await scenario('narrow screen navigation can reach assistant, account and team without document overflow or external requests', async () => {
    currentPage = owner; await owner.goto('/tap-control'); await openLocal(owner); await owner.setViewportSize({width: 390, height: 844});
    // Opening the desktop local-tool disclosure can scroll the document before
    // resizing. Start this navigation contract at a known document position.
    await owner.evaluate(() => window.scrollTo({top:0,left:0,behavior:'instant'}));
    assert.equal(await owner.evaluate(() => scrollY),0);
    await until(async () => nav(owner).evaluate(element => {
      const box = element.getBoundingClientRect(), selected = element.querySelector('[aria-current="page"]')?.getBoundingClientRect();
      return !!selected && selected.left >= box.left - 1 && selected.right <= box.right + 1;
    }), 'resizing from desktop keeps the selected assistant entry visible');
    for (const [label, heading] of [['实物库存', '实物库存'], ['我的账号', '我的账号'], ['订购单', '订购单'], ['员工与权限','员工与岗位权限'], ['语音工作台', '语音工作台']]) {
      await navigate(owner, label, heading, false);
      const dimensions = await owner.evaluate(() => ({body: document.documentElement.scrollWidth, viewport: innerWidth, scrollY})); assert(dimensions.body <= dimensions.viewport, label + ': ' + JSON.stringify(dimensions));
      assert.equal(dimensions.scrollY, 0, label + ': selecting a navigation item must not scroll the page vertically');
      if(managementEntries.some(item=>item[0]===navigationLabel(label))){
        const managementLink=page=>page.getByRole('link',{name:'系统管理',exact:true}).first();
        assert(await managementLink(owner).isVisible(),'management stays visible in the narrow topbar');
        narrowNavigation.push({page:label,topbarManagement:true,scrollY:dimensions.scrollY});continue;
      }
      // The six core entries remain horizontal. Secondary modules use More;
      // when its panel is closed, its selected disclosure represents that page.
      // Native account/team pages reopen their authorized secondary navigation.
      await until(async () => nav(owner).evaluate(element => {
        const box=element.getBoundingClientRect(),current=element.querySelector('.nav-item[aria-current="page"]'),selected=(current?.getClientRects().length?current:element.querySelector('.system-more-toggle.selected'))?.getBoundingClientRect();
        const items=[...element.querySelectorAll('.nav-item')].filter(item=>item.getClientRects().length).map(item=>item.getBoundingClientRect());
        return !!selected && selected.left >= box.left - 1 && selected.right <= box.right + 1 && items.filter(item => item.left < box.right && item.right > box.left).length >= 2;
      }), 'narrow navigation shows the current page and multiple discoverable entries: ' + label);
      const geometry = await nav(owner).evaluate(element => ({width: element.clientWidth, scrollWidth: element.scrollWidth, scrollLeft: element.scrollLeft, selected: element.querySelector('[aria-current="page"]')?.textContent?.trim()}));
      assert(geometry.scrollWidth > geometry.width, 'the six core entries and More remain reachable in the horizontal navigation');
      if(label==='订购单')assert.equal(await nav(owner).locator('.system-navigation-primary .system-navigation-title').nth(1).textContent(),'订购单','orders stay second in the core navigation');
      narrowNavigation.push({page: label, ...geometry, scrollY: dimensions.scrollY});
    }
    await owner.screenshot({path: path.join(evidence, 'owner-assistant-narrow.png'), fullPage: true});
    assert.equal(pageErrors.length, 0, pageErrors.join('; ')); assert.deepEqual(externalRequests, []); assert.deepEqual(mediaRequests, []);
  });
} catch (error) {
  if (currentPage) {await currentPage.screenshot({path: path.join(evidence, 'failure.png'), fullPage: true}).catch(() => {}); await writeFile(path.join(evidence, 'failure-aria.txt'), await currentPage.locator('body').ariaSnapshot().catch(() => 'Unavailable'), {mode: 0o600});}
  console.error(error.stack); process.exitCode = 1;
} finally {
  const chromiumVersion = browser?.version(); await browser?.close(); server.kill('SIGTERM');
  await new Promise(resolve => {if (server.exitCode !== null) resolve(); else {server.once('exit', resolve); setTimeout(() => {server.kill('SIGKILL'); resolve();}, 5000).unref();}}); serverLog.end();
  assert(/^taproom_system_navigation_ui_[a-f0-9]{32}$/.test(database)); await db.dropDatabase(); await client.close();
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify({createdAt: new Date().toISOString(), buildId, database, chromium: chromiumVersion, cases, browserErrors: pageErrors, externalRequests, mediaRequests, narrowNavigation, cleanedUp: true, limitations: ['Only synthetic data in a disposable loopback test database; no operating database, 3158 service, user configuration or real provider was inspected.', 'Chromium desktop and a 390 px viewport; no physical phone or cross-device acceptance.', 'Text recognition uses the local rules. No real model, speech recognition, OCR, paid request, credentials, or media capture was used.', 'Receiving inventory uses the actual production API; the signed suggestion and human confirmation use the actual rendered assistant and MongoDB transactions.']}, null, 2), {mode: 0o600});
  console.log(`System navigation UI: ${cases.filter(item => item.status === 'passed').length} passed, ${cases.filter(item => item.status === 'failed').length} failed. Evidence: ${evidence}. Disposable database dropped.`);
}
