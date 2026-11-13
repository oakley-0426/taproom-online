// Real React interactions with in-memory domain commands. No database, credentials or provider calls.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url),{build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const entry=String.raw`
import React,{useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import ProcurementPanel from './app/procurement-panel';
import BeersPanel from './app/beers-panel';
import {initial,command} from './lib/domain';
import {allPermissions} from './lib/permissions';
const now='2026-10-21T10:00:00.000Z',actor={id:'owner',name:'合成管理员',permissions:allPermissions};
const draft={beerId:'fixed-normal',supplierId:'synthetic',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'reserved',count:3,liters:20,purchasePrice:'',futures:false};
window.confirm=()=>true;
window.fetch=async(url)=>{if(url==='/api/suppliers')return Response.json({suppliers:[{_id:'synthetic',name:'合成供应商',status:'active',version:1,settlementTerms:'monthly'}]});throw Error('Unexpected fetch '+url);};
function fixture(options={}){let state=command(initial('owner',now),'purchaseCreate',{...draft,...(options.logistics?{logistics:options.logistics}:{})},actor,now).state;if(options.partial)state=command(state,'purchaseReceive',{purchaseId:state.purchases[0].id,count:options.partial,confirmed:true},actor,now).state;if(options.closed)state.closedDays.push(state.businessDay);return state;}
function App(){
 const [,render]=useState(0),s=useRef(fixture()),mode=useRef('orders'),generation=useRef(0),identity=useRef('owner'),permissions=useRef(allPermissions),failure=useRef(null),outcome=useRef('success'),cached=useRef(null),posts=useRef([]),printed=useRef([]),opened=useRef([]);
 const refresh=()=>render(value=>value+1);
 async function act(type,payload){posts.current.push(structuredClone(payload));failure.current=null;
  if(outcome.current==='reject'||outcome.current==='reject-retry'){outcome.current='success';failure.current={kind:'rejected',message:'本次收货已拒绝，输入可继续修改'};return null;}
  if(outcome.current==='conflict'){outcome.current='success';s.current=command(s.current,'purchaseUpdate',{...draft,purchaseId:s.current.purchases[0].id,notes:'其他操作已更新'},actor,'2026-10-21T10:00:01.000Z').state;failure.current={kind:'rejected',message:'订单已更新，请按最新订单重新核对'};refresh();return null;}
  if(cached.current){const result=cached.current;cached.current=null;return result;}
  const result=command(s.current,type,payload,actor,now);s.current=result.state;refresh();
  if(outcome.current==='unknown-commit'){outcome.current='success';cached.current=result.result;failure.current={kind:'unknown',message:'模拟成功后丢回执'};return null;}
  return result.result;
 }
 window.usabilityHarness={
  reset(options={}){s.current=fixture(options);mode.current=options.mode||'orders';identity.current='owner';permissions.current=options.hideReceivedActions?allPermissions.filter(permission=>!['inventory.print','inventory.view'].includes(permission)):allPermissions;generation.current++;outcome.current='success';failure.current=null;cached.current=null;posts.current=[];printed.current=[];opened.current=[];refresh();},
  next(value){outcome.current=value;},
  changeIdentity(){identity.current='second-user';refresh();},
  snapshot(){return structuredClone({state:s.current,posts:posts.current,printed:printed.current,opened:opened.current});}
 };
 return mode.current==='beers'?<BeersPanel key={generation.current} s={s.current} admin={false} busy={false} act={act} stockAllowed purchaseAllowed imageAllowed={false}/>:<ProcurementPanel key={generation.current} state={s.current} revision={0} me={{id:identity.current,permissions:permissions.current}} busy={false} act={act} getActionFailure={()=>failure.current} onImportCommitted={()=>true} onPrintReceived={async ids=>{printed.current.push(ids);}} onOpenReceived={id=>opened.current.push(id)}/>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;
// This component harness has no Next image optimizer; image rendering is outside these workflow checks.
const imageAdapter={name:'next-image-adapter',setup(builder){builder.onResolve({filter:/^next\/image$/},()=>({path:'image',namespace:'test-adapter'}));builder.onLoad({filter:/.*/,namespace:'test-adapter'},()=>({contents:'export default function Image(){return null}',loader:'js'}));}};
const bundle=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'usability-procurement-harness.tsx',loader:'tsx'},absWorkingDir:root,bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',loader:{'.css':'empty'},plugins:[imageAdapter],define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},logLevel:'silent'});
const html='<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/harness.js"></script></body></html>';
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/harness.js'?'text/javascript':'text/html');response.end(request.url==='/harness.js'?bundle.outputFiles[0].text:html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port,errors=[],external=[];
let browser,page;
const cases=[];
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 page=await browser.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{if(!route.request().url().startsWith(base+'/')){external.push(route.request().url());return route.abort('blockedbyclient');}return route.continue();});
 await page.goto(base);await page.getByRole('button',{name:'到店收货',exact:true}).waitFor();
 const receipt=()=>page.getByRole('form',{name:'采购实际收货',exact:true});
 const quantity=()=>receipt().getByLabel('本次实际到货桶数',{exact:true});
 const reset=async options=>{await page.evaluate(options=>window.usabilityHarness.reset(options),options||{});await page.getByRole('button',{name:'到店收货',exact:true}).waitFor();};
 const begin=async()=>{await page.getByRole('button',{name:'到店收货',exact:true}).click();await quantity().fill('1');};
 const submit=()=>receipt().getByRole('button',{name:'确认收货 1 桶',exact:true}).click();
 const next=value=>page.evaluate(value=>window.usabilityHarness.next(value),value);
 const snapshot=()=>page.evaluate(()=>window.usabilityHarness.snapshot());
 const scenario=async(name,run)=>{await run();cases.push(name);console.log('PASS procurement usability: '+name);};

 await scenario('closed-day receipt requires a reason and records it through the domain command',async()=>{
  await reset({closed:true});await begin();
  assert(await receipt().getByRole('button',{name:'确认收货',exact:true}).isDisabled());
  await receipt().getByLabel('营业结束后的补录原因',{exact:true}).fill('闭店后实际到货，核对补录');
  await submit();await receipt().waitFor({state:'hidden'});
  const value=await snapshot();assert.equal(value.posts[0].correctionReason,'闭店后实际到货，核对补录');assert.equal(value.state.kegs.length,1);assert(value.state.events.some(event=>event.type==='purchaseReceive'&&event.reason==='闭店后实际到货，核对补录'));
 });
 await scenario('known rejection preserves editable input and allows cancellation',async()=>{
  await reset();await begin();await next('reject');await submit();
  await page.getByRole('alert').filter({hasText:'本次收货已拒绝'}).waitFor();assert(await quantity().isEnabled());await quantity().fill('2');
  assert.equal((await snapshot()).state.kegs.length,0);assert.equal(await receipt().getByLabel('采购收货结果未确认').count(),0);
  await receipt().getByRole('button',{name:'取消收货',exact:true}).click();await receipt().waitFor({state:'hidden'});
 });
 await scenario('a rejected version conflict can reload the latest order without losing the actual count',async()=>{
  await reset();await begin();await next('conflict');await submit();
  await receipt().getByRole('button',{name:'按最新订单重新核对',exact:true}).click();assert.equal(await quantity().inputValue(),'1');assert(await quantity().isEnabled());
  await submit();await receipt().waitFor({state:'hidden'});const value=await snapshot();assert.equal(value.state.kegs.length,1);assert.notEqual(value.posts[0].expectedUpdatedAt,value.posts[1].expectedUpdatedAt);
 });
 await scenario('an unknown successful receipt locks edits and retries only its original payload',async()=>{
  await reset();await begin();await next('unknown-commit');await submit();
  await receipt().getByRole('alert',{name:'采购收货结果未确认',exact:true}).waitFor();assert(await quantity().isDisabled());assert.equal(await receipt().getByRole('button',{name:'取消收货',exact:true}).count(),0);
  await next('reject-retry');await receipt().getByRole('button',{name:'重试本次相同收货操作',exact:true}).click();assert(await quantity().isDisabled());
  await receipt().getByRole('button',{name:'重试本次相同收货操作',exact:true}).click();await receipt().waitFor({state:'hidden'});
  const value=await snapshot();assert.equal(value.state.kegs.length,1);assert.equal(value.posts.length,3);assert.deepEqual(value.posts[0],value.posts[1]);assert.deepEqual(value.posts[1],value.posts[2]);
 });
 await scenario('the success receipt opens and prints exactly this delivery, then clears on identity change',async()=>{
  await reset({partial:1});await begin();await submit();await receipt().waitFor({state:'hidden'});
  const result=page.getByRole('region',{name:'本次收货回执',exact:true});await result.waitFor();const value=await snapshot(),id=value.state.kegs[1].id;
  assert.equal(await result.getByRole('button',{name:'查看酒桶 '+value.state.kegs[0].id,exact:true}).count(),0,'older deliveries are excluded');
  await result.getByRole('button',{name:'打印本批桶码',exact:true}).click();await result.getByRole('button',{name:'查看酒桶 '+id,exact:true}).click();
  const after=await snapshot();assert.deepEqual(after.printed,[[id]]);assert.deepEqual(after.opened,[id]);
  await page.evaluate(()=>window.usabilityHarness.changeIdentity());await result.waitFor({state:'hidden'});
 });
 await scenario('receipt follow-up actions respect inventory view and print permissions',async()=>{
  await reset({hideReceivedActions:true});await begin();await submit();await receipt().waitFor({state:'hidden'});
  const result=page.getByRole('region',{name:'本次收货回执',exact:true});await result.waitFor();assert.equal(await result.getByRole('button').count(),0);assert((await result.innerText()).includes('K-000001'));
  const value=await snapshot();assert.deepEqual(value.printed,[]);assert.deepEqual(value.opened,[]);
 });
 await scenario('partial deliveries count only their outstanding quantity in each outside logistics group',async()=>{
  for(const [logistics,label]of[['reserved','店外预定 2 桶'],['transit','店外在途 2 桶']]){
   await page.evaluate(options=>window.usabilityHarness.reset(options),{mode:'beers',partial:1,logistics});
   const beer=page.getByRole('article').filter({has:page.getByRole('heading',{name:'正常人',exact:true})});await beer.waitFor();
   assert((await beer.innerText()).includes('店内实物 1 桶'));assert((await beer.innerText()).includes(label));assert(!(await beer.innerText()).includes(logistics==='reserved'?'店外预定 3 桶':'店外在途 3 桶'));
  }
 });
 assert.deepEqual(errors,[],'no browser errors');assert.deepEqual(external,[],'no external requests');console.log('PASS '+cases.length+' procurement usability scenarios; no database or external calls.');
}catch(error){console.error(JSON.stringify({browserErrors:errors,externalRequests:external,visibleText:await page?.locator('body').innerText().catch(()=>'<unavailable>')}));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
