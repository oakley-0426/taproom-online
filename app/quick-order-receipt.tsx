'use client';

import {useEffect,useRef,useState} from 'react';
import type {PurchaseOrderGroup,PurchaseOrderLine} from '@/lib/purchase-orders';
import {publishStoreRefresh} from '@/lib/store-refresh';
import {dayOf} from '@/lib/domain';
import {Button} from '@/components/ui/button';
import {useUnsavedChanges} from './use-unsaved-changes';
import {sendOrderAction,type OrderAttempt} from './order-action-client';

type Props={group:PurchaseOrderGroup|undefined;revision:number;actorId:string;closed:boolean;disabled:boolean;allowed:boolean;
 guard:()=>boolean;onRefresh:()=>void;onReceived?:(ids:string[])=>void};
export function useQuickOrderReceipt({group,revision,actorId,disabled,allowed,closed,guard,onRefresh,onReceived}:Props){
 const [selection,setSelection]=useState<{id:string;revision:number;ids:string[]}|null>(null);
 const [busy,setBusy]=useState(false),[reason,setReason]=useState('');
 const [arrived,setArrived]=useState<string|null>(null);
 const today=dayOf(new Date().toISOString()),date=arrived??(closed?'':today);
 const [uncertain,setUncertain]=useState(false),[problem,setProblem]=useState('');
 const [saved,setSaved]=useState<{revision:number;message:string}|null>(null);
 const pending=useRef<OrderAttempt|null>(null),sending=useRef(false),epoch=useRef(0);
 useUnsavedChanges(uncertain,busy,'入库结果待核对');
 const orderId=group?.id;
 useEffect(()=>{
  pending.current=null;sending.current=false;setBusy(false);setUncertain(false);setReason('');setArrived(null);setProblem('');setSaved(null);setSelection(null);
  return ()=>{epoch.current++;};
 },[orderId,actorId]);
 const waiting=group?.lines.filter(line=>line.remaining>0)||[];
 const chosen=selection?.id===orderId&&selection?.revision===revision?selection?.ids||[]:[];
 const outdated=!!selection?.ids.length&&selection.id===orderId&&selection.revision!==revision;
 const target=chosen.length?waiting.filter(line=>chosen.includes(line.purchaseId)):waiting;
 const blocked=target.some(line=>!line.beerId);
 const locked=busy||disabled||uncertain||!!saved&&saved.revision>revision;
 function clear(){setSelection(null);setProblem('');}
 function toggle(id:string){
  if(!orderId||locked)return;
  setProblem('');setSelection({id:orderId,revision,ids:chosen.includes(id)?chosen.filter(v=>v!==id):[...chosen,id]});
 }
 async function submit(){
  if(!orderId||!allowed||sending.current||disabled)return;
  if(!pending.current){
   if(!target.length||blocked||locked||outdated||closed&&!reason.trim()||!guard())return;
   pending.current={key:crypto.randomUUID(),input:{action:'receive',orderId,revision,actorId,mode:chosen.length?'selected':'all',
    purchaseIds:target.map(line=>line.purchaseId),arrived:date,...(closed?{correctionReason:reason.trim()}:{})}};
  }
  const ticket=epoch.current;
  sending.current=true;setBusy(true);setProblem('');
  const outcome=await sendOrderAction(pending.current);
  if(ticket!==epoch.current)return;
  sending.current=false;setBusy(false);
  if(!outcome.ok){
   setProblem(outcome.message);setUncertain(outcome.unknown);
   if(!outcome.unknown)pending.current=null;
   if(outcome.stale)onRefresh();
   return;
  }
  pending.current=null;setUncertain(false);clear();setReason('');setArrived(null);setSaved(outcome);
  onReceived?.(outcome.ids);
  publishStoreRefresh({scope:'purchase',revision:outcome.revision});
  onRefresh();
 }
 function checkbox(line:PurchaseOrderLine){
  if(!allowed||!line.remaining||!line.beerId||waiting.length<2)return null;
  return <label className="ow-receive-check"><input type="checkbox" disabled={locked} checked={chosen.includes(line.purchaseId)}
   aria-label={'勾选入库 '+line.beerName+' 明细 '+line.lineId} onChange={()=>toggle(line.purchaseId)}/>入库 {line.remaining} 桶</label>;
 }
 const toolbar=allowed&&(waiting.length>0||saved||problem||uncertain)?<section className="ow-quick-receive" aria-label="本单快捷入库">
  {saved&&<p role="status">{saved.message} · 付款状态未变</p>}
  {problem&&<p role="alert">{problem}</p>}
  {uncertain?<Button type="button" disabled={busy||disabled} onClick={()=>void submit()}>重试原入库请求</Button>:
   outdated?<div><span>订单已变化，请重新勾选。</span><Button type="button" variant="outline" onClick={clear}>清空选择</Button></div>:
   !!waiting.length&&<>
    <div><div><strong>{chosen.length?'已选':'待入库'} {target.length} 款 · {target.reduce((s,l)=>s+l.remaining,0)} 桶</strong>
     <small>{blocked?'请先关联酒款，或只勾选已关联的明细。':chosen.length?'仅收取勾选酒款的剩余桶数。':waiting.length>1?'默认收齐全单，勾选后只收所选酒款。':'按剩余待收桶数直接入库。'}</small></div>
     <label className="ow-quick-date">实际到货日<input aria-label="本次实际到货日" type="date" disabled={locked} max={today} value={date} onChange={e=>setArrived(e.target.value)}/></label>
     {chosen.length>0&&<Button type="button" variant="ghost" disabled={locked} onClick={clear}>清空</Button>}
     <Button type="button" disabled={locked||blocked||closed&&!reason.trim()} onClick={()=>void submit()}>{busy?'正在入库…':chosen.length?'勾选入库':'一键入库'}</Button></div>
    {closed&&<label>闭店补录原因<input maxLength={500} value={reason} disabled={locked} onChange={e=>setReason(e.target.value)}/></label>}
   </>}
 </section>:null;
 return {toolbar,checkbox,working:busy||uncertain};
}
