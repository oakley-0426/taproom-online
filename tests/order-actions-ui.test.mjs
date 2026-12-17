// Optional browser pass in the isolated DB suite. Business requests always use
// the disposable replica, even when loading /orders and chunks from test HTTPS.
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
export async function checkOrders(cookies,samples){
  const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
  assert(/^taproom_order_actions_[a-f0-9]{32}$/.test(process.env.MONGODB_DB));
  const folder=process.env.ORDERS_EVIDENCE;
  assert(folder);
  await mkdir(folder,{recursive:true});
  const port=await freePort(),origin='http://127.0.0.1:'+port;
  const site=process.env.ORDERS_SITE||origin;
  assert([origin,'https://test.naughtymonkey.cn'].includes(site));
  const build=(await readFile('.next/BUILD_ID','utf8')).trim();
  const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{
    stdio:'inherit',env:{...process.env,APP_DEPLOYMENT_ENV:'development',SUPPLIER_SETTLEMENT_AUTO_GENERATE:'false',NEXT_TELEMETRY_DISABLED:'1'}});
  let browser;
  const issues=[],results=[];
  try {
    await waitReady(origin,server);
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--disable-dev-shm-usage']});

    for(const {width,orderId} of samples){
      const ctx=await browser.newContext({viewport:{width,height:width>=900?960:width===390?844:720},deviceScaleFactor:1,
        isMobile:width<900,hasTouch:width<900,locale:'zh-CN',serviceWorkers:'block'});
      const page=await ctx.newPage(),who=width===320?'owner':'developer',calls=[];
      page.setDefaultTimeout(16000);
      page.on('pageerror',e=>issues.push(e.stack?.slice(0,460)??e.message));
      page.on('dialog',async d=>{issues.push('unexpected confirmation '+d.message());await d.dismiss();});
      await ctx.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url()),path=url.pathname;
        if(url.origin!==site)return route.abort();
        if(path.startsWith('/api/')){
          if(path==='/api/procurement/beer-image'&&req.method()==='POST'){
            // Fixed, synthetic OCR reply: no remote images or model requests.
            return route.fulfill({json:{supplierName:'',rows:[['正常','1'],['聊天','2'],['拉格','1']].map(([name,count])=>({
              name,brewery:'',liters:'',labelPrice:'',purchasePrice:'',count,chatText:name+count+'桶'}))}});
          }
          const headers={cookie:cookies[who],origin};
          let body;
          if(req.method()==='POST'&&path==='/api/procurement/orders/actions'){
            body=req.postData();
            headers['content-type']='application/json';headers['idempotency-key']=req.headers()['idempotency-key'];
            calls.push(JSON.parse(body));
          }else if(req.method()!=='GET'||!['/api/account','/api/store','/api/feedback/notifications','/api/procurement/orders','/api/procurement/order-base','/api/suppliers'].includes(path)){
            return route.fulfill({json:{enabled:false}});
          }
          const res=await fetch(origin+path+url.search,{method:req.method(),headers,body,redirect:'error'});
          const text=await res.text();
          if(!res.ok)console.log('HTTP',path,res.status,text.slice(0,140));
          return route.fulfill({status:res.status,body:text,contentType:'application/json',headers:{'cache-control':'no-store'}});
        }
        if(req.method()==='GET'&&(path==='/orders'||path==='/'||path.startsWith('/_next/static/')||path.startsWith('/brand/')||
          path.startsWith('/favicon')||path==='/_next/image'&&/^\/brand\//.test(url.searchParams.get('url')??'')))return route.continue();
        return route.abort();
      });
      const shot=async name=>page.screenshot({path:join(folder,name+'-'+width+'.png'),animations:'disabled'});
      const byName=(locator,name)=>locator.getByRole('button',{name,exact:true});
      const checkFit=async selector=>{
        const bad=await page.evaluate(selector=>[...document.querySelectorAll(selector)].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+3)
         .map(el=>[el.className,el.clientWidth,el.scrollWidth]),selector);
        assert.deepEqual(bad,[],'horizontal overflow '+JSON.stringify(bad));
      };
      const detail=page.locator('dialog.ow-detail-dialog[open]'),source=page.locator('dialog.source-data-dialog[open]');
      const quick=detail.locator('.ow-quick-receive'),first=detail.locator('.ow-product').first();
      try{
        const res=await page.goto(site+'/orders?bookingOrder='+orderId,{waitUntil:'domcontentloaded'});
        assert.equal(res.status(),200);assert((await res.text()).includes(build),'build marker on orders');
        await quick.waitFor();await page.evaluate(()=>document.fonts.ready);
        assert.match(await quick.innerText(),/3 款 · 4 桶/);
        await byName(first,'管理源数据').click();
        await byName(source,'带入进价').click();
        const amount=source.getByLabel('本款金额（元）'),qty=source.getByLabel('订购桶数'),price=source.getByLabel('每桶进价（元）');
        assert.equal(+await price.inputValue(),918);
        await qty.fill('2');await source.getByLabel('每桶容量（L）').fill('15');
        assert.equal(+await amount.inputValue(),1836);
        await amount.fill('1835.50');assert.equal(+await price.inputValue(),917.75);
        await price.fill('918.50');assert.equal(+await amount.inputValue(),1837);
        await checkFit('.source-order-line,.source-order-line fieldset,.source-order-quote,.source-data-body,dialog.source-data-dialog');
        await shot('source');
        await byName(source,'保存订购信息').click();
        await source.getByText(/订购明细已保存/).waitFor();
        await byName(source,'关闭源数据管理').click();
        await first.getByText(/918.50/).first().waitFor();
        await byName(first,'管理源数据').click();
        await price.waitFor();assert.equal(+await price.inputValue(),918.50);
        assert.equal(+await qty.inputValue(),2);
        assert.equal(+await source.getByLabel('每桶容量（L）').inputValue(),15);
        await byName(source,'关闭源数据管理').click();
        await quick.getByText(/3 款 · 5 桶/).waitFor();
        const checks=detail.getByRole('checkbox',{name:/勾选入库/});
        assert.equal(await checks.count(),3);
        await checks.nth(0).check();await checks.nth(2).check();
        await quick.getByText(/2 款 · 3 桶/).waitFor();
        const date=quick.getByLabel('本次实际到货日');
        assert.match(await date.inputValue(),/^\d{4}-\d{2}-\d{2}$/);
        await date.fill('2026-01-01');
        await detail.evaluate(d=>d.scrollTo({top:0,behavior:'instant'}));
        await checkFit('.ow-quick-receive,.ow-product,.ow-product header,.ow-detail-body,dialog.ow-detail-dialog');
        await shot('receipt');
        await byName(quick,'勾选入库').click();
        await quick.getByText(/已入库 2 款，共 3 桶/).waitFor();
        await quick.getByText(/待入库 1 款 · 2 桶/).waitFor();
        assert.equal(await checks.count(),0);
        await byName(quick,'一键入库').click();
        await quick.getByText(/已入库 1 款，共 2 桶/).waitFor();
        await detail.getByText('已收 5 / 5 桶',{exact:true}).waitFor();
        await page.reload({waitUntil:'domcontentloaded'});
        await detail.getByText('已收 5 / 5 桶',{exact:true}).waitFor();
        assert.equal(await quick.count(),0);
        await byName(detail,'到货与物流').click();
        const logistics=detail.locator('.ow-arrival').first();
        await logistics.getByText('2026-01-01',{exact:true}).waitFor();
        await logistics.getByText(/飞书核对.*已订货/).waitFor();
        await logistics.getByText('已到店',{exact:true}).waitFor();
        await checkFit('.ow-arrival,.ow-logistics-source');await shot('logistics');
        assert.deepEqual(calls.map(c=>c.mode||c.action),['editLine','selected','all']);
        assert(calls.every(c=>c.orderId===orderId&&!('count' in c)));
        await byName(detail,'关闭订单详情并返回列表').click();
        await page.locator('#preorder-create').click();
        await page.locator('.preorder-image-actions input[type=file]').first().setInputFiles({name:'synthetic.png',mimeType:'image/png',
          buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
        await page.getByText(/微信简写 · 3 条 · 3 条待选酒/).waitFor();
        const choices=page.locator('.preorder-image-choices');
        assert.equal(await choices.count(),3);
        await choices.first().scrollIntoViewIfNeeded();
        await checkFit('.preorder-image-choices,.preorder-chat-summary');await shot('recognition');
        for(let i=0;i<3;i++){
          await choices.nth(i).locator('button').first().click();
          assert.equal(+(await page.getByLabel('明细 '+(i+1)+' 桶数',{exact:true}).inputValue()),[1,2,1][i]);
          assert.equal(await page.getByLabel('明细 '+(i+1)+' 实付金额',{exact:true}).inputValue(),'');
        }
        await page.getByText(/微信简写 · 3 条 · 0 条待选酒/).waitFor();
        results.push({width,who,sourceSaved:true,reopened:true,selected:3,remaining:2,chatLines:3});
        console.log('PASS orders',width,who,'source edit/reopen, selected + all without confirmation, image suggestions');
      }catch(e){
        await shot('failed').catch(()=>{});
        console.log('FAILED',width,issues,(await page.locator('body').innerText()).slice(-1300));
        throw e;
      }finally{await ctx.close();}
    }
    await writeFile(join(folder,'checks.json'),JSON.stringify({build,entry:site===origin?'local':site,results,issues},null,2));
    assert.deepEqual(issues,[]);
  } finally {
    await browser?.close();
    if(server.exitCode===null){server.kill('SIGTERM');await once(server,'exit');}
  }
}
