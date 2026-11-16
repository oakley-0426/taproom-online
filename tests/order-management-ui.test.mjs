// Actual React management component with explicit synthetic HTTP fixtures.
// No database, providers, operating data or business credentials are used.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const evidence=process.env.ORDER_MANAGEMENT_UI_EVIDENCE_DIR||path.join(root,'.runtime/order-management-ui-'+randomUUID());
await mkdir(evidence,{recursive:true,mode:0o700});
const source=`import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';import Panel from ${JSON.stringify(path.join(root,'app/order-management-panel.tsx'))};import {canManagePurchaseOrders} from ${JSON.stringify(path.join(root,'lib/order-management.ts'))};
function App(){const [open,O]=useState(false),[refresh,R]=useState(0);useEffect(()=>{const f=()=>R(x=>x+1);window.addEventListener('taproom:refresh',f);return()=>window.removeEventListener('taproom:refresh',f)},[]);const allowed=canManagePurchaseOrders({permissions:location.search.includes('employee')?['purchase.view','beer.view','supplier.view','purchase.edit']:['purchase.view','beer.view','supplier.view','purchase.manage']});return <><p id="refresh">系统刷新 {refresh}</p>{allowed?<button onClick={()=>O(true)}>订单管理</button>:<p>无订单管理权限</p>}{open&&<Panel onClose={()=>O(false)}/>}</>};createRoot(document.getElementById('root')).render(<App/>);`;
const bundle=await build({stdin:{contents:source,resolveDir:root,sourcefile:'order-management-fixture.tsx',loader:'tsx'},bundle:true,write:false,outdir:evidence,entryNames:'fixture',format:'iife',platform:'browser',tsconfig:path.join(root,'tsconfig.json'),jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const javascript=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text,css=bundle.outputFiles.find(file=>file.path.endsWith('.css'))?.text||'';
const fixture={revision:4,orders:[
 {id:'order-removable',number:'合成误建订购单',purchaseIds:['purchase-a','purchase-b'],supplierNames:['合成供应商甲'],createdAt:'2026-11-15T04:20:00Z',blockers:[],lines:[{purchaseId:'purchase-a',beerName:'合成淡色艾尔',liters:20,ordered:2},{purchaseId:'purchase-b',beerName:'合成波特',liters:10,ordered:1}]},
 {id:'order-blocked',number:'合成已收货订单',purchaseIds:['purchase-c'],supplierNames:['合成供应商乙'],createdAt:'2026-11-14T04:20:00Z',blockers:['已有实收酒桶','存在付款审批记录'],lines:[{purchaseId:'purchase-c',beerName:'合成拉格',liters:20,ordered:1,planned:true}]},
 {id:'order-legacy',number:'合成历史采购单',purchaseIds:['purchase-legacy'],supplierNames:['合成供应商丙'],createdAt:'2026-11-12T04:20:00Z',blockers:['已有付款记录'],lines:[{purchaseId:'purchase-legacy',beerName:'合成历史酒款',liters:20,ordered:1,planned:false}]}
],trash:[]};
const errors=[],external=[],cases=[],requests=[],receipts=new Map();let deny=false,conflict=false,deletes=0,restores=0,dropDelete=true;
function reply(res,body,status=200){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));}
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>*{box-sizing:border-box}body{margin:0;background:#f7f7f2;font:16px system-ui}#root{padding:24px}button{font:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:default}input,textarea,select{font:inherit}button[data-slot=button]{border:1px solid #c7d0c7;border-radius:8px;padding:8px 14px;background:#fff}button[data-variant=default]{background:#30382f;color:#fff}button[data-variant=destructive]{background:#a02c28;color:#fff}</style><div id="root"></div><script src="/fixture.js"></script></html>');}
  if(url.pathname==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(javascript);}
  if(url.pathname==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(css);}
  if(url.pathname==='/favicon.ico'){res.writeHead(204);return res.end();}
  if(url.pathname!=='/api/procurement/order-management'){res.writeHead(404);return res.end();}
  if(deny)return reply(res,{message:'没有订单管理权限'},403);
  if(req.method==='GET')return reply(res,fixture);
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw),key=req.headers['idempotency-key'];assert(key);assert.equal(body.confirmed,true);assert(body.reason.trim());requests.push({key,raw});
  const previous=receipts.get(key);if(previous){assert.equal(previous.raw,raw);return reply(res,previous.result);}
  if(conflict){conflict=false;fixture.revision++;return reply(res,{message:'系统资料已变化，请刷新核对'},409);}
  assert.equal(body.revision,fixture.revision);
  if(body.action==='delete'){
   const order=fixture.orders.find(order=>order.id===body.orderId);assert(order);assert.equal(order.blockers.length,0);deletes++;fixture.orders=fixture.orders.filter(row=>row.id!==order.id);fixture.trash.push({...order,deletedAt:'2026-11-16T04:30:00Z',deletedBy:'合成店主',reason:body.reason});
  }else{assert.equal(body.action,'restore');const order=fixture.trash.find(order=>order.id===body.orderId);assert(order);restores++;fixture.trash=fixture.trash.filter(row=>row.id!==order.id);const {deletedAt,deletedBy,reason,...active}=order;fixture.orders.push(active);}
  fixture.revision++;const result={revision:fixture.revision,result:{orderId:body.orderId,message:body.action==='delete'?'订单已移入回收站':'订单已恢复'}};receipts.set(key,{raw,result});return reply(res,result);
 }catch(error){errors.push('fixture: '+error.message);reply(res,{message:'合成请求校验失败'},500);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
let browser,page;
async function scenario(name,run){await run();cases.push(name);console.log('PASS '+name);}
async function shot(name){await page.evaluate(()=>document.fonts.ready);assert(await page.evaluate(()=>{const el=document.querySelector('dialog');return document.documentElement.scrollWidth<=innerWidth&&(!el||el.scrollWidth<=el.clientWidth+1)}),'No horizontal overflow');await page.screenshot({path:path.join(evidence,name),fullPage:true});}
async function open(){await page.getByRole('button',{name:'订单管理',exact:true}).click();await page.getByRole('dialog',{name:'订单管理',exact:true}).waitFor();await page.getByText('合成误建订购单',{exact:true}).waitFor();}
try{
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_FONTCONFIG_FILE?{env:{...process.env,FONTCONFIG_FILE:process.env.BROWSER_FONTCONFIG_FILE}}:{}),...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Shanghai'});
 await context.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==base){external.push(url.origin);return route.abort();}if(url.pathname==='/api/procurement/order-management'&&req.method()==='POST'&&req.postDataJSON().action==='delete'&&dropDelete){dropDelete=false;await route.fetch();return route.abort('failed');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
 await scenario('管理员入口、整单明细、关联阻止与原单入口',async()=>{
  await page.goto(base);await open();assert.equal(await page.locator('.order-management-card').count(),3);
  const blocked=page.locator('.order-management-card').filter({hasText:'合成已收货订单'});assert(await blocked.getByRole('button',{name:'删除订单',exact:true}).isDisabled());assert.equal(await blocked.getByRole('link',{name:'查看原单 / 处理关联'}).getAttribute('href'),'/orders?bookingOrder=order-blocked&purchaseId=purchase-c');const legacy=page.locator('.order-management-card').filter({hasText:'合成历史采购单'});await legacy.getByText('请从原单核对收货、付款及相关记录；此类历史订单暂不提供取消数量操作。',{exact:true}).waitFor();assert.equal(await legacy.getByText('取消未到货桶数、核对收货及付款，请从原单继续办理。',{exact:true}).count(),0);await blocked.getByText('取消未到货桶数、核对收货及付款，请从原单继续办理。',{exact:true}).waitFor();await shot('desktop-list.png');
 });
 await scenario('酒款搜索、供应商和创建日期筛选',async()=>{
  await page.getByRole('searchbox',{name:'搜索订单'}).fill('波特');assert.equal(await page.locator('.order-management-card').count(),1);
  await page.getByRole('button',{name:'清空条件',exact:true}).click();await page.getByLabel('供应商',{exact:true}).selectOption('合成供应商乙');assert.equal(await page.locator('.order-management-card').count(),1);
  await page.getByRole('button',{name:'清空条件',exact:true}).click();await page.getByLabel('创建日期从').fill('2026-11-15');assert.equal(await page.locator('.order-management-card').count(),1);await page.getByRole('button',{name:'清空条件',exact:true}).click();
 });
 await scenario('删除原因及确认必填、取消不写入、离开提示保留输入',async()=>{
  await page.locator('.order-management-card').filter({hasText:'合成误建订购单'}).getByRole('button',{name:'删除订单',exact:true}).click();
  const confirm=page.getByRole('region',{name:'确认删除订单'});assert(await confirm.getByRole('button',{name:'确认移入回收站'}).isDisabled());await page.getByLabel('删除原因',{exact:true}).fill('重复登记，保留正确原单');assert(await confirm.getByRole('button',{name:'确认移入回收站'}).isDisabled());
  page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'关闭管理',exact:true}).click();assert.equal(await page.getByLabel('删除原因',{exact:true}).inputValue(),'重复登记，保留正确原单');assert.equal(requests.length,0);
  page.once('dialog',dialog=>dialog.accept());await confirm.getByRole('button',{name:'取消',exact:true}).click();assert.equal(await confirm.count(),0);assert.equal(requests.length,0);
 });
 await scenario('删除回执丢失沿用同一请求，刷新全系统与回收站',async()=>{
  await page.locator('.order-management-card').filter({hasText:'合成误建订购单'}).getByRole('button',{name:'删除订单',exact:true}).click();await page.getByLabel('删除原因',{exact:true}).fill('重复登记，保留正确原单');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'确认移入回收站'}).click();
  await page.getByRole('button',{name:'核对并重试本次操作'}).waitFor();assert(await page.getByLabel('删除原因',{exact:true}).isDisabled());assert(await page.getByRole('button',{name:'关闭管理',exact:true}).isEnabled());page.once('dialog',dialog=>dialog.dismiss());await page.getByRole('button',{name:'关闭管理',exact:true}).click();await page.getByRole('button',{name:'核对并重试本次操作'}).click();
  await page.getByText('订单已移入回收站',{exact:true}).waitFor();await page.getByText('系统刷新 1',{exact:true}).waitFor();assert.equal(deletes,1);assert.equal(requests.length,2);assert.equal(requests[0].key,requests[1].key);assert.equal(requests[0].raw,requests[1].raw);
  await page.getByRole('button',{name:/^回收站/}).click();await page.getByText('合成店主',{exact:true}).waitFor();await page.getByText('重复登记，保留正确原单',{exact:true}).waitFor();assert.equal(await page.locator('.order-management-card').count(),1);await shot('desktop-recycle.png');
 });
 await scenario('恢复保留原因，版本冲突刷新后须重新确认',async()=>{
  await page.getByRole('button',{name:'恢复订单',exact:true}).click();await page.getByLabel('恢复原因',{exact:true}).fill('核对原单后恢复');await page.getByRole('checkbox').check();conflict=true;await page.getByRole('button',{name:'确认恢复订单',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'系统资料已变化'}).waitFor();assert.equal(await page.getByLabel('恢复原因',{exact:true}).inputValue(),'核对原单后恢复');assert.equal(await page.getByRole('checkbox').isChecked(),false);assert.equal(restores,0);
  await page.getByRole('checkbox').check();await page.getByRole('button',{name:'确认恢复订单',exact:true}).click();await page.getByText('订单已恢复',{exact:true}).waitFor();await page.getByText('系统刷新 2',{exact:true}).waitFor();assert.equal(restores,1);await page.getByRole('button',{name:/^全部订单/}).click();await page.getByText('合成误建订购单',{exact:true}).waitFor();
 });
 await scenario('手机卡片、触控及键盘关闭',async()=>{
  await page.setViewportSize({width:390,height:844});await shot('mobile-list.png');await page.locator('.order-management-card').filter({hasText:'合成误建订购单'}).getByRole('button',{name:'删除订单',exact:true}).click();await shot('mobile-confirm.png');await page.getByRole('button',{name:'取消',exact:true}).click();await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
 });
 await scenario('普通编辑权限不能看到入口，服务端撤权清空列表',async()=>{
  await page.goto(base+'?employee=1');await page.getByText('无订单管理权限',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'订单管理',exact:true}).count(),0);
  await page.goto(base);await open();deny=true;await page.getByRole('button',{name:'刷新',exact:true}).click();await page.getByRole('alert').filter({hasText:'没有订单管理权限'}).waitFor();assert.equal(await page.locator('.order-management-card').count(),0);assert.equal(await page.getByRole('button',{name:'删除订单',exact:true}).count(),0);
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
}catch(error){if(page){console.error(await page.locator('body').innerText().catch(()=>''));await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});}throw error;}
finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));await writeFile(path.join(evidence,'results.json'),JSON.stringify({at:new Date().toISOString(),cases,errors,external,deletes,restores,requests:requests.length,limitations:['Real React component with declared synthetic HTTP fixtures. No database, provider, business data or physical device verification.']},null,2)+'\n',{mode:0o600});console.log('Evidence: '+evidence);}
