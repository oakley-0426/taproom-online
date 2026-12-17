'use client';

import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {baseLineAmount} from '@/lib/order-base-edit';
import {purchaseAmountCents,lineUnitPrice} from '@/lib/paid-unit-price';
import type {Purchase} from '@/lib/procurement';
import {sendOrderAction,type OrderAttempt} from './order-action-client';
import {lineCheck} from './order-amount-entry';

type Props={item:Purchase;revision:number;actorId:string;orderId:string;
 onChange:(editing:boolean,sending:boolean,uncertain:boolean)=>void;onDone:(message:string,revision:number)=>void;onReload:()=>void};
const asMoney=(value:number|null)=>value===null?'':(value/100).toFixed(2);

export function SourceOrderLine({item,revision,actorId,orderId,onChange,onDone,onReload}:Props){
 const initial=baseLineAmount(item);
 const quoted=item.booking?.sourceKind==='seasonal-workbook'?purchaseAmountCents(item.booking.sourceQuotedPrice):null;
 const [count,setCount]=useState(String(item.count)),[liters,setLiters]=useState(String(item.liters));
 const [price,setPrice]=useState(lineUnitPrice(initial,item.count)),[amount,setAmount]=useState(asMoney(initial));
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),[stale,setStale]=useState(false);
 const pending=useRef<OrderAttempt|null>(null),sending=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const min=Math.max(1,(item.booking?.cancelled||0)+Math.max(item.receiptIds.length,item.booking?.settled||0,item.booking?.checkedQuantity||0));
 const validCount=Number.isInteger(+count)&&+count>=min&&+count<=100;
 const cents=purchaseAmountCents(amount);
 const check=validCount?lineCheck(amount,Number(count)):null;
 const issue=!validCount?'桶数应为 '+min+' 至 100 的整数。':!(+liters>0&&+liters<=1000)?'请填写有效的每桶容量。':
   initial!==null&&!price&&!amount?'已有进价，如需清空请使用编辑底单。':
   (price!==''||amount!=='')&&(!cents||!purchaseAmountCents(price))?'请填写正金额，最多两位小数。':'';
 const dirty=+count!==item.count||+liters!==item.liters||cents!==initial;
 useEffect(()=>{
  if(!dirty&&!busy&&!issue&&!stale&&!unknown)onChange(false,false,false);
 },[dirty,busy,issue,stale,unknown,onChange]);
 function change(){setError('');onChange(true,false,false);}
 function changeCount(text:string){
  change();setCount(text);
  const unit=purchaseAmountCents(price);
  if(unit!==null&&+text>0&&+text<=100&&Number.isInteger(+text))setAmount(asMoney(unit*Number(text)));
 }
 function changePrice(text:string){
  change();setPrice(text);
  const unit=purchaseAmountCents(text);
  setAmount(asMoney(unit===null||!validCount?null:unit*Number(count)));
 }
 function changeAmount(text:string){
  change();setAmount(text);setPrice(lineUnitPrice(purchaseAmountCents(text),Number(count)));
 }
 async function save(){
  if(sending.current||stale||!pending.current&&(!dirty||issue))return;
  if(!pending.current)pending.current={key:crypto.randomUUID(),input:{actorId,orderId,revision,action:'editLine',
   line:{purchaseId:item.id,beerId:item.beerId,count:Number(count),liters:Number(liters),lineAmountCents:cents}}};
  sending.current=true;setBusy(true);setError('');onChange(true,true,unknown);
  const result=await sendOrderAction(pending.current);
  if(!mounted.current)return;
  sending.current=false;setBusy(false);
  if(!result.ok){
   if(!result.unknown)pending.current=null;
   setError(result.message);setUnknown(result.unknown);setStale(result.stale);onChange(true,false,result.unknown);return;
  }
  pending.current=null;setUnknown(false);onChange(false,false,false);onDone(result.message,result.revision);
 }
 return <section className="source-order-line" aria-label="当前订购明细">
  <div><h3>订购信息</h3><small>{item.orderRef?.number||'当前明细'} · 已收 {item.receiptIds.length} 桶{item.booking?.cancelled?' · 已取消 '+item.booking.cancelled+' 桶':''}</small></div>
  <fieldset disabled={busy||unknown||stale}>
   <label>每桶进价（元）<input type="number" inputMode="decimal" placeholder="待补" step="0.01" min="0.01" value={price} onChange={e=>changePrice(e.target.value)}/></label>
   <label>订购桶数<input type="number" inputMode="numeric" min={min} step={1} max={100} value={count} disabled={!!item.sourceItem} onChange={e=>changeCount(e.target.value)}/></label>
   <label>每桶容量（L）<input type="number" inputMode="decimal" min="0.01" step="any" max={1000} value={liters} disabled={!!item.receiptIds.length||!!item.sourceItem} onChange={e=>{change();setLiters(e.target.value);}}/></label>
   <label>本款金额（元）<input type="number" inputMode="decimal" placeholder="待补" step="0.01" min="0.01" value={amount} onChange={e=>changeAmount(e.target.value)}/></label>
  </fieldset>
  {!!quoted&&<div className="source-order-quote"><span>飞书导入时采购价 ¥{asMoney(quoted)} / 桶</span>
   <Button type="button" variant="outline" size="sm" disabled={busy||unknown||stale||!validCount||purchaseAmountCents(price)===quoted} onClick={()=>changePrice(asMoney(quoted))}>带入进价</Button>
  </div>}
  {check&&<div className="order-amount-check" role="status">{check.text}</div>}
  <small>{item.receiptIds.length?'已收货的容量锁定，入库原价保留。库存估值按更正后的金额分摊。':'单价和金额可互算。'}保存只更新本款底单，不入库、不登记付款。</small>
  {(error||issue)&&<p role="alert">{error||issue}</p>}
  <div className="source-order-actions">
   {!busy&&!unknown&&(dirty||issue||error)&&<Button type="button" variant="outline" onClick={onReload}>{stale?'重新读取':'放弃修改'}</Button>}
   <Button type="button" disabled={busy||stale||!unknown&&(!dirty||!!issue)} onClick={()=>void save()}>{busy?'正在保存…':unknown?'重试原提交':'保存订购信息'}</Button>
  </div>
 </section>;
}
