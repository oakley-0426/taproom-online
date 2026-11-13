// Real preparation workspace; every HTTP response is an isolated in-memory fixture.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),temporary=await mkdtemp(path.join(tmpdir(),'taproom-preparation-document-completion-'));
const base='http://127.0.0.1:55553',sourceId='a'.repeat(64),versionId='b'.repeat(64),orderId='synthetic-mixed-order';
const beer={id:'fixed-normal',name:'合成同名桶装20L',brewery:'合成酒厂',style:'拉格',origin:'中国',abv:'5',tags:[]};
const me={id:'synthetic-owner',name:'合成管理员',role:'admin',mustChangePassword:false,passwordVersion:1,permissionVersion:1,permissions:['purchase.view','purchase.edit','beer.view','beer.edit','catalog.view','supplier.view','supplier.edit','model.call']};
const source={id:sourceId,kind:'purchase',instanceId:'synthetic-source',number:'合成混合包装候选',status:'APPROVED',completedAt:Date.now(),versionId,fields:[],files:[],warnings:[],links:[],needsReview:false,updatedAt:new Date().toISOString()};
const sourceRows=[
 ...['3','4'].map((count,index)=>({id:'mixed-keg-'+index,name:beer.name,brewery:beer.brewery,milliliters:'20000',count,purchasePrice:'340',priceBasis:'per-keg',packaging:'keg'})),
 ...['24','12'].map((count,index)=>({id:'mixed-can-'+index,name:'合成罐装'+index,brewery:'',milliliters:'330',count,purchasePrice:'',priceBasis:'unknown',packaging:'unsupported'})),
];
const document={classification:'line-items',documentType:'item-table',supplierName:'合成供应商',orderNumber:'',rows:sourceRows,hasUnallocatedDiscount:false};
const review={document,documentKey:'feishu-'+sourceId,number:'合成混合包装候选',rows:sourceRows.map(row=>({source:row,name:row.name,brewery:row.brewery,beer:row.packaging==='keg'?beer.id:'',supplier:'supplier-a',supplierName:'合成供应商',newBeer:false,newSupplier:false,liters:String(Number(row.milliliters)/1000),count:row.count,purchasePrice:row.purchasePrice,packagingConfirmed:row.packaging==='keg'}))};
const drafts=new Map([['source:'+sourceId,{key:'source:'+sourceId,version:1,payload:{activeStage:'information',sourceId,sourceVersionId:versionId,forms:{style:'待分类',origin:'未知',orderReview:JSON.stringify(review)}},updatedAt:new Date().toISOString()}]]);
const snapshot={state:{owner:me.id,beers:[beer],purchases:[],kegs:[],sessions:[],events:[],reports:[],counts:[],processed:[],businessDay:'2026-10-23',closedDays:[],nextKeg:1},revision:1,me};
const lifecycle={plans:[],cups:[],revision:1,sources:[],orderGroups:[],ruleSet:{version:'synthetic-pricing-rules'}};
const requests=[],errors=[],dialogs=[];let preview,executions=0,browser;
await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import Workspace from './app/preparation/preparation-workspace';createRoot(document.getElementById('root')).render(<Workspace/>);",resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',outfile:path.join(temporary,'workspace.js'),loader:{'.css':'empty'},define:{'process.env':'{}','process.env.NODE_ENV':'\"production\"'},tsconfig:path.join(root,'tsconfig.json'),plugins:[{name:'next-image-test',setup(builder){builder.onResolve({filter:/^next\/image$/},()=>({path:'image',namespace:'synthetic-image'}));builder.onLoad({filter:/.*/,namespace:'synthetic-image'},()=>({contents:'export default function Image(){return null;}'}));}}]});
const script=await readFile(path.join(temporary,'workspace.js'));
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1100}});
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  try{
   assert.equal(url.origin,base,'The fixture must never access a real service or database');
   if(url.pathname==='/workspace.js')return route.fulfill({contentType:'application/javascript',body:script});
   const reply=json=>route.fulfill({json});
   if(url.pathname==='/api/store'){assert.equal(request.method(),'GET');return reply(snapshot);}
   if(url.pathname==='/api/lifecycle'){assert.equal(request.method(),'GET');return reply(lifecycle);}
   if(url.pathname==='/api/procurement/imports/feishu'){assert.equal(request.method(),'GET');return reply({capability:{enabled:false,ready:false,missing:[],message:'Synthetic local archive'},sources:[source],orders:lifecycle.orderGroups.map(order=>({id:order.id,number:order.number,lineCount:2})),revision:snapshot.revision});}
   if(url.pathname==='/api/suppliers'){assert.equal(request.method(),'GET');return reply({suppliers:[{_id:'supplier-a',id:'supplier-a',name:'合成供应商',status:'active',version:1}]});}
   if(url.pathname==='/api/preparation/drafts'){
    if(request.method()==='GET')return reply({draft:drafts.get(url.searchParams.get('key'))||null,sync:{enabled:false,state:'disabled',message:'Synthetic draft store'}});
    assert.equal(request.method(),'POST');const body=request.postDataJSON(),old=drafts.get(body.key);requests.push({path:url.pathname,...body});assert.equal(body.expectedVersion,old?.version||0);const draft={key:body.key,version:(old?.version||0)+1,payload:body.payload,updatedAt:new Date().toISOString()};drafts.set(body.key,draft);return reply({draft});
   }
   if(url.pathname==='/api/system-assistant'){
    assert.equal(request.method(),'POST');const body=request.postDataJSON();requests.push({path:url.pathname,...body});
    if(body.mode==='purchase_document_preview'){
     assert.equal(executions,0);assert.deepEqual(body.lines.map(line=>[line.id,line.beer,line.supplier,line.count,line.liters,line.purchasePrice]),[['mixed-keg-0',beer.id,'supplier-a',3,20,'340'],['mixed-keg-1',beer.id,'supplier-a',4,20,'340']]);assert.deepEqual(body.source,{id:sourceId,versionId});preview=body;
     return reply({proposal:{id:'synthetic-proposal',token:'synthetic-token',tool:'create_purchase_order',summary:'登记两条独立桶装明细',impact:['尚未付款或实收'],actions:[],revision:1,expiresAt:Date.now()+600000}});
    }
    assert.equal(body.mode,'execute');assert(preview,'The final confirmation requires its original preview');assert.equal(body.token,'synthetic-token');assert.equal(body.confirmed,true);executions++;assert.equal(executions,1);
    const ids=['synthetic-purchase-a','synthetic-purchase-b'];snapshot.revision++;snapshot.state.purchases=preview.lines.map((line,index)=>({id:ids[index],beerId:beer.id,supplierId:'supplier-a',supplierName:'合成供应商',supplierVersion:1,liters:20,count:line.count,purchasePrice:'340',logistics:'reserved',paymentStatus:'unpaid',settlementTerms:'',defaultSettlementTerms:'',receiptIds:[],receivedAt:null,orderRef:{id:orderId,number:preview.number,lineId:line.id}}));
    lifecycle.revision=snapshot.revision;lifecycle.orderGroups=[{id:orderId,number:preview.number,source:'explicit',purchaseIds:ids,lines:preview.lines.map((line,index)=>({lineId:line.id,purchaseId:ids[index],beerId:beer.id,beerName:beer.name,liters:20,ordered:line.count,received:0,purchaseCost:'340'}))}];source.links=[{orderId,orderNumber:preview.number,purchaseIds:ids,versionId,at:new Date().toISOString(),by:me.id}];
    return reply({...snapshot,result:{orderId,purchaseIds:ids,lineIds:preview.lines.map(line=>line.id),message:'两条桶装明细已登记，未付款或入库'}});
   }
   assert(!url.pathname.startsWith('/api/'),'Unexpected API request: '+url.pathname);
   return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div><script src="/workspace.js"></script></body></html>'});
  }catch(error){errors.push(error.message);return route.fulfill({status:500,json:{message:'Synthetic fixture rejected unexpected request'}});}
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.dismiss();});
 await page.goto(base+'/preparation?sourceId='+sourceId);const card=page.getByRole('region',{name:'订购图片明细核对',exact:true});await card.waitFor();assert.equal(await card.getByRole('article').count(),4);assert.equal(await page.getByLabel('选择准备订单',{exact:true}).inputValue(),'source:'+sourceId);assert.equal(executions,0);
 for(const index of [2,3])assert.equal(await card.getByRole('article').nth(index).getByRole('button',{name:'核对并确认此款',exact:true}).isDisabled(),true);
 await card.getByRole('button',{name:'核对订购明细',exact:true}).click();await page.getByRole('button',{name:'人工核对无误，正式登记',exact:true}).waitFor();assert.equal(executions,0,'A preview is never an execution');assert.equal(snapshot.state.purchases.length,0);
 await page.getByRole('button',{name:'人工核对无误，正式登记',exact:true}).click();
 await page.waitForFunction(expected=>document.querySelector('[aria-label="选择准备订单"]')?.value===expected,'order:'+orderId);
 const name=page.getByLabel('准备酒款名称',{exact:true});await name.waitFor();assert.equal(await name.inputValue(),beer.name);assert.equal(executions,1);assert.equal(snapshot.state.kegs.length,0);assert(snapshot.state.purchases.every(purchase=>purchase.paymentStatus==='unpaid'&&purchase.logistics==='reserved'));
 const savedReview=JSON.parse(drafts.get('source:'+sourceId).payload.forms.orderReview);assert.equal(savedReview.rows.length,4);assert.deepEqual(savedReview.rows.map(row=>[row.source.id,!!row.saved]),[['mixed-keg-0',true],['mixed-keg-1',true],['mixed-can-0',false],['mixed-can-1',false]]);assert.equal(await page.getByText(/剩余 2 款核对草稿保留/).count(),0,'Excluded cans cannot block continuing to registered preparation');
 // Establish the new purchase scope's saved baseline whether its fingerprint
 // arrived before the initial draft load or subsequently marked it dirty.
 await page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).waitFor();
 const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/preparation/drafts'&&response.request().method()==='POST'&&response.request().postDataJSON().key==='purchase:synthetic-purchase-a');
 await page.locator('.prep-header').getByRole('button',{name:'保存草稿',exact:true}).click();assert.equal((await saved).status(),200);
 assert.match(drafts.get('purchase:synthetic-purchase-a').payload.forms.beerBaseHash,/^[a-f0-9]{64}$/);
 await page.waitForFunction(()=>document.querySelector('.prep-draft-status')?.textContent?.includes('草稿已保存')&&!document.querySelector('.prep-draft-status')?.textContent?.includes('有修改'));
 const navigation=await page.evaluate(()=>{const event=new Event('taproom:navigate',{cancelable:true});return {allowed:window.dispatchEvent(event),prevented:event.defaultPrevented};});assert.deepEqual(navigation,{allowed:true,prevented:false});assert.deepEqual(dialogs,[],'Only the actual draft state can request a discard confirmation');assert.deepEqual(errors,[]);
 console.log('PASS preparation document completion UI: two same-name keg lines register only after final confirmation; excluded cans remain in the source draft, do not block preparation or a saved-draft navigation.');
}finally{await browser?.close();await rm(temporary,{recursive:true,force:true});}
