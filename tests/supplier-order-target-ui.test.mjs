// Real SupplierOrderTasks bundle with isolated HTTP fixtures: no database,
// external provider, or real purchase is used by this navigation regression.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),root=path.resolve(import.meta.dirname,'..'),temporary=await mkdtemp(path.join(tmpdir(),'supplier-order-target-ui-'));
const targetId='supplier-submission-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',errors=[],external=[],reads=[],preparationReads=[],posts=[];
const fields={beerName:'页外需求回复目标酒',brewery:'合成酒厂',liters:'20',packageSpec:'钢桶',orderedCount:'2',quotedPrice:'650'};
const source=(id,name)=>({_id:id,version:1,status:'pending_review',supplierNameSnapshot:'合成供应商',documentNumber:name,items:[{id:'line-'+id,status:'pending',fields:{...fields,beerName:name}}]});
const target=source(targetId,'页外需求回复目标酒'),firstPage=Array.from({length:20},(_,index)=>source('supplier-submission-'+String(index).padStart(8,'0')+'-0000-0000-0000-000000000000','第一页普通酒 '+index));
await build({absWorkingDir:root,stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Tasks from './app/supplier-order-tasks';createRoot(document.getElementById('root')).render(<Tasks state={{purchases:[]}}/>);`,resolveDir:root,sourcefile:'order-target-harness.tsx',loader:'tsx'},bundle:true,format:'esm',platform:'browser',jsx:'automatic',outfile:path.join(temporary,'tasks.js'),logLevel:'silent'});
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://fixture'),json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
 if(url.pathname==='/api/supplier-submissions'){
  if(req.method==='POST'){const chunks=[];for await(const chunk of req)chunks.push(chunk);posts.push(JSON.parse(Buffer.concat(chunks)));return json({ok:true,message:'合成目标确认请求已收到'});}
  reads.push({page:url.searchParams.get('page'),pageSize:url.searchParams.get('pageSize'),submission:url.searchParams.get('submission')});const count=Number(url.searchParams.get('pageSize'));
  return json({submissions:firstPage.slice(0,count),selectedSubmission:url.searchParams.get('submission')===targetId?target:null,beers:[{id:'shared-beer',name:'已有共享酒款',brewery:'合成酒厂',hash:'a'.repeat(64)}],revision:0,pagination:{page:1,pages:2,total:31}});
 }
 if(url.pathname==='/api/supplier-submissions/preparation'){const ids=(url.searchParams.get('submissionIds')||'').split(',');preparationReads.push(ids);assert(ids.length<=20);return json({tasks:[],revision:0});}
 if(url.pathname==='/favicon.ico'){res.statusCode=204;return res.end();}
 if(url.pathname==='/orders'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/tasks.css"><div id="root"></div><script type="module" src="/tasks.js"></script>');}
 if(['/tasks.js','/tasks.css'].includes(url.pathname)){res.setHeader('Content-Type',url.pathname.endsWith('.js')?'text/javascript':'text/css');return res.end(await readFile(path.join(temporary,url.pathname.slice(1))));}
 throw Error('Unexpected synthetic request '+url.pathname);
 }catch(error){errors.push(error.message);res.statusCode=500;res.end('Synthetic fixture rejected request');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));await page.route('**/*',route=>{if(!route.request().url().startsWith(base+'/')){external.push(route.request().url());return route.abort();}return route.continue();});
 await page.goto(base+'/orders?supplierOrder='+targetId);const card=page.locator('details.supplier-order-unit[data-submission-id="'+targetId+'"]');await card.waitFor();assert(await card.evaluate(element=>element.open),'Page-external requested submission opens automatically');assert(await card.evaluate(element=>document.activeElement===element),'Requested submission receives focus');assert.equal(await page.locator('details.supplier-order-unit').count(),20);assert.equal(reads[0].submission,targetId);assert.equal(reads[0].pageSize,'19');assert(preparationReads[0].includes(targetId));assert.equal(preparationReads[0].length,20);
 const confirm=card.getByRole('button',{name:'确认所选明细为正式订购',exact:true});assert(await confirm.isVisible());await card.getByRole('checkbox',{name:'确认本款订购',exact:true}).check();await card.locator('select').selectOption('shared-beer');await card.getByRole('button',{name:'确认订单',exact:true}).click();await page.getByText('合成目标确认请求已收到',{exact:true}).waitFor();assert.equal(posts.length,1);assert.equal(posts[0].id,targetId);assert.equal(posts[0].items[0].beerId,'shared-beer');
 await card.locator(':scope>summary').click();assert.equal(await card.evaluate(element=>element.open),false);const previousReads=reads.length;await page.evaluate(()=>dispatchEvent(new Event('taproom:refresh')));await page.waitForFunction(()=>document.querySelector('details.supplier-order-unit')!==null);for(let count=0;count<50&&reads.length===previousReads;count++)await new Promise(resolve=>setTimeout(resolve,20));assert(reads.length>previousReads);assert.equal(await card.evaluate(element=>element.open),false,'Refresh preserves a user-collapsed target');
 await page.goto(base+'/orders?pendingSupplier='+targetId);await card.waitFor();assert(await card.evaluate(element=>element.open),'Historical pendingSupplier links retain exact targeting');assert.equal(reads.at(-1).submission,targetId);assert.equal(reads.at(-1).pageSize,'19');
 const plain=await browser.newPage();plain.on('pageerror',error=>errors.push(error.message));await plain.goto(base+'/orders?supplierOrder=untrusted');await plain.locator('details.supplier-order-unit').first().waitFor();assert.equal(await plain.locator('[data-submission-id="'+targetId+'"]').count(),0);assert.equal(reads.at(-1).submission,null);assert.equal(reads.at(-1).pageSize,'20');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('PASS real SupplierOrderTasks page-external supplierOrder lookup, bounded preparation IDs, automatic expansion/focus, reachable original confirmation, refresh stability and invalid target rejection (synthetic HTTP only)');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await rm(temporary,{recursive:true,force:true});}
