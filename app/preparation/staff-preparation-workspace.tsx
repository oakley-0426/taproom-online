'use client';

import {useCallback,useEffect,useRef,useState,type ChangeEvent,type FormEvent} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {catalogCupPricingId,type CatalogCupRef} from '@/lib/cup-template-link';
import {lifecyclePosterPriceText} from '@/lib/lifecycle-poster';
import type {LifecyclePlan} from '@/lib/lifecycle-types';
import type {StoreCupId} from '@/lib/pricing';
import {publishStoreRefresh} from '@/lib/store-refresh';
import PosterPanel from '../poster-panel';
import type {SystemPageIdentity} from '../system-page-frame';
import {confirmDiscardChanges,useUnsavedChanges} from '../use-unsaved-changes';
import './preparation.css';
import './staff-preparation.css';

const ENDPOINT='/api/preparation/orders';
type Details={name:string;englishName:string;brewery:string;style:string;origin:string;abv:string;ibu:string};
type Order={purchaseId:string;beerId:string;beerName:string;liters:number;beerVersion:string;purchaseVersion:string;supplierVersion:number;beer: Details & {imageUrl?:string};plan:LifecyclePlan|null};
type Snapshot={userId:string;revision:number;cups:CatalogCupRef[];orders:Order[]};
type Result={revision:number;plan:LifecyclePlan;beerVersion:string};
type Attempt={key:string;body:string};
const fields:ReadonlyArray<{id:keyof Details;label:string;required?:boolean;max:number}>=[
 {id:'name',label:'酒款名称',required:true,max:300},{id:'englishName',label:'英文酒名',max:500},
 {id:'brewery',label:'酒厂',max:180},{id:'style',label:'酒型',max:180},
 {id:'origin',label:'产地',max:180},{id:'abv',label:'酒精度 ABV',required:true,max:24},{id:'ibu',label:'苦度 IBU',max:80},
];
function detailsFor(order:Order):Details {
 const confirmed=order.plan?.beerConfirmation?.snapshot;
 return Object.fromEntries(fields.map(({id})=>[id,String((id==='englishName'?confirmed?.catalog?.['5']:confirmed?.[id])??order.beer[id]??'')])) as Details;
}
const hasValidPricing=(plan:LifecyclePlan|null)=>!!plan&&plan.validity?.purchaseCurrent===true&&plan.validity.cupCurrent===true;
const canMakePoster=(plan:LifecyclePlan|null)=>!!plan?.beerConfirmation&&hasValidPricing(plan)&&plan.validity?.beerCurrent===true;
function posterIsCurrent(plan:LifecyclePlan|null) {
 return canMakePoster(plan)&&!!plan?.poster&&plan.poster.pricingVersion===plan.pricingVersion&&plan.poster.beerSnapshotHash===plan.beerConfirmation?.snapshotHash;
}
function setOrderUrl(order:Order|undefined) {
 const url=new URL(window.location.href);
 for(const [key,value] of [['purchaseId',order?.purchaseId],['beerId',order?.beerId],['planId',undefined]] as const){
  if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);
 }
 window.history.replaceState(window.history.state,'',url);
}

