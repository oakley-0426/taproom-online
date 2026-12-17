// Optional browser pass in the isolated DB suite. Business requests always use
// the disposable replica, even when loading /overview and chunks from test HTTPS.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const require=createRequire(import.meta.url);
async function freePort(){
  const sock=createServer();
  sock.listen(0,'127.0.0.1');await once(sock,'listening');
  const port=sock.address().port;sock.close();await once(sock,'close');return port;
}
async function waitReady(origin,server){
  for(let i=0;i<120;i++){
    if(server.exitCode!==null)throw Error('Isolated test server ended');
    try{if((await fetch(origin+'/api/account')).status===401)return;}catch{}
    await delay(250);
  }
  throw Error('Isolated test server not ready');
}
export async function checkOverview(cookies,mixed){
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
  assert(/^taproom_overview_test_[a-f0-9]{32}$/.test(process.env.MONGODB_DB));
  const folder=process.env.OVERVIEW_EVIDENCE;
  assert(folder);
  await mkdir(folder,{recursive:true});
  const port=await freePort(),origin='http://127.0.0.1:'+port;
  const site=process.env.OVERVIEW_SITE||origin;
  assert([origin,'https://test.naughtymonkey.cn'].includes(site));
  const build=(await readFile('.next/BUILD_ID','utf8')).trim();
  const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
    stdio:'inherit',env:{...process.env,APP_DEPLOYMENT_ENV:'development',SUPPLIER_SETTLEMENT_AUTO_GENERATE:'false',NEXT_TELEMETRY_DISABLED:'1'}});
  let browser;
  const issues=[],results=[];
  try {
    await waitReady(origin,server);
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--disable-dev-shm-usage']});
    for(const [width,height] of [[1512,980],[390,844],[320,720],[768,1024],[1280,840],[1440,900]]) {
      const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:width===390?2:1,
        isMobile:width<=768,hasTouch:width<=768,locale:'zh-CN',serviceWorkers:'block'});
      const page=await ctx.newPage();
      const who=width===1440?'developer':'admin';
      page.setDefaultTimeout(22000);
      page.on('pageerror',e=>issues.push(e.stack?.slice(0,460)??e.message));
      await ctx.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url()),path=url.pathname;
        if(url.origin!==site)return route.abort();
        if(path.startsWith('/api/')){
          if(req.method()!=='GET') return route.fulfill({status:403,json:{}});
          // Notifications on the daily page read settings and a deliveries array.
          // Never fetch external chat lists or send notifications from a UI check.
          if(path==='/api/daily-report-notifications'&&url.searchParams.get('view')==='chats')return route.abort();
          if(!['/api/overview','/api/daily-report-notifications','/api/reports/youzan','/api/reports/youzan/analysis','/api/reports/youzan/mappings','/api/reports/youzan/offhours','/api/account','/api/store','/api/feedback/notifications'].includes(path))
            return route.fulfill({json:{enabled:false}});
          const res=await fetch(origin+path+url.search,{headers:{cookie:cookies[who],origin}});
          return route.fulfill({status:res.status,body:await res.text(),contentType:'application/json',headers:{'cache-control':'no-store'}});
        }
        if(req.method()==='GET'&&(path==='/overview'||path==='/'||path.startsWith('/_next/static/')||path.startsWith('/brand/')||
          path.startsWith('/favicon')||path==='/_next/image'&&/^\/brand\//.test(url.searchParams.get('url')??'')))return route.continue();
        return route.abort();
      });
      const res=await page.goto(site+'/overview',{waitUntil:'domcontentloaded'});
      assert.equal(res.status(),200);
      assert((await res.text()).includes(build),'build marker on overview');
      const live=page.locator('.ov-live');
      try{await live.waitFor();}catch(err){
        console.log((await page.locator('body').innerText()).slice(0,500),issues);throw err;
      }
      await page.evaluate(()=>document.fonts.ready);
      await page.locator('.brand-logo img').first().evaluate(img=>img.decode());
      await delay(180);
      const a2=live.locator('[data-slot-id=A2]');
      assert.equal(await live.locator('.ov-row').count(),20);
      assert.match(await a2.innerText(),/15\s*杯/);
      assert.match(await a2.innerText(),/70%/);
      assert.equal(await page.locator('a[href="/overview"][aria-current=page]').count(),1);
      assert.equal(await live.locator('a[href="/boards"]').count(),1);
      assert.equal(await page.locator('a[href="/monthly-report"]').count(),who==='developer'?1:0);
      const diag=await page.evaluate(()=>({
        viewport:innerWidth,body:document.documentElement.scrollWidth,
        overflow:[...document.querySelectorAll('.ov-kpi,.ov-row,.ov-board-header,.ov-funds>*,.ov-panel')].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.innerText.slice(0,30),n.scrollWidth,n.clientWidth]),
        liveY:document.querySelector('.ov-live').getBoundingClientRect().top,liveHeight:document.querySelector('.ov-live').clientHeight
      }));
      console.log(JSON.stringify(diag));
      if([1512,390,320,1280].includes(width))await page.screenshot({path:join(folder,width+'.png'),fullPage:true,animations:'disabled'});
      results.push(diag);
      if(diag.body>width+1||diag.overflow.length)issues.push('overflow '+width);
      await a2.click();
      const modal=page.locator('dialog.ov-dialog[open]');
      await modal.waitFor();
      const text=await modal.innerText();
      for(const expected of ['400 ml','35 杯','14 L','15 杯','70%'])assert(text.includes(expected),expected+' '+text);
      if(width===390)await page.screenshot({path:join(folder,'slot.png')});
      await page.keyboard.press('Escape');assert.equal(await modal.count(),0);
      await page.locator('button.ov-kpi').first().click();
      await modal.getByText('已匹配生啤净额').waitFor();
      await modal.locator('[aria-label="关闭"]').click();
      const net=await page.locator('.ov-kpi strong').first().innerText();
      await page.locator('.ov-ranges').getByText('上个营业日').click();
      await live.waitFor();
      assert.notEqual(await page.locator('.ov-kpi strong').first().innerText(),net);
      assert.match(await a2.innerText(),/15\s*杯/);
      await page.locator('.ov-ranges').getByText('近 7 日').click();
      await live.waitFor();
      await page.locator('.ov-calendar').click();
      await page.locator('.ov-dates button[type=submit]').click();
      await live.waitFor();
      const refreshResponse=page.waitForResponse(r=>r.url().includes('/api/overview?'));
      await page.getByRole('button',{name:'刷新数据'}).click();
      assert.equal((await refreshResponse).status(),200);
      const destination=await page.locator('a.ov-kpi').getAttribute('href');
      assert.match(destination,/view=reports&day=\d{4}-\d{2}-\d{2}/);
      if(width===390||width===1512){
        await page.locator('a.ov-kpi').click();
        const field=page.locator('.report-actions input[type=date]');
        await field.waitFor();
        assert.equal(await field.inputValue(),new URL(destination,site).searchParams.get('day'));
      }
      const daily=await page.goto(site+'/?view=reports&day='+mixed,{waitUntil:'domcontentloaded'});
      assert.equal(daily.status(),200);
      assert((await daily.text()).includes(build),'build marker on daily');
      const ranking=page.locator('.yz-beer-list');
      try{await ranking.waitFor();}catch(err){
        console.log((await page.locator('body').innerText()).slice(-600),issues);throw err;
      }
      await page.evaluate(()=>document.fonts.ready);
      assert.equal(await page.locator('.report-actions input[type=date]').inputValue(),mixed);
      assert.equal(await ranking.locator('.yz-rank-item').count(),4);
      const first=ranking.locator('.yz-rank-item').first();
      await first.locator('summary').click();
      assert.match(await first.innerText(),/2\.88 L/);
      assert.match(await first.locator('.yz-serving-math').innerText(),/2 × 440 mL/);
      assert.doesNotMatch(await first.innerText(),/待核对|已核实/);
      assert.equal(await first.locator('.yz-beer-metrics').count(),0,'no duplicate totals without supply times');
      assert.match(await ranking.innerText(),/1\.87 L/);
      assert.match(await ranking.innerText(),/4 杯缺容量/);
      assert.match(await page.locator('.yz-profit').innerText(),/生啤毛利额/);
      const order=page.locator('.youzan-order').filter({hasText:'synthetic-pours'});
      await order.locator('summary').click();
      assert.match(await order.innerText(),/liushaotong/);
      assert.match(await order.locator('.youzan-order-info').innerText(),/小郭-分项、小郭-收桌、小郭-500款 · guoying/);
      const reportDiag=await page.evaluate(()=>({
        body:document.documentElement.scrollWidth,
        overflow:[...document.querySelectorAll('.yz-analysis,.yz-rank-item,.yz-profit,.yz-kpi,.youzan-order,.report-actions')]
          .filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.scrollWidth,n.clientWidth]),
      }));
      console.log('daily',width,JSON.stringify(reportDiag));
      if(reportDiag.body>width+1||reportDiag.overflow.length)issues.push('daily overflow '+width);
      if([1512,390,320,1280].includes(width)){
        await page.locator('.yz-ranking').last().screenshot({path:join(folder,'pours-'+width+'.png'),animations:'disabled'});
      }
      await page.locator('.yz-ranking-actions button').first().click();
      const dialog=page.locator('.yz-review-dialog');
      await dialog.waitFor();
      assert.match(await dialog.innerText(),/当日需核对 1 项/);
      assert.match(await dialog.innerText(),/上枪与换桶记录/);
      assert.equal(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+2),true);
      await dialog.getByRole('button',{name:'核对商品与杯型'}).click();
      await dialog.getByText(/已定位商品规格/).waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      console.log('PASS daily',width,who,'mixed pours, grouping, operator, focused mapping');
      await ctx.close();
      console.log('PASS overview',width,who,'20 rows + details + margin + dates + refresh');
    }
    await writeFile(join(folder,'checks.json'),JSON.stringify({build,entry:site===origin?'local':site,results,issues},null,2));
    assert.deepEqual(issues,[]);
  } finally {
    await browser?.close();
    if(server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}
  }
}
