// Real React components and Chromium clicks; synthetic in-memory domain commands only.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url),{build}=require('esbuild'),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(import.meta.dirname,'..'),evidence=path.resolve(process.env.V09_NAVIGATION_EVIDENCE||path.join(root,'outputs/v09-navigation-ui'));
await mkdir(evidence,{recursive:true});
const entry=String.raw`
import React,{useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import SystemSidebar from './app/system-sidebar';
import SystemPageFrame from './app/system-page-frame';
import LifecycleNavigation from './app/lifecycle-navigation';
import ProcurementPanel,{PurchaseOverview} from './app/procurement-panel';
import BeersPanel from './app/beers-panel';
import {initial,command} from './lib/domain';
import {allPermissions} from './lib/permissions';
const actor={id:'navigation-owner',name:'合成管理员',permissions:allPermissions},now=new Date().toISOString();
const create=()=>command(initial(actor.id,now),'purchaseCreate',{beerId:'fixed-normal',supplierId:'synthetic',supplierName:'合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'transit',count:3,liters:20,purchasePrice:'1000'},actor,now).state;
window.fetch=async(url)=>{if(url==='/api/account')return Response.json({user:{...actor,mustChangePassword:false}});if(url==='/api/store')return Response.json({state:create(),revision:0,me:actor});if(url==='/api/suppliers')return Response.json({suppliers:[{_id:'synthetic',name:'合成供应商',status:'active',version:1,settlementTerms:'monthly'}]});if(String(url).startsWith('/brand/'))return new Response();throw Error('Unexpected API '+url);};
window.confirm=()=>window.v09Harness.confirmLeave;
function App(){
 const [view,setView]=useState(location.pathname==='/orders'?'orders':'tap-control'),[epoch,setEpoch]=useState(0),[state,setState]=useState(create),latest=useRef(state),posts=useRef([]);latest.current=state;
 const navigate=next=>{if(next!==view&&window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))setView(next);};
 const act=async(type,payload)=>{posts.current.push({type,payload});const result=command(latest.current,type,payload,actor,now);latest.current=result.state;setState(result.state);return result.result;};
 window.v09Harness={confirmLeave:window.v09Harness?.confirmLeave??false,reset(tab=''){history.replaceState(null,'','/?'+(tab?'tab='+tab:''));const next=create();posts.current=[];latest.current=next;setState(next);setView('orders');setEpoch(value=>value+1);},snapshot(){return structuredClone({state:latest.current,posts:posts.current});},view(){return view;}};
 return <div className="shell"><SystemSidebar user={actor} current={view} onNavigate={navigate} stockCount={state.kegs.length}/><div className="workspace"><main className="main"><h1>{view==='tap-control'?'语音工作台':view==='orders'?'订购单':view==='beers'?'酒款数据库':view==='taps'||view==='boards'?'酒头与在售':view==='catalog'?'批量资料维护':view==='reports'?'营业日报':view}</h1><LifecycleNavigation page={view} user={actor} onNavigate={navigate}/>{view==='orders'&&<ProcurementPanel key={epoch} state={state} revision={0} me={actor} busy={false} act={act} onImportCommitted={()=>true}/>}{view==='procurement'&&<PurchaseOverview state={state}/>} {view==='beers'&&<BeersPanel s={state} admin={false} busy={false} act={act} onPrice={()=>navigate('pricing')} onOpenCatalog={()=>navigate('catalog')} stockAllowed purchaseAllowed imageAllowed={false}/>}<p id="current-view">{view}</p></main></div></div>;
}
const frameMode=new URLSearchParams(location.search).get('frame');createRoot(document.getElementById('root')).render(frameMode?<SystemPageFrame page={frameMode}><main data-testid="private-account-content"><h1>合成私有账号资料</h1><input aria-label="原密码表单" value="private-draft" readOnly/></main></SystemPageFrame>:<App/>);
`;
const imageAdapter={name:'next-image-adapter',setup(builder){builder.onResolve({filter:/^next\/image$/},()=>({path:'image',namespace:'test-adapter'}));builder.onLoad({filter:/.*/,namespace:'test-adapter'},()=>({contents:'export default function Image(){return null}',loader:'js'}));}};
const bundle=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'v09-navigation-harness.tsx',loader:'tsx'},absWorkingDir:root,bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',loader:{'.css':'empty'},plugins:[imageAdapter],define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},logLevel:'silent'});
const globals=await readFile(path.join(root,'app/globals.css'),'utf8'),baseStyles=globals.slice(globals.indexOf(':root{--background:#f6f7f5'));
const css=baseStyles+'\n'+(await Promise.all(['workspace-navigation.css','lifecycle-navigation.css','procurement.css','beers.css'].map(file=>readFile(path.join(root,'app',file),'utf8')))).join('\n')+'\nbutton{border:0;font:inherit}a{text-decoration:none;color:inherit}.system-sidebar .nav-item{background:transparent}.system-sidebar .nav-item.selected{background:#dce9c5}';
const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css+'</style></head><body><div id="root"></div><script src="/harness.js"></script></body></html>';
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/harness.js'?'text/javascript':'text/html');response.end(request.url==='/harness.js'?bundle.outputFiles[0].text:html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port,cases=[],errors=[],external=[];let browser,page;
try{
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{})});
 page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{const url=route.request().url();if(/^https?:/.test(url)&&new URL(url).origin!==base){external.push(url);return route.abort();}return route.continue();});
 await page.goto(base);await page.getByRole('heading',{name:'语音工作台',exact:true}).waitFor();
 const nav=page.getByRole('navigation',{name:'系统导航',exact:true}),snapshot=()=>page.evaluate(()=>window.v09Harness.snapshot());
 const scenario=async(name,work)=>{await work();cases.push(name);console.log('PASS V0.9 navigation UI: '+name);};
 await scenario('six primary entries and more retain every authorized module',async()=>{
  assert.equal(await page.locator('.system-navigation-primary > .nav-item').count(),6);assert.equal(await nav.getByRole('button',{name:'周盘点',exact:true}).count(),0);
  assert.equal(await nav.getByRole('link',{name:'酒板概况',exact:true}).getAttribute('href'),'/boards');
  await nav.getByRole('button',{name:'更多',exact:true}).click();await nav.getByRole('button',{name:'周盘点',exact:true}).waitFor();await nav.getByRole('link',{name:'我的账号',exact:true}).waitFor();assert.equal(await nav.getByRole('link',{name:'接续准备',exact:true}).count(),0,'next-beer operations no longer have a standalone menu');
  await nav.getByRole('button',{name:'更多',exact:true}).click();assert.equal((await snapshot()).state.kegs.length,0);assert.equal((await snapshot()).posts.length,0);
 });
 async function secondary(label){
  const toggle=nav.getByRole('button',{name:'更多',exact:true});
  if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
  await nav.getByRole('button',{name:label,exact:true}).click();
 }
 await scenario('master and sales-position views select the matching secondary entry without writes',async()=>{
  await secondary('酒款资料库');
  await page.getByRole('navigation',{name:'酒款数据库视图'}).getByRole('button',{name:'批量资料维护',exact:true}).click();
  assert.equal(await nav.locator('.nav-item[aria-current=page] .system-navigation-title').textContent(),'批量资料维护');
  await secondary('酒头与在售');
  await page.getByRole('navigation',{name:'酒头与在售视图'}).getByRole('button',{name:'销售位视图',exact:true}).click();
  assert.equal(await page.locator('#current-view').innerText(),'boards');
  assert.equal(await nav.locator('.nav-item[aria-current=page] .system-navigation-title').textContent(),'销售位视图');assert.equal((await snapshot()).posts.length,0);
 });
 await scenario('arrivals remain complete, dirty input blocks leaving, and one partial receipt creates one keg',async()=>{
  await page.evaluate(()=>window.v09Harness.reset('receiving'));await page.getByRole('tab',{name:/待到货/}).waitFor();await page.getByRole('button',{name:'到店收货',exact:true}).click();
  const receipt=page.getByRole('form',{name:'采购实际收货'}),quantity=receipt.getByLabel('本次实际到货桶数',{exact:true});const actualDate=receipt.getByLabel('本次实际到货日期（选填）',{exact:true});assert.equal(await actualDate.inputValue(),new Date(Date.now()+8*3600000).toISOString().slice(0,10),'actual receipt defaults to the current Shanghai natural day');await actualDate.fill('');assert.equal(await actualDate.inputValue(),'','unknown actual date remains explicitly blank');await actualDate.fill(new Date(Date.now()+8*3600000).toISOString().slice(0,10));await quantity.fill('1');
  await secondary('酒款资料库');assert.equal(await page.locator('#current-view').innerText(),'orders');assert.equal(await quantity.inputValue(),'1');
  await receipt.getByRole('button',{name:'确认收货 1 桶',exact:true}).click();await receipt.waitFor({state:'hidden'});const result=await snapshot();assert.equal(result.state.kegs.length,1);assert.equal(result.state.purchases[0].paymentStatus,'unpaid');assert.equal(result.posts.length,1);
  await page.getByRole('tab',{name:/部分到货/}).click();assert.equal(await page.getByRole('article').count(),1);assert((await page.getByRole('article').innerText()).includes('剩余未收 2 桶'));
  const prepare=page.getByRole('link',{name:'继续本款资料、价格杯型与海报准备 →',exact:true});const linked=new URL(await prepare.getAttribute('href'),base);assert.equal(linked.pathname,'/preparation');assert.equal(linked.searchParams.get('purchaseId'),result.state.purchases[0].id);assert.equal(linked.searchParams.get('beerId'),'fixed-normal');
 });
 await scenario('payment records use the existing independent confirmation',async()=>{
  await page.getByRole('tab',{name:/付款记录/}).click();await page.getByRole('button',{name:'查看详情',exact:true}).click();await page.getByRole('button',{name:'标记已付',exact:true}).click();
  await page.getByRole('button',{name:'确认标记已付',exact:true}).click();const result=await snapshot();assert.equal(result.state.kegs.length,1);assert.equal(result.state.purchases[0].paymentStatus,'paid');assert.equal(result.posts.at(-1).type,'purchasePayment');
 });
 await scenario('390 px navigation, more and business tabs remain reachable without document overflow',async()=>{
  await page.setViewportSize({width:390,height:844});await secondary('酒头与在售');await page.getByRole('navigation',{name:'酒头与在售视图'}).getByRole('button',{name:'销售位视图',exact:true}).click();
  await nav.getByRole('button',{name:'营业日报',exact:true}).click();assert.equal(await page.locator('#current-view').innerText(),'reports');
  await nav.getByRole('button',{name:'订购单',exact:true}).click();await page.getByRole('tab',{name:/付款记录/}).click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(evidence,'navigation-390.png'),fullPage:true});
 });
 await scenario('390 px native account navigation can select the offscreen orders link while More is open',async()=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base+'?frame=account');await page.getByTestId('private-account-content').waitFor();const accountNav=page.getByRole('navigation',{name:'系统导航',exact:true});assert.equal(await accountNav.getByRole('button',{name:'更多',exact:true}).getAttribute('aria-expanded'),'false','mobile More starts collapsed');await accountNav.getByRole('button',{name:'更多',exact:true}).click();assert.equal(await accountNav.getByRole('button',{name:'更多',exact:true}).getAttribute('aria-expanded'),'true');
  await accountNav.getByRole('link',{name:'订购单',exact:true}).click();await page.getByRole('heading',{name:'订购单',exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/orders');assert.equal(await page.getByTestId('private-account-content').count(),0);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await page.getByRole('navigation',{name:'系统导航',exact:true}).getByRole('button',{name:'更多',exact:true}).getAttribute('aria-expanded'),'false');
 });
 await scenario('account session end retains the success receipt while clearing prior private content',async()=>{
  await page.goto(base+'?frame=account');await page.getByTestId('private-account-content').waitFor();await page.evaluate(()=>window.dispatchEvent(new Event('taproom:account-ended')));
  await page.getByRole('status').filter({hasText:'密码已修改，请使用新密码登录。'}).waitFor();await page.getByRole('link',{name:'返回登录',exact:true}).waitFor();assert.equal(await page.getByTestId('private-account-content').count(),0);assert.equal(await page.getByRole('navigation',{name:'系统导航',exact:true}).count(),0);assert.equal(await page.getByLabel('原密码表单',{exact:true}).count(),0);
  await page.goto(base+'?frame=team');await page.getByTestId('private-account-content').waitFor();await page.evaluate(()=>window.dispatchEvent(new Event('taproom:account-ended')));await page.getByTestId('private-account-content').waitFor({state:'hidden'});assert.equal(await page.getByRole('navigation',{name:'系统导航',exact:true}).count(),0);assert.equal(await page.getByRole('status').filter({hasText:'密码已修改'}).count(),0,'other pages keep account-invalid cleanup without claiming a password change');
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await writeFile(path.join(evidence,'results.json'),JSON.stringify({cases,browserErrors:errors,externalRequests:external,limitations:['Chromium with synthetic in-memory domain commands; no live database, provider calls, real microphone or physical phone.','Production build and original API/database acceptance are covered separately by the release validation.']},null,2));
 console.log('PASS V0.9 navigation UI: '+cases.length+' scenarios');
}catch(error){if(page)await page.screenshot({path:path.join(evidence,'failure.png'),fullPage:true}).catch(()=>{});console.error({browserErrors:errors,visibleText:await page?.locator('body').innerText().catch(()=>'<unavailable>')});throw error;}
finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