export default function StaffPreparationWorkspace({identity}:{identity:SystemPageIdentity}) {
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[selection,setSelection]=useState(''),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState(''),[waiting,setWaiting]=useState(false),[dirty,setDirty]=useState(false);
 const abort=useRef<AbortController|null>(null),initialized=useRef(false),floor=useRef(0);
 const load=useCallback(async()=>{
  abort.current?.abort();const controller=new AbortController();abort.current=controller;setLoading(true);setLoadError('');
  try{
   const response=await fetch(ENDPOINT,{cache:'no-store',signal:controller.signal});
   const data=await response.json() as Snapshot&{message?:string};
   if(controller.signal.aborted)return;
   if(!response.ok){if(response.status===401||response.status===403){setSnapshot(null);setSelection('');}throw Error(data.message||'无法读取本次酒款准备');}
   if(data.userId!==identity.id){setSnapshot(null);setSelection('');throw Error('登录账号已变化，请刷新后重新进入酒款准备。');}
   if(!Number.isSafeInteger(data.revision)||!Array.isArray(data.orders)||!Array.isArray(data.cups))throw Error('准备资料格式无效，请重新读取');
   if(data.revision<floor.current)throw Error('读到较早的版本，当前内容未替换，请重新读取');
   floor.current=data.revision;setSnapshot(data);
   if(!initialized.current){
    initialized.current=true;
    const query=new URLSearchParams(window.location.search),purchaseId=query.get('purchaseId'),beerId=query.get('beerId');
    const order=purchaseId?data.orders.find(item=>item.purchaseId===purchaseId&&(!beerId||item.beerId===beerId)):undefined;
    if(order)setSelection(order.purchaseId);
    else if(purchaseId)setLoadError('链接里的订购明细已不可用于酒款准备，请重新选择。');
   }
  }catch(error){if(!controller.signal.aborted)setLoadError(error instanceof Error?error.message:'无法读取酒款准备');}
  finally{if(!controller.signal.aborted)setLoading(false);}
 },[identity.id]);
 useEffect(()=>{void load();return()=>abort.current?.abort();},[load]);
 useEffect(()=>{const refresh=()=>{if(!waiting)void load();};window.addEventListener('taproom:refresh',refresh);return()=>window.removeEventListener('taproom:refresh',refresh);},[load,waiting]);
 useEffect(()=>{
  const ended=()=>{abort.current?.abort();setSnapshot(null);setSelection('');};
  window.addEventListener('taproom:account-ended',ended);
  return()=>window.removeEventListener('taproom:account-ended',ended);
 },[]);
 const order=snapshot?.orders.find(item=>item.purchaseId===selection);
 function select(event:ChangeEvent<HTMLSelectElement>){
  const value=event.target.value;
  if(dirty&&!confirmDiscardChanges('当前订购明细的准备资料'))return;
  setSelection(value);setOrderUrl(snapshot?.orders.find(item=>item.purchaseId===value));
 }
 function applyReceipt(order:Order,result:Result){
  floor.current=Math.max(floor.current,result.revision);
  setSnapshot(previous=>previous&&({...previous,revision:Math.max(previous.revision,result.revision),orders:previous.orders.map(item=>item.purchaseId===order.purchaseId&&item.beerId===order.beerId?{...item,plan:result.plan,beerVersion:result.beerVersion??item.beerVersion}:item)}));
  publishStoreRefresh({scope:'lifecycle',beerId:order.beerId,purchaseId:order.purchaseId,revision:result.revision});
 }
 return <main className="prep-page staff-preparation">
  <section className="prep-card staff-preparation-picker" aria-label="选择待准备的酒款">
   <div className="prep-card-heading"><div><span className="prep-section-label">已有订购明细</span><h2>酒款准备</h2></div><Button type="button" variant="outline" onClick={()=>void load()} disabled={loading||waiting}>重新读取</Button></div>
   <p className="prep-help">核对本单酒款资料、选择现有杯型、制作海报。所做修改只用于本单，不会改动共享酒款资料或订购单。</p>
   <label>选择酒款明细<select value={order?.purchaseId??''} disabled={loading||waiting||!snapshot?.orders.length} onChange={select}>
    <option value="">请选择一条订购明细</option>
    {snapshot?.orders.map((item,index)=><option key={item.purchaseId} value={item.purchaseId}>{item.beerName} · {item.liters} L · 明细 {index+1} · {posterIsCurrent(item.plan)?'已备存海报':canMakePoster(item.plan)?'待制作海报':'待核对'}</option>)}
   </select></label>
  </section>
  {loading&&<p role="status">正在读取酒款准备资料…</p>}
  {loadError&&<div role="alert" className="prep-alert">{loadError}</div>}
  {!loading&&snapshot&&!snapshot.orders.length&&<section className="prep-card prep-empty"><h2>没有可准备的酒款</h2><p>这里仅显示已登记、已关联酒款的订购明细。</p></section>}
  {!loading&&snapshot&&selection&&!order&&<div className="prep-alert" role="alert">原订购明细已不可准备，请改选另一条。</div>}
  {snapshot&&order&&<StaffOrder key={`${identity.id}:${order.purchaseId}:${order.beerId}`} identity={identity} order={order} revision={snapshot.revision} cups={snapshot.cups} loading={loading} onReceipt={result=>applyReceipt(order,result)} onRefresh={load} onWaiting={setWaiting} onDirty={setDirty}/>}
 </main>;
}

