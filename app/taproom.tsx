"use client";
import {defaultReportDay} from '@/lib/store-business-hours';
import CatalogClassificationFields from './catalog-classification-fields';
import {KegPrintSheets,KegOperationBody,isKegOperation,ScanInput,Correction,kegLabels,fmt,age} from './keg-operation-forms';
import DailyReportNotifications from './daily-report-notifications';
import YouzanDailyOrders from './youzan-daily-orders';
import DailyBoardReport from './daily-board-report';
import {ArchivedSales} from './youzan-sales-analysis';
import WorkspaceTopActions from './workspace-top-actions';
import {useSuccessionSummary} from './use-succession-summary';
import SuccessionReturnLink from './succession-return-link';
import BoardWorkspace from './boards/board-workspace';
import {salesBoardHref,validSalesSlot} from '@/lib/sales-board-link';
import SessionGate,{sessionReadError,type SessionGateState} from './session-gate';
import SystemSidebar from './system-sidebar';
import LifecycleNavigation from './lifecycle-navigation';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import StockGroups from './stock-groups';
import {SourceDataButton} from './source-data-button';
import {physicalStockCount,stockOverview} from '@/lib/inventory-display';
import './inventory-copy-ui.css';
import TapControlPanel from './tap-control-panel';
import {canNavigateTo,compatibleWorkspaceView,preparationHref,workspaceViews,type SystemPage,type WorkspaceView} from '@/lib/system-navigation';
import SuppliersPanel from './suppliers-panel';
import CatalogPanel from './catalog-panel';
import PosterPanel from './poster-panel';
import BeersPanel from './beers-panel';
import PricingPanel from './pricing-panel';
import LifecyclePricingPanel from './lifecycle-pricing-panel';
import LifecycleWorkspace from './lifecycle-workspace';
import SupplierOrderTasks from './supplier-order-tasks';
import PreorderWorkspace from './preorder-workspace';
import {BookingDefinitionAccessNotice} from './booking-definition-check';
import ProcurementPanel,{PurchaseOverview} from './procurement-panel';
import InventoryCountPanel from './inventory-count-panel';
import {useUnsavedChanges,confirmDiscardChanges} from './use-unsaved-changes';
import {storeActionFailure,nextBusinessDayDefault,dayAfter,type StoreActionFailure} from '@/lib/store-action-feedback';
import {purchaseReceiptProgress} from '@/lib/procurement';
import type {PurchaseImportCommitResponse} from './purchase-image-import';
import FeedbackPanel from './feedback-panel';
import BeerImageUpload from './beer-image-upload';
import SearchableMasterSelect from './searchable-master-select';
import {BeerArtwork} from './brand';
import WorkspaceHeading from './workspace-heading';
import {useEffect,useState,useRef} from 'react';
import {canPrepareOrder,can,requiredCommandPermissions,type Permission} from '@/lib/permissions';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {FileText,Plus,ScanLine,Clock,ChevronRight,Check} from 'lucide-react';
import {slots,boardNames,styles,reserves,shortage,current,dayOf,type Store,type Keg,type Beer} from '@/lib/domain';
import {StoreResponseGate} from '@/lib/client-response-gate';

