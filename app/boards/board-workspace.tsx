'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {beerMasterHref} from '@/lib/beer-master-link';
import {Button} from '@/components/ui/button';
import {RefreshCw} from 'lucide-react';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog';
import BoardKegOperation, {type BoardKegTarget} from './board-keg-operation';
import LiveBoard,{BeerStock,BoardReserveSummary,liveStyle} from './live-board';
import {statusNames} from '@/lib/domain';
import {boardPickOptions} from '@/lib/board-pick-options';
import {boardMoveInput,rowSteps} from '@/lib/board-swap-input';
import {expiryNotice} from '@/lib/board-expiry';
import type {BoardOverview,BoardLiveRow,BoardStock,BoardOrder,BoardBeer} from '@/lib/board-overview';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import BoardArtwork from './board-artwork';
import SearchableMasterSelect from '../searchable-master-select';
import {useUnsavedChanges} from '../use-unsaved-changes';
import {salesBoardHref} from '@/lib/sales-board-link';
import SuccessionWorkspace from '../succession/succession-workspace';
import './boards.css';

type Snapshot=BoardOverview&{revision:number;today:string;userId:string;canEdit:boolean;canSwapSlots?:boolean;canManageTap:boolean;canMount:boolean;canFinish:boolean;canOpenCatalog:boolean;canOpenPreparation:boolean};
type Tab='live'|'stock'|'ordered';
type Draft={slotId:string;nextBeerId:string;version:number;revision:number;cancel:boolean};
type Attempt={body:string;key:string;swap?:boolean};
const tabs=[{id:'live',name:'在枪状态'},{id:'stock',name:'在库状态'},{id:'ordered',name:'预定状态'}] as const;
const draftPrefix='taproom:board-pick:v1:';
const number=(value:number|null)=>value===null?'待核对':String(value);

const stockHref=(beerId:string)=>'/?'+new URLSearchParams({view:'stock',beerId});

function StockCard({item,canViewCatalog}:{item:BoardStock;canViewCatalog:boolean}){return <article className="board-beer-card"><div className="board-card-title"><h3><a className="board-master-name" href={beerMasterHref(item.beer.id,canViewCatalog)}>{item.beer.name}</a></h3>{item.selectedBy.length>0&&<span className="board-preselected">已预选</span>}</div><p className="board-muted">{item.beer.brewery} · {item.beer.style}</p><p><strong>{item.kegs.length} 桶在店未在枪</strong> · 可用未关联 {item.available} 桶</p>{item.selectedBy.length>0&&<p className="board-selected-links">下一款：{item.selectedBy.map(slot=><a href={salesBoardHref(slot)} key={slot}>{slot}</a>)}</p>}{item.review.map(issue=><p className="board-review" key={issue}>{issue}</p>)}<details><summary>查看独立实物与状态</summary>{item.kegs.map(keg=><p key={keg.id}><a href={'/?'+new URLSearchParams({view:'stock',kegId:keg.id,beerId:item.beer.id})}>{keg.id}</a> · {keg.liters} L · {statusNames[keg.status]||keg.status}<br/>到期 {keg.expires||'未知'}{keg.status==='partial'?' · 余量 '+(keg.remaining||'未知'):''}</p>)}</details><a className="board-inline-link" href={stockHref(item.beer.id)}>核对总库存 ↗</a></article>;}

function OrderCard({item,canViewCatalog}:{item:BoardOrder;canViewCatalog:boolean}){return <article className="board-beer-card"><h3><a className="board-master-name" href={beerMasterHref(item.beer.id,canViewCatalog)}>{item.beer.name}</a></h3><BeerStock beer={item.beer}/><p className="board-muted">{item.beer.brewery}</p><p><strong>未收 {item.outstanding} 桶</strong></p><p>未发 {number(item.reserved)} · 在途待收 {number(item.transit)}</p>{item.needsReview&&<p className="board-review">发收或取消分配待核对，未猜填为零。</p>}<details><summary>订购来源与物流</summary>{item.lines.map(line=><div className="board-order-line" key={line.purchaseId}><a href={'/orders?'+new URLSearchParams({purchaseId:line.purchaseId,beerId:item.beer.id})}>{line.supplierName||'供应商待核对'} · {line.liters} L</a><p>订 {line.ordered} / 发 {number(line.shipped)} / 收 {line.received} / 取消 {line.canceled}<br/>本明细未收 {line.outstanding} 桶</p>{line.reason&&<p className={line.needsReview?'board-review':'board-muted'}>{line.reason}</p>}{line.shipmentLabels.map((label,index)=><p className="board-muted" key={index}>发货 {label||'批次日期待核对'}</p>)}</div>)}</details></article>;}