function StaffOrder({identity,order,revision,cups,loading,onReceipt,onRefresh,onWaiting,onDirty}:{identity:SystemPageIdentity;order:Order;revision:number;cups:CatalogCupRef[];loading:boolean;onReceipt:(result:Result)=>void;onRefresh:()=>Promise<void>;onWaiting:(busy:boolean)=>void;onDirty:(dirty:boolean)=>void}) {
 const [details,setDetails]=useState(()=>detailsFor(order)),[cupId,setCupId]=useState(order.plan?.cup.catalogCupId??''),[stage,setStage]=useState<'details'|'poster'>('details');
 const [busy,setBusy]=useState(false),[posterBusy,setPosterBusy]=useState(false),[unknown,setUnknown]=useState(false),[posterDirty,setPosterDirty]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[stale,setStale]=useState(false);
 const pending=useRef<Attempt|null>(null),working=useRef(false),request=useRef<AbortController|null>(null),focusAfter=useRef<HTMLHeadingElement|null>(null);
 const cupOptions=cups.filter(cup=>catalogCupPricingId(cup)!==null),cup=cupOptions.find(item=>item.id===cupId);
 const pricingCupId:StoreCupId|null=cup?catalogCupPricingId(cup):null;
 const plan=order.plan,detailsDirty=JSON.stringify(details)!==JSON.stringify(detailsFor(order)),cupDirty=(plan?.cup.catalogCupId??'')!==cupId;
 const canConfirm=hasValidPricing(plan)&&!cupDirty,canPoster=canMakePoster(plan)&&!detailsDirty&&!cupDirty;
 useEffect(()=>{onWaiting(busy||unknown||posterBusy);return()=>onWaiting(false);},[busy,unknown,posterBusy,onWaiting]);
 useEffect(()=>{onDirty(detailsDirty||cupDirty||posterDirty);return()=>onDirty(false);},[detailsDirty,cupDirty,posterDirty,onDirty]);
 const trackPoster=useCallback((data:{dirty:boolean;current:boolean})=>setPosterDirty(data.dirty),[]);
 useEffect(()=>()=>request.current?.abort(),[]);
 useEffect(()=>{if(stage==='poster')focusAfter.current?.focus();},[stage]);
 useUnsavedChanges(detailsDirty||cupDirty,busy||unknown,'本单酒款准备');

 async function send(body?:Record<string,unknown>) {
  if(working.current||!body&&!pending.current)return;
  if(body){if(pending.current||stale)return;pending.current={key:crypto.randomUUID(),body:JSON.stringify(body)};}
  const attempt=pending.current!;
  working.current=true;setBusy(true);setError('');setNotice('');
  const controller=new AbortController();request.current=controller;
  try{
   const response=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':attempt.key,'X-Preparation-User-Id':identity.id},body:attempt.body,signal:controller.signal});
   const result=await response.json() as Result&{ok?:boolean;message?:string};
   if(controller.signal.aborted)return;
   if(!response.ok){
    if(response.status<500){pending.current=null;setUnknown(false);}
    if(response.status===401||response.status===403){await onRefresh();return;}
    if(response.status===409){setStale(true);await onRefresh();}
    throw Error(result.message||'未能保存本单酒款准备');
   }
   if(!result.ok||!Number.isSafeInteger(result.revision)||result.plan?.purchaseId!==order.purchaseId||result.plan.beerId!==order.beerId)throw Error('返回结果未能确认，请核对原请求');
   pending.current=null;setUnknown(false);onReceipt(result);
   const action=JSON.parse(attempt.body).action;
   setNotice(action==='save-pricing'?'杯型已保存，请确认本单酒款资料。':'本单酒款资料已确认，可以制作海报。');
   if(action==='confirm-beer')setDetails(detailsFor({...order,plan:result.plan}));
  }catch(problem){
   if(!controller.signal.aborted){setUnknown(!!pending.current);setError(problem instanceof Error?problem.message:'保存未能确认');}
  }finally{
   if(request.current===controller){working.current=false;request.current=null;if(!controller.signal.aborted)setBusy(false);}
  }
 }
 function saveCup(){
  if(!cup||!pricingCupId)return;
  void send({action:'save-pricing',revision,expectedVersion:plan?.version??0,purchaseId:order.purchaseId,beerId:order.beerId,purchaseVersion:order.purchaseVersion,supplierVersion:order.supplierVersion,selectedCupId:pricingCupId,catalogCupId:cup.id});
 }
 function confirmBeer(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!plan||!canConfirm)return;
  const cleaned=Object.fromEntries(fields.map(({id})=>[id,details[id].trim()])) as Details;
  if(!cleaned.name||!/^\d+(?:\.\d+)?%?$/.test(cleaned.abv)||Number(cleaned.abv.replace('%',''))>100||cleaned.ibu&&!/^\d+(?:\.\d+)?$/.test(cleaned.ibu)){
   setError('请填写酒名和 0–100 的酒精度；苦度可留空或填写数字。');return;
  }
  void send({action:'confirm-beer',revision,expectedVersion:plan.version,planId:plan.id,purchaseVersion:order.purchaseVersion,supplierVersion:order.supplierVersion,expectedBeerVersion:order.beerVersion,details:cleaned});
 }
 const blocked=loading||busy||unknown||posterBusy||stale;
 return <>
  <section className="prep-card staff-preparation-order" aria-label="本单准备">
   <div className="prep-card-heading"><div><span className="prep-section-label">本单酒款</span><h3>{order.beerName}</h3></div><span className="prep-status-pill">{order.liters} L</span></div>
   <div className="staff-preparation-nav" aria-label="准备步骤">
    <Button type="button" variant={stage==='details'?'default':'outline'} aria-pressed={stage==='details'} disabled={stage==='details'||posterBusy} onClick={()=>{if(posterDirty&&!confirmDiscardChanges('当前海报编辑'))return;setStage('details');}}>1. 核对资料与杯型</Button>
    <Button type="button" variant={stage==='poster'?'default':'outline'} aria-pressed={stage==='poster'} disabled={stage==='poster'||blocked||!canPoster} onClick={()=>setStage('poster')}>2. 制作海报</Button>
   </div>
   {error&&<p className="prep-alert" role="alert">{error}</p>}
   {notice&&<p role="status">{notice}</p>}
   {unknown&&<div className="prep-alert" role="alert">保存结果尚未确认，输入已保留。<Button type="button" onClick={()=>void send()} disabled={busy}>核对原保存</Button></div>}
   {stale&&!loading&&<div className="prep-alert" role="status">资料版本已变化。请确认仍要用当前输入继续，再重新保存。<Button type="button" onClick={()=>setStale(false)}>继续核对</Button></div>}
   {stage==='details'&&<>
    <section aria-labelledby="staff-prep-cup">
     <h4 id="staff-prep-cup">选择现有杯型</h4>
     <div className="staff-preparation-cup"><label>本单杯型<select value={cupId} disabled={blocked} onChange={event=>setCupId(event.target.value)}><option value="">请选择杯型</option>
      {cupOptions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
     </select></label><Button type="button" variant="outline" onClick={saveCup} disabled={blocked||!cup||!pricingCupId||!cupDirty&&hasValidPricing(plan)}>保存杯型</Button></div>
     {!cupOptions.length&&<p className="prep-help">没有可用的现有杯型，请由有资料维护权限的人配置后再继续。</p>}
     {plan&&hasValidPricing(plan)&&!cupDirty&&<p role="status">本单杯价：{lifecyclePosterPriceText(plan)}</p>}
    </section>
    <form onSubmit={confirmBeer} aria-labelledby="staff-prep-details">
     <h4 id="staff-prep-details">核对本单酒款资料</h4>
     <p className="prep-help">编辑的是本次准备的资料；确认后用于本单海报。</p>
     <div className="staff-preparation-details">{fields.map(({id,label,required,max})=><label key={id}>{label}<Input value={details[id]} required={required} maxLength={max} disabled={blocked} onChange={event=>setDetails(previous=>({...previous,[id]:event.target.value}))}/></label>)}</div>
     <Button type="submit" disabled={blocked||!canConfirm||(!detailsDirty&&plan?.validity?.beerCurrent===true&&!!plan.beerConfirmation)}>确认本单酒款资料</Button>
     {!canConfirm&&<p className="prep-help">请先保存杯型，再确认酒款资料。</p>}
    </form>
   </>}
  </section>
  {stage==='poster'&&plan&&canPoster&&<section className="prep-card prep-poster-card" aria-label="制作本单海报">
   <h3 tabIndex={-1} ref={focusAfter}>制作本单海报</h3>
   <PosterPanel staffOrderMode key={plan.id} beers={[]} userId={identity.id} permissions={['prep.order']} purchaseId={order.purchaseId} beerId={order.beerId} planId={plan.id} onPreparationBusy={setPosterBusy} onPreparationStateChange={trackPoster} onLifecycleSaved={()=>{void onRefresh();}}/>
  </section>}
 </>;
}
