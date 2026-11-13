/** Standalone browser acceptance for the tracked static website; no business DB/services. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../website');
const evidence = process.env.WEBSITE_UI_EVIDENCE_DIR;
const results = [];
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!file.startsWith(`${root}${path.sep}`)) throw Error('invalid path');
    const data = await readFile(file);
    const types = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.webp':'image/webp', '.woff':'font/woff', '.woff2':'font/woff2', '.svg':'image/svg+xml' };
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    response.end(data);
  } catch { response.writeHead(404); response.end('Not found'); }
});
const auth = createServer((request, response) => {
  response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
  response.end(`<h1>${request.url === '/supplier/login' ? '合成供应商登录入口' : '合成门店登录入口'}</h1>`);
});
let browser;
try {
  await Promise.all([new Promise(resolve => server.listen(0, '127.0.0.1', resolve)), new Promise(resolve => auth.listen(0, '127.0.0.1', resolve))]);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const loginOrigin = `http://127.0.0.1:${auth.address().port}`;
  browser = await chromium.launch({headless:true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
  if (evidence) await mkdir(evidence, {recursive:true});
  for (const viewport of [{width:1440,height:900},{width:1920,height:1080},{width:390,height:844},{width:320,height:740}]) {
    const context = await browser.newContext({viewport, reducedMotion:'reduce'});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('h1').count(), 1);
    assert.ok(await page.locator('[data-login="main"]').isVisible());
    assert.ok(await page.locator('[data-login="supplier"]').isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `horizontal overflow: ${viewport.width}`);
    await page.locator('[data-login="main"]').click();
    await page.locator('.login-help').waitFor({state:'visible'});
    assert.match(await page.locator('#login-help-message').textContent(), /门店登录.*暂未配置/);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.login), 'main');
    for (const chapter of ['story','beer','space','visit']) {
      if (viewport.width <= 1080) await page.locator('.menu-toggle').click();
      await page.locator(`#main-nav a[href="#${chapter}"]`).click();
      await page.waitForFunction(id => document.querySelector(`#main-nav a[href="#${id}"]`)?.getAttribute('aria-current') === 'location', chapter);
      const bounds = await page.locator(`#${chapter}`).boundingBox();
      const header = await page.locator('.site-header').boundingBox();
      assert.ok(bounds.y >= header.height - 2, `hidden chapter heading: ${chapter}/${viewport.width}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (viewport.width > 1080 && ['story','beer'].includes(chapter)) {
        const image = await page.locator(chapter === 'story' ? '.story-picture img' : '.tap-picture img').boundingBox();
        assert.ok(image.height < viewport.height * .65, `oversized chapter image: ${chapter}/${viewport.width}`);
      }
      if (evidence && ['story','beer'].includes(chapter)) await page.screenshot({path:path.join(evidence, `${chapter}-${viewport.width}.png`)});
    }
    await page.locator('.back-top').click();
    await page.waitForFunction(() => scrollY < 5);
    await page.waitForFunction(() => !document.querySelector('#main-nav [aria-current]'));
    if (viewport.width <= 1080) await page.locator('.menu-toggle').click();
    await page.locator('#main-nav a[href="#story"]').click();
    const photo = page.locator('[data-photo="window"]');
    await photo.click();
    await page.locator('.lightbox').waitFor({state:'visible'});
    const first = await page.locator('.lightbox figure img').getAttribute('src');
    await page.keyboard.press('ArrowRight');
    assert.notEqual(await page.locator('.lightbox figure img').getAttribute('src'), first);
    await page.keyboard.press('Escape');
    assert.equal(await photo.evaluate(el => el === document.activeElement), true);
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('img').evaluateAll(images => images.some(img => img.complete && !img.naturalWidth)), false);
    results.push({viewport, navigation:'passed', overflow:'none', gallery:'passed', missingConfiguration:'passed'});
    await context.close();
  }
  const context = await browser.newContext({viewport:{width:1440,height:900}});
  await context.route('**/config.js', route => route.fulfill({contentType:'text/javascript',body:`window.NAUGHTY_MONKEY_SITE={mainLoginUrl:${JSON.stringify(`${loginOrigin}/`)},supplierLoginUrl:${JSON.stringify(`${loginOrigin}/supplier/login`)}};`}));
  const page = await context.newPage();
  await page.goto(origin);
  for (const [kind, expected] of [['main','合成门店登录入口'],['supplier','合成供应商登录入口']]) {
    const opened = context.waitForEvent('page');
    await page.locator(`[data-login="${kind}"]`).click();
    const target = await opened;
    await target.waitForLoadState('domcontentloaded');
    assert.equal(await target.locator('h1').textContent(), expected);
    assert.equal(page.url(), `${origin}/`);
    await target.close();
  }
  await context.close();
  const invalid = await browser.newContext();
  await invalid.route('**/config.js', route => route.fulfill({contentType:'text/javascript',body:'window.NAUGHTY_MONKEY_SITE={mainLoginUrl:"javascript:alert(1)",supplierLoginUrl:"https://user:pass@example.com/"};'}));
  const invalidPage = await invalid.newPage();
  await invalidPage.goto(origin);
  await invalidPage.locator('[data-login="supplier"]').click();
  await invalidPage.locator('.login-help').waitFor({state:'visible'});
  assert.match(await invalidPage.locator('#login-help-message').textContent(), /地址无效/);
  await invalid.close();
  results.push({configuredEntrances:'two synthetic destinations passed; real authentication not exercised', invalidEntrances:'help shown'});
  if (evidence) await writeFile(path.join(evidence,'validation.json'), JSON.stringify({date:'2026-11-06',results},null,2));
  console.log(JSON.stringify({passed:true,results},null,2));
} finally {
  await browser?.close();
  await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => auth.close(resolve))]);
}
