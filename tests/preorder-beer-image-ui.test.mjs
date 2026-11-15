// Regression for FB-E0610B7D7E77BE1E: real React events with synthetic HTTP only.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';

const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const entry=String.raw`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import PurchaseOrderCreate from './app/purchase-order-create';
import {initial} from './lib/domain';
import {allPermissions} from './lib/permissions';
const state=initial('synthetic');let api={rows:[],recognitions:0,posts:[]};
window.fetch=async(url,options={})=>{
 if(url==='/api/suppliers?view=order-options')return Response.json({suppliers:[{_id:'supplier',name:'合成供应商',status:'active',version:1}]});
 if(url==='/api/procurement/beer-image'){
  api.recognitions++;
  if(api.hold)await new Promise(resolve=>api.release=resolve);
  return Response.json({rows:api.rows});
 }
 if(url==='/api/procurement/orders'){api.posts.push(JSON.parse(options.body));return Response.json({});}
 throw Error('Unexpected synthetic fetch '+url);
};
function App(){
 const [config,setConfig]=useState({generation:0,canCreate:true});
 window.imageHarness={reset(rows,options={}){api={rows,recognitions:0,posts:[],...options};sessionStorage.clear();setConfig(before=>({generation:before.generation+1,canCreate:options.canCreate!==false}));},snapshot(){return {recognitions:api.recognitions,posts:api.posts};},release(){api.release?.();}};
 return <PurchaseOrderCreate key={config.generation} state={state} revision={0} me={{id:'synthetic',permissions:allPermissions.filter(p=>config.canCreate||p!=='beer.edit')}} onSaved={()=>{}}/>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'preorder-image-harness.tsx',loader:'tsx'},absWorkingDir:root,bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},logLevel:'silent'});
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/harness.js'?'text/javascript':'text/html');response.end(request.url==='/harness.js'?bundle.outputFiles[0].text:'<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/harness.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port,errors=[];
const rows=[{name:'合成酒款甲',brewery:'合成酒厂',liters:'20',count:'1',labelPrice:'1600',purchasePrice:''},{name:'合成酒款乙',brewery:'合成酒厂',liters:'30',count:'2',labelPrice:'1800',purchasePrice:'1700'},{name:'合成酒款乙',brewery:'合成酒厂',liters:'20',count:'3',labelPrice:'1200',purchasePrice:''}];
const file={name:'synthetic-order.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLZkAAAAASUVORK5CYII=','base64')};
let browser,page;
const lines=()=>page.locator('.lifecycle-builder-lines > article');
const upload=(index=0)=>lines().nth(index).getByLabel('选择酒标或订购单图片',{exact:true}).setInputFiles(file);
const snapshot=()=>page.evaluate(()=>window.imageHarness.snapshot());
async function reset(candidates=rows,options={}){
 await page.evaluate(({candidates,options})=>window.imageHarness.reset(candidates,options),{candidates,options});
 await page.getByRole('button',{name:'新建订购单',exact:true}).click();
}
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 page=await browser.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{assert(route.request().url().startsWith(base+'/'),'No external requests permitted');return route.continue();});
 await page.goto(base);await page.getByRole('button',{name:'新建订购单',exact:true}).waitFor();

 await reset();
 await page.getByLabel('订购单号 / 内部识别名',{exact:true}).fill('合成多款识别单');
 await page.getByLabel('共同预计到货时间',{exact:true}).fill('2026-12-12');
 await page.getByLabel('明细 1 预计到货时间',{exact:true}).fill('2026-12-13');
 await page.getByRole('button',{name:'添加一款明细',exact:true}).click();
 await page.getByLabel('明细 2 标签价',{exact:true}).fill('999');
 await upload();
 await page.getByText('已将 3 款酒展开为明细，请直接核对和修改。',{exact:true}).waitFor();
 assert.equal(await lines().count(),4);
 for(let i=0;i<rows.length;i++){
  assert.equal(await page.getByLabel(`明细 ${i+1} 新增酒款名称`,{exact:true}).inputValue(),rows[i].name);
  for(const [key,label] of [['liters','容量'],['count','桶数'],['labelPrice','标签价'],['purchasePrice','进货价']])assert.equal(await page.getByLabel(`明细 ${i+1} ${label}`,{exact:true}).inputValue(),rows[i][key]);
 }
 assert.equal(await page.getByLabel('明细 1 预计到货时间',{exact:true}).inputValue(),'2026-12-13');
 assert.equal(await page.getByLabel('明细 4 标签价',{exact:true}).inputValue(),'999');
 assert.equal(await page.getByRole('button',{name:'填入当前明细',exact:true}).count(),0);
 assert.equal(await page.getByLabel('图片中的酒款',{exact:true}).count(),0);
 await page.getByText('查看原图 · synthetic-order.png',{exact:true}).click();
 assert(await page.getByAltText('本次上传的酒款识别原图').isVisible());
 assert.equal((await snapshot()).posts.length,0);
 await page.getByLabel('明细 2 新增酒款名称',{exact:true}).fill('修改后的酒款乙');
 await page.getByLabel('明细 2 桶数',{exact:true}).fill('5');
 await page.getByRole('button',{name:'移除明细 4',exact:true}).click();
 await page.getByLabel('供应商',{exact:true}).click();await page.getByRole('option',{name:'合成供应商',exact:true}).click();
 await page.getByRole('button',{name:'逐款核对后继续',exact:true}).click();
 assert.equal((await snapshot()).posts.length,0,'Preview must not save an order');
 await page.getByRole('button',{name:'返回修改',exact:true}).click();
 assert.equal(await page.getByLabel('明细 2 新增酒款名称',{exact:true}).inputValue(),'修改后的酒款乙');
 await page.reload();await page.getByRole('button',{name:'新建订购单',exact:true}).click();
 assert.equal(await lines().count(),3,'Expanded lines and edits survive draft restoration');
 assert.equal(await page.getByLabel('明细 2 桶数',{exact:true}).inputValue(),'5');
 await page.getByRole('button',{name:'逐款核对后继续',exact:true}).click();
 await page.getByRole('button',{name:'确认保存整张订购单',exact:true}).click();
 await page.getByRole('button',{name:'新建订购单',exact:true}).waitFor();
 const saved=(await snapshot()).posts[0];
 assert.equal(saved.lines.length,3);assert.equal(saved.lines[1].newBeer.name,'修改后的酒款乙');assert.equal(saved.lines[1].count,5);
 assert.equal(saved.lines[0].expectedArrival,'2026-12-13');assert.equal(saved.lines[1].expectedArrival,'2026-12-12');
 assert(saved.lines.every(row=>!('recognizedBeer'in row)),'UI provenance must not leak into the save contract');
 console.log('PASS: all recognized rows, including repeated names, become editable persisted draft lines; edits reach only final confirmation.');

 await reset([{...rows[0],liters:'',count:'',labelPrice:'',purchasePrice:''}]);
 await page.getByLabel('明细 1 标签价',{exact:true}).fill('999');
 await upload();await page.getByText('已将 1 款酒展开为明细，请直接核对和修改。',{exact:true}).waitFor();
 for(const label of ['容量','桶数','标签价','进货价'])assert.equal(await page.getByLabel(`明细 1 ${label}`,{exact:true}).inputValue(),'');
 console.log('PASS: unread values remain blank instead of inheriting a different beer’s values or default quantity.');

 await reset([rows[0]],{canCreate:false});await upload();
 await page.getByText(/识别酒款：合成酒厂 · 合成酒款甲/).waitFor();
 assert.equal(await page.getByLabel('明细 1 新增酒款名称',{exact:true}).count(),0);
 assert.equal(await page.getByLabel('明细 1 容量',{exact:true}).inputValue(),'20');
 await page.getByLabel('明细 1 酒款',{exact:true}).click();await page.getByRole('option',{name:/fixed-normal/}).click();
 assert.equal((await snapshot()).posts.length,0);
 console.log('PASS: accounts without catalog creation permission can see recognized names and choose existing records.');

 await reset(rows,{hold:true});await upload();await page.getByText('正在识别酒款…',{exact:true}).waitFor();
 for(let i=0;i<18;i++)await page.getByRole('button',{name:'添加一款明细',exact:true}).click();
 await page.evaluate(()=>window.imageHarness.release());
 await page.getByRole('alert').filter({hasText:'20 条明细上限'}).waitFor();assert.equal(await lines().count(),19);
 assert.equal(await page.getByLabel('明细 1 新增酒款名称',{exact:true}).count(),0,'Capacity rejection must be atomic');
 await page.getByRole('button',{name:'移除明细 19',exact:true}).click();
 await page.getByRole('button',{name:'重新填入明细',exact:true}).click();
 await page.getByText('已将 3 款酒展开为明细，请直接核对和修改。',{exact:true}).waitFor();
 assert.equal(await lines().count(),20);assert.equal((await snapshot()).recognitions,1,'Retry insertion reuses recognized results');
 console.log('PASS: current line count governs the limit during an in-flight request; no partial insertion or second model call.');

 await reset(rows,{hold:true});await upload();await page.getByText('正在识别酒款…',{exact:true}).waitFor();
 await page.getByRole('button',{name:'取消识别',exact:true}).click();await page.evaluate(()=>window.imageHarness.release());
 await page.getByRole('button',{name:'图片识别酒款',exact:true}).waitFor();
 assert.equal(await lines().count(),1);assert.equal(await page.getByLabel('明细 1 新增酒款名称',{exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: cancellation discards late results without changing the draft.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
