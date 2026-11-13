// Real React/Chromium checks for failed button operations. All API responses are synthetic.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const entry=String.raw`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import CatalogPanel from './app/catalog-panel';
import CatalogFilesPanel from './app/catalog-files-panel';
import BeersPanel from './app/beers-panel';
import PurchaseOrderCreate from './app/purchase-order-create';
import BeerInfoSearch from './app/preparation/beer-info-search';
import {initial} from './lib/domain';
import {allPermissions} from './lib/permissions';
const state=initial('synthetic','2026-10-22T00:00:00.000Z');
let api={};
window.confirm=()=>true;
window.fetch=async(url,options={})=>{
 if(url.startsWith('/api/catalog/lookup?'))return Response.json({results:[],passages:[],libraryAvailable:true});
 if(url==='/api/catalog/search'){
  if(options.method==='POST'){
   api.searchPosts=(api.searchPosts||0)+1;
   if(api.searchMode==='fail')return Response.json({message:'Synthetic online search failure'},{status:503});
   return Response.json({outcome:{values:Array.from({length:30},(_,index)=>index===0?'正常人':''),sources:[]}});
  }
  if(api.probeMode==='fail')return Response.json({message:'Synthetic service status failure'},{status:500});
  if(api.probeMode==='timeout')return await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Synthetic timeout','AbortError')),{once:true}));
  return Response.json({configured:api.probeMode==='ready'});
 }
 if(url==='/api/catalog'){
  if(api.exportMode==='fail')throw Error('Synthetic export network failure');
  if(api.exportMode==='hold'){api.exportReads=(api.exportReads||0)+1;await new Promise(resolve=>api.releaseExport=resolve);}
  return Response.json({revision:0,rows:[],suppliers:[],cups:[],options:{},classifications:[]});
 }
 if(url==='/api/catalog/files?offset=0'){
  api.fileReads=(api.fileReads||0)+1;
  if(api.fileReads===1)return Response.json({message:'Synthetic file library read failure'},{status:503});
  return Response.json({files:[{id:'test-file',name:'合成资料.txt',createdAt:'2026-10-22',size:10,textStatus:'ready'}],more:false});
 }
 if(url==='/api/suppliers'){
  api.supplierReads=(api.supplierReads||0)+1;
  if(api.failSupplier&&api.supplierReads===1)return Response.json({message:'Synthetic supplier read failure'},{status:503});
  return Response.json({suppliers:[{_id:'supplier',name:'合成供应商',status:'active',version:api.supplierVersion||1,settlementTerms:'monthly'}]});
 }
 if(url==='/api/procurement/orders'){
  api.posts.push({json:options.body,key:options.headers['Idempotency-Key']});
  if(api.posts.length===1&&api.orderMode==='conflict'){api.supplierVersion=2;return Response.json({message:'Synthetic supplier version conflict'},{status:409});}
  if(api.posts.length===1&&api.orderMode==='unknown')return Response.json({message:'Synthetic unknown result'},{status:503});
  return Response.json({});
 }
 if(url==='/api/beer-images'){api.uploads=(api.uploads||0)+1;return Response.json({imageUrl:'/api/beer-images/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'});}
 throw Error('Unexpected synthetic fetch '+url);
};
function App(){
 const [view,setView]=useState({mode:'catalog',generation:0});
 const [forms,setForms]=useState({beerName:'正常人',description:'尚未保存的合成介绍'});
 window.buttonHarness={reset(mode,options={}){api={posts:[],...options};setView(before=>({mode,generation:before.generation+1}));},configure(values){Object.assign(api,values);},snapshot(){return {posts:api.posts,uploads:api.uploads,imageSaves:api.imageSaves,supplierReads:api.supplierReads,exportReads:api.exportReads};},releaseImage(value){api.releaseImage?.(value);},releaseExport(){api.exportMode='success';api.releaseExport?.();}};
 if(view.mode==='files')return <CatalogFilesPanel key={view.generation} admin onClose={()=>{}}/>;
 if(view.mode==='orders')return <PurchaseOrderCreate key={view.generation} state={state} revision={0} me={{id:'synthetic-'+view.generation,permissions:allPermissions}} onSaved={()=>{api.saved=true;}}/>;
 if(view.mode==='info')return <><textarea aria-label="合成待保存介绍" value={forms.description} onChange={event=>setForms(before=>({...before,description:event.target.value}))}/><BeerInfoSearch key={view.generation} beer={state.beers[0]} forms={forms} permissions={allPermissions} onApply={patch=>setForms(before=>({...before,...patch}))}/></>;
 if(view.mode==='beers')return <BeersPanel key={view.generation} s={state} admin busy={false} act={async()=>{api.imageSaves=(api.imageSaves||0)+1;if(api.imageSaves===1)return await new Promise(resolve=>api.releaseImage=resolve);return {message:'saved'};}}/>;
 return <CatalogPanel key={view.generation} s={state} admin userId={'synthetic-'+view.generation} onReload={async()=>{}} onBusiness={()=>{}}/>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;
const imageAdapter={name:'next-image-adapter',setup(builder){builder.onResolve({filter:/^next\/image$/},()=>({path:'image',namespace:'test-adapter'}));builder.onLoad({filter:/.*/,namespace:'test-adapter'},()=>({contents:'export default function Image(){return null}',loader:'js'}));}};
const bundle=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'button-recovery-harness.tsx',loader:'tsx'},absWorkingDir:root,bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',loader:{'.css':'empty'},plugins:[imageAdapter],define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},logLevel:'silent'});
const html='<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/harness.js"></script></body></html>';
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/harness.js'?'text/javascript':'text/html');response.end(request.url==='/harness.js'?bundle.outputFiles[0].text:html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port,errors=[],external=[],cases=[];
let browser,page;
async function scenario(name,run){if(process.env.BUTTON_CASE_FILTER&&!name.includes(process.env.BUTTON_CASE_FILTER))return;await run();cases.push(name);console.log('PASS button recovery: '+name);}
const reset=(mode,options={})=>page.evaluate(({mode,options})=>window.buttonHarness.reset(mode,options),{mode,options});
const snapshot=()=>page.evaluate(()=>window.buttonHarness.snapshot());
async function openOrder(options={}){
 await reset('orders',options);await page.getByRole('button',{name:'新建订购单',exact:true}).click();
 await page.getByLabel('订购单号 / 内部识别名',{exact:true}).fill('合成恢复订购单');
}
async function fillOrder(){
 await page.getByLabel('明细 1 酒款',{exact:true}).click();await page.getByRole('option',{name:/fixed-normal/}).click();
 await page.getByLabel('供应商',{exact:true}).click();await page.getByRole('option',{name:'合成供应商'}).click();
 await page.getByLabel('明细 1 标签价').fill('1080');await page.getByLabel('共同预计到货时间',{exact:true}).fill('2026-12-12');
 await page.getByLabel('明细 1 容量',{exact:true}).fill('20');await page.getByLabel('明细 1 桶数',{exact:true}).fill('2');
}
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 page=await browser.newPage({acceptDownloads:true});page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{if(!route.request().url().startsWith(base+'/')){external.push(route.request().url());return route.abort('blockedbyclient');}return route.continue();});
 await page.goto(base);await page.getByRole('button',{name:'导出',exact:true}).waitFor();
 await scenario('export exposes network failure, releases its button and retries with a download',async()=>{
  await page.getByRole('button',{name:'收集一款酒',exact:true}).waitFor({state:'visible'});
  await page.evaluate(()=>window.buttonHarness.configure({exportMode:'fail'}));await page.getByRole('button',{name:'导出',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Synthetic export network failure'}).waitFor();assert(await page.getByRole('button',{name:'导出',exact:true}).isEnabled());
  await page.evaluate(()=>window.buttonHarness.configure({exportMode:'hold'}));await page.getByRole('button',{name:'导出',exact:true}).click();assert(await page.getByRole('button',{name:'正在导出…',exact:true}).isDisabled());
  assert.equal((await snapshot()).exportReads,1);const downloaded=page.waitForEvent('download');await page.evaluate(()=>window.buttonHarness.releaseExport());assert.equal((await downloaded).suggestedFilename(),'订购资料工作表.csv');
  await page.getByRole('button',{name:'导出',exact:true}).waitFor();
 });
 await scenario('file library retries a failed initial read without closing the panel',async()=>{
  await reset('files');await page.getByRole('alert').filter({hasText:'Synthetic file library read failure'}).waitFor();await page.getByRole('button',{name:'重新读取资料库',exact:true}).click();
  await page.getByRole('link',{name:'合成资料.txt',exact:true}).waitFor();assert.equal(await page.getByRole('alert').count(),0);
 });
 await scenario('supplier read retry preserves the open order draft',async()=>{
  await openOrder({failSupplier:true});await page.getByRole('button',{name:'重新读取供应商',exact:true}).waitFor();assert(await page.getByRole('button',{name:'逐款核对后继续',exact:true}).isDisabled());
  await page.getByRole('button',{name:'重新读取供应商',exact:true}).click();await page.getByLabel('供应商',{exact:true}).click();await page.getByRole('option',{name:'合成供应商'}).click();
  assert.equal(await page.getByLabel('订购单号 / 内部识别名',{exact:true}).inputValue(),'合成恢复订购单');assert(await page.getByRole('button',{name:'逐款核对后继续',exact:true}).isEnabled());
 });
 await scenario('known supplier conflict reloads its version but requires another explicit review and confirmation',async()=>{
  await openOrder({orderMode:'conflict'});await fillOrder();await page.getByRole('button',{name:'逐款核对后继续',exact:true}).click();await page.getByRole('button',{name:'确认保存整张订购单',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Synthetic supplier version conflict'}).waitFor();assert.equal((await snapshot()).posts.length,1);
  assert.equal(await page.getByLabel('明细 1 桶数',{exact:true}).inputValue(),'2');await page.getByRole('button',{name:'逐款核对后继续',exact:true}).click();await page.getByRole('button',{name:'确认保存整张订购单',exact:true}).click();
  await page.getByRole('button',{name:'新建订购单',exact:true}).waitFor();const value=await snapshot();assert.equal(value.posts.length,2);assert.equal(JSON.parse(value.posts[0].json).lines[0].supplierVersion,1);assert.equal(JSON.parse(value.posts[1].json).lines[0].supplierVersion,2);assert.notEqual(value.posts[0].key,value.posts[1].key);
 });
 await scenario('unknown order result keeps the original payload and key on explicit retry',async()=>{
  await openOrder({orderMode:'unknown'});await fillOrder();await page.getByRole('button',{name:'逐款核对后继续',exact:true}).click();await page.getByRole('button',{name:'确认保存整张订购单',exact:true}).click();
  await page.getByRole('button',{name:'重试并核对原提交',exact:true}).waitFor();assert(await page.getByLabel('明细 1 桶数',{exact:true}).isDisabled());assert.equal(await page.getByRole('button',{name:'取消',exact:true}).count(),0);
  await page.getByRole('button',{name:'重试并核对原提交',exact:true}).click();await page.getByRole('button',{name:'新建订购单',exact:true}).waitFor();const value=await snapshot();assert.equal(value.posts.length,2);assert.deepEqual(value.posts[0],value.posts[1]);assert.equal(value.supplierReads,1);
 });
 await scenario('beer image controls stay locked until master save finishes, then retry the same file after failure',async()=>{
  await reset('beers');const card=page.locator('article').filter({has:page.locator('h2').filter({hasText:'正常人'})}),input=card.locator('input[type=file]');
  const file={name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLZkAAAAASUVORK5CYII=','base64')};await input.setInputFiles(file);
  const editor=page.getByRole('dialog',{name:'编辑罐瓶实拍图',exact:true});await editor.getByRole('button',{name:'应用图片',exact:true}).click();
  await card.getByRole('status',{includeHidden:true}).filter({hasText:'正在处理图片'}).waitFor();assert(await input.isDisabled());assert(await card.getByRole('button',{name:'编辑资料',exact:true,includeHidden:true}).isDisabled());assert.equal((await snapshot()).imageSaves,1);
  await page.evaluate(()=>window.buttonHarness.releaseImage(null));await editor.getByRole('alert').filter({hasText:'酒款资料尚未确认保存'}).waitFor();assert(await input.isEnabled());assert.equal(await input.inputValue(),'');
  await editor.getByRole('button',{name:'应用图片',exact:true}).click();await editor.waitFor({state:'hidden'});await page.waitForFunction(()=>window.buttonHarness.snapshot().imageSaves===2);assert.equal((await snapshot()).uploads,2);
 });
 await scenario('unavailable online lookup can recheck service and retry a failed search while preserving the editor',async()=>{
  await reset('info',{probeMode:'unavailable'});await page.getByRole('button',{name:'检索资料',exact:true}).click();
  await page.getByRole('button',{name:'重新检查联网服务',exact:true}).waitFor();assert(await page.getByRole('button',{name:'联网检索',exact:true}).isDisabled());
  await page.evaluate(()=>window.buttonHarness.configure({probeMode:'ready',searchMode:'fail'}));await page.getByRole('button',{name:'重新检查联网服务',exact:true}).click();
  await page.getByRole('button',{name:'联网检索',exact:true}).click();await page.getByRole('alert').filter({hasText:'Synthetic online search failure'}).waitFor();assert.equal(await page.getByLabel('合成待保存介绍',{exact:true}).inputValue(),'尚未保存的合成介绍');
  await page.evaluate(()=>window.buttonHarness.configure({searchMode:'success'}));await page.getByRole('button',{name:'联网检索',exact:true}).click();await page.getByRole('status').filter({hasText:'本次未找到可填入的资料'}).waitFor();assert(await page.getByRole('button',{name:'联网检索',exact:true}).isEnabled());
 });
 await scenario('failed and timed out service probes both offer recovery without losing the draft',async()=>{
  await reset('info',{probeMode:'fail'});await page.getByRole('button',{name:'检索资料',exact:true}).click();await page.getByRole('status').filter({hasText:'暂未取得联网服务状态'}).waitFor();
  await page.evaluate(()=>window.buttonHarness.configure({probeMode:'timeout'}));await page.getByRole('button',{name:'重新检查联网服务',exact:true}).click();await page.getByRole('button',{name:'正在检查服务…',exact:true}).waitFor();
  await page.getByRole('status').filter({hasText:'暂未取得联网服务状态'}).waitFor();await page.getByRole('button',{name:'重新检查联网服务',exact:true}).waitFor();
  await page.evaluate(()=>window.buttonHarness.configure({probeMode:'ready'}));await page.getByRole('button',{name:'重新检查联网服务',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.prep-info-search-toolbar button:last-child')?.textContent.includes('重新检查'));
  assert(await page.getByRole('button',{name:'联网检索',exact:true}).isEnabled());assert.equal(await page.getByLabel('合成待保存介绍',{exact:true}).inputValue(),'尚未保存的合成介绍');
 });
 assert.deepEqual(errors,[],'No browser errors or unhandled rejections.');assert.deepEqual(external,[],'No external network requests.');console.log('PASS '+cases.length+' button recovery scenarios; no database or provider calls.');
}catch(error){console.error(JSON.stringify({errors,external,visibleText:await page?.locator('body').innerText().catch(()=>'<unavailable>')}));throw error;}
finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
