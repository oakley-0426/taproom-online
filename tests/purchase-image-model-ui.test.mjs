// Real React event/state checks with synthetic HTTP. No provider or database is contacted.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),temporary=await mkdtemp(path.join(tmpdir(),'taproom-purchase-image-model-ui-'));
const responsive=process.argv.includes('--responsive'),replayIndex=process.argv.indexOf('--replay-report');
const replay=replayIndex>=0?JSON.parse(await readFile(process.argv[replayIndex+1],'utf8')):null;let styles=await readFile(path.join(root,'app/purchase-image-import.css'),'utf8');
const captureIndex=process.argv.indexOf('--capture-dir'),captureDirectory=captureIndex>=0?path.resolve(process.argv[captureIndex+1]):null;
if(captureDirectory)await mkdir(captureDirectory,{recursive:true});
if(responsive){
 const context={};runInNewContext(await readFile(path.join(root,'.next/server/app/orders/page_client-reference-manifest.js'),'utf8'),context);
 const files=[...new Set(Object.values(context.__RSC_MANIFEST['/orders/page'].entryCSSFiles).flat().map(file=>file.path))];
 styles=(await Promise.all(files.map(file=>readFile(path.join(root,'.next',file),'utf8')))).join('\n');
 // Load the candidate's scoped source last so geometry can be checked before rebuilding Next.
 styles+='\n'+await readFile(path.join(root,'app/purchase-image-import.css'),'utf8')+'\n'+await readFile(path.join(root,'app/searchable-master-select.css'),'utf8');
}
await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Panel from './app/purchase-image-import';import {initial} from './lib/domain';import {purchaseDocumentImport} from './lib/purchase-document-import';import {analyzePurchaseImport} from './lib/purchase-import';
const root=createRoot(document.getElementById('root'));window.commits=[];window.testState=initial('synthetic');window.documentImport=purchaseDocumentImport;window.analyzePurchaseImport=analyzePurchaseImport;
window.renderImport=(me,suppliers)=>root.render(<Panel state={window.testState} revision={1} me={me} busy={false} suppliers={suppliers} onImportCommitted={data=>{window.commits.push(data);return true;}}/>);`,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',outfile:path.join(temporary,'panel.js'),loader:{'.css':'empty'},define:{'process.env':'{}','process.env.NODE_ENV':'"production"'},tsconfig:path.join(root,'tsconfig.json')});
const script=await readFile(path.join(temporary,'panel.js')),base='http://127.0.0.1:55552';
const me={id:'synthetic-owner',permissions:['purchase.view','purchase.edit','supplier.view','beer.view','model.call','beer.edit','supplier.edit']};
const document=replay?.procurement??{classification:'purchase',documentType:'supplier-sales-order',supplierName:'合成供货公司',orderNumber:'SYNTHETIC-ORDER',hasUnallocatedDiscount:true,rows:['合成前缀太平洋海20L','合成前缀逐梦天空20L','合成前缀童星粉橙20L'].map((name,index)=>({id:'document-row-'+(index+1),name,brewery:'',milliliters:'20000',count:'1',purchasePrice:index?'1680.00':'1580.00',priceBasis:'per-keg',packaging:'keg'}))};
const mixedDocument={...document,classification:'line-items',documentType:'item-table',orderNumber:'',rows:[{...document.rows[0],count:'3',purchasePrice:'340'},{...document.rows[0],id:'mixed-keg-b',count:'4',purchasePrice:'340'},{...document.rows[1],id:'mixed-can-a',name:'合成罐装A',milliliters:'330',count:'24',purchasePrice:'13.3333',packaging:'unsupported'},{...document.rows[2],id:'mixed-can-b',name:'合成罐装B',milliliters:'330',count:'12',purchasePrice:'13.3333',packaging:'unsupported'}]};
const suppliers=[{_id:'supplier-exact',name:document.supplierName,status:'active',version:4,settlementTerms:'monthly'},{_id:'supplier-partial',name:document.supplierName+'分部',status:'active',version:2,settlementTerms:'cash'}];
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6VAAAAABJRU5ErkJggg==','base64');
const requests=[],errors=[];let browser,page,responseMode='structured';
try{
 browser=await chromium.launch({headless:true,...((process.env.CHROMIUM_PATH||process.env.CHROME_PATH)?{executablePath:process.env.CHROMIUM_PATH||process.env.CHROME_PATH}:{})});
 const context=await browser.newContext({viewport:{width:390,height:900}});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());assert.equal(url.origin,base,'this synthetic test cannot leave loopback');
  if(url.pathname==='/panel.js')return route.fulfill({contentType:'application/javascript; charset=utf-8',body:script});
  if(url.pathname==='/styles.css')return route.fulfill({contentType:'text/css; charset=utf-8',body:styles});
  if(url.pathname==='/api/procurement/imports'&&request.method()==='POST'){
   requests.push({kind:'image',body:request.postDataBuffer()});
   const source={id:'source-sha',kind:'local-image',sha256:'source-sha',name:'synthetic-order.png',imageUrl:'/original.png'};
   if(responseMode==='no-model')return route.fulfill({status:403,json:{code:'MODEL_PERMISSION_REQUIRED'}});
   if(responseMode==='origin')return route.fulfill({status:403,json:{code:'ORIGIN_MISMATCH'}});
   if(responseMode==='expired')return route.fulfill({status:401,json:{message:'请先登录'}});
   if(responseMode==='revoked')return route.fulfill({status:403,json:{message:'权限不足或已被撤销'}});
   if(responseMode==='failure')return route.fulfill({status:503,json:{message:'图片服务暂不可用，请稍后重试'}});
   if(responseMode==='registered')return route.fulfill({json:{source,text:'',analysis:{rows:[],unassigned:[]},reviewSource:'registered_receipt',registered:{purchaseIds:['purchase-original'],sourceId:source.id}}});
   if(responseMode==='legacy')return route.fulfill({json:{source,text:'错误旧结果 20L 1桶 1元/桶',analysis:{rows:[],unassigned:[]}}});
   return route.fulfill({json:{source,reviewSource:'structured_candidate',provider:'synthetic-provider',purchaseDocument:responseMode==='line-items'?mixedDocument:document,text:'this server copy is deliberately ignored',analysis:{rows:[],unassigned:['stale analysis must not override the structured result']}}});
  }
  if(url.pathname==='/api/procurement/imports/source-sha/status')return route.fulfill({json:{registered:null}});
  if(url.pathname==='/original.png')return route.fulfill({contentType:'image/png',body:png});
  if(url.pathname==='/api/procurement/imports/source-sha/confirm'){
   requests.push({kind:'confirm',body:request.postDataJSON(),key:request.headers()['idempotency-key']});
   if(responseMode==='confirm-origin')return route.fulfill({status:403,json:{code:'ORIGIN_MISMATCH'}});
   return route.fulfill({json:{state:{},revision:2,me:{...me,name:'合成用户',role:'admin',mustChangePassword:false},result:{purchaseIds:['purchase-new'],sourceId:'source-sha',message:'已登记合成采购'}}});
  }
  assert.ok(!url.pathname.startsWith('/api/'),'unexpected API request: '+url.pathname);
  return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"></head><body>'+(responsive?'<div class="shell"><div class="workspace"><main class="main"><section class="supplier-panel procurement-panel procurement-workspace orders-workspace"><section class="procurement-review-area"><div id="root"></div></section></section></main></div></div>':'<div id="root"></div>')+'<script src="/panel.js"></script></body></html>'});
 });
 page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
 await page.goto(base);await page.waitForFunction(()=>typeof window.renderImport==='function');
 await page.evaluate(({me,suppliers})=>window.renderImport(me,suppliers),{me,suppliers});
 await page.getByRole('button',{name:'图片识别',exact:true}).click();
 assert.equal(requests.length,0,'opening the review cannot send an image');
 const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'添加图片',exact:true}).click()]);
 await chooser.setFiles({name:'invalid.txt',mimeType:'text/plain',buffer:Buffer.from('invalid file')});
 await page.getByRole('alert').filter({hasText:'不超过 5 MB'}).waitFor();assert.equal(requests.length,0,'the clear add-image action retains client file validation');
 await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'oversized.png',mimeType:'image/png',buffer:Buffer.alloc(5*1024*1024+1)});
 await page.getByRole('alert').filter({hasText:'不超过 5 MB'}).waitFor();assert.equal(requests.length,0,'oversized images never upload');
 assert.match(await page.getByRole('region',{name:'桶装酒订购图片核对',exact:true}).innerText(),/上传图片将使用图片服务/);
 await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'synthetic-order.png',mimeType:'image/png',buffer:png});
 await page.getByRole('article',{name:'订购明细 3',exact:true}).waitFor();
 assert.equal(await page.getByText(/缺少时可在下方选择“＋ 新增供应商”/).count(),1);
 for(let index=1;index<=3;index++){
  assert.match(await page.getByRole('article',{name:`订购明细 ${index}`,exact:true}).innerText(),new RegExp(document.rows[index-1].name));
  assert.equal(await page.getByLabel(`明细 ${index} 每桶容量 L`,{exact:true}).inputValue(),'20');
  assert.equal(await page.getByLabel(`明细 ${index} 采购桶数`,{exact:true}).inputValue(),'1');
  assert.equal(await page.getByLabel(`明细 ${index} 每桶实付价`,{exact:true}).inputValue(),document.rows[index-1].purchasePrice);
  assert.match(await page.getByRole('combobox',{name:`明细 ${index} 供应商`,exact:true}).innerText(),new RegExp(document.supplierName));
  assert.match(await page.getByRole('combobox',{name:`明细 ${index} 已有酒款`,exact:true}).innerText(),/请明确选择已有酒款/,'recognized names remain candidates requiring a human master choice');
  assert.equal(await page.getByLabel(`明细 ${index} 已二次确认信息`,{exact:true}).count(),0);
 }
 assert.equal(requests.length,1);assert.equal(await page.getByRole('button',{name:'重新识别原图',exact:true}).count(),1);
 if(responsive){
  for(const width of [390,320,1440]){
   await page.setViewportSize({width,height:900});
   const geometry=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('body *')].filter(element=>{const box=element.getBoundingClientRect();return box.width&&box.right>innerWidth+1;}).slice(0,20).map(element=>({tag:element.tagName,className:element.className,right:element.getBoundingClientRect().right,width:element.getBoundingClientRect().width,scroll:element.scrollWidth,client:element.clientWidth}))}));
   assert.equal(geometry.width,width,JSON.stringify(geometry));
   console.log(JSON.stringify({geometry:{viewport:width,documentWidth:geometry.width}}));
  }
  await page.setViewportSize({width:390,height:900});
  console.log('PASS purchase image model UI: production styles keep 320px, 390px and desktop within the viewport');
 }
 await page.clock.install({time:new Date('2026-10-23T00:00:00Z')});await page.clock.pauseAt(new Date('2026-10-23T00:00:00Z'));
 await page.evaluate(()=>{window.reviewScrolls=[];const original=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){window.reviewScrolls.push({field:this.dataset.reviewField,row:this.dataset.reviewRow});original.call(this,options);};});
 await page.getByRole('button',{name:'下一步：核对保存内容',exact:true}).click();
 const toast=page.locator('.purchase-image-review-toast');await toast.waitFor();assert.match(await toast.innerText(),/请选择已有酒款/);
 assert.equal(await page.locator('[data-review-highlighted=true]').count(),0,'missing position is not highlighted before the five-second toast');
 await page.clock.runFor(4999);assert.equal(await toast.getAttribute('class'),'purchase-image-review-toast');assert.equal(await page.locator('[data-review-highlighted=true]').count(),0);assert.deepEqual(await page.evaluate(()=>window.reviewScrolls),[]);
 await page.clock.runFor(1);await page.locator('.purchase-image-review-toast.fading').waitFor({state:'attached'});
 assert.equal(await page.locator('[data-review-highlighted=true]').getAttribute('data-review-field'),'beer');assert.equal(await page.getByLabel('明细 1 每桶实付价',{exact:true}).inputValue(),document.rows[0].purchasePrice);
 assert.deepEqual((await page.evaluate(()=>window.reviewScrolls)).map(item=>item.field),['beer'],'scroll begins with the fade, after five full seconds');
 assert.equal(await page.getByRole('region',{name:'订购图片采购预览',exact:true}).count(),0);
 await page.clock.runFor(400);assert.equal(await toast.count(),0);await page.clock.resume();
 console.log('PASS purchase image model UI: add-image chooser rejects invalid/oversized files; missing-field toast waits five seconds then fades, locates and highlights without dropping drafts');
 console.log('PASS purchase image model UI: complete three-line structured results, exact supplier default and preview without secondary checkboxes');
 const first=page.getByRole('article',{name:'订购明细 1',exact:true});
 await first.getByRole('combobox',{name:'明细 1 已有酒款',exact:true}).click();await page.getByLabel('搜索明细 1 已有酒款',{exact:true}).fill('聊天记录');assert.equal(await first.getByRole('listbox').getByRole('option').count(),1);assert.match(await first.getByRole('listbox').getByRole('option').innerText(),/聊天记录/);await page.keyboard.press('Escape');
 assert.equal(await first.getByRole('combobox',{name:'明细 1 已有酒款',exact:true}).getAttribute('aria-expanded'),'false');
 await first.getByRole('combobox',{name:'明细 1 已有酒款',exact:true}).click();await first.getByRole('button',{name:'＋ 新增酒款',exact:true}).click();assert.equal(await page.getByLabel('明细 1 新增酒款名称',{exact:true}).inputValue(),document.rows[0].name);
 await first.getByRole('combobox',{name:'明细 1 供应商',exact:true}).click();await first.getByRole('button',{name:'＋ 新增供应商',exact:true}).click();assert.equal(await page.getByLabel('明细 1 新增供应商名称',{exact:true}).inputValue(),document.supplierName);assert.equal(await page.getByLabel('明细 1 结算方式',{exact:true}).inputValue(),'');
 if(responsive||captureDirectory){
  for(const width of [390,320,1440]){await page.setViewportSize({width,height:900});if(responsive)assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'new-master inputs must fit the viewport');if(captureDirectory&&width!==320)await page.screenshot({path:path.join(captureDirectory,`new-masters-${width}.png`),fullPage:true});}
  await page.setViewportSize({width:390,height:900});
 }
 await page.getByLabel('明细 1 新增酒款名称',{exact:true}).fill('本次合成新增酒款');await page.getByLabel('明细 1 新增酒厂',{exact:true}).fill('本次合成酒厂');await page.getByLabel('明细 1 新增供应商名称',{exact:true}).fill('本次合成新增供应商');
 for(const index of [2,3])await page.getByRole('article',{name:`订购明细 ${index}`,exact:true}).getByRole('checkbox',{name:'登记此款',exact:true}).uncheck();
 await page.getByRole('button',{name:'下一步：核对保存内容',exact:true}).click();const newPreview=page.getByRole('region',{name:'订购图片采购预览',exact:true});await newPreview.waitFor();assert.match(await newPreview.innerText(),/本次合成新增酒款（新增酒款）/);assert.match(await newPreview.innerText(),/本次合成新增供应商（新增供应商）/);assert.equal(requests.length,1,'master drafting and preview never call write or model APIs');
 await page.getByRole('button',{name:'返回修改明细',exact:true}).click();
 await first.getByRole('combobox',{name:'明细 1 已有酒款',exact:true}).click();await first.getByRole('option',{name:'顽啤猴 · 正常人',exact:true}).click();assert.equal(await page.getByLabel('明细 1 新增酒款名称',{exact:true}).count(),0);assert.equal(await page.getByLabel('明细 1 已二次确认信息',{exact:true}).count(),0);
 await first.getByRole('combobox',{name:'明细 1 供应商',exact:true}).click();await first.getByRole('option',{name:document.supplierName,exact:true}).click();assert.equal(await page.getByLabel('明细 1 新增供应商名称',{exact:true}).count(),0);assert.equal(await page.getByLabel('明细 1 结算方式',{exact:true}).inputValue(),'monthly');
 console.log('PASS purchase image model UI: shared searchable selection, explicit new master drafts, preview-only state and clean switching back to existing records');
 // Editing the normalized text must retain fields without another image request.
 await page.getByText('查看或修正识别文字',{exact:true}).click();
 const roundtrip=await page.evaluate(document=>{const canonical=window.documentImport(document),textarea=document===undefined?null:window.document.querySelector('textarea');return {canonical:window.analyzePurchaseImport(canonical.text),textarea:textarea.value,current:window.analyzePurchaseImport(textarea.value)};},document);
 assert.deepEqual(roundtrip.current.rows.map(row=>[row.liters,row.count,row.purchasePrice,row.packaging]),document.rows.map(row=>['20','1',row.purchasePrice,'keg']),JSON.stringify(roundtrip));
 await page.getByRole('button',{name:'重新整理当前文字',exact:true}).click();
 assert.equal(requests.length,1);
 for(let index=1;index<=3;index++){
  assert.equal(await page.getByLabel(`明细 ${index} 每桶容量 L`,{exact:true}).inputValue(),'20');
  assert.equal(await page.getByLabel(`明细 ${index} 采购桶数`,{exact:true}).inputValue(),'1');
  assert.equal(await page.getByLabel(`明细 ${index} 每桶实付价`,{exact:true}).inputValue(),document.rows[index-1].purchasePrice);
 }
 assert.match(await page.getByRole('region',{name:'桶装酒订购图片核对',exact:true}).innerText(),/本次没有重新识别图片/);
 await page.getByLabel('明细 1 采购桶数',{exact:true}).fill('3');responseMode='failure';
 await page.getByRole('button',{name:'重新识别原图',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'图片服务暂不可用'}).waitFor();
 assert.equal(requests.length,2);assert.equal(await page.getByLabel('明细 1 采购桶数',{exact:true}).inputValue(),'3','a failed rerecognition keeps the reviewed draft');
 responseMode='legacy';await page.getByRole('button',{name:'重新识别原图',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'当前服务尚未提供完整图片识别结果'}).waitFor();
 assert.equal(await page.getByLabel('明细 1 采购桶数',{exact:true}).inputValue(),'3','an older response cannot fall back to legacy image parsing');
 responseMode='structured';await page.getByRole('button',{name:'重新识别原图',exact:true}).click();
 await page.getByRole('status').filter({hasText:'已整理 3 款'}).waitFor();
 assert.equal(requests.length,4);assert.equal(await page.getByLabel('明细 1 采购桶数',{exact:true}).inputValue(),'1');
 assert(requests[0].body.includes(png)&&requests[3].body.includes(png),'rerecognition resends the same local source bytes');
 console.log('PASS purchase image model UI: text editing makes no image request; explicit rerecognition resends original and preserves drafts on failure');
 // The existing confirm contract is unchanged and recognition itself never writes purchases.
 await page.getByRole('button',{name:'移除明细 3',exact:true}).click();await page.getByRole('button',{name:'移除明细 2',exact:true}).click();
 const beerLabel=await page.evaluate(()=>[window.testState.beers[0].brewery,window.testState.beers[0].name].filter(Boolean).join(' · '));
 await page.getByRole('combobox',{name:'明细 1 已有酒款',exact:true}).click();await page.getByRole('option',{name:beerLabel,exact:true}).click();
 await page.getByRole('button',{name:'下一步：核对保存内容',exact:true}).click();
 assert.equal(requests.filter(request=>request.kind==='confirm').length,0);
 await page.getByRole('button',{name:'完成信息核对并保存 1 款待到货采购',exact:true}).click();
 await page.getByRole('region',{name:'订购图片登记回执',exact:true}).waitFor();
 assert.equal(requests.at(-1).kind,'confirm');assert.equal(requests.at(-1).body.rows[0].supplierVersion,4);
 assert.deepEqual(['identityConfirmed','packagingConfirmed','priceBasisConfirmed'].map(key=>requests.at(-1).body.rows[0][key]),[true,true,true]);
 assert.equal(requests.at(-1).body.rows[0].settlementTerms,'monthly');assert.equal(requests.at(-1).body.rows[0].sourceRowId,'document-row-1');
 assert.equal(await page.getByRole('button',{name:'重新识别原图',exact:true}).count(),0);
 await page.getByRole('button',{name:'关闭图片核对',exact:true}).click();
 const noModel={...me,permissions:me.permissions.filter(permission=>permission!=='model.call')};
 await page.evaluate(({me,suppliers})=>window.renderImport(me,suppliers),{me:noModel,suppliers});
 await page.getByRole('button',{name:'查询已登记图片',exact:true}).click();
 assert.match(await page.getByRole('region',{name:'桶装酒订购图片核对',exact:true}).innerText(),/当前账号未获图片识别权限/);
 responseMode='no-model';await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'new.png',mimeType:'image/png',buffer:png});
 await page.getByRole('alert').filter({hasText:'请管理员开通模型调用权限'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'选择已登记图片',exact:true}).isVisible(),true);
 responseMode='registered';await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'synthetic-order.png',mimeType:'image/png',buffer:png});
 await page.getByRole('region',{name:'订购图片登记回执',exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:/^订购明细 /}).count(),0);
 assert.equal(await page.getByRole('button',{name:'重新识别原图',exact:true}).count(),0);
 assert.equal(requests.filter(request=>request.kind==='confirm').length,1);
 await page.getByRole('button',{name:'关闭图片核对',exact:true}).click();
 const restricted={...me,permissions:me.permissions.filter(permission=>!['beer.edit','supplier.edit'].includes(permission))};await page.evaluate(({me,suppliers})=>window.renderImport(me,suppliers),{me:restricted,suppliers});await page.getByRole('button',{name:'图片识别',exact:true}).click();responseMode='structured';await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'synthetic-order.png',mimeType:'image/png',buffer:png});await page.getByRole('article',{name:'订购明细 3',exact:true}).waitFor();
 assert.equal(await page.getByText(/如需新增供应商，请联系有权限的管理员/).count(),1);
 for(const [label,action] of [['已有酒款','新增酒款'],['供应商','新增供应商']]){await page.getByRole('combobox',{name:'明细 1 '+label,exact:true}).click();assert.equal(await page.getByRole('button',{name:'＋ '+action,exact:true}).isDisabled(),true);assert.equal(await page.getByText('当前账号没有新增权限',{exact:true}).count(),1);await page.keyboard.press('Escape');}
 await page.getByRole('button',{name:'关闭图片核对',exact:true}).click();await page.evaluate(({me,suppliers})=>window.renderImport(me,suppliers),{me,suppliers});await page.getByRole('button',{name:'图片识别',exact:true}).click();responseMode='line-items';await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'synthetic-readable-mixed-table.png',mimeType:'image/png',buffer:png});await page.getByRole('article',{name:'订购明细 4',exact:true}).waitFor();await page.getByRole('status').filter({hasText:/单据性质及是否已订购仍待你核对/}).waitFor();
 for(const index of [1,2]){const row=page.getByRole('article',{name:`订购明细 ${index}`,exact:true});assert.equal(await row.getByRole('checkbox',{name:'登记此款',exact:true}).isChecked(),true);await page.getByRole('combobox',{name:`明细 ${index} 已有酒款`,exact:true}).click();await row.getByRole('option',{name:beerLabel,exact:true}).click();assert.equal(await page.getByLabel(`明细 ${index} 采购桶数`,{exact:true}).inputValue(),String(index===1?3:4));}
 for(const index of [3,4]){const row=page.getByRole('article',{name:`订购明细 ${index}`,exact:true});assert.equal(await row.getByRole('checkbox',{name:'不支持此包装',exact:true}).isChecked(),false);assert.equal(await row.getByRole('checkbox',{name:'不支持此包装',exact:true}).isDisabled(),true);}
 const beforeTableConfirm=requests.filter(request=>request.kind==='confirm').length;await page.getByRole('button',{name:'下一步：核对保存内容',exact:true}).click();const tablePreview=page.getByRole('region',{name:'订购图片采购预览',exact:true});await tablePreview.waitFor();assert.equal(await tablePreview.getByRole('article').count(),2);assert.match(await tablePreview.innerText(),/3 桶 × 20 L/);assert.match(await tablePreview.innerText(),/4 桶 × 20 L/);assert.equal(requests.filter(request=>request.kind==='confirm').length,beforeTableConfirm,'Item-table extraction and preview still require the original final save button.');
 console.log('PASS purchase image model UI: readable mixed item tables keep both same-name keg rows, ignore visible can rows and preserve the explicit save boundary');
 responseMode='confirm-origin';
 await page.getByRole('button',{name:'完成信息核对并保存 2 款待到货采购',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'请求来源校验失败'}).waitFor();
 const blocked=requests.at(-1);assert.equal(blocked.kind,'confirm');
 await page.getByRole('button',{name:'查询本次登记结果',exact:true}).click();
 await page.getByRole('status').filter({hasText:'暂未查到已登记订单'}).waitFor();
 responseMode='structured';await page.getByRole('button',{name:'重试本次相同登记',exact:true}).click();
 await page.getByRole('region',{name:'订购图片登记回执',exact:true}).waitFor();
 assert.deepEqual(requests.at(-1),blocked,'retry reuses the frozen idempotency key and payload');
 await page.getByRole('button',{name:'关闭图片核对',exact:true}).click();
 await page.getByRole('button',{name:'图片识别',exact:true}).click();
 await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'fresh.png',mimeType:'image/png',buffer:png});
 await page.getByLabel('明细 1 采购桶数',{exact:true}).fill('3');
 responseMode='origin';await page.getByRole('button',{name:'重新识别原图',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'请求来源校验失败'}).waitFor();
 assert.equal(await page.getByLabel('明细 1 采购桶数',{exact:true}).inputValue(),'3');
 for(const [mode,message] of [['expired','登录已失效'],['revoked','核对账号和订购权限']]){
  responseMode=mode;await page.getByLabel('订购图片文件',{exact:true}).setInputFiles({name:'new.png',mimeType:'image/png',buffer:png});
  await page.getByRole('alert').filter({hasText:message}).waitFor();
  assert.equal(await page.getByLabel('明细 1 采购桶数',{exact:true}).count(),0,'access loss clears sensitive input');
  await page.getByRole('button',{name:'图片识别',exact:true}).click();
 }
 console.log('PASS purchase image access errors: same-origin rejection preserves reviewed rows, missing model permission permits receipt lookup, revoked sessions and permissions clear private input');
 assert.deepEqual(errors,[]);
 console.log('PASS purchase image model UI: original explicit confirmation remains; permission-limited users can only retrieve registered receipts');
}catch(error){console.error('UI failure diagnostics',JSON.stringify({errors,requests:requests.map(({body,...request})=>request),pageText:await page?.locator('body').innerText().catch(()=>'(page unavailable)')},null,2));throw error;}finally{await browser?.close();await rm(temporary,{recursive:true,force:true});}
