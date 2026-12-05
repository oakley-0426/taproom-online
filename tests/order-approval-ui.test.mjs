// Real React component in a synthetic browser harness; no database or external providers.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),require=createRequire(import.meta.url);
const {build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const evidence=process.env.ORDER_APPROVAL_UI_EVIDENCE_DIR||path.join(tmpdir(),'taproom-order-approval-ui-'+randomUUID());
await mkdir(evidence,{recursive:true,mode:0o700});
const source="import React from 'react'; import {createRoot} from 'react-dom/client'; import App from "+JSON.stringify(path.join(root,'app/order-approval-panel.tsx'))+";createRoot(document.getElementById('root')).render(<App orderId='order-synthetic' identity='synthetic-owner' initialOpen/>);";
const bundle=await build({stdin:{contents:source,resolveDir:root,sourcefile:'approval-fixture.tsx',loader:'tsx'},bundle:true,write:false,outdir:evidence,entryNames:'fixture',format:'iife',platform:'browser',tsconfig:path.join(root,'tsconfig.json'),jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const javascript=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'';
// A known valid PNG used by existing Feishu UI tests.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMIKJjwH4QZYAwATtQJPY7iDSQAAAAASUVORK5CYII=','base64');
const fixture={revision:5,order:{id:'order-synthetic',number:'合成整单 UI',supplierId:'synthetic-supplier',supplierName:'合成供应商',totalCents:168000,paid:false,settlementTerms:'cash',lines:[{purchaseId:'synthetic-first',name:'合成酒款甲',quantity:2,liters:20,amountCents:128000},{purchaseId:'synthetic-second',name:'合成酒款乙',quantity:1,liters:10,amountCents:40000}]},invoice:null,attachments:[{key:'original-1',name:'合成供应商原单.png',mimeType:'image/png',url:'/api/synthetic-original.png'}],capability:{ready:false,message:'合成场景：飞书发起权限和账号关联待配置'},blockingReasons:[]};
let dropSave=true,dropSubmit=true,saves=0,submits=0,upstreamInstance=false;
const requests=[],receipts=new Map(),errors=[],external=[],cases=[],shots=[];
function reply(res,value){res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));}
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#f7f7f2;font:16px system-ui}#root{max-width:1000px;margin:auto}button{font:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:default}*{box-sizing:border-box}</style><div id="root"></div><script src="/fixture.js"></script></html>');}
  if(url.pathname==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(javascript);}
  if(url.pathname==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(css);}
  if(url.pathname==='/api/synthetic-original.png'){res.setHeader('content-type','image/png');return res.end(png);}
  if(url.pathname==='/api/procurement/booking-payments'&&req.method==='GET')return reply(res,{revision:5,version:fixture.invoice?.version||1,payments:[],lines:fixture.order.lines.map(l=>({...l,orderNumber:fixture.order.number,paidCents:0,settled:0}))});
  if(url.pathname!=='/api/procurement/order-approvals'){res.writeHead(404);return res.end();}
  if(req.method==='GET'){assert.equal(url.searchParams.get('orderId'),fixture.order.id);return reply(res,fixture);}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks).toString(),body=JSON.parse(raw),key=req.headers['idempotency-key'];
  assert.equal(body.orderId,fixture.order.id);assert.equal(body.confirmed,true);assert(key);assert.equal(body.amount,undefined);assert.equal(body.rows,undefined);assert.equal(body.allocations,undefined);
  requests.push({key,raw,action:body.action});
  const prior=receipts.get(key);if(prior){assert.equal(prior.raw,raw,'idempotent retry keeps identical body');return reply(res,prior.result);}
  if(body.action==='save'){
   assert.equal(body.version,fixture.invoice?.version||0);assert.equal(body.attachmentKey,fixture.invoice?'saved':'original-1');saves++;fixture.invoice={id:'synthetic-invoice',version:body.version+1,status:'matched',message:'',attachmentUrl:'/api/synthetic-original.png',name:'合成供应商原单.png',mimeType:'image/png',orderPayment:{orderId:body.orderId,paymentDate:body.paymentDate,settlementTerms:body.settlementTerms,applicantId:'synthetic-owner'}};
  }else if(body.action==='submit'){
   assert(fixture.capability.ready);assert.equal(body.id,fixture.invoice.id);assert.equal(body.version,fixture.invoice.version);if(!upstreamInstance){submits++;upstreamInstance=true;}fixture.invoice.status='submitted';fixture.invoice.version++;
   fixture.invoice.approvalUrl='https://applink.feishu.cn/client/mini_program/open?path=mobile-synthetic';fixture.invoice.approvalDesktopUrl='https://applink.feishu.cn/client/mini_program/open?path=desktop-synthetic';
  }else if(body.action==='refresh'){assert(fixture.invoice);fixture.invoice.status='approved';fixture.invoice.version++;}
  else assert.fail('unexpected action');
  const result=structuredClone(fixture);receipts.set(key,{raw,result});
  reply(res,result);
 }catch(e){errors.push('server: '+e.message);res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({message:'synthetic fixture rejected request'}));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
