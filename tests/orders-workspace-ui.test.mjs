// Full procurement React workspace with isolated synthetic HTTP fixtures.
// Run on the test server with node --import tsx, through taproom-test-queue.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {initial} from '../lib/domain.ts';
import {resolveUser} from '../lib/authorization.ts';
import {builtInTemplates,readonlyGrantablePermissions} from '../lib/permissions.ts';
import {baseLineAmount,correctOrderBase} from '../lib/order-base-edit.ts';
import {purchaseOrders} from '../lib/purchase-orders.ts';
import {purchasePaymentProgress} from '../lib/procurement.ts';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const evidence=process.env.ORDERS_WORKSPACE_UI_EVIDENCE_DIR||path.join(root,'.git/orders-workspace-qa/component-'+randomUUID());
await mkdir(evidence,{recursive:true,mode:0o700});
const now='2026-11-16T08:00:00.000Z',state=initial('synthetic-owner',now);
state.beers[0].name='合成浅色之马';state.beers[1].name='合成纯粹的绿';
const suppliers=[{_id:'supplier-a',name:'合成供应商甲',version:1,status:'active',beerIds:state.beers.map(b=>b.id),settlementTerms:'monthly'},{_id:'supplier-b',name:'合成供应商乙',version:1,status:'active',beerIds:state.beers.map(b=>b.id),settlementTerms:'cash'}];
function purchase(id,date,{order=id,number='合成订单 '+id,beer=state.beers[0].id,supplier=suppliers[0],count=2,received=0,price='1000',paid=false,planned=true,cancelled=0}={}){
 return {id,beerId:beer,supplierId:supplier._id,supplierName:supplier.name,supplierVersion:1,defaultSettlementTerms:supplier.settlementTerms,settlementTerms:supplier.settlementTerms,paymentStatus:paid?'paid':'unpaid',logistics:received===count?'arrived':'reserved',futures:false,liters:20,count,purchasePrice:price,produced:'',expires:'',arrived:'',batch:'',notes:'合成界面验收',receiptIds:Array.from({length:received},(_,i)=>'synthetic-'+id+'-keg-'+i),createdAt:date+'T08:00:00.000Z',createdBy:'synthetic-owner',updatedAt:now,receivedAt:received?now:null,...(order?{orderRef:{id:order,number,lineId:id}}:{}),...(planned?{booking:{orderDate:date,orderNote:'合成预订',originalArrival:'2026-12',expectedArrival:'2026-12',labelPrice:price,originalQuantity:count,cancelled,settled:paid?count:0,history:[]}}:{})};
}
state.purchases=[purchase('p-a1','2026-11-15',{order:'order-a',number:'合成订单 1115'}),purchase('p-a2','2026-11-15',{order:'order-a',number:'合成订单 1115',beer:state.beers[1].id,count:1}),purchase('p-b1','2026-11-14',{order:'order-b',number:'合成订单 1114',received:1}),purchase('p-legacy','2026-11-13',{order:'',planned:false,supplier:suppliers[1],count:1,price:'900'}),purchase('p-unknown','2026-11-12',{order:'',planned:false,supplier:suppliers[1],count:1,price:''}),purchase('p-done','2026-11-11',{order:'order-done',number:'合成已完成订单',count:1,received:1,paid:true}),purchase('p-cancel','2026-11-10',{order:'order-cancel',number:'合成已取消订单',count:1,cancelled:1})];
state.purchases[0].booking.labelPrice='1700';
state.purchases.push(purchase('p-paid-unknown','2026-11-09',{order:'',planned:false,price:'',count:1,received:1,paid:true}));
const pendingReservations=[{id:'pending-one',beerName:'合成资料待补酒款',supplierName:suppliers[1].name,quantity:1,expectedArrival:'',arrivalRange:'2027-02~2027-03',arrivalNote:'合成备注',orderNote:'待补每桶容量、采购价'}];
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGMIKJjwH4QZYAwATtQJPY7iDSQAAAAASUVORK5CYII=','base64');
// Resolve the same non-owner developer identity as the employee store API, using memory only.
const fakeDb={collection:name=>({findOne:async()=>name==='store_meta'?{owner:'synthetic-owner'}:null})};
const developer=await resolveUser(fakeDb,{_id:'synthetic-developer',username:'developer',displayName:'合成开发人员',accountType:'developer',role:'staff'});
assert.equal(developer.isDeveloper,true);assert.equal(developer.isOwner,false);
assert.equal(developer.templateId,'developer');assert.equal(developer.role,'admin');
const source=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import ProcurementPanel from ${JSON.stringify(path.join(root,'app/procurement-panel.tsx'))};
import FeedbackWidgetSession from './app/feedback-widget-session';
const initial=${JSON.stringify(state)},permissions=${JSON.stringify(builtInTemplates.manager.permissions)};window.__commands=[];
function App(){const [state,setState]=useState(initial),[revision,setRevision]=useState(10);const scope=new URLSearchParams(location.search).get('scope');const me=scope==='developer'?${JSON.stringify(developer)}:{id:scope||'synthetic-manager',templateId:scope?'readonly':'manager',permissions:scope==='limited'?['purchase.view']:scope==='readonly'?${JSON.stringify(readonlyGrantablePermissions)}:permissions};window.__refresh=()=>{setRevision(v=>v+1);window.dispatchEvent(new Event('taproom:refresh'));};return <><ProcurementPanel state={state} revision={revision} me={me} busy={false} act={async(type,payload)=>{window.__commands.push({type,payload});return null;}} onImportCommitted={()=>false}/><FeedbackWidgetSession userId={me.id} page="orders"/></>;}createRoot(document.getElementById('root')).render(<App/>);`;
const bundle=await build({stdin:{contents:source,resolveDir:root,sourcefile:'orders-workspace-fixture.tsx',loader:'tsx'},bundle:true,write:false,outdir:evidence,entryNames:'fixture',format:'iife',platform:'browser',tsconfig:path.join(root,'tsconfig.json'),jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'}});
const javascript=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'';
// Use the actual generated global/Tailwind styles; changed component CSS follows them.
let cssRoot=path.join(root,'.next/static/css');let cssFiles;try{cssFiles=await readdir(cssRoot);}catch{cssRoot='/opt/taproom-test/current/.next/static/css';cssFiles=await readdir(cssRoot);}
const baseCss=(await Promise.all(cssFiles.filter(f=>f.endsWith('.css')).sort().map(f=>readFile(path.join(cssRoot,f),'utf8')))).join('\n');
const errors=[],consoleErrors=[],unknownRequests=[],writes=[],external=[],cases=[],shots=[];
let failOrders=false,emptyOrders=false,revision=10;
const reply=(res,data,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
function grouped(){return emptyOrders?[]:purchaseOrders(state);}
function orderApproval(id){const order=grouped().find(o=>o.id===id);assert(order);return {revision,order:{id,number:order.number,supplierId:order.lines[0].supplierId,supplierName:order.lines[0].supplierName,paid:false,totalCents:order.lines.reduce((n,l)=>n+(l.purchaseCost?Number(l.purchaseCost)*100*l.ordered:0),0),settlementTerms:'monthly',lines:order.lines.map(l=>({purchaseId:l.purchaseId,name:l.beerName,quantity:l.ordered,liters:l.liters,amountCents:l.purchaseCost?Number(l.purchaseCost)*100*l.ordered:null}))},invoice:null,attachments:[{key:'original-1',name:'合成原单.png',mimeType:'image/png',url:'/api/synthetic-original.png'}],capability:{ready:false,message:'合成审批配置，不调用外部服务'},blockingReasons:[]};}
const baseHistory=[],baseNote='合成底单更正 · 已向供应商核对';
const developerHistory=[],developerNote='开发人员合成复核 · 两款同单';
async function orderBase(req,res,url){
 const scope=new URL(req.headers.referer).searchParams.get('scope');
 assert(scope===null||scope==='developer');
 const isDeveloper=scope==='developer',history=isDeveloper?developerHistory:baseHistory;
 const group=grouped().find(o=>o.id===(isDeveloper?'order-a':'order-b'));
 const rows=group.purchaseIds.map(id=>state.purchases.find(p=>p.id===id)),first=rows[0];
 const options=suppliers.map(s=>({supplierId:s._id,supplierName:s.name,supplierVersion:s.version,defaultSettlementTerms:s.settlementTerms}));
 const draft={orderId:group.id,revision,supplierId:first.supplierId,supplierVersion:first.supplierVersion,
  orderDate:first.booking.orderDate,orderNote:first.booking.orderNote,expectedArrival:first.booking.expectedArrival,
  lines:rows.map(p=>({purchaseId:p.id,beerId:p.beerId,count:p.count,liters:p.liters,lineAmountCents:baseLineAmount(p)}))};
 if(req.method==='GET'){
  assert.equal(url.searchParams.get('orderId'),group.id);
  return reply(res,{draft,suppliers:options,beers:state.beers.map(({id,name})=>({id,name})),history});
 }
 assert.equal(req.method,'POST');assert(req.headers['idempotency-key']);assert.equal(history.length,0);
 let raw='';for await(const chunk of req)raw+=chunk;
 const change=JSON.parse(raw);assert.deepEqual(change,{...draft,orderNote:isDeveloper?developerNote:baseNote});
 const actorName=isDeveloper?developer.name:'合成店长',at='2026-11-16T09:00:00.000Z';
 const {before,after}=correctOrderBase(state,group,change,options.find(s=>s.supplierId===change.supplierId),actorName,at,randomUUID);
 history.push({actorName,at,changes:{before,after}});revision++;
 return reply(res,{orderId:group.id,message:'底单已保存'});
}
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname.startsWith('/api/operations-observation'))return reply(res,{ok:true});
 if(url.pathname==='/api/procurement/order-base')return await orderBase(req,res,url);
 if(req.method!=='GET'){writes.push({method:req.method,path:url.pathname});return reply(res,{message:'Synthetic read-only fixture rejects mutations'},409);}
 if(url.pathname==='/api/feedback/notifications'){
  const id=req.headers['x-feedback-user-id'];
  assert(id,'Feedback polling must carry the active synthetic user');
  return reply(res,{me:{id,permissions:[]},notifications:[],unreadCount:0});
 }
 if(url.pathname==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(javascript);}
 if(url.pathname==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(baseCss+'\n'+css);}
 if(url.pathname.startsWith('/_next/static/')){const relative=url.pathname.slice('/_next/static/'.length);assert(!relative.includes('..'));const content=await readFile(path.join(root,'.next/static',relative)).catch(()=>readFile(path.join('/opt/taproom-test/current/.next/static',relative)));res.setHeader('content-type',relative.endsWith('.woff2')?'font/woff2':'application/octet-stream');return res.end(content);}
 if(url.pathname.startsWith('/brand/')||url.pathname==='/api/synthetic-original.png'){res.setHeader('content-type','image/png');return res.end(png);}
 if(url.pathname==='/api/suppliers')return reply(res,{suppliers});
 if(url.pathname==='/api/procurement/orders'){if(failOrders)return reply(res,{message:'合成读取失败，请重试'},503);await new Promise(r=>setTimeout(r,40));return reply(res,{revision,orders:grouped(),pendingReservations:emptyOrders?[]:pendingReservations});}
 if(url.pathname==='/api/procurement/booking-invoices')return reply(res,{invoices:[],capability:{ready:false,message:'合成付款单'}});
 if(url.pathname==='/api/procurement/order-approvals')return reply(res,orderApproval(url.searchParams.get('orderId')));
 if(url.pathname==='/api/procurement/order-management')return reply(res,{revision,orders:grouped().map(o=>({...o,supplierNames:[...new Set(o.lines.map(l=>l.supplierName))],blockers:[],createdAt:o.lines[0].createdAt})),trash:[]});
 if(url.pathname==='/api/procurement/order-payments'){const ids=url.searchParams.getAll('purchaseId');return reply(res,{revision,purchases:state.purchases.filter(p=>ids.includes(p.id)).map(p=>({id:p.id,name:state.beers.find(b=>b.id===p.beerId)?.name,orderNumber:p.orderRef?.number||p.id,money:purchasePaymentProgress(p)})),statements:[],pendingReceipts:[]});}
 if(url.pathname==='/api/procurement/logistics')return reply(res,{revision,items:[],canLinkReceipts:false,canDecideShortage:false});
 if(url.pathname==='/api/lifecycle')return reply(res,{revision,plans:[]});
 if(url.pathname.startsWith('/api/')){unknownRequests.push(url.pathname);return reply(res,{message:'Unexpected API in synthetic workspace'},404);}
 res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>:root{--primary:#246248;--primary-foreground:white;--background:#faf9f5;--foreground:#272e28;--border:#dedfd5;--muted:#f1f2eb;--muted-foreground:#606b5d}body{margin:0;background:#faf9f5;font:16px system-ui;color:#272e28}#root{max-width:1300px;margin:auto;padding:20px}button,input,select{font:inherit}button{cursor:pointer}button:disabled{opacity:.5;cursor:default}*{box-sizing:border-box}@media(max-width:600px){#root{padding:8px}}</style><div id="root"></div><script src="/fixture.js"></script></html>');
}catch(e){errors.push('server: '+e.message);reply(res,{message:'Synthetic fixture failure'},500);}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
let browser,page,context;
async function scenario(name,run){await run();cases.push(name);console.log('PASS '+name);}
async function shot(name){await page.evaluate(()=>document.fonts.ready);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page must fit viewport');await page.screenshot({path:path.join(evidence,name),fullPage:true});shots.push(name);}
async function checkFeedback(host){
 const trigger=host.locator(':scope > .feedback-widget-trigger-slot [data-testid="feedback-widget-trigger"]');
 await trigger.waitFor({state:'visible'});
 const result=await trigger.evaluate(button=>{
  const dialog=button.closest('dialog'),box=button.getBoundingClientRect(),frame=dialog.getBoundingClientRect();
  const controls=[...dialog.querySelectorAll('.ow-head-actions > button,.ow-head-actions > details > summary,.obe-head > button')];
  const collisions=controls.filter(control=>{
   const r=control.getBoundingClientRect();
   return r.width&&r.height&&box.left<r.right&&box.right>r.left&&box.top<r.bottom&&box.bottom>r.top;
  }).map(node=>node.getAttribute('aria-label')||node.textContent);
  return {
   visible:box.width>=44&&box.height>=44&&box.left>=Math.max(0,frame.left)-1&&box.top>=Math.max(0,frame.top)-1&&
    box.right<=Math.min(innerWidth,frame.right)+1&&box.bottom<=Math.min(innerHeight,frame.bottom)+1,
   hittable:button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)),
   controls:controls.length,collisions,
  };
 });
 assert(result.visible,'Feedback must be inside the active dialog and viewport');
 assert(result.hittable,'Feedback button must be reachable above the active header');
 assert(result.controls>0,'Expected actions in the active dialog header');
 assert.deepEqual(result.collisions,[],'Feedback must not overlap edit, more or close');
}
async function noOverflow(){assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page must fit viewport');for(const dialog of await page.getByRole('dialog').all())assert(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Dialog must fit viewport');}
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:'Asia/Shanghai'});
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==base){external.push(url.origin);return route.abort('blockedbyclient');}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!/503/.test(m.text()))consoleErrors.push(m.text());});
 const workspace=()=>page.getByRole('region',{name:'订购单统一工作区',exact:true});
 const orders=()=>workspace().locator('.ow-order-list > .ow-order');
 const detail=()=>page.locator('dialog.ow-detail-dialog[open]');
 const clear=()=>workspace().getByRole('button',{name:'清空筛选',exact:true}).click();
 const filter=name=>workspace().getByRole('button',{name:new RegExp('^'+name)}).click();
 const close=()=>detail().getByRole('button',{name:'关闭订单详情并返回列表',exact:true}).click();
 async function open(number){await workspace().getByRole('article',{name:'订购单 '+number,exact:true}).getByRole('button',{name:'查看详情 →',exact:true}).click();await detail().waitFor();}
 await page.goto(base+'/orders');
 await scenario('一个主列表同时包含预订及历史采购，同酒款不同日期仍分单',async()=>{
  await workspace().getByText('共 7 笔订单',{exact:true}).waitFor();
  assert.equal(await orders().count(),7);assert.equal(await workspace().getByRole('button',{name:'清空筛选',exact:true}).count(),0);
  assert.equal(await page.locator('.preorder-orders:visible').count(),0);assert.equal(await page.locator('.purchase-list:visible').count(),0);
  assert.equal(await workspace().getByRole('table',{name:'资料待补订购明细'}).count(),0);
  for(const number of ['合成订单 1115','合成订单 1114'])assert.equal(await workspace().getByRole('article',{name:'订购单 '+number,exact:true}).count(),1);
  const createBounds=await page.locator('#preorder-create').boundingBox();assert(createBounds&&createBounds.width>=150&&createBounds.height<=60,'New-order button remains a readable horizontal action');await shot('desktop-initial.png');
 });
 await scenario('搜索、供应商、日期及明细视图共享同一区域',async()=>{
  await workspace().getByLabel('订购日起',{exact:true}).fill('2026-11-14');await workspace().getByLabel('订购日止',{exact:true}).fill('2026-11-15');assert.equal(await orders().count(),2);
  await workspace().getByRole('combobox',{name:/^查看方式/}).selectOption('lines');assert.equal(await workspace().locator('.ow-line').count(),3);
  await workspace().getByLabel('搜索订购单',{exact:true}).fill('合成纯粹的绿');assert.equal(await workspace().locator('.ow-line').count(),1);
  await clear();await workspace().getByRole('combobox',{name:/^查看方式/}).selectOption('suppliers');assert.equal(await workspace().locator('.ow-supplier-group').count(),2);
  await workspace().getByRole('combobox',{name:/^供应商/}).selectOption('supplier-b');assert.equal(await workspace().locator('.ow-supplier-group').count(),1);assert.equal(await workspace().locator('.ow-line').count(),2);
  await clear();await workspace().getByRole('combobox',{name:/^查看方式/}).selectOption('orders');
 });
 await scenario('未知金额不按零元或已付款显示，取消和完成状态独立',async()=>{
  const unknown=workspace().getByRole('article',{name:'订购单 订购明细 p-unknown',exact:true});assert.equal(await unknown.locator('.ow-amount strong').textContent(),'金额待核对');
  assert.equal(await workspace().getByRole('article',{name:'订购单 合成已取消订单',exact:true}).getByText('已取消',{exact:true}).count(),1);
  await filter('待收货');assert.equal(await orders().count(),4);assert.equal(await workspace().getByRole('article',{name:'订购单 合成已完成订单',exact:true}).count(),0);
  await filter('待付款');assert.equal(await orders().count(),4);assert.equal(await workspace().getByRole('article',{name:'订购单 订购明细 p-unknown',exact:true}).count(),1);
  await filter('已完成');assert.equal(await workspace().getByRole('article',{name:'订购单 合成订单 1114',exact:true}).count(),0);assert.equal(await workspace().getByRole('article',{name:'订购单 合成已完成订单',exact:true}).count(),1);
  await clear();const paidUnknown=workspace().getByRole('article',{name:'订购单 订购明细 p-paid-unknown',exact:true});assert.match(await paidUnknown.textContent(),/已标记付款/);assert.match(await paidUnknown.textContent(),/待核对/);await filter('待付款');assert.equal(await workspace().getByRole('article',{name:'订购单 订购明细 p-paid-unknown',exact:true}).count(),0);await filter('已完成');assert.equal(await workspace().getByRole('article',{name:'订购单 订购明细 p-paid-unknown',exact:true}).count(),1);await clear();
 });
 await scenario('资料待补专门视图保留原工作表及缺项',async()=>{
  await filter('待补资料');const table=workspace().getByRole('table',{name:'资料待补订购明细'});await table.waitFor();assert.equal(await table.getByRole('link',{name:'查看工作表：合成资料待补酒款'}).getAttribute('href'),'/catalog?catalogRow=pending-one');
  assert.match(await table.textContent(),/待补每桶容量、采购价/);assert.equal(await workspace().locator('.ow-order-list').count(),0);await clear();
 });
 await scenario('键盘关闭详情后恢复原筛选及焦点，不重复铺明细',async()=>{
  await workspace().getByLabel('搜索订购单',{exact:true}).fill('合成订单 1115');await open('合成订单 1115');assert.equal(await detail().locator('[data-workspace-line]').count(),2);
  const firstLine=detail().locator('[data-workspace-line="p-a1"]');
  assert.match(await firstLine.textContent(),/订购单价¥1000 \/ 桶/);
  assert.doesNotMatch(await firstLine.textContent(),/标签价|折后单价|采购价|1700/);
  assert.match(await firstLine.locator('header strong').textContent(),/2,000\.00/);
  await detail().getByRole('button',{name:'附件与记录',exact:true}).click();await detail().locator('#purchase-detail-p-a1').waitFor();await noOverflow();
  await page.keyboard.press('Escape');await detail().waitFor({state:'hidden'});assert.equal(await workspace().getByLabel('搜索订购单',{exact:true}).inputValue(),'合成订单 1115');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'查看详情 →');await clear();
 });
 await scenario('原计划变更草稿阻止切换栏目与关闭抽屉',async()=>{
  await open('合成订单 1115');await detail().getByRole('button',{name:'到货与物流',exact:true}).click();await detail().getByRole('button',{name:'调整预计到货',exact:true}).first().click();
  await detail().getByLabel('变更原因',{exact:true}).fill('合成未保存改期');let prompts=0;
  page.once('dialog',async d=>{prompts++;await d.dismiss();});await detail().getByRole('button',{name:'订购底单',exact:true}).click();assert.equal(prompts,1);assert.equal(await detail().getByLabel('变更原因',{exact:true}).inputValue(),'合成未保存改期');
  page.once('dialog',async d=>{prompts++;await d.dismiss();});await page.keyboard.press('Escape');assert.equal(prompts,2);assert(await detail().isVisible());
  await detail().getByRole('button',{name:'放弃变更',exact:true}).click();await close();
 });
 await scenario('店长从付款与审批更正已部分到货的底单，在原单原栏目返回并重开核对',async()=>{
  await open('合成订单 1114');
  const payment=detail().getByRole('button',{name:'付款与审批',exact:true});
  await payment.click();
  await detail().getByRole('button',{name:'填写付款申请',exact:true}).waitFor();
  assert.equal(await detail().getByRole('checkbox',{name:/跨单|合并付款|选择付款明细/}).count(),0);
  const edit=detail().getByRole('button',{name:'编辑底单',exact:true});
  const editor=page.getByRole('dialog',{name:'编辑底单',exact:true}),note=editor.getByRole('textbox',{name:'备注',exact:true});
  await checkFeedback(detail());
  await edit.click();assert.equal(await note.inputValue(),'合成预订');
  await checkFeedback(editor);
  assert(await editor.getByLabel('容量（升/桶）',{exact:true}).isDisabled());
  await note.fill(baseNote);await noOverflow();await shot('desktop-edit-base.png');
  const refreshed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/procurement/orders'&&baseHistory.length===1&&r.ok());
  await editor.getByRole('button',{name:'保存更正',exact:true}).click();
  await editor.waitFor({state:'detached'});await refreshed;
  await detail().locator('.ow-detail-header').filter({hasText:'合成订单 1114'}).waitFor();
  assert.equal(await payment.getAttribute('aria-pressed'),'true');
  await detail().getByRole('button',{name:'核对本款付款单',exact:true}).waitFor();
  await detail().getByText('底单已更正。',{exact:true}).waitFor();
  await checkFeedback(detail());await shot('desktop-payment-return.png');await close();
  await open('合成订单 1114');
  await detail().getByText('订购备注：'+baseNote,{exact:true}).waitFor();
  await edit.click();assert.equal(await note.inputValue(),baseNote);
  await editor.getByText('底单更正记录（1）',{exact:true}).waitFor();
  await editor.getByRole('button',{name:'取消',exact:true}).click();await close();
  assert.equal(baseHistory.length,1);assert.equal(baseHistory[0].changes.after[0].received,1);
 });
 await scenario('合并付款从订单列表进入，按明细和供应商跨单勾选，退出清空选择',async()=>{
  const view=workspace().getByRole('combobox',{name:/^查看方式/});
  const select=id=>workspace().getByRole('checkbox',{name:'选择付款明细 合成浅色之马 '+id,exact:true});
  const selection=workspace().getByRole('region',{name:'已选待付款明细'});
  await page.getByRole('button',{name:'合并付款',exact:true}).click();
  assert.equal(await view.inputValue(),'lines');await select('p-a1').check();
  await view.selectOption('suppliers');assert(await select('p-a1').isChecked());await select('p-b1').check();
  assert.match(await selection.textContent(),/已选 2 条/);
  await workspace().getByRole('button',{name:'上传付款单并核对',exact:true}).click();
  await page.getByRole('dialog',{name:'供应商付款单',exact:true}).getByRole('button',{name:'关闭',exact:true}).click();
  assert.match(await selection.textContent(),/已选 2 条/);
  await page.getByRole('button',{name:'退出合并付款',exact:true}).click();
  assert.equal(await selection.count(),0);assert.equal(await view.inputValue(),'orders');assert.equal(await orders().count(),7);
  await view.selectOption('lines');assert.equal(await select('p-a1').isChecked(),false);
  await view.selectOption('orders');
 });
 await scenario('两类订单各自保留付款办理入口，详情没有跨单选择',async()=>{
  await open('合成订单 1115');await detail().getByRole('button',{name:'付款与审批',exact:true}).click();
  assert.equal(await detail().getByRole('checkbox',{name:/跨单|合并付款|选择付款明细/}).count(),0);
  const invoiceButtons=detail().getByRole('button',{name:'核对本款付款单',exact:true});assert.equal(await invoiceButtons.count(),2);
  await invoiceButtons.first().click();const invoice=page.getByRole('dialog',{name:'供应商付款单',exact:true});await invoice.waitFor();await invoice.getByRole('button',{name:'关闭',exact:true}).click();assert(await detail().isVisible());await close();
  await open('订购明细 p-legacy');await detail().getByRole('button',{name:'付款与审批',exact:true}).click();await detail().getByRole('button',{name:'开始登记付款',exact:true}).waitFor();assert.match(await detail().locator('.order-payment-panel').textContent(),/900/);await close();
 });
 await scenario('详情收货接续父表单且未写入业务',async()=>{await open('合成订单 1115');await detail().getByRole('button',{name:'到店收货',exact:true}).first().click();await detail().waitFor({state:'hidden'});await page.getByRole('form',{name:'采购实际收货'}).waitFor();await page.waitForFunction(()=>{const form=document.querySelector('form[aria-label="采购实际收货"]');return form&&(form===document.activeElement||form.contains(document.activeElement));});assert.equal(await page.getByLabel('本次实际到货桶数',{exact:true}).inputValue(),'');await page.getByRole('button',{name:'取消收货',exact:true}).click();assert.equal(await page.evaluate(()=>window.__commands.length),0);});
 await scenario('旧原单深链在异步读取后定位目标明细，刷新不丢目标',async()=>{
  await page.goto(base+'/orders?bookingOrder=order-a&purchaseId=p-a2#purchase-detail-p-a2');await detail().locator('#purchase-detail-p-a2').waitFor();
  await page.waitForFunction(()=>document.activeElement?.id==='purchase-detail-p-a2'||document.getElementById('purchase-detail-p-a2')?.contains(document.activeElement));
  assert.equal(await detail().locator('#purchase-detail-p-a1').count(),0);await page.evaluate(()=>window.__refresh());await detail().locator('#purchase-detail-p-a2').waitFor();await close();
 });
 await scenario('新增目标随异步刷新出现后接续付款深链',async()=>{await page.goto(base+'/orders?bookingOrder=order-late&paymentApproval=1');await workspace().getByText('共 7 笔订单',{exact:true}).waitFor();assert.equal(await detail().count(),0);state.purchases.push(purchase('p-late','2026-11-16',{order:'order-late',number:'合成新保存订单'}));await page.evaluate(()=>window.__refresh());await detail().getByLabel('支付日期',{exact:true}).waitFor();await close();state.purchases=state.purchases.filter(p=>p.id!=='p-late');});
 await scenario('付款审批深链和审批草稿离页保护仍可用',async()=>{
  await page.goto(base+'/orders?bookingOrder=order-a&paymentApproval=1#booking-original');await detail().getByLabel('支付日期',{exact:true}).waitFor();await detail().getByLabel('支付日期',{exact:true}).fill('2026-11-20');let prompted=false;
  page.once('dialog',async d=>{prompted=true;await d.dismiss();});await detail().getByRole('button',{name:'订购底单',exact:true}).click();assert(prompted);assert.equal(await detail().getByLabel('支付日期',{exact:true}).inputValue(),'2026-11-20');
  page.once('dialog',d=>d.accept());await close();await page.evaluate(()=>sessionStorage.clear());
 });
 await scenario('审批配置链接关闭抽屉并定位展开的配置入口',async()=>{await page.goto(base+'/orders?bookingOrder=order-a&paymentApproval=1');await detail().getByLabel('支付日期',{exact:true}).waitFor();const help=detail().locator('summary').filter({hasText:'查看处理方式'});if(await help.count())await help.click();await detail().getByRole('link',{name:'核对飞书付款表单',exact:true}).click();await detail().waitFor({state:'hidden'});await page.locator('#feishu-payment-form').waitFor({state:'visible'});});
 await scenario('订单管理入口及回收站关闭后主列表继续可用',async()=>{
  await page.getByRole('button',{name:'删除与回收站',exact:true}).click();const management=page.getByRole('dialog',{name:'订单管理',exact:true});await management.getByRole('heading',{name:'合成订单 1115',exact:true}).waitFor();await management.getByRole('button',{name:/^回收站/}).click();await management.getByRole('button',{name:'关闭管理',exact:true}).click();await management.waitFor({state:'detached'});assert.equal(await orders().count(),7);
 });
 await scenario('详情的删除与回收站入口收在更多操作内',async()=>{
  await open('合成订单 1115');
  const remove=detail().getByRole('button',{name:'删除订单与回收站',exact:true});
  assert.equal(await remove.count(),0);
  await detail().getByText('更多操作',{exact:true}).click();await remove.waitFor();
  await detail().getByText('更多操作',{exact:true}).click();await close();
 });
 await scenario('开发人员从列表及付款详情打开底单，保存两款订单备注后离开重开核对',async()=>{
  await page.goto(base+'/orders?scope=developer');
  const row=workspace().getByRole('article',{name:'订购单 合成订单 1115',exact:true});
  const listEdit=row.getByRole('button',{name:'编辑底单',exact:true});
  const editor=page.getByRole('dialog',{name:'编辑底单',exact:true});
  const note=editor.getByRole('textbox',{name:'备注',exact:true});
  const cancel=editor.getByRole('button',{name:'取消',exact:true});
  await listEdit.waitFor();await shot('developer-list.png');await listEdit.click();
  assert.equal(await note.inputValue(),'合成预订');await cancel.click();await editor.waitFor({state:'detached'});
  await open('合成订单 1115');
  const payment=detail().getByRole('button',{name:'付款与审批',exact:true});
  await payment.click();await detail().getByRole('button',{name:'填写付款申请',exact:true}).waitFor();
  const detailEdit=detail().getByRole('button',{name:'编辑底单',exact:true});
  await detailEdit.waitFor();await checkFeedback(detail());await shot('developer-payment.png');await detailEdit.click();
  assert.equal(await note.inputValue(),'合成预订');await note.fill(developerNote);await noOverflow();
  await checkFeedback(editor);await shot('developer-edit-base.png');
  await editor.getByRole('button',{name:'保存更正',exact:true}).click();
  await editor.waitFor({state:'detached'});await detail().getByText('底单已更正。',{exact:true}).waitFor();
  assert.equal(await payment.getAttribute('aria-pressed'),'true');
  assert.match(await detail().locator('.ow-detail-header').textContent(),/合成订单 1115/);
  await close();await page.reload();await open('合成订单 1115');
  const saved=detail().getByText('订购备注：'+developerNote,{exact:true});
  await saved.first().waitFor();assert.equal(await saved.count(),2);
  assert.equal(await detail().getByRole('button',{name:'订购底单',exact:true}).getAttribute('aria-pressed'),'true');
  await checkFeedback(detail());await shot('developer-details.png');
  await detailEdit.click();assert.equal(await note.inputValue(),developerNote);
  await editor.getByText('底单更正记录（1）',{exact:true}).waitFor();
  assert.equal(developerHistory.length,1);assert.equal(developerHistory[0].actorName,developer.name);
  assert.deepEqual(developerHistory[0].changes.after.map(line=>line.orderNote),[developerNote,developerNote]);
  await checkFeedback(editor);await shot('developer-reopened.png');await cancel.click();await close();
  await page.goto(base+'/orders');await workspace().getByText('共 7 笔订单',{exact:true}).waitFor();
 });
 await scenario('390px列表、待补资料和详情无横向溢出',async()=>{
  await page.setViewportSize({width:390,height:844});await shot('mobile-list.png');const createBounds=await page.locator('#preorder-create').boundingBox();assert(createBounds&&createBounds.width>=150&&createBounds.height<=60,'Mobile new-order action is not squeezed vertically');await open('合成订单 1115');await checkFeedback(detail());await shot('mobile-details.png');await noOverflow();
  await detail().getByRole('button',{name:'附件与记录',exact:true}).click();await detail().locator('#purchase-detail-p-a1').waitFor();await shot('mobile-original.png');await noOverflow();await close();
  await open('合成订单 1114');await checkFeedback(detail());
  await detail().getByRole('button',{name:'编辑底单',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'编辑底单',exact:true});
  await editor.getByRole('textbox',{name:'备注',exact:true}).waitFor();
  await checkFeedback(editor);await noOverflow();await shot('mobile-edit-base.png');
  const scroll=await editor.evaluate(node=>{
   const body=node.querySelector('.obe-body'),head=node.querySelector('.obe-head'),foot=node.querySelector('.obe-foot');
   const atTop=body.scrollTop===0,top=head.getBoundingClientRect().top,bottom=foot.getBoundingClientRect().bottom;
   body.scrollTop=body.scrollHeight;
   return {atTop,scrolled:body.scrollTop>0,fixed:top===head.getBoundingClientRect().top&&bottom===foot.getBoundingClientRect().bottom,
    bounded:body.getBoundingClientRect().top>=head.getBoundingClientRect().bottom-1&&body.getBoundingClientRect().bottom<=foot.getBoundingClientRect().top+1&&bottom<=innerHeight+1};
  });
  assert.deepEqual(scroll,{atTop:true,scrolled:true,fixed:true,bounded:true});
  await checkFeedback(editor);await shot('mobile-editor-scrolled.png');
  await editor.getByRole('button',{name:'关闭底单编辑',exact:true}).click();await editor.waitFor({state:'detached'});
  await checkFeedback(detail());await close();await filter('待补资料');await shot('mobile-pending.png');await clear();
 });
 await scenario('只读账号不可见管理、付款、收货与变更操作',async()=>{
  await page.goto(base+'/orders?scope=readonly');await workspace().getByText('共 7 笔订单',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:/^(删除与回收站|编辑底单|合并付款)$/}).count(),0);
  await open('合成订单 1115');assert.equal(await detail().getByRole('button',{name:/^(到店收货|编辑底单|删除订单与回收站)$/}).count(),0);
  assert.equal(await detail().getByText('更多操作',{exact:true}).count(),0);
  await detail().getByRole('button',{name:'付款与审批',exact:true}).click();
  assert.equal(await detail().locator('.order-approval-panel').count(),0);
  assert.equal(await detail().getByRole('button',{name:/^(核对本款付款单|查看本款付款单|填写付款申请|编辑底单)$/}).count(),0);
  await close();
 });
 await scenario('读取失败可重试，空列表与无匹配区分明确',async()=>{
  failOrders=true;await page.goto(base+'/orders');await workspace().getByRole('alert').filter({hasText:'合成读取失败'}).waitFor();failOrders=false;await workspace().getByRole('button',{name:'重新读取',exact:true}).click();await workspace().getByText('共 7 笔订单',{exact:true}).waitFor();
  await workspace().getByLabel('搜索订购单',{exact:true}).fill('不存在的合成酒款');await workspace().getByRole('heading',{name:'没有符合条件的订单',exact:true}).waitFor();emptyOrders=true;await page.goto(base+'/orders');await workspace().getByRole('heading',{name:'还没有订购单',exact:true}).waitFor();emptyOrders=false;
 });
 assert.deepEqual(unknownRequests,[]);assert.deepEqual(writes,[]);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);
}catch(error){errors.push('test: '+error.message);await page?.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
finally{
 await browser?.close();await new Promise(resolve=>server.close(resolve));
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({cases,errors,consoleErrors,unknownRequests,writes,external,screenshots:shots,limitations:['Full ProcurementPanel and child components, synthetic in-memory HTTP APIs; no database or external providers.','Actual public build and authenticated read-only verification must run separately.']},null,2)+'\n',{mode:0o600});console.log('Orders workspace UI evidence: '+evidence);
}