import {BUILD_INFO} from '@/lib/build-info';
import OperationsObservationProvider from './operations-observation-provider';
import {observe,observationFetch} from './operations-observation-client';
const demoInventoryAllowed=BUILD_INFO.environment!=='production';
const requestId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
type View=WorkspaceView;
type Data={state:Store;revision:number;me:{id:string;name:string;role:string;permissions:Permission[];mustChangePassword:boolean}};
const importIdentity=(me:Data['me'])=>JSON.stringify([me.id,[...me.permissions].sort(),me.mustChangePassword]);
const alertLevel=(k:Keg)=>k.firstAt?(Date.now()-Date.parse(k.firstAt)>=96*3600000?'late':Date.now()-Date.parse(k.firstAt)>=72*3600000?'watch':''):'';
export default function App({initialView='tap-control'}:{initialView?:View}){
 const [stockReadFailed,setStockReadFailed]=useState(false),[modalDirty,setModalDirty]=useState(false),[lastReadAt,setLastReadAt]=useState(''),[reading,setReading]=useState(false);
 const [selectedReport,setSelectedReport]=useState<{userId:string;day:string}>();
 const [selectedBeerContext,setSelectedBeerContext]=useState<string|undefined>();
 const [pricingBeerId,setPricingBeerId]=useState<string|undefined>();
 const openedKegLink=useRef(false);
 const [stockBeerId,setStockBeerId]=useState<string|null>(null);
 const [boardOrigin,setBoardOrigin]=useState(false);
 const [boardSlot,setBoardSlot]=useState('');
 const [lifecycleContext,setLifecycleContext]=useState<{purchaseId:string;beerId:string;planId?:string}|null>(null);
 useEffect(()=>{const q=new URLSearchParams(location.search),purchaseId=q.get('purchaseId'),beerId=q.get('beerId');if(beerId)setSelectedBeerContext(beerId);if(q.get('view')==='stock'&&beerId)setStockBeerId(beerId);if(purchaseId&&beerId)setLifecycleContext({purchaseId,beerId,planId:q.get('planId')||undefined});},[]);
 const [assistantActivation,setAssistantActivation]=useState<{id:number;mode:'text'|'audio';purchaseId?:string}>(),[assistantPending,setAssistantPending]=useState(0);
 const [feedbackPage,setFeedbackPage]=useState<string>(initialView);
 const [data,setData]=useState<Data|null>(null),[sessionGate,setSessionGate]=useState<SessionGateState>('checking'),[error,setError]=useState(''),[view,setView]=useState<View>(initialView),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[filter,setFilter]=useState('physical'),[query,setQuery]=useState(''),[modal,setModal]=useState<any>(null),[labels,setLabels]=useState<{id:string;url:string}[]>([]);
 const succession=useSuccessionSummary(data?.me.id,!!data&&can(data.me,'inventory.view')&&can(data.me,'beer.view')&&['taps','boards'].includes(view));
 const pending=useRef<{signature:string;key:string}|null>(null),dataRef=useRef<Data|null>(null),responses=useRef(new StoreResponseGate()),busyRef=useRef(false),importLock=useRef<string|null>(null),readingAllowed=useRef(true),errorSource=useRef<'load'|'act'|null>(null);
 const currentRead=useRef<ReturnType<StoreResponseGate['begin']>|null>(null);
 const actionFailure=useRef<StoreActionFailure|null>(null);
 useUnsavedChanges(!!modal&&modalDirty,!!modal&&busy,'当前操作表单');
 // This controlled business dialog has no DialogTrigger for Radix to restore.
 // Keep its opener locally; leave other dialogs' autofocus contracts untouched.
 const modalOpener=useRef<HTMLElement|null>(null);
 const rememberModalOpener=(event:Event)=>{
  const element=document.activeElement,content=event.currentTarget;
  modalOpener.current=element instanceof HTMLElement&&element!==document.body&&element!==document.documentElement&&!(content instanceof HTMLElement&&content.contains(element))?element:null;
 };
 const restoreModalOpener=(event:Event)=>{
  const element=modalOpener.current;modalOpener.current=null;
  if(!element?.isConnected||element.matches(':disabled,[aria-disabled="true"]')||element.closest('[inert],[hidden]')||!element.getClientRects().length)return;
  const style=getComputedStyle(element);if(style.visibility==='hidden'||style.visibility==='collapse')return;
  element.focus({preventScroll:true});if(document.activeElement===element)event.preventDefault();
 };
 const resetAccountUi=()=>{pending.current=null;importLock.current=null;busyRef.current=false;setBusy(false);setNotice('');setStockReadFailed(false);errorSource.current=null;setError('');setModal(null);setLabels([]);};
 const endSession=(stage:SessionGateState='anonymous')=>{setSessionGate(stage);setReading(false);readingAllowed.current=false;responses.current.reset();dataRef.current=null;setData(null);resetAccountUi();window.dispatchEvent(new CustomEvent('taproom:feedback-context',{detail:{userId:null,page:view}}));};
 const apply=(ticket:ReturnType<StoreResponseGate['begin']>,d:Data)=>{const outcome=responses.current.accept(ticket,d);if(outcome==='accepted'||outcome==='account-changed'){const prior=dataRef.current,changed=!!prior&&(prior.me.id!==d.me.id||prior.revision!==d.revision||JSON.stringify(prior.me.permissions)!==JSON.stringify(d.me.permissions));if(outcome==='account-changed'||JSON.stringify(prior?.me.permissions)!==JSON.stringify(d.me.permissions))resetAccountUi();dataRef.current=d;setData(d);setStockReadFailed(false);setLastReadAt(new Date().toISOString());if(changed)window.dispatchEvent(new CustomEvent('taproom:store-updated',{detail:{userId:d.me.id,revision:d.revision,permissions:d.me.permissions}}));return true;}return false;};
 const onImportBusy=(value:boolean)=>{
  const expected=data&&importIdentity(data.me),current=dataRef.current;
  if(!expected||!current||!readingAllowed.current||importIdentity(current.me)!==expected)return false;
  if(value){if(busyRef.current)return false;importLock.current=expected;busyRef.current=true;setBusy(true);return true;}
  if(importLock.current!==expected)return false;
  importLock.current=null;busyRef.current=false;setBusy(false);return true;
 };
 const onImportCommitted=(incoming:PurchaseImportCommitResponse)=>{
  const expected=data&&importIdentity(data.me),current=dataRef.current;
  if(!expected||!current||!readingAllowed.current||importIdentity(current.me)!==expected||importIdentity(incoming.me)!==expected)return false;
  if(!['purchase.view','purchase.edit','supplier.view','beer.view'].every(permission=>can(current.me,permission as Permission)))return false;
  const accepted=apply(responses.current.begin(),incoming);
  if(accepted){setNotice(incoming.result.message);publishStoreRefresh({scope:'purchase',revision:incoming.revision});}
  return accepted;
 };
 const load=async()=>{
  if(!readingAllowed.current)return;
  const ticket=responses.current.begin();
  currentRead.current=ticket;
  setReading(true);
  if(!dataRef.current)setSessionGate('checking');
  try{
   const response=await fetch('/api/store',{cache:'no-store'});
   if(response.status===401){if(responses.current.latest(ticket))endSession();return;}
   const snapshot=await response.json();
   if(!responses.current.current(ticket))return;
   if(response.status===403&&snapshot.mustChangePassword){
    if(responses.current.latest(ticket)){endSession('checking');window.location.href='/account';}
    return;
   }
   if(!response.ok)throw Error(snapshot.message||'数据暂时无法读取，请重试。');
   if(!snapshot.state||!Array.isArray(snapshot.me?.permissions))throw Error('业务数据格式无效，请重试。');
   if(apply(ticket,snapshot)&&errorSource.current==='load'){errorSource.current=null;setError('');}
  }catch(cause){
   if(responses.current.latest(ticket)){
    errorSource.current='load';setStockReadFailed(true);setError(sessionReadError(cause));
    if(!dataRef.current)setSessionGate('error');
   }
  }finally{if(currentRead.current===ticket){currentRead.current=null;setReading(false);}}
 };
 const loggedIn=()=>{responses.current.reset();dataRef.current=null;resetAccountUi();readingAllowed.current=true;void load();};
 async function logout(){
  if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;
  endSession('signing-out');
  try{
   const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});
   if(!response.ok&&response.status!==401)throw Error();
   setSessionGate('anonymous');
  }catch{
   setError('退出登录未能确认，请检查连接后重试。');setSessionGate('logout-error');
  }
 }
 useEffect(()=>{const url=new URL(location.href),requested=url.searchParams.get('view');if(url.searchParams.has('receivePurchaseId')&&(requested==='procurement'||!requested&&initialView==='procurement')){setView('orders');url.pathname='/orders';url.searchParams.delete('view');history.replaceState(history.state,'',url.pathname+url.search);}else if(workspaceViews.includes(requested as View))setView(requested as View);void load();const refresh=(event?:Event)=>{if(!document.hidden&&!(event instanceof CustomEvent&&event.detail?.source==='workspace-toolbar'))void load();};const poll=()=>{if(!currentRead.current)refresh();};const t=setInterval(poll,12000),unsubscribe=subscribeStoreRefresh(()=>refresh());window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:identity-refresh',refresh);document.addEventListener('visibilitychange',refresh);return()=>{unsubscribe();clearInterval(t);window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:identity-refresh',refresh);document.removeEventListener('visibilitychange',refresh);responses.current.reset();};},[]);
 async function act(type:string,payload:any={}){actionFailure.current=null;if(!dataRef.current||busyRef.current||!readingAllowed.current){actionFailure.current={kind:'rejected',message:busyRef.current?'另一项操作正在办理，本次尚未提交。':'当前账号状态不可提交，请重新核对。'};return null;}if(requiredCommandPermissions(type,payload,dataRef.current.state,dataRef.current.me).some(p=>!can(dataRef.current!.me,p))){actionFailure.current={kind:'rejected',message:'未获此操作授权，本次尚未提交。'};setError(actionFailure.current.message);return null;}busyRef.current=true;setBusy(true);errorSource.current=null;setError('');const ticket=responses.current.begin(),revision=dataRef.current.revision,signature=JSON.stringify({type,payload});if(pending.current?.signature!==signature)pending.current={signature,key:requestId()};try{const observationTask=pending.current.key,observationModule=['mount','pause','resume','temporary','abnormal','finish','replace'].includes(type)?'taps':type==='receive'||type.startsWith('purchase')?'procurement':type.startsWith('beer')?'catalog':'inventory';observe({taskId:observationTask,module:observationModule,type:'confirm',action:type});const r=await observationFetch('/api/store',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key},body:JSON.stringify({type,payload,revision})},{taskId:observationTask,module:observationModule,action:type});if(!responses.current.current(ticket))return null;if(r.status===401){if(responses.current.latest(ticket))endSession();return null;}const d:any=await r.json();if(!responses.current.current(ticket))return null;if(!r.ok){actionFailure.current=storeActionFailure(d);if(actionFailure.current.kind==='rejected')pending.current=null;if(r.status===409){pending.current=null;await load();}throw Error(d.message);}if(d.me?.id!==ticket.userId)return null;pending.current=null;apply(ticket,d);publishStoreRefresh({scope:type.startsWith('beer')?'beer':type.startsWith('purchase')?'purchase':'inventory',revision:d.revision,...(typeof payload.beerId==='string'?{beerId:payload.beerId}:{}),...(typeof payload.purchaseId==='string'?{purchaseId:payload.purchaseId}:{})});setNotice(d.result.message);setModalDirty(false);setModal(type==='kegEdit'&&modal?.parentDetail?modal.parentDetail:null);return d.result;}catch(e){if(responses.current.current(ticket)){if(!actionFailure.current)actionFailure.current={kind:'unknown',message:(e as Error).message};errorSource.current='act';setError((e as Error).message);}return null;}finally{if(responses.current.current(ticket)){busyRef.current=false;setBusy(false);}}}
 useEffect(()=>{const mc=(document as any).modelContext;if(!mc?.registerTool)return;const ctl=new AbortController();Promise.resolve(mc.registerTool({name:'read_stock_shortages',description:'Read current test inventory reserve shortages without changing data.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true},execute:async(input:any)=>{if(input&&Object.keys(input).length)throw Error('不接受参数');const d=dataRef.current;if(!d)throw Error('请先登录并载入数据');return shortage(d.state,dayOf(new Date().toISOString())).map(x=>({slot:x.slot.id,reserves:x.reserve.length,missing:x.missing}));}},{signal:ctl.signal})).catch(()=>{});return()=>ctl.abort();},[]);
 const s=data?.state,admin=data?.me.role==='admin',allowed=(p:Permission)=>can(data?.me,p);
 const canView=(v:SystemPage)=>canNavigateTo(data?.me,v);
 useEffect(()=>{
  const sync=()=>{
   const query=new URLSearchParams(location.search),requested=query.get('view'),slot=query.getAll('slotId');
   if(requested==='boards')setView('boards');
   setBoardSlot(requested==='boards'&&slot.length===1&&validSalesSlot(slot[0])?slot[0]:'');
  };
  sync();
  window.addEventListener('popstate',sync);
  return ()=>window.removeEventListener('popstate',sync);
 },[]);
 const selectBoardSlot=(slot:string)=>{
  if(!validSalesSlot(slot)||slot===boardSlot)return;
  if(boardSlot)history.replaceState(history.state,'',salesBoardHref(slot));
  else history.pushState({...history.state,taproomSalesSlot:true},'',salesBoardHref(slot));
  setBoardSlot(slot);
 };
 const closeBoardSlot=()=>{
  if(history.state?.taproomSalesSlot===true){history.back();return;}
  history.replaceState(history.state,'',salesBoardHref());setBoardSlot('');
 };
 const restoreBoardSlotFocus=(slot:string)=>requestAnimationFrame(()=>document.getElementById('sales-board-slot-'+slot)?.focus({preventScroll:true}));
 const compatibleView=compatibleWorkspaceView(data?.me,view);
 useEffect(()=>{if(data&&compatibleView!==view){setView(compatibleView);const url=new URL(window.location.href);url.searchParams.set('view',compatibleView);window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);}},[data?.me.id,data?.me.permissions.join(','),compatibleView,view]);
 async function print(ids:string[]){const ticket=responses.current.begin();const r=await act('print',{ids});if(!r)return;const output=await kegLabels(ids);if(!responses.current.current(ticket))return;setLabels(output);setModal({type:'labels',ids});}
 useEffect(()=>{if(s&&!modal){const id=new URLSearchParams(location.search).get('keg');if(id&&s.kegs.some(k=>k.id===id)){setModal({type:'detail',id});history.replaceState(null,'',location.pathname);}}},[s]);
 const navigate=(v:View)=>{if(v===view)return;if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;if(v==='feedback')setFeedbackPage(view);setView(v);setQuery('');setBoardSlot('');const url=new URL(location.href);if(v==='orders'||v==='order-calendar'){url.pathname='/'+v;url.search='';}else if(v==='boards'){url.pathname='/';url.search='?view=boards';}else{url.searchParams.delete('slotId');url.searchParams.set('view',v);}history.replaceState({...history.state,taproomSalesSlot:false},'',url.pathname+url.search);};
 useEffect(()=>{
  if(!data||view!=='taps'||openedKegLink.current||!can(data.me,'inventory.view'))return;
  const query=new URLSearchParams(location.search),action=query.get('boardAction');
  if(!action)return;
  openedKegLink.current=true;setBoardOrigin(true);
  const slot=query.get('boardSlot'),id=query.get('boardKeg')||'',sessionId=query.get('boardSession');
  if(!slots.some(row=>row.id===slot)){setError('销售位不存在，请返回酒板重新选择');return;}
  const binding=data.state.sessions.find(row=>row.slot===slot&&!row.end);
  if(action==='manage'&&sessionId&&binding?.id===sessionId&&binding.kegId===id){
   show('detail',{id,boardSlot:slot,boardSession:sessionId});return;
  }
  if(action==='mount'&&!binding){
   if(!can(data.me,'tap.mount')){setError('当前账号没有上枪权限');return;}
   show('mount',{id,boardSlot:slot});return;
  }
  setError('销售位状态已变化，请返回酒板重新核对');
 },[data?.revision,data?.me.id,view]);
 useEffect(()=>{if(openedKegLink.current||!data||!['stock','taps'].includes(view)||!can(data.me,'inventory.view'))return;const id=new URLSearchParams(location.search).get('kegId');if(!id)return;const keg=data.state.kegs.find(item=>item.id===id);if(!keg)return;openedKegLink.current=true;setQuery(id);show('detail',{id});},[data?.revision,data?.me.id,view]);
 const openAssistant=()=>{if(view!=='tap-control'&&!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;setAssistantActivation(before=>({id:(before?.id??0)+1,mode:'audio',...((view==='pricing'||view==='posters')&&lifecycleContext?.purchaseId?{purchaseId:lifecycleContext.purchaseId}:{})}));setView('tap-control');setQuery('');const url=new URL(location.href);url.searchParams.set('view','tap-control');history.replaceState(history.state,'',url.pathname+url.search);};
 const openOrderAssistant=(orderId:string)=>{if(view!=='tap-control'&&!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;setAssistantActivation(before=>({id:(before?.id??0)+1,mode:'audio'}));setView('tap-control');window.dispatchEvent(new CustomEvent('taproom:assistant-order',{detail:{orderId}}));const url=new URL(location.href);url.searchParams.set('view','tap-control');history.replaceState(history.state,'',url.pathname+url.search);};
 useEffect(()=>{if(view!=='pricing'||!lifecycleContext||!data||!canNavigateTo(data.me,'preparation'))return;const item=data.state.purchases.find(purchase=>purchase.id===lifecycleContext.purchaseId&&purchase.beerId===lifecycleContext.beerId);if(item)window.location.replace(preparationHref(item.id,item.beerId,lifecycleContext.planId));},[view,lifecycleContext,data?.me.id,data?.revision]);
 useEffect(()=>{if(data)window.dispatchEvent(new CustomEvent('taproom:feedback-context',{detail:{userId:data.me.mustChangePassword?null:data.me.id,page:view}}));},[data?.me.id,data?.me.mustChangePassword,view]);
 const show=(type:string,extra:any={})=>{if(type==='demo'&&!demoInventoryAllowed)return;errorSource.current=null;setError('');setModalDirty(false);setModal({type,...(modal?.type==='detail'&&modal.id===extra.id?{parentDetail:modal}:{}),...(modal?.boardSession&&['finish','temporary','abnormal','pause','resume'].includes(type)?{boardSlot:modal.boardSlot,boardSession:modal.boardSession}:{}),...extra});};
 const receivePurchase=(id:string)=>{if(busyRef.current||!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;setModalDirty(false);setModal(null);setView('orders');const url=new URL(location.href);url.pathname='/orders';url.search='';url.searchParams.set('receivePurchaseId',id);history.replaceState(history.state,'',url.pathname+url.search);};
 if(!data)return <SessionGate state={sessionGate} error={error} onRetry={sessionGate==='logout-error'?logout:load} onLogin={loggedIn}/>;
 const state=s!,today=dayOf(new Date().toISOString()),live=state.sessions.filter(x=>!x.end),gaps=shortage(state,today),isClosed=state.closedDays.includes(state.businessDay);
 const currentReportDay=defaultReportDay();
 const stockSummary=view==='stock'&&allowed('inventory.view')?stockOverview(state.kegs,today,stockBeerId):null;
 const stockBeer=view==='stock'&&stockBeerId?state.beers.find(b=>b.id===stockBeerId):undefined;
 const reportQuery=new URLSearchParams(window.location.search);
 const linkedDay=reportQuery.get('view')==='reports'&&reportQuery.getAll('day').length===1?reportQuery.get('day')??'':'';
 const validDay=(value:string)=>/^20\d\d-\d\d-\d\d$/.test(value)&&value<=today&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
 const reportDay=selectedReport?.userId===data.me.id?selectedReport.day:validDay(linkedDay)?linkedDay:currentReportDay;
 function selectReport(day:string) {
  if(!validDay(day)||!data)return;
  setSelectedReport({userId:data.me.id,day});
  const url=new URL(location.href);
  url.searchParams.set('view','reports');
  url.searchParams.set('day',day);
  history.replaceState(history.state,'',url.pathname+url.search);
 }
 const reportVersions=state.reports.filter(report=>report.day===reportDay).sort((a,b)=>b.version-a.version);
 const findBeer=(k:Keg)=>state.beers.find(b=>b.id===k.beerId)!;
 const openPricing=(beerId?:string)=>{if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;setLifecycleContext(null);setPricingBeerId(beerId);setView('pricing');const url=new URL(location.href);for(const key of ['purchaseId','beerId','planId'])url.searchParams.delete(key);url.searchParams.set('view','pricing');history.replaceState(history.state,'',url.pathname+url.search);};
 const openPurchasePricing=(purchaseId:string,beerId:string)=>{if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;window.location.assign(preparationHref(purchaseId,beerId));};
 const assistantShortcuts=<nav className="voice-shortcuts" aria-label="门店待办快捷入口">
   <h2>常用办理</h2>
   <div>
     {canView('orders')&&<a href="/orders?tab=receiving">到货验收</a>}
     {canView('preparation')&&<a href="/preparation">继续酒款准备</a>}
     {canView('reports')&&<a href="/?view=reports">营业日报</a>}
     {canView('count')&&<a href="/?view=count">周盘点</a>}
   </div>
 </nav>;
 const heading={
   'order-calendar':'订购日历', orders:'订购单', procurement:'订购单 · 准备与到货总览',
   pricing:'临时算价', 'tap-control':'语音工作台', feedback:'问题反馈', posters:'每日上新海报',
   taps:'酒头与在售', boards:'酒头与在售', stock:'实物库存', count:'每周盘点',
   reports:'营业日报', suppliers:'供应商管理', catalog:'酒款数据库 · 批量资料维护', beers:'酒款数据库'
 }[view];
 return <div className="shell"><OperationsObservationProvider identity={importIdentity(data.me)} page={view}/><SystemSidebar user={data.me} current={view} onNavigate={navigate} stockCount={allowed('inventory.view')?(stockReadFailed?null:physicalStockCount(state.kegs)):undefined} onLogout={logout}/><div className="workspace" data-workspace-page={view}><header className="topbar workspace-toolbar"><WorkspaceHeading title={heading}/><div className="workspace-day"><span className="muted">当前营业日</span><strong>{state.businessDay}</strong><span className={'pill '+(isClosed?'neutral':'green')}>{isClosed?'已结束':'营业中'}</span></div><WorkspaceTopActions user={data.me} onLogout={logout} page={view} busy={busy} assistantPending={assistantPending} onVoice={allowed('model.call')?openAssistant:()=>navigate('tap-control')} onRefresh={load}/></header><main className="main"><SuccessionReturnLink/>{['taps','boards','stock','count','reports'].includes(view)&&(allowed('inventory.view')||allowed('inventory.receive'))&&
   <div className="head-actions workspace-inventory-actions">
     {allowed('inventory.view')&&<Button variant="outline" onClick={()=>show('scan')}><ScanLine/>扫码查询</Button>}
     {allowed('inventory.receive')&&<Button variant={view==='reports'||view==='count'?'outline':'default'} disabled={view==='stock'&&!!stockBeerId&&!stockBeer} onClick={()=>show('receive',stockBeer?{beerId:stockBeer.id}:{})}><Plus/>酒桶入库</Button>}
   </div>}
 {canView(view)&&<LifecycleNavigation page={view} user={data.me} onNavigate={navigate}/>}
 {canView(view)&&view==='pricing'&&!lifecycleContext&&<section className="workspace-tool-notice" aria-label="临时试算说明"><p>试算不会更改在售价格，也不会保存到订购单。</p>{canView('preparation')&&<a href="/preparation">前往酒款准备保存方案 →</a>}</section>}
 {boardOrigin&&!modal&&<a href="/boards">返回酒板</a>}
 {notice&&<div role="status" className="notice"><Check size={17}/>{notice}<button aria-label="关闭提示" onClick={()=>setNotice('')}>×</button></div>}{error&&!modal&&<div role="alert" className="error-box">{error}</div>}
 {canView(view)&&(view==='taps'||view==='boards')&&<div className="stats"><div><span>在售酒头</span><strong>{live.filter(x=>!x.paused).length}<small> / 20</small></strong></div><div><span>暂停供应</span><strong>{live.filter(x=>x.paused).length}</strong></div><div><span>满3天需关注</span><strong>{state.kegs.filter(k=>k.status==='active'&&alertLevel(k)).length}</strong></div>{view==='taps'&&canView('boards')?<button onClick={()=>navigate('boards')}><span>缺备用的销售位</span><strong>{gaps.filter(x=>x.missing).length}<ChevronRight size={18}/></strong></button>:<div><span>缺备用的销售位</span><strong>{gaps.filter(x=>x.missing).length}</strong></div>}</div>}
 {canView(view)&&view==='taps'&&canView('succession')&&<section className="workspace-shortcuts" aria-label="下一款接续摘要"><a href={salesBoardHref()}>查看酒板与备款 →</a>{succession.rows.filter(row=>row.current).map(row=><a key={row.slot.id} href={salesBoardHref(row.slot.id)}>{row.slot.id} · 下一款：{row.nextBeer?.name||'待安排'} · {row.status}</a>)}{succession.error&&<p role="status">接续摘要待重读</p>}</section>}
 {canView(view)&&view==='taps'&&<div className="tap-grid">{Array.from({length:20},(_,i)=>{const x=live.find(x=>x.tap===i+1),k=x&&state.kegs.find(k=>k.id===x.kegId),b=k&&findBeer(k),level=k&&alertLevel(k);return <button className={'tap-card '+(!k?'empty':'')+(x?.paused?' paused':'')} key={i} disabled={!k&&!allowed('tap.mount')} onClick={()=>k?show('detail',{id:k.id}):allowed('tap.mount')&&show('mount',{tap:i+1})}><div className="card-top"><span className="tap-no">{x&&x.tapSource!=='specified'?<>{x.slot||'待安排'}<small>酒头待核对</small></>:<>{String(i+1).padStart(2,'0')}<small>酒头</small></>}</span><span className={'pill '+(x?.paused?'neutral':level==='late'?'red':level?'amber':k?'green':'neutral')}>{x?.paused?'暂停供应':level==='late'?'已超4天':level?'满3天关注':k?'在售':'空闲'}</span></div>{k&&b?<><div className="tap-beer"><BeerArtwork beer={b} fallback/><div><p className="tap-title">{b.name}</p><p className="muted">{b.brewery} · {b.style}</p></div></div><div className="card-tags"><span>{k.slot?`${k.slot} · ${boardNames[slots.find(p=>p.id===k.slot)!.board]}`:'待安排销售位'}</span><span>{k.liters} L</span></div><div className="card-bottom"><div><Clock size={14}/>距首次上枪 {age(k.firstAt)||'—'}</div><small>{k.firstAt?'首次 '+fmt(k.firstAt):'首次上枪时间未记录'}</small></div></>:<div className="empty-tap">{allowed('tap.mount')?<><Plus size={25}/><b>选择酒桶上枪</b></>:<span>暂无在售酒款</span>}</div>}</button>;})}</div>}
 {canView(view)&&view==='boards'&&live.some(row=>!row.slot)&&<section className="info-box" aria-label="在枪待安排销售位"><h2>在枪待安排销售位</h2>{live.filter(row=>!row.slot).map(row=><button key={row.id} type="button" onClick={()=>show('detail',{id:row.kegId})}>{state.beers.find(beer=>beer.id===state.kegs.find(keg=>keg.id===row.kegId)?.beerId)?.name} · {row.kegId} · 待安排</button>)}</section>}
 {canView(view)&&view==='boards'&&<div className="boards-grid">{boardNames.map((name,i)=><section className="board-panel" key={name}><header><span className="board-index">0{i+1}</span><div><h2>{name}</h2><small>5个销售位 · 每位1在售＋1备用</small></div></header>{gaps.filter(g=>g.slot.board===i).map(g=>{const k=g.live&&state.kegs.find(k=>k.id===g.live!.kegId);return <div className="board-row" key={g.slot.id}><div className="board-leading"><div className="slot-code">{g.slot.id}</div><BeerArtwork beer={k?findBeer(k):undefined}/></div><div className="board-info"><p>{k?<button onClick={()=>show('detail',{id:k.id})}>{findBeer(k).name}{xPause(g.live)}</button>:<span className="muted">尚未上枪</span>}</p><small>{g.reserve.length?`备用：${g.reserve.map(k=>k.id).join('、')}`:'暂无对应备用桶'}</small>{canView('succession')&&<p><a id={'sales-board-slot-'+g.slot.id} href={salesBoardHref(g.slot.id)} aria-haspopup="dialog" onClick={event=>{if(event.button===0&&!event.metaKey&&!event.altKey&&!event.ctrlKey&&!event.shiftKey){event.preventDefault();selectBoardSlot(g.slot.id);}}}>下一款：{succession.rows.find(row=>row.slot.id===g.slot.id)?.nextBeer?.name||'待安排'} · {succession.rows.find(row=>row.slot.id===g.slot.id)?.status||'待读取'} →</a></p>}</div><button className={'pill '+(g.missing?'amber':'green')} onClick={()=>{setView('stock');setQuery(g.slot.id);setFilter('available');}}>{g.missing?'缺备用1桶':'备'+g.reserve.length+'桶'}</button></div>;})}</section>)}</div>}
 {view==='boards'&&canView('succession')&&boardSlot&&<BoardWorkspace key={data.me.id} embedded={{slotId:boardSlot,userId:data.me.id,canManageFull:allowed('inventory.assign'),onSelect:selectBoardSlot,onClose:closeBoardSlot,restoreFocus:restoreBoardSlotFocus}}/>}
 {canView(view)&&view==='procurement'&&['purchase.view','beer.view','catalog.view','supplier.view'].every(p=>allowed(p as Permission))&&<LifecycleWorkspace key={data.me.id+':'+data.me.permissions.join(',')} state={state} revision={data.revision} userId={data.me.id} permissions={data.me.permissions} onPrepare={openPurchasePricing} onVoiceOrder={openOrderAssistant}/>}
 {canView(view)&&view==='order-calendar'&&<PreorderWorkspace key={importIdentity(data.me)} state={state} me={data.me} revision={data.revision} mode="calendar" disabled={busy}/>}
 {view==='orders'&&(!allowed('purchase.view')||!allowed('supplier.view')||!allowed('purchase.pay'))&&<BookingDefinitionAccessNotice missing={(['purchase.view','supplier.view','purchase.pay'] as const).filter(key=>!allowed(key))}/>}
 {canView(view)&&view==='orders'&&<ProcurementPanel state={state} revision={data.revision} me={data.me} busy={busy} act={act} getActionFailure={()=>actionFailure.current} onPrintReceived={print} onOpenReceived={id=>show('detail',{id})} onImportCommitted={onImportCommitted} onImportBusy={onImportBusy}/>}
 {canView(view)&&view==='orders'&&['supplier.view','supplier.contacts','beer.view','beer.edit','purchase.view','purchase.edit'].every(p=>canPrepareOrder(data.me,p as Permission))&&<SupplierOrderTasks state={data.state}/>}
 {canView(view)&&view==='procurement'&&<PurchaseOverview state={state}/>}
 {canView(view)&&view==='stock'&&allowed('inventory.view')&&<>
   <div className="stock-section-heading" id="stock-search">
     <h2>库存概况</h2>
     <Button variant="outline" onClick={()=>navigate('count')}>周盘点与差异记录</Button>
   </div>
   {state.businessDay<currentReportDay&&<p className="info-box" role="status">当前营业日仍为 {state.businessDay}，已早于最近的营业时段。请核对营业日报和开闭店记录。</p>}
   {allowed('purchase.view')&&<div className="workspace-shortcuts">
     <a href="/orders?tab=receiving">查看待收货订购单 →</a><p>确认收货后才计入库存。</p>
   </div>}
   {stockSummary&&<div className="stock-summary-counts">
     <span>{stockBeerId?'本款实物':'店内实物'} <b>{stockSummary.physical}桶</b></span>
     <span>可用备用 <b>{stockSummary.available}桶</b></span>
     <span>其中效期内 <b>{stockSummary.dated}桶</b></span>
     <span>未填效期 <b>{stockSummary.undated}桶</b></span>
     <span className="muted">未填效期的备用桶使用前需核查。已过期、日期无效或异常保留的酒桶仅计入实物。</span>
   </div>}
   <div className="toolbar">
     <Input aria-label="搜索库存" placeholder="搜索酒名、桶号或销售位" value={query} onChange={e=>setQuery(e.target.value)}/>
     <div className="filterbar">
       {[['physical','店内实物'],['available','可用备用'],['undated','备用缺效期'],['ready','未开桶'],['active','上枪中'],['partial','余酒'],['hold','异常'],['all','全部含历史']].map(([v,n])=>
         <button type="button" className={filter===v?'active':''} aria-pressed={filter===v} key={v} onClick={()=>setFilter(v)}>{n}</button>)}
     </div>
   </div>
   {stockBeerId&&<p>{stockBeer?'当前酒款 · '+stockBeer.name:'未找到指定酒款，请返回全部酒款后再入库。'} <Button type="button" variant="outline" onClick={()=>{
     setStockBeerId(null);const url=new URL(location.href);url.searchParams.delete('beerId');history.replaceState(history.state,'',url.pathname+url.search);
   }}>查看全部酒款</Button></p>}
   <StockGroups me={data.me} state={state} beerId={stockBeerId||undefined} filter={filter} query={query} today={today}
     revision={stockReadFailed?undefined:data.revision} refresh={lastReadAt} goCount={()=>navigate('count')} onOpen={id=>show('detail',{id})}/>
 </>}
 {!canView(view)&&<section className="empty-state" role="status"><h2>当前账号没有此模块的查看权限</h2><p>请选择系统导航中已授权的模块，或联系管理员。</p></section>}
 {canView('tap-control')&&<div hidden={view!=='tap-control'}><TapControlPanel embedded shortcuts={assistantShortcuts} active={view==='tap-control'} activation={assistantActivation} onPendingCountChange={setAssistantPending} key={data.me.id}/></div>}
 {view==='feedback'&&<FeedbackPanel key={data.me.id+':'+data.me.permissions.join(',')} userId={data.me.id} initialPage={feedbackPage}/>}
 {canView(view)&&view==='suppliers'&&<SuppliersPanel user={data.me} key={data.me.id+':'+data.me.permissions.join(',')} beers={state.beers}/>}
 {canView(view)&&view==='posters'&&<PosterPanel orderArchiveAllowed={canPrepareOrder(data.me,'catalog.edit')} purchaseId={lifecycleContext?.purchaseId} beerId={lifecycleContext?.beerId} planId={lifecycleContext?.planId} onLifecycleSaved={()=>{void load();}} permissions={data.me.permissions} key={data.me.id+':'+data.me.permissions.join(',')+':'+JSON.stringify(lifecycleContext)} beers={state.beers} userId={data.me.id} admin={allowed('beer.label')} onSaveLabel={(beerId,imageUrl)=>act('beerLabel',{beerId,imageUrl})}/>}
 {canView(view)&&view==='catalog'&&<CatalogPanel permissions={data.me.permissions} key={data.me.id+':'+data.me.permissions.join(',')} userId={data.me.id} s={state} focusedBeerId={selectedBeerContext} admin={allowed('catalog.edit')} onReload={load} onBusiness={show}/>}
 {canView(view)&&view==='pricing'&&lifecycleContext&&<LifecyclePricingPanel orderConfirmAllowed={canPrepareOrder(data.me,'beer.edit')} key={data.me.id+':'+data.me.permissions.join(',')+':'+lifecycleContext.purchaseId+':'+lifecycleContext.beerId} state={state} revision={data.revision} userId={data.me.id} permissions={data.me.permissions} purchaseId={lifecycleContext.purchaseId} beerId={lifecycleContext.beerId} onReload={load} onOpenBeer={()=>navigate('beers')}/>}
 {canView(view)&&view==='pricing'&&!lifecycleContext&&<PricingPanel key={data.me.id+':'+data.me.permissions.join(',')+':'+(pricingBeerId||'')} s={state} userId={data.me.id} busy={busy} canEdit={allowed('beer.edit')} act={act} initialBeerId={pricingBeerId} onOpenLibrary={()=>navigate('beers')}/>}
 {canView(view)&&view==='beers'&&lifecycleContext&&<div className="info-box lifecycle-actions"><p>正在准备 · {state.beers.find(beer=>beer.id===lifecycleContext.beerId)?.name||'本单酒款'}</p><Button variant="outline" onClick={()=>navigate('pricing')}>返回本单定价与资料确认</Button></div>}
 {canView(view)&&view==='beers'&&<BeersPanel me={data.me} supplierCatalogAllowed={allowed('supplier.view')&&allowed('purchase.view')} userId={data.me.id} initialBeerId={lifecycleContext?.beerId||selectedBeerContext} stockAllowed={allowed('inventory.view')} purchaseAllowed={allowed('purchase.view')} onPrice={openPricing} imageAllowed={allowed('beer.image')} key={data.me.id+':'+data.me.permissions.join(',')+':'+(lifecycleContext?.beerId||'all')} s={state} admin={allowed('beer.edit')} busy={busy} act={act}/>}
 {canView(view)&&view==='count'&&<InventoryCountPanel allowed={allowed} s={state} busy={busy} act={act} onOpenKeg={id=>show('detail',{id})}/>}
 {canView(view)&&view==='reports'&&<section className="reports">
  <div className="report-actions">
   <label>营业日<Input type="date" required max={today} value={reportDay} onChange={event=>selectReport(event.target.value||currentReportDay)}/></label>
   {reportDay!==currentReportDay&&<Button variant="outline" onClick={()=>selectReport(currentReportDay)}>当前营业日</Button>}
   {reportDay!==state.businessDay&&state.businessDay!==currentReportDay&&validDay(state.businessDay)&&<Button variant="outline" onClick={()=>selectReport(state.businessDay)}>门店交班日 {state.businessDay}</Button>}
   {allowed('report.update')&&reportVersions.length>0&&<Button disabled={busy} variant="outline" onClick={()=>show('close',{day:reportDay,regenerate:true})}>更新已有日报</Button>}
   {reportDay===state.businessDay&&<>
    {isClosed&&allowed('day.open')&&<Button variant="outline" disabled={busy} onClick={()=>show('reopen',{day:reportDay})}>恢复日营业</Button>}
    {(isClosed?allowed('day.open'):allowed('day.close'))&&<Button disabled={busy} onClick={()=>show(isClosed?'open':'close',{day:reportDay})}>{isClosed?'开始新营业日':'结束营业'}</Button>}
   </>}
  </div>
  {allowed('report.view')&&<YouzanDailyOrders key={data.me.id+':'+data.me.permissions.join(',')+':'+reportDay}
    day={reportDay} canSync={allowed('report.update')} canMap={allowed('report.update')&&allowed('beer.view')} canViewInventory={allowed('inventory.view')}
    supplyGaps={reportDay===state.businessDay?state.reportSupplyGaps:reportVersions[0]?.boardSnapshot?.gaps}/>}
  {reportVersions.length>0&&<h3>历史版本</h3>}
  {reportVersions.map((r,index)=><article className="report-item" key={r.id}>
   <div className="row">
    <h4>{r.day} · 第{r.version}版</h4>
    <span className="pill neutral">{index===0?'最新版':'旧版本'}</span>
    <Button variant="outline" onClick={async()=>{
     try{await navigator.clipboard.writeText(r.text);setNotice('日报已复制');}
     catch{setNotice('无法自动复制，请选中下方文字手动复制');}
    }}>复制文字</Button>
   </div>
   <details><summary>查看交班快照与日报正文</summary>
    {r.salesSnapshot?<ArchivedSales snapshot={r.salesSnapshot}/>:<p className="muted">该版本未保存收款与销量快照。</p>}
    {r.boardSnapshot?.schema===1&&<DailyBoardReport snapshot={r.boardSnapshot}/>}
    <pre>{r.text}</pre>
   </details>
  </article>)}
  {!reportVersions.length&&<div className="empty-state"><FileText size={30}/><h3>{reportDay===state.businessDay&&!isClosed?'结束营业后生成当日日报':'所选营业日尚未生成日报'}</h3></div>}
  <DailyReportNotifications key={data.me.id+':'+data.me.permissions.join(',')} userId={data.me.id} revision={data.revision}/>
 </section>}
 {demoInventoryAllowed&&['stock','taps','boards'].includes(view)&&!stockReadFailed&&!state.kegs.length&&allowed('demo.load')&&
   <details className="inventory-test-tools">
     <summary>测试工具 · 演示库存</summary>
     <p>仅供空库存试用，载入后会新增 35 桶演示酒。</p>
     <Button variant="outline" disabled={busy} onClick={()=>show('demo')}>载入演示库存</Button>
   </details>}
 <footer className="main-foot"><span role="status" title={'数据版本 '+data.revision}>{stockReadFailed?'数据读取失败，显示上次结果':reading?'正在更新数据…':lastReadAt?'数据更新于 '+fmt(lastReadAt):'尚未读取数据'}</span></footer>
 </main></div>
 <Dialog open={!!modal} onOpenChange={open=>{if(!open&&!busy){if(modalDirty&&!confirmDiscardChanges('当前操作表单'))return;setModalDirty(false);setModal(null);setError('');}}}><DialogContent className="app-dialog" showCloseButton={!busy} aria-describedby={modal?.type==='receive'?'taproom-receive-description':undefined} onChangeCapture={()=>{if(modal&&!['detail','scan','labels','demo'].includes(modal.type))setModalDirty(true);}} onOpenAutoFocus={rememberModalOpener} onCloseAutoFocus={restoreModalOpener} onInteractOutside={e=>{if(busy||modalDirty)e.preventDefault();}}><DialogTitle>{modal?({detail:'酒桶详情',receive:'酒桶入库',mount:'核对酒板并上枪',labels:'单桶标签',scan:'扫码查询',demo:'载入测试库存',close:modal.regenerate?'更新日报':'结束营业',open:'开始新营业日',reopen:'恢复日营业',kegEdit:'更正酒桶批次资料',inventoryHold:'标记库存异常待处理',assign:current(state,modal.id)?.slot===''?'补充销售位安排':'分配备用销售位',pause:'暂停酒枪',resume:'恢复供应',finish:'确认售罄下枪',temporary:'临时下枪',abnormal:'异常下枪',dispose:'异常酒桶处置'} as any)[modal.type]||'操作':''}</DialogTitle>{modal?.type==='receive'&&<DialogDescription id="taproom-receive-description">同款、同规格、同日期填一次。每桶生成独立编号。</DialogDescription>}
 {modal?.parentDetail&&<Button className="source-back" type="button" disabled={busy} variant="outline" onClick={()=>{if(modalDirty&&!confirmDiscardChanges('当前操作表单'))return;setModalDirty(false);setError('');setModal(modal.parentDetail);}}>返回酒桶详情</Button>}
 {modal?.type==='detail'&&state.kegs.filter(k=>k.id===modal.id).map(k=><SourceDataButton key={k.id} me={data.me} beerId={k.beerId} kegId={k.id} purchaseId={k.purchaseId} slotId={k.slot} onEditKeg={()=>show('kegEdit',{id:k.id})} disabled={busy}/>)}
 {notice&&modal?.type==='detail'&&<p className="muted" role="status">{notice}</p>}
 {error&&<div className="error-box" role="alert">{error}</div>}
 {boardOrigin&&modal&&<a href="/boards" onClick={event=>{if(busy||modalDirty&&!confirmDiscardChanges('当前操作表单'))event.preventDefault();}}>返回酒板</a>}
 {modal&&<ModalBody key={modal.type+String(modal.id||'')} modal={modal} s={state} allowed={allowed} admin={allowed('history.write')} busy={busy} act={act} show={show} print={print} labels={labels} onReceivePurchase={receivePurchase} onDirty={()=>setModalDirty(true)}/>}
 </DialogContent></Dialog>
 <KegPrintSheets state={state} labels={labels}/>
 </div>;
}
function xPause(x:any){return x?.paused?' · 暂停':'';}
type ModalProps={allowed:(p:Permission)=>boolean;modal:any;s:Store;admin:boolean;busy:boolean;act:(type:string,p?:any)=>Promise<any>;show:(type:string,p?:any)=>void;print:(ids:string[])=>Promise<void>;labels:{id:string;url:string}[];onReceivePurchase?:(id:string)=>void;onDirty?:()=>void};
function ModalBody(props:ModalProps){const {modal:m,s,admin,allowed,busy,act,show}=props;const [p,P]=useState<any>({day:m.type==='open'?nextBusinessDayDefault(s.businessDay,dayOf(new Date().toISOString())):m.day??s.businessDay,slot:'',destination:'discarded'});const put=(key:string,value:any)=>P((x:any)=>({...x,[key]:value}));const k=s.kegs.find(k=>k.id===m.id),b=k&&s.beers.find(b=>b.id===k.beerId),session=k&&current(s,k.id);
 if(m.boardSession&&(!session||session.id!==m.boardSession||session.slot!==m.boardSlot))return <p role="alert">原酒桶绑定已变化，请返回酒板重新核对。</p>;
 if(m.type==='receive')return <Receive {...props}/>;
 if(isKegOperation(m.type))return <KegOperationBody {...props}/>;
 if(m.type==='scan')return <><ScanInput label="扫描标签或输入桶号" onValue={(id:string)=>put('id',id)}/><Button disabled={!s.kegs.some(k=>k.id===p.id)} onClick={()=>show('detail',{id:p.id})}>查看酒桶</Button></>;
 if(m.type==='demo')return demoInventoryAllowed?<><p>将生成20个销售位的测试酒款和35桶演示酒，包含暂停、超时和缺备用的情况。仅在空库存时可使用。</p><p className="muted">请先用演示数据测试；此站点的库存不是门店的真实库存。</p><Button disabled={busy} onClick={()=>act('demo')}>确认载入演示数据</Button></>:null;
 if(m.type==='assign'&&k&&b)return <form onSubmit={async e=>{e.preventDefault();await act('assign',{...p,kegId:k.id});}} className="form-stack"><p>{b.name} · {k.id}</p><SlotSelect value={p.slot} onChange={(v:string)=>put('slot',v)} s={s}/><Correction s={s} admin={admin} p={p} put={put}/><Button disabled={busy||!p.slot}>保存销售位</Button></form>;
 if(m.type==='reopen'){
  const available=m.day===s.businessDay&&s.closedDays.includes(m.day)&&allowed('day.open');
  return <form className="form-stack" onSubmit={e=>{e.preventDefault();if(available&&!busy)void act('reopen',{day:m.day,confirmed:true});}}>
   <p>恢复 <strong>{m.day}</strong> 的营业，可继续办理当日业务。再次结束营业时会保存新版日报，已有版本保留。</p>
   {!available&&<p role="alert" className="error-box">营业日状态或操作权限已变化，请返回日报重新核对。</p>}
   <Button disabled={busy||!available}>{busy?'正在恢复…':'确认恢复日营业'}</Button>
  </form>;
 }
 if(m.type==='open'){const today=dayOf(new Date().toISOString()),valid=!!p.day&&p.day>s.businessDay&&p.day<=today;return <form className="form-stack" onSubmit={e=>{e.preventDefault();if(valid)void act('open',p);}}><label>新营业日<Input type="date" required min={dayAfter(s.businessDay)} max={today} value={p.day||''} onChange={e=>put('day',e.target.value)}/></label><p className="muted">上一营业日：{s.businessDay}。新营业日须晚于上一日，且不能晚于今天。</p>{today<=s.businessDay&&<p role="status" className="info-box">今天的营业日已结束。如需继续营业，请返回日报选择“恢复日营业”。新营业日可在下一个自然日开启。</p>}<Button disabled={busy||!valid}>确认开始新营业日</Button></form>;}
 if(m.type==='close')return <form className="form-stack" onSubmit={e=>{e.preventDefault();act(m.type,{...p,regenerate:m.regenerate,confirmed:true});}}>{m.regenerate?<p>将按当前数据保存新版日报，原版本保留。</p>:<p>核对当日下枪与入库记录后结束营业。已有日报将保留，本次生成新版本。</p>}<p>营业日 {p.day}</p>{m.regenerate&&<label>更新原因<Input required value={p.reason||''} onChange={e=>put('reason',e.target.value)}/></label>}<Button disabled={busy}>{m.type==='open'?'确认开始新营业日':m.regenerate?'保存新版日报':'确认结束营业并生成日报'}</Button></form>;
 return null;
}
function SlotSelect({value,onChange,s}:any){return <label>备用销售位<select value={value} onChange={e=>onChange(e.target.value)}><option value="">暂不分配</option>{slots.map(sl=><option key={sl.id} value={sl.id}>{sl.id} · 当前备用{reserves(s,sl.id,dayOf(new Date().toISOString())).length}桶</option>)}</select></label>;}
function Receive({s,admin,allowed,busy,act,print,modal,onReceivePurchase,onDirty}:ModalProps){const [p,P]=useState<any>({beerId:modal.beerId||s.beers[0]?.id||'',style:'待分类',origin:'未知',tags:[],arrived:dayOf(new Date().toISOString()),liters:'20',count:'1',slot:''});const [review,R]=useState(false),[imageBusy,IB]=useState(false),[independent,confirmIndependent]=useState(false),[sourceIssue,setSourceIssue]=useState('');const put=(k:string,v:any)=>{onDirty?.();P((x:any)=>({...x,[k]:v,...(k==='beerId'?{imageUrl:undefined}:{})}));if(k==='beerId'){confirmIndependent(false);setSourceIssue('');}R(false);};const beer=s.beers.find(b=>b.id===p.beerId)||({...p,id:'new'} as Beer);
 const pendingOrders=allowed('purchase.view')?(s.purchases||[]).filter(item=>item.beerId===p.beerId&&purchaseReceiptProgress(item).remaining>0):[],needsSource=pendingOrders.length>0;
 return <form className="form-stack" onSubmit={async e=>{e.preventDefault();if(needsSource&&!independent){setSourceIssue('请选择已有订单办理收货，或明确确认本次独立入库。');return;}if(!review){R(true);return;}const r=await act('receive',p);if(r?.ids&&allowed('inventory.print'))await print(r.ids);}}><div className="intake-beer-preview"><BeerArtwork beer={{...beer,imageUrl:p.imageUrl||beer.imageUrl}}/></div><div className="steps"><span className={!review?'on':''}>1 填写入库信息</span><ChevronRight size={15}/><span className={review?'on':''}>2 核对并生成桶码</span></div>{sourceIssue&&<p role="alert" className="error-box">{sourceIssue}</p>}{needsSource&&!review&&<section className="intake-order-choice" aria-label="入库来源核对"><strong>这款酒有 {pendingOrders.length} 笔尚未收齐的订购记录</strong><p>请先核对来源。按订单收货会同步已收进度；独立入库不会抵扣这些订单。</p>{pendingOrders.map(order=><div className="row" key={order.id}><span>{order.orderRef?.number||order.id} · {order.supplierName||'供应商待核对'} · {order.liters} L · 待收 {purchaseReceiptProgress(order).remaining} 桶</span>{onReceivePurchase&&allowed('purchase.receive')&&<Button type="button" variant="outline" disabled={busy||imageBusy} onClick={()=>onReceivePurchase(order.id)}>按此订单收货</Button>}</div>)}<label className="checkline"><input type="checkbox" checked={independent} onChange={event=>{confirmIndependent(event.target.checked);setSourceIssue('');}}/>本次独立入库，不抵扣已有订单（已核对来源）</label></section>}{review?<div className="review"><h2>{beer.name}</h2><p>{beer.brewery} · {beer.style} · {beer.origin}</p><strong>{p.count}桶 × {p.liters} L</strong><p>每桶实付价 {p.purchasePrice?'¥'+p.purchasePrice:'未填写'}<br/>生产：{p.produced||'未填写'}<br/>到期：{p.expires||'未填写'}<br/>到货：{p.arrived||'未填写'}</p><p>销售位：{p.slot||'待管理员分配'}</p><p className="muted">每桶独立编号，提交后可直接打印标签。</p><Button type="button" variant="outline" onClick={()=>R(false)}>返回修改</Button></div>:<><SearchableMasterSelect label="选择已有酒款" value={p.beerId} placeholder={p.beerId?'请选择酒款':'正在新建酒款档案'} options={s.beers.map(b=>({id:b.id,label:`${b.brewery} · ${b.name} · ${b.style}`}))} disabled={busy||imageBusy} canCreate={allowed('beer.edit')||allowed('beer.receive-create')} createLabel="新建酒款档案" onSelect={id=>put('beerId',id)} onCreate={()=>put('beerId','')}/>{!p.beerId&&<><div className="form-grid"><label>酒名<Input required value={p.name||''} onChange={e=>put('name',e.target.value)}/></label><label>酒厂 / 品牌<Input required value={p.brewery||''} onChange={e=>put('brewery',e.target.value)}/></label><CatalogClassificationFields value={p} disabled={busy} onChange={patch=>{onDirty?.();P((old:any)=>({...old,...patch}));R(false);}}/><label>酒精度 %（选填）<Input type="number" min="0" max="100" step="0.1" value={p.abv||''} onChange={e=>put('abv',e.target.value)}/></label></div><div><span>尖货口味标签（独立于酒型）</span><div className="tag-checks">{['果泥','酸','偏酸','偏甜'].map(t=><label className="checkline" key={t}><input type="checkbox" checked={p.tags.includes(t)} onChange={e=>put('tags',e.target.checked?[...p.tags,t]:p.tags.filter((x:string)=>x!==t))}/>{t}</label>)}</div></div></>}<div className="form-grid">{[['liters','每桶容量 L','number'],['count','到货桶数','number'],['produced','生产日期（选填）','date'],['expires','到期日期（选填）','date'],['arrived','到货日期（选填）','date']].map(([key,title,type])=><label key={key}>{title}<Input required={type==='number'} type={type} min={type==='number'?1:undefined} step={key==='liters'?'0.1':undefined} value={p[key]||''} onChange={e=>put(key,e.target.value)}/></label>)}<label>实付价（元/桶，选填）<Input type="number" min="0" step="0.01" value={p.purchasePrice||''} onChange={e=>put('purchasePrice',e.target.value)}/></label><label>批次（选填）<Input value={p.batch||''} onChange={e=>put('batch',e.target.value)}/></label></div>{allowed('inventory.assign')?<SlotSelect value={p.slot} onChange={(v:string)=>put('slot',v)} s={s}/>:<p className="info-box">入库后由管理员分配销售位。</p>}{allowed('beer.image')&&<BeerImageUpload hidePreview value={p.imageUrl||beer.imageUrl||''} onChange={url=>put('imageUrl',url)} onBusy={IB}/>}<p className="muted">日期和实付价均可留空；留空表示未填写，0 元表示已确认零成本。效期未知保持未填写；已知过期的酒桶不能上枪。图片与同款酒共用，可在酒款资料库后续更换。</p><Correction s={s} admin={admin} p={p} put={put}/></>}<Button disabled={busy||imageBusy}>{busy?'正在保存…':review?'确认入库并准备标签':'下一步：核对信息'}</Button></form>;
}