let browser,page;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function scenario(name,run){await run();cases.push(name);console.log('PASS '+name);}
async function screenshot(name){await page.evaluate(()=>document.fonts.ready);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'viewport must not overflow');await page.screenshot({path:path.join(evidence,name),fullPage:true});shots.push(name);}
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Shanghai'});
 await context.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==base){external.push(url.origin);return route.abort();}
  if(url.pathname==='/api/procurement/order-approvals'&&req.method()==='POST'){
   const body=req.postDataJSON(),response=await route.fetch();
   if(body.action==='save'&&dropSave){dropSave=false;return route.abort('failed');}
   if(body.action==='submit'&&dropSubmit){dropSubmit=false;return route.abort('failed');}
   return route.fulfill({response});
  }
  return route.continue();
 });
 page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 await scenario('未核对金额不显示为零，缺项可定位且禁止办理',async()=>{
  fixture.order.totalCents=0;fixture.order.lines.forEach(l=>l.amountCents=null);
  fixture.blockingReasons=['请先核对整单每款酒的单价、数量及应付金额','整单付款金额无效或超过支持范围'];
  await page.goto(base);await page.getByRole('button',{name:'保存付款草稿',exact:true}).waitFor();
  assert.match(await page.locator('.order-approval-total').textContent(),/待核对/);
  assert(!/¥0\.00/.test(await page.locator('.order-approval-total').textContent()));
  assert(await page.getByRole('button',{name:'保存付款草稿',exact:true}).isDisabled());
  assert.equal(requests.length,0);
  const originalLinks=page.getByRole('link',{name:/^核对原单：/});assert.equal(await originalLinks.count(),2);
  for(let i=0;i<2;i++){
   const url=new URL(await originalLinks.nth(i).getAttribute('href'),base);
   assert.equal(url.searchParams.get('bookingOrder'),fixture.order.id);assert.equal(url.searchParams.get('purchaseId'),fixture.order.lines[i].purchaseId);
   assert.equal(url.searchParams.has('paymentApproval'),false,'detail navigation must not reopen and scroll to the approval');
   assert.equal(url.hash,'#purchase-detail-'+fixture.order.lines[i].purchaseId);
  }
  await page.getByRole('button',{name:'定位待核对酒款',exact:true}).click();
  assert(await page.locator('.order-approval-lines li').first().evaluate(el=>el===document.activeElement||el.contains(document.activeElement)),'missing-line navigation moves keyboard focus');
  assert.equal(await page.getByText('整单付款金额无效或超过支持范围',{exact:true}).count(),0,'missing money does not repeat the consequential invalid-total warning');
  await screenshot('desktop-unchecked.png');
  await page.setViewportSize({width:390,height:844});await screenshot('mobile-unchecked.png');
  await page.setViewportSize({width:1440,height:1000});
  fixture.order.totalCents=168000;fixture.order.lines[0].amountCents=128000;fixture.order.lines[1].amountCents=40000;fixture.blockingReasons=[];
 });
 await scenario('整单金额只读，飞书未就绪可先存草稿',async()=>{
  await page.goto(base);await page.getByRole('button',{name:'保存付款草稿',exact:true}).waitFor();
  assert.equal(await page.locator('.order-approval-lines li').count(),2);assert.equal(await page.locator('.order-approval-total').textContent(),'¥1,680.00');
  await page.getByText('合成场景：飞书发起权限和账号关联待配置').waitFor();
  const help=page.locator('summary').filter({hasText:'查看处理方式'});
  await help.focus();await page.keyboard.press('Enter');
  assert(await page.getByRole('button',{name:'重新核对配置',exact:true}).isVisible(),'configuration help opens by keyboard');
  await help.focus();await page.keyboard.press('Enter');
  assert(!(await page.getByRole('button',{name:'重新核对配置',exact:true}).isVisible()),'configuration detail is collapsible');
  assert(await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).isDisabled());
  assert(await page.getByRole('button',{name:'保存付款草稿',exact:true}).isEnabled());assert.equal(requests.length,0);
 });
 await scenario('附件预览、缩放及PDF限制明确',async()=>{
  await page.getByRole('button',{name:'预览付款明细',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'付款明细图片预览'});await dialog.waitFor();
  await dialog.getByRole('img').evaluate(el=>new Promise((resolve,reject)=>{if(el.complete)return el.naturalWidth?resolve():reject(Error('image failed'));el.onload=resolve;el.onerror=reject;}));
  await dialog.getByRole('button',{name:'原始大小'}).click();await dialog.getByRole('button',{name:'适合屏幕'}).waitFor();await page.keyboard.press('Escape');assert.equal(await dialog.count(),0);
  await page.locator('input[type=file]').setInputFiles({name:'source.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
  await page.getByRole('alert').filter({hasText:'PDF 请先导出为图片'}).waitFor();assert.equal(requests.length,0);
 });
 await scenario('离页保护与保存回执丢失使用相同请求重试',async()=>{
  await page.getByLabel('支付日期',{exact:true}).fill('2026-11-20');
  const acceptReload=dialog=>dialog.accept();page.on('dialog',acceptReload);try{await page.reload();}finally{page.off('dialog',acceptReload);}await page.getByLabel('支付日期',{exact:true}).waitFor();assert.equal(await page.getByLabel('支付日期',{exact:true}).inputValue(),'2026-11-20','session draft restores after reload');
  let prompted=false;page.once('dialog',async d=>{prompted=true;await d.dismiss();});
  assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}))),false);assert(prompted);
  await page.getByRole('button',{name:'保存付款草稿',exact:true}).click();
  await page.getByRole('button',{name:'重试并核对原操作',exact:true}).click();
  await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).waitFor();
  assert.equal(saves,1);const reqs=requests.filter(r=>r.action==='save');assert.equal(reqs.length,2);assert.equal(reqs[0].key,reqs[1].key);
  assert(await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).isDisabled());
 });
 await scenario('已绑定后直接提交旧草稿，自动保存新快照，丢失提单回执不重复创建',async()=>{
  fixture.capability={ready:true,message:'合成场景：已配置',applicantName:'合成经办人'};
  await page.reload();await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).waitFor();
  assert.equal(await page.getByLabel('支付日期',{exact:true}).inputValue(),'2026-11-20');await page.getByText('合成经办人',{exact:true}).waitFor();
  assert(await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).isEnabled());
  assert.equal(await page.getByRole('checkbox').count(),0);
  assert.equal(await page.getByText('核对酒款金额',{exact:true}).count(),0);
  await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).click();await page.getByRole('button',{name:'重试并核对原操作',exact:true}).click();
  await page.getByRole('button',{name:'刷新审批状态',exact:true}).waitFor();assert.equal(submits,1);
  assert.deepEqual(requests.slice(-3).map(r=>r.action),['save','submit','submit']);assert.equal(saves,2);
  assert.equal(await page.getByRole('button',{name:'提交飞书付款审批',exact:true}).count(),0);
  assert.equal(await page.getByRole('link',{name:'在飞书查看审批 ↗'}).count(),1);
  const reqs=requests.filter(r=>r.action==='submit');assert.equal(reqs.length,2);assert.equal(reqs[0].key,reqs[1].key);
 });
 await scenario('刷新后仍可核对并重试同一未知申请，不新建实例',async()=>{
  fixture.invoice.status='unknown';await page.reload();
  const retry=page.getByRole('button',{name:'核对并重试原申请',exact:true});await retry.waitFor();assert(await retry.isDisabled());
  await page.getByRole('checkbox',{name:'确认核对并继续办理原申请'}).check();await retry.click();
  await page.getByText('审批中',{exact:true}).waitFor();assert.equal(submits,1);assert.equal(fixture.invoice.id,'synthetic-invoice');
  assert.match(await page.getByRole('link',{name:'在飞书查看审批 ↗'}).getAttribute('href'),/desktop-synthetic/);
 });
 await scenario('审批通过与实付状态独立，桌面及390px可操作',async()=>{
  await page.getByRole('button',{name:'刷新审批状态',exact:true}).click();await page.getByText('审批通过',{exact:true}).waitFor();
  assert.equal(fixture.order.paid,false);await page.getByRole('button',{name:'登记实际付款',exact:true}).click();
  const paid=page.getByLabel('本次实付总额（元）',{exact:true});assert.equal(await paid.inputValue(),'1680.00');assert.equal(await paid.getAttribute('readonly'),'');assert.equal(await page.getByText('本次结清桶数（仅订金填 0）',{exact:true}).count(),0);
  await page.getByLabel('付款说明',{exact:true}).fill('合成尚未提交的银行水单核对');let prompted=false;page.once('dialog',async dialog=>{prompted=true;await dialog.dismiss();});await page.getByRole('button',{name:'收起付款审批',exact:true}).click();assert(prompted,'closing parent checks nested actual-payment draft');assert(await paid.isVisible());await page.getByLabel('付款说明',{exact:true}).fill('');await screenshot('desktop.png');
  await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>document.querySelector('.order-approval-external')?.href.includes('mobile-synthetic'));await screenshot('mobile.png');
  await page.getByRole('button',{name:'预览付款明细',exact:true}).click();await screenshot('mobile-preview.png');await page.keyboard.press('Escape');
 });
 await scenario('新单无需先存草稿或勾选，保存回执重试沿用同一次提交意图',async()=>{
  fixture.invoice=null;upstreamInstance=false;dropSave=true;fixture.order.lines[0].priceSource='booking';
  const start=requests.length;
  await page.reload();
  const submit=page.getByRole('button',{name:'提交飞书付款审批',exact:true});await submit.waitFor();
  assert.equal(await page.getByRole('checkbox').count(),0);assert.equal(requests.length,start);await page.getByText('按原订购单价格计算',{exact:true}).waitFor();
  await page.locator('.order-approval-form-grid select').selectOption('monthly');
  await submit.evaluate(button=>{button.click();button.click();});
  await page.getByRole('button',{name:'重试并核对原操作',exact:true}).click();
  await page.getByRole('button',{name:'刷新审批状态',exact:true}).waitFor();
  assert.equal(submits,2);assert.deepEqual(requests.slice(start).map(r=>r.action),['save','save','submit']);
  assert.equal(requests[start].key,requests[start+1].key);assert.equal(fixture.invoice.orderPayment.settlementTerms,'monthly');
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}catch(e){errors.push('test: '+e.message);throw e;}finally{
 if(errors.length&&page)await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});
 await browser?.close();await new Promise(resolve=>server.close(resolve));
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({cases,errors,external,saves,submits,screenshots:shots,limitations:['使用真实 React 组件与合成内存接口；未连接数据库、真实飞书或配置。','Next 页面集成、真实授权及实际飞书提单由后续验证单独覆盖。']},null,2),{mode:0o600});
 console.log('Order approval UI evidence: '+evidence);
}