type EmbeddedSlot={slotId:string;userId:string;canManageFull:boolean;onSelect:(slotId:string)=>void;onClose:()=>void;restoreFocus:(slotId:string)=>void};
export default function BoardWorkspace({embedded}:{embedded?:EmbeddedSlot}={}){
 const [data,setData]=useState<Snapshot|null>(null),[tab,setTab]=useState<Tab>('live'),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[draft,setDraft]=useState<Draft|null>(null),[recovery,setRecovery]=useState<Draft|null>(null),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),[draftError,setDraftError]=useState('');
 const [localSlot,setLocalSlot]=useState<string|null>(null),[fullMode,setFullMode]=useState(embedded?.canManageFull??false);
 const selectedSlot=embedded?.slotId||localSlot,embeddedUserId=embedded?.userId;
 const setSelectedSlot=(id:string|null)=>embedded?(id?embedded.onSelect(id):embedded.onClose()):setLocalSlot(id);
 const [operation,setOperation]=useState<BoardKegTarget|null>(null);
 const [swapNotice,setSwapNotice]=useState('');
 useEffect(()=>{
  if(!swapNotice)return;
  const timer=setTimeout(()=>setSwapNotice(''),4500);
  return ()=>clearTimeout(timer);
 },[swapNotice]);
 const focusedLink=useRef(false);
 useEffect(()=>{
  if(embedded||!data||focusedLink.current)return;
  focusedLink.current=true;
  const id=new URLSearchParams(window.location.search).get('slotId');
  if(!id||!/^[A-D][1-5]$/.test(id))return;
  const button=document.getElementById('board-slot-'+id);
  button?.closest('section')?.scrollIntoView({block:'nearest',inline:'start'});
  button?.scrollIntoView({block:'center',inline:'nearest'});
  button?.focus({preventScroll:true});
 },[data,embedded]);
 const operationTrigger=useRef<{element:HTMLElement;slotId:string}|null>(null);
 const [directPick,setDirectPick]=useState(false);
 const slotDialog=useRef<HTMLDivElement>(null);
 const returnFocus=useRef<HTMLElement|null>(null);
 const alive=useRef(true),sequence=useRef(0),identity=useRef(''),request=useRef<AbortController|null>(null),pending=useRef<Attempt|null>(null),working=useRef(false),floor=useRef(0),draftRef=useRef(draft);draftRef.current=draft;
 const keyFor=(userId:string)=>draftPrefix+encodeURIComponent(userId);
 const persist=useCallback((value:Draft|null,attempt:Attempt|null)=>{if(!identity.current)return;try{if(value||attempt)sessionStorage.setItem(keyFor(identity.current),JSON.stringify({draft:value,pending:attempt}));else sessionStorage.removeItem(keyFor(identity.current));setDraftError('');}catch{setDraftError('浏览器暂不能保留草稿。当前输入仍在，请完成核对后再离开。');}},[]);
 const clearIdentity=useCallback(()=>{sequence.current++;request.current?.abort();identity.current='';floor.current=0;setSwapNotice('');setOperation(null);setLocalSlot(null);setData(null);setDraft(null);setRecovery(null);pending.current=null;setUnknown(false);setReview(false);setLoading(false);},[]);
 const load=useCallback(async()=>{request.current?.abort();const controller=new AbortController();request.current=controller;const ticket=++sequence.current;setLoading(true);try{
  const response=await fetch('/api/boards',{cache:'no-store',signal:controller.signal}),result=await response.json();if(!alive.current||controller.signal.aborted||ticket!==sequence.current)return;
  if(!response.ok){if(response.status===401||response.status===403){clearIdentity();setError(result.message||'登录或查看权限已变化');return null;}throw Error(result.message||'酒板暂时读取失败');}
  if(!Array.isArray(result.boards)||result.boards.length!==4||typeof result.userId!=='string'||!Number.isSafeInteger(result.revision))throw Error('酒板资料格式异常，请重新读取');
  if(embeddedUserId&&embeddedUserId!==result.userId){clearIdentity();setError('账号已变化，请重新打开酒板');return null;}
  if(identity.current!==result.userId){identity.current=result.userId;floor.current=0;setOperation(null);setLocalSlot(null);setDraft(null);setRecovery(null);pending.current=null;setUnknown(false);try{const saved=JSON.parse(sessionStorage.getItem(keyFor(result.userId))||'null');if(saved?.draft&&/^[A-D][1-5]$/.test(saved.draft.slotId)&&typeof saved.draft.nextBeerId==='string')setRecovery(saved.draft);if(typeof saved?.pending?.body==='string'&&typeof saved.pending.key==='string'){pending.current=saved.pending;setUnknown(true);setFullMode(false);}}catch{setDraftError('原酒板预选草稿暂不能读取，当前保存的安排未改变。');}}
  if(result.revision<floor.current)return;if(!result.canEdit){setDraft(null);setReview(false);}floor.current=result.revision;setData(result);setError('');return result as Snapshot;
 }catch(problem){if(!controller.signal.aborted&&alive.current)setError(problem instanceof Error?problem.message:'酒板暂时读取失败');return null;}finally{if(alive.current&&ticket===sequence.current)setLoading(false);}},[clearIdentity,embeddedUserId]);
 useEffect(()=>{alive.current=true;void load();const refresh=()=>{if(!document.hidden)void load();},ended=()=>clearIdentity(),unsubscribe=subscribeStoreRefresh(refresh);const timer=setInterval(refresh,20000);window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:account-ended',ended);document.addEventListener('visibilitychange',refresh);return()=>{alive.current=false;sequence.current++;request.current?.abort();clearInterval(timer);unsubscribe();window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:account-ended',ended);document.removeEventListener('visibilitychange',refresh);};},[load,clearIdentity]);
 useEffect(()=>{if(draft)persist(draft,pending.current);},[draft,persist]);
 useUnsavedChanges(!!draft,busy||unknown,'下一款预选（可保留本账号草稿）');
 function edit(row:BoardLiveRow,cancel=false) {
  if(!data?.canEdit||row.pickBlocked||working.current||unknown)return false;
  const existing=draft||recovery;
  if(existing?.slotId===row.slot.id&&existing.cancel===cancel){
   setDraft(existing);setRecovery(null);setReview(false);setError('');return true;
  }
  if(existing&&!window.confirm('当前预选草稿将被替换，是否继续？'))return false;
  const value={slotId:row.slot.id,nextBeerId:row.reserve?.beer.id||row.plan?.nextBeerId||'',version:row.plan?.version||0,revision:data.revision,cancel};
  setDraft(value);setRecovery(null);setReview(false);setError('');persist(value,null);return true;
 }
 const update=(patch:Partial<Draft>)=>{setDraft(value=>value?{...value,...patch}:value);setReview(false);setError('');};
 const discard=()=>{if(busy||unknown)return;if(draft&&!draft.cancel&&!window.confirm('取消编辑并丢弃这份草稿？已保存安排保持。'))return;setDraft(null);setRecovery(null);setReview(false);if(directPick)setSelectedSlot(null);persist(null,null);};
 async function post(attempt:Attempt){const userId=identity.current;if(working.current||!userId||!data?.canEdit)return;working.current=true;setBusy(true);setError('');setNotice('');setSwapNotice('');pending.current=attempt;persist(draftRef.current,attempt);const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);try{
  const response=await fetch(attempt.swap?'/api/boards':'/api/succession',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':attempt.key,'X-Board-User-Id':userId},body:attempt.body,signal:controller.signal}),result=await response.json();if(!alive.current||identity.current!==userId)return;
  if(!response.ok){if(response.status>=500)throw Error(result.message||'暂未取得回执，请核对原请求');pending.current=null;setUnknown(false);persist(draftRef.current,null);if(response.status===401||response.status===403)clearIdentity();else if(response.status===409){await load();setReview(false);}throw Error(result.message||'安排未保存，输入已保留');}
  if(attempt.swap&&(!result.ok||!Number.isSafeInteger(result.revision)))throw Error('移位回执不完整，请核对原请求');
  pending.current=null;setUnknown(false);setDraft(null);setRecovery(null);setReview(false);if(directPick)setSelectedSlot(null);persist(null,null);
  if(attempt.swap)setSwapNotice(result.message||'主款和备款已一起移动');
  else setNotice(result.message||'下一款安排已保存');
  if(Number.isSafeInteger(result.revision))floor.current=Math.max(floor.current,result.revision);publishStoreRefresh({scope:'inventory',revision:result.revision});await load();
 }catch(problem){if(!alive.current||identity.current!==userId)return;if(pending.current)setUnknown(true);setError(problem instanceof Error&&problem.name!=='AbortError'?problem.message:'保存回执尚未确认。请用同一请求核对结果。');}finally{clearTimeout(timer);working.current=false;if(alive.current)setBusy(false);}}
 function save(row:BoardLiveRow){if(!data||!draft||!data.canEdit||row.pickBlocked||unknown)return;if(draft.revision!==data.revision||draft.version!==(row.plan?.version||0)){setError('库存或安排版本已变化，请保留输入，按最新版本重新核对。');return;}const candidate=row.candidates.find(candidate=>candidate.beer.id===draft.nextBeerId);if(!draft.cancel&&!candidate){setError('请选择有可用备桶的在库酒款。');return;}const body=draft.cancel?{source:'board',action:'cancel',revision:draft.revision,slotId:row.slot.id,version:draft.version,confirmed:true}:{source:'board',action:'save',revision:draft.revision,slotId:row.slot.id,version:draft.version,nextBeerId:draft.nextBeerId,expectedOn:'',liters:null,preparationDays:null,supply:null,confirmed:true};void post({key:crypto.randomUUID(),body:JSON.stringify(body)});}
 const blocked=busy||unknown;
 function swapSlots(from:BoardLiveRow,to:BoardLiveRow) {
  if(!data?.canSwapSlots||blocked||draft||recovery||operation||selectedSlot||from.swapBlocked||to.swapBlocked)return;
  const rows=data.boards.flatMap(board=>board.live);
  const path=rowSteps(rows,from,to);
  if(!path.length||path.some(step=>step.from.swapBlocked))return;
  const body=JSON.stringify(boardMoveInput(data.revision,rows,from,to));
  void post({key:crypto.randomUUID(),body,swap:true});
 }
 function openOperation(row:BoardLiveRow,trigger:HTMLElement,mode?:'reserve') {
  if(!data)return;
  if(mode==='reserve' ? !row.reserve||!data.canMount||!!row.current&&!data.canFinish : row.current ? !data.canManageTap : !data.canMount)return;
  operationTrigger.current={element:trigger,slotId:row.slot.id};
  setNotice('');
  setOperation({slotId:row.slot.id,userId:data.userId,mode,kegId:mode==='reserve'?row.reserve!.kegId:row.current?.kegId||row.waiting?.kegId||'',sessionId:row.current?.id,waitingKegId:row.waiting?.kegId});
 }
 const closeOperation=useCallback((message?:string)=>{
  if(message){
   setNotice(message);
   // Restore focus to the same slot even when its keg has changed.
   const opener=operationTrigger.current;
   const slot=opener && document.getElementById('board-slot-'+opener.slotId);
   if(opener && slot)opener.element=slot;
  }
  setOperation(null);
 },[]);
 const restoreOperationFocus=useCallback(()=>{
  const opener=operationTrigger.current;
  if(!opener)return;
  const slot=document.getElementById('board-slot-'+opener.slotId);
  (opener.element.isConnected?opener.element:slot)?.focus({preventScroll:true});
 },[]);
 function openSlot(id:string,trigger?:HTMLElement) {
  returnFocus.current=trigger||(document.activeElement instanceof HTMLElement?document.activeElement:null);
  setDirectPick(false);
  setSelectedSlot(id);
 }
 function pickSlot(row:BoardLiveRow,trigger?:HTMLElement,cancel=false) {
  if(!edit(row,cancel))return;
  setNotice('');
  openSlot(row.slot.id,trigger);
  setDirectPick(true);
  if(cancel)setReview(true);
 }
 function closeSlot() {
  if(busy||unknown||embedded&&!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;
  if (draft) {
   if(!embedded && !window.confirm('当前安排尚未保存，保留草稿并返回？'))return;
   persist(draft,pending.current);setRecovery(draft);setDraft(null);setReview(false);}
  setSelectedSlot(null);
 }
 function restoreDraft(saved:Draft) {
  const restored=data?.boards.flatMap(board=>board.live).find(row=>row.slot.id===saved.slotId);
  if(!restored)return;
  if(restored.pickBlocked){setError('原安排含供给或交期，请由店长调整；原草稿尚未提交。');return;}
  setTab('live');openSlot(saved.slotId);
  setDraft(saved);setRecovery(null);
 }
 const readStatus=error?<div className="error-box" role="alert"><p>{error}</p><Button type="button" disabled={loading} onClick={()=>void load()}>重新读取</Button></div>:<p role="status">正在读取酒板与接续安排…</p>;
 if(!data)return embedded?<Dialog open onOpenChange={open=>{if(!open)closeSlot();}}><DialogContent className="board-slot-detail" onCloseAutoFocus={event=>{event.preventDefault();embedded.restoreFocus(embedded.slotId);}}><DialogTitle>{embedded.slotId} 销售位</DialogTitle><DialogDescription>正在核对本位安排</DialogDescription>{readStatus}</DialogContent></Dialog>:<main className="board-workspace">{readStatus}</main>;
 const row=selectedSlot ? data.boards.flatMap(board=>board.live).find(row=>row.slot.id===selectedSlot) : undefined;
 const operationRow=operation ? data.boards.flatMap(board=>board.live).find(item=>item.slot.id===operation.slotId) : undefined;
 const pickEnabled=operationRow&&data.canEdit&&!operationRow.pickBlocked&&!blocked&&operation?.sessionId===operationRow.current?.id;
 const pickOptions=row?boardPickOptions(row,data,data.today):[];
 const leftBeer=row?.current ? row.current.beer : row?.waiting?.beer;
 const editing=draft&&draft.slotId===selectedSlot?draft:null;
 const candidate=row&&editing&&row.candidates.find(value=>value.beer.id===editing.nextBeerId);
 const stale=!!editing&&(editing.revision!==data.revision||editing.version!==(row?.plan?.version||0));
 return <section className={'board-workspace'+(embedded?' board-workspace-embedded':'')}>
  {!embedded&&<>
  <div className="board-view-tools"><div className="board-state-tabs" role="tablist" aria-label="酒板状态" onKeyDown={event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const index=tabs.findIndex(value=>value.id===tab),next=event.key==='Home'?0:event.key==='End'?2:(index+(event.key==='ArrowRight'?1:2))%3;setTab(tabs[next].id);event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus();}}>{tabs.map(value=><button key={value.id} id={'board-tab-'+value.id} type="button" role="tab" aria-selected={tab===value.id} aria-controls="board-panel" tabIndex={tab===value.id?0:-1} onClick={()=>setTab(value.id)}>{value.name}</button>)}</div>
   <Button className="board-refresh" type="button" variant="outline" disabled={loading||busy} title="刷新酒板" aria-label={loading?'正在刷新酒板':'刷新酒板'} onClick={()=>void load()}>
    <RefreshCw size={16} aria-hidden/><span>{loading?'正在刷新…':'刷新酒板'}</span>
   </Button>
  </div>
  {tab!=='live'&&<p className="board-context-note">{tab==='stock'?'按酒款汇总在店未在枪实物；已预选置顶不代表整款库存已被占用。':'未收数量涵盖未发与在途；分批发收、取消与差异沿用原订单。'}<span className="board-scroll-hint">窄屏可左右滑动查看四块酒板；各板列表可独立上下滚动。</span></p>}
  {tab==='live'?<div id="board-panel" role="tabpanel" aria-labelledby="board-tab-live">
   <LiveBoard key={data.userId} swap={data.canSwapSlots?{
    revision:data.revision,submit:swapSlots,saving:busy,disabled:blocked||!!draft||!!recovery||!!operation||!!selectedSlot,
    status:unknown?'保存结果待核对，请在酒板下方核对原请求':busy?'正在保存酒板…':recovery?'请先恢复或丢弃预选草稿，再移动销售位':error||swapNotice
   }:undefined} boards={data.boards} today={data.today} onSlot={openSlot} onOperate={openOperation} onPick={data.canEdit?pickSlot:undefined} pickDisabled={blocked} canManageTap={data.canManageTap} canMount={data.canMount}/>
  </div>:<div id="board-panel" role="tabpanel" aria-labelledby={'board-tab-'+tab} className="board-scroll-shell"><div className="board-four-columns">{data.boards.map(board=><section className={'board-column board-color-'+board.index} key={board.id} aria-labelledby={'board-title-'+board.id}><header className="board-column-heading"><span>{String(board.index+1).padStart(2,'0')}</span><h2 id={'board-title-'+board.id}>{board.name}</h2><small>{tab==='stock'?board.stock.length+' 款酒':data.canViewPurchases?board.ordered.length+' 款酒':'权限受限'}</small></header><div className="board-column-list" tabIndex={0} aria-label={board.name+'列表，可上下滚动'}>

   {tab==='stock'&&(board.stock.length?board.stock.map(item=><StockCard item={item} canViewCatalog={data.canOpenCatalog} key={item.beer.id}/>):<p className="board-empty">此板暂无已归类的在店未在枪实物。</p>)}
   {tab==='ordered'&&(!data.canViewPurchases?<p className="board-empty">查看预定数据需要订购和供应商查看权限。</p>:board.ordered.length?board.ordered.map(item=><OrderCard item={item} canViewCatalog={data.canOpenCatalog} key={item.beer.id}/>):<p className="board-empty">此板暂无已归类的未收订购。</p>)}
  </div></section>)}</div></div>}
  {error&&<div className="error-box" role="alert"><p>{error}</p>{!unknown&&<Button type="button" variant="outline" onClick={()=>void load()}>重新读取酒板</Button>}</div>}{notice&&<p className="success-box" role="status">{notice}</p>}{draftError&&<p role="status" className="board-review">{draftError}</p>}
  {data.canEdit&&unknown&&<section className="board-recovery" aria-label="保存回执待核对"><strong>保存结果尚未确认</strong><p>已保留输入。请核对上次保存结果，避免重复提交。</p><Button type="button" disabled={busy} onClick={()=>{if(pending.current)void post(pending.current);}}>核对原请求结果</Button></section>}
  {data.canEdit&&recovery&&!draft&&!unknown&&<section className="board-recovery"><p>发现本账号 {recovery.slotId} 的未完成预选草稿。</p><Button type="button" onClick={()=>restoreDraft(recovery)}>恢复草稿</Button><Button type="button" variant="outline" onClick={()=>{setRecovery(null);persist(null,null);}}>丢弃草稿</Button></section>}
  <p className="board-context-note board-as-of">营业日 {data.today}</p>
  {operation && operationRow && operation.userId===data.userId && <BoardKegOperation target={operation} row={operationRow}
   onPick={pickEnabled?()=>pickSlot(operationRow):undefined}
   onCancelPick={pickEnabled&&operationRow.plan?.selectedAt?()=>pickSlot(operationRow,undefined,true):undefined}
   pickNotice={notice} onClose={closeOperation} returnFocus={restoreOperationFocus}/>}
  </>}
  {row&&<Dialog open onOpenChange={open=>{if(!open)closeSlot();}}>
   <DialogContent ref={slotDialog} className="board-slot-detail" showCloseButton={!busy&&!unknown} onInteractOutside={event=>{if(busy||unknown||draft)event.preventDefault();}} onOpenAutoFocus={event=>{
    const input=directPick&&event.target instanceof HTMLElement&&event.target.querySelector<HTMLInputElement>('.purchase-master-menu input');
    if(input){event.preventDefault();input.focus();}
   }} onCloseAutoFocus={event=>{
    event.preventDefault();
    if(embedded){embedded.restoreFocus(row.slot.id);return;}
    const trigger=document.getElementById('board-slot-'+row.slot.id);
    (returnFocus.current?.isConnected?returnFocus.current:trigger)?.focus({preventScroll:true});
   }}>
    <DialogTitle>{row.slot.id} {directPick&&editing?(editing.cancel?'取消安排':'选择下一款'):'销售位'}</DialogTitle>
    <DialogDescription>{row.current?(row.current.paused?'暂停供应':'供应中')+' · '+row.current.kegId:row.waiting?'待上枪 · '+row.waiting.kegId:'空位 · 尚未上枪'}</DialogDescription>
    {embedded?.canManageFull&&<Button type="button" variant="outline" disabled={blocked} onClick={()=>{
     if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;
     if(draft){persist(draft,pending.current);setRecovery(draft);setDraft(null);setReview(false);}
     setFullMode(value=>!value);
    }}>{fullMode?'返回快速选款':'完整接续安排'}</Button>}
    {embedded?.canManageFull&&fullMode?<SuccessionWorkspace slotId={row.slot.id} onSelectSlot={embedded.onSelect} interactionBoundary={slotDialog}/>:<>
    {!directPick&&leftBeer&&<div className="board-current"><BoardArtwork beer={leftBeer}/><div><h3>{leftBeer.name}</h3><BeerStock beer={leftBeer}/>{row.current&&<p>{row.current.liters?row.current.liters+' L · ':''}{row.current.expires?'到期 '+row.current.expires+' '+expiryNotice(row.current.expires,data.today):'效期待核对'}</p>}{liveStyle(leftBeer)&&<p>{liveStyle(leftBeer)}</p>}
     {!editing&&<Button asChild variant="outline" className="mt-2"><a href={beerMasterHref(leftBeer.id,data.canOpenCatalog)}>查看酒款主档</a></Button>}</div></div>}
    {row.current?.issue&&<p className="board-review">{row.current.issue}</p>}
    <div className="board-next"><BoardReserveSummary row={row} today={data.today}/></div>
    {row.plan?.nextBeerId&&row.plan.nextBeerId!==row.reserve?.beer.id&&<small>接续计划：{row.plan.nextBeerName} · {row.nextStatus}</small>}
    {row.plan?.review&&<p className="board-review">{row.plan.review}</p>}
    {error&&<p className="error-box" role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {draftError&&<p role="status" className="board-review">{draftError}</p>}
    {embedded&&recovery&&!draft&&!unknown&&data.canEdit&&<div className="board-recovery"><p>发现本账号 {recovery.slotId} 的未完成预选草稿。</p><Button type="button" onClick={()=>restoreDraft(recovery)}>恢复草稿</Button><Button type="button" variant="outline" onClick={()=>{setRecovery(null);persist(null,null);}}>丢弃草稿</Button></div>}
    {unknown&&pending.current&&data.canEdit&&<Button type="button" disabled={busy} onClick={()=>{if(pending.current)void post(pending.current);}}>核对原请求结果</Button>}
    {row.pickBlocked&&data.canEdit&&<p className="board-review">原安排含供给或交期，请由店长调整。</p>}
    {!editing&&data.canEdit&&!row.pickBlocked&&<div className="board-card-actions"><Button type="button" variant="outline" disabled={blocked} onClick={()=>edit(row)}>选择下一款</Button>{row.plan?.selectedAt&&<Button type="button" variant="ghost" disabled={blocked} onClick={()=>{if(edit(row,true))setReview(true);}}>取消安排</Button>}</div>}
    {directPick&&editing&&!editing.cancel&&data.canEdit&&!row.pickBlocked&&row.plan?.selectedAt&&<div className="board-card-actions"><Button type="button" variant="ghost" disabled={blocked} onClick={()=>{if(edit(row,true))setReview(true);}}>取消安排</Button></div>}
    {data.canEdit&&!row.pickBlocked&&editing&&<form className="board-pick-form" onSubmit={event=>{event.preventDefault();setReview(true);}} aria-label={row.slot.id+'下一款预选'}>{editing.cancel?<p>取消 {row.slot.id} 的「{row.plan?.nextBeerName}」安排并释放关联。取消后若有可用备桶，将按库存规则自动推荐。</p>:<><SearchableMasterSelect interactionBoundary={slotDialog} defaultOpen={directPick} label={row.slot.id+'下一款酒款'} value={editing.nextBeerId} placeholder="搜索在库酒款" options={pickOptions} emptyLabel="暂无在库酒款" disabled={blocked} canCreate={false} createLabel="酒款档案" showCreate={false} onCreate={()=>{}} onSelect={id=>update({nextBeerId:id})}/>{editing.nextBeerId&&!candidate&&<p className="board-review">原选酒款当前不在可选范围，输入仍保留。请核对库存及备桶占用状态。</p>}</>}
     {stale&&<div className="board-review"><p>库存或计划已更新；请对照最新事实重新核对。</p><Button type="button" variant="outline" disabled={blocked} onClick={()=>update({version:row.plan?.version||0,revision:data.revision})}>按最新版本重新核对</Button></div>}
     {review?<section className="board-pick-confirm" aria-label="确认预选"><strong>{editing.cancel?'确认取消 '+row.slot.id+' 预选':row.slot.id+' → '+(candidate?.beer.name||'待核对')}</strong><p>{editing.cancel?'当前供应、原订单与实物历史保持不变。':'保存到原下一款接续安排，不新增库存、收货或上枪。'}{!editing.cancel&&(row.plan?.supplyLinked||row.plan?.expectedOn||row.plan?.liters!==null&&row.plan?.liters!==undefined)&&'原日期、规格与供给关联将释放，请在酒板完整接续安排中重新核对。'}</p><Button type="button" disabled={blocked||stale||!editing.cancel&&!candidate} onClick={()=>save(row)}>确认{editing.cancel?'取消安排':'保存预选'}</Button>{!editing.cancel&&<Button type="button" variant="ghost" disabled={blocked} onClick={()=>setReview(false)}>返回修改</Button>}</section>:<Button type="submit" disabled={blocked||stale||!editing.cancel&&!candidate}>核对{editing.cancel?'取消':'预选'}</Button>}
     <div className="board-card-actions"><Button type="button" variant="outline" disabled={blocked} onClick={discard}>取消编辑</Button><Button type="button" variant="ghost" disabled={blocked} onClick={()=>{persist(editing,pending.current);setDraft(null);setRecovery(editing);setReview(false);setSelectedSlot(null);}}>保留草稿并收起</Button></div>
    </form>}
    {!embedded&&<a className="board-inline-link" href={salesBoardHref(row.slot.id)}>在销售位酒板核对完整安排 ↗</a>}
    </>}
   </DialogContent>
  </Dialog>}
  {!embedded&&(data.unarranged.length>0||data.uncategorized.count>0)&&<aside className="board-checks" aria-label="待核对资料"><h2>待核对</h2>{data.unarranged.length>0&&<details open><summary>在枪待安排销售位 {data.unarranged.length} 项</summary>{data.unarranged.map(binding=><p key={binding.id}>{binding.beer?.name||'酒款待核对'} · {binding.kegId} · {binding.paused?'暂停供应':'待安排销售位'} <a href={'/?'+new URLSearchParams({view:'taps',kegId:binding.kegId})}>进入原补安排入口 ↗</a></p>)}</details>}{data.uncategorized.count>0&&<details><summary>待补所属酒板 {data.uncategorized.count} 款 · 未另建第五种酒板</summary><p>这些酒款仍保留原在枪与接续记录。在库 {data.uncategorized.stock.length} 款{data.canViewPurchases?'，未收预定 '+data.uncategorized.ordered.length+' 款':'，预定权限受限'}。</p>{data.uncategorized.beers.map(beer=><p key={beer.id}>{beer.name} · {beer.brewery} {data.canOpenCatalog?<a href={'/catalog?'+new URLSearchParams({beerId:beer.id})}>维护所属酒板 ↗</a>:data.canOpenPreparation?<a href={'/preparation?'+new URLSearchParams({beerId:beer.id})}>完善酒款资料 ↗</a>:<span>需要主数据维护权限</span>}</p>)}{tab==='stock'&&data.uncategorized.stock.map(item=><StockCard item={item} canViewCatalog={data.canOpenCatalog} key={item.beer.id}/>)}{tab==='ordered'&&data.uncategorized.ordered.map(item=><OrderCard item={item} canViewCatalog={data.canOpenCatalog} key={item.beer.id}/>)}</details>}</aside>}
 </section>;
}
