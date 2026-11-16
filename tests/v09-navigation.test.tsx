import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {initial} from '../lib/domain';
import {allPermissions,type Permission} from '../lib/permissions';
import {canOpenManagementHub,canNavigateTo,systemNavigation} from '../lib/system-navigation';

const require=createRequire(import.meta.url),originalCss=require.extensions['.css'];
require.extensions['.css']=()=>{};
const {default:SystemSidebar}=require('../app/system-sidebar.tsx') as typeof import('../app/system-sidebar');
const {default:LifecycleNavigation}=require('../app/lifecycle-navigation.tsx') as typeof import('../app/lifecycle-navigation');
const {default:ProcurementPanel}=require('../app/procurement-panel.tsx') as typeof import('../app/procurement-panel');
const {default:BeersPanel}=require('../app/beers-panel.tsx') as typeof import('../app/beers-panel');
const owner={id:'v09-synthetic-owner',name:'合成管理员',permissions:[...allPermissions]},state=initial(owner.id,'2026-10-23T01:00:00.000Z'),before=JSON.stringify(state);
const originalFetch=globalThis.fetch;let reads=0,writes=0;
globalThis.fetch=async()=>{reads++;throw Error('Rendering navigation must not call external services or mutate business data');};
const act=async()=>{writes++;return null;};
try{
 const html=renderToStaticMarkup(<SystemSidebar user={owner} current="tap-control" stockCount={0}/>),primary=html.match(/<section class="system-navigation-primary".*?<\/section>/s)?.[0]||'';
 assert.equal((primary.match(/class="nav-item/g)||[]).length,6);
 for(const label of ['语音工作台','订购单','订购日历','酒款准备','酒板概况','营业日报'])assert(primary.includes(label),label+' remains a primary operation');
 assert(!html.includes('href="/succession"')&&!html.includes('接续准备'),'next-beer operations live in sales-board slots, with no standalone menu');
 assert(primary.indexOf('语音工作台')<primary.indexOf('订购单'));
 for(const label of ['酒款资料库','总库存','酒头与在售','周盘点','临时算价','独立海报编辑','问题反馈','我的账号'])assert(html.includes(label),label+' remains reachable in more');
 for(const [id,label]of [['suppliers','供应商'],['team','员工与权限'],['system-management','系统管理']] as const){assert(!html.includes('system-navigation-title">'+label+'<'),'management child '+label+' has no duplicate sidebar item');assert(systemNavigation.some(entry=>entry.id===id),'original deep link remains defined');}
 assert(canOpenManagementHub(owner),'existing authorized supplier/team users can reach the topbar management hub');assert(canNavigateTo(owner,'suppliers'));assert(canNavigateTo(owner,'team'));
 assert.match(html,/id="system-more-navigation" class="system-more-panel" hidden=""/,'more starts collapsed without removing its existing modules');
 const selectedMore=renderToStaticMarkup(<SystemSidebar user={owner} current="account" stockCount={0}/>);
 assert.match(selectedMore,/aria-expanded="false"/,'server rendering keeps More closed until the browser knows the viewport, so mobile content is never covered');assert.match(selectedMore,/href="\/account" class="nav-item selected" aria-current="page"/);
 for(const [page,parentLabel,tab] of [['procurement','订购单','准备与到货总览'],['catalog','酒款资料库','批量资料维护'],['boards','酒头与在售','销售位视图']] as const){
  const sidebar=renderToStaticMarkup(<SystemSidebar user={owner} current={page} stockCount={0}/>);
  assert(sidebar.includes(parentLabel));assert.equal((sidebar.match(/aria-current="page"/g)||[]).length,1,'the current page has a single selected entry');
  const tabs=renderToStaticMarkup(<LifecycleNavigation page={page} user={owner} onNavigate={()=>{}}/>);
  if(page==='procurement')assert.equal(tabs,'','order processing no longer duplicates the two removed top switches');
  else {assert(tabs.includes(tab));assert.equal((tabs.match(/aria-current="page"/g)||[]).length,1);}
 }
 const purchases=renderToStaticMarkup(<ProcurementPanel state={state} revision={0} me={owner} busy={false} act={act} onImportCommitted={()=>false}/>);
 for(const label of ['全部订单','待收货','待付款','待补资料','已完成','导入 / 补录'])assert(purchases.includes(label),label+' remains reachable in the unified workspace');
 assert(!purchases.includes('class="purchase-list"'),'full-access order page renders one list surface');
 assert(purchases.includes('新建订购单'));
 const restricted=renderToStaticMarkup(<SystemSidebar user={{permissions:['purchase.view'] as Permission[]}} current="orders"/>);
 assert(!restricted.includes('酒款准备'),'purchase-only users do not see an unusable preparation module');assert(!restricted.includes('酒款资料库'));assert(restricted.includes('订购单'));
 const master=renderToStaticMarkup(<BeersPanel s={state} admin busy={false} act={act} onPrice={()=>{}} onOpenCatalog={()=>{}}/>);
 assert(master.includes('临时价格试算'));assert(master.includes('批量资料维护 · 完整工作表'));assert(master.includes('新增酒款不增加库存'));
 assert.equal(JSON.stringify(state),before);assert.equal(reads,0);assert.equal(writes,0);
 console.log('PASS V0.9 rendered navigation: six primary entries, more, business tabs, arrivals/payments, master boundaries and permission-scoped access without writes');
}finally{
 globalThis.fetch=originalFetch;
 if(originalCss)require.extensions['.css']=originalCss;else delete require.extensions['.css'];
}
