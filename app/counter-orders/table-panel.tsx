'use client';
import {useEffect,useRef,useState} from 'react';
import type {OrderTable,TableOrder,OrderLine,OrderAllocation} from '@/lib/table-order-types';
import {money,orderUrl,RequestError,send,useQuery,type BasketItem} from './client';
import Menu from './menu';
import Checkout from './checkout';
import Dialog from './dialog';

type RequestBody={requestId:string;action:'add'|'cancel'|'close';tableId:string;orderId:string|null;revision:number;items?:Pick<BasketItem,'productId'|'skuId'|'quantity'|'unitPriceCents'>[];lineId?:string;quantity?:number;payments?:{payer:string;items:OrderAllocation[]}[]};
type Draft={items:BasketItem[];pending:RequestBody|null;orderId:string|null};
const blank:Draft={items:[],pending:null,orderId:null};

export default function TablePanel({userId,table,onBack}:{userId:string;table:OrderTable;onBack:()=>void}) {
  const [generation,refresh]=useState(0),[notice,setNotice]=useState(''),[error,setError]=useState('');
  const [target,setTarget]=useState<OrderLine|null>(null),[cancelQty,setCancelQty]=useState('1'),[checkout,setCheckout]=useState(false);
  const [draft,setDraft]=useState<Draft>(blank),[ready,setReady]=useState(false),[busy,setBusy]=useState(false);
  const lock=useRef(false),storageKey='counter-order:'+userId+':'+table.id;
  const {data,error:loadError}=useQuery<{order:TableOrder|null;lastClosed:TableOrder|null}>(orderUrl+'?tableId='+encodeURIComponent(table.id),generation);
  const order=data?.order,receipt=data?.lastClosed;
  useEffect(()=>{
    try{
      const stored=sessionStorage.getItem(storageKey);
      if(stored){const parsed=JSON.parse(stored) as Draft;if(Array.isArray(parsed.items)){setDraft(parsed);setNotice('已恢复本桌未完成操作');}}
    }catch{setError('无法恢复本桌草稿，请核对后重新点单。');}
    setReady(true);
    const reload=()=>{if(!lock.current)refresh(n=>n+1);};
    window.addEventListener('taproom:refresh',reload);
    return ()=>window.removeEventListener('taproom:refresh',reload);
  },[storageKey]);
  function save(next:Draft){
    try{if(next.items.length||next.pending)sessionStorage.setItem(storageKey,JSON.stringify(next));else sessionStorage.removeItem(storageKey);}
    catch{setError('浏览器未能保存草稿，请在当前页面完成操作。');}
    setDraft(next);
  }
  async function execute(body:RequestBody){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');setNotice('');setCheckout(false);setTarget(null);
    save({...draft,pending:body});
    try{
      await send<{order:TableOrder}>(orderUrl,body);
      save(body.action==='add'?blank:{...draft,pending:null});
      setNotice(({add:'已提交本桌点单',cancel:'已撤销所选数量',close:'本桌已结单，第三方收款待确认'})[body.action]);refresh(n=>n+1);
    }catch(e){
      const failed=e instanceof RequestError&&e.status>=400&&e.status<500;
      if(failed){save({...draft,pending:null});refresh(n=>n+1);}
      setError(failed?(e as Error).message:'未能确认提交结果。请重试上次操作，系统会核对同一笔请求。');
    }finally{lock.current=false;setBusy(false);}
  }
  const locked=busy||!!draft.pending||!ready;
  function action(fields:Pick<RequestBody,'action'>&Partial<RequestBody>) {
    if(locked||!data)return;
    void execute({...fields,requestId:crypto.randomUUID(),tableId:table.id,orderId:order?.id||null,revision:order?.revision||0});
  }
  function add(item:BasketItem) {
    const items=[...draft.items];
    const index=items.findIndex(i=>i.productId===item.productId&&i.skuId===item.skuId&&i.unitPriceCents===item.unitPriceCents);
    if(index<0)items.push(item);else items[index]={...items[index],quantity:items[index].quantity+item.quantity};
    save({...draft,items,orderId:draft.items.length?draft.orderId:order?.id||null});setError('');
  }
  function submitBasket() {
    if(draft.orderId!==(order?.id||null)&&!window.confirm('本桌挂单已经变化，确认将待提交明细加入当前桌单？'))return;
    action({action:'add',items:draft.items.map(({productId,skuId,quantity,unitPriceCents})=>({productId,skuId,quantity,unitPriceCents}))});
  }
  function editQty(index:number,quantity:number) {
    const items=draft.items.map((v,j)=>j===index?{...v,quantity}:v);
    save({...draft,items});
  }
  return <><div className="co-actions"><button disabled={busy} onClick={onBack}>← 选择其他桌号</button><div><small>{table.area}</small> <strong>{table.name}</strong></div></div>
    {notice&&<p className="co-message" role="status">{notice}</p>}{error&&<p className="co-message" role="alert">{error}</p>}
    {draft.pending&&<div className="co-message"><span>{busy?'正在提交…':'上次提交结果待核对'}</span> <button disabled={busy} onClick={()=>{if(draft.pending)void execute(draft.pending);}}>重试上次操作</button></div>}
    <div className="co-columns"><section className="co-card"><div className="co-heading"><h2>本桌明细</h2><button disabled={busy} onClick={()=>refresh(x=>x+1)}>刷新</button></div>
      {loadError&&<p role="alert">{loadError}</p>}{!loadError&&!data&&<p role="status">正在读取桌单…</p>}
      {data&&!order&&<p>本桌暂无挂单。</p>}
      {order&&<>{order.lines.map(l=><article key={l.id} className="co-line">
        <div className="co-heading"><strong>{l.name}</strong><b>{money((l.quantity-l.cancelled)*l.unitPriceCents)}</b></div>
        <small>{l.spec} · {money(l.unitPriceCents)} × {l.quantity-l.cancelled}{l.cancelled>0&&' · 已撤 '+l.cancelled+' 份'}</small>
        {l.quantity>l.cancelled&&<button disabled={locked} onClick={()=>{setTarget(l);setCancelQty('1');}}>撤单</button>}
      </article>)}<div className="co-total">本桌应收 <b>{money(order.totalCents)}</b></div><button className="co-primary" disabled={locked||!!draft.items.length} onClick={()=>setCheckout(true)}>结单与分账</button></>}
      {!!draft.items.length&&<section className="co-basket"><h3>待提交明细</h3>{draft.items.map((item,i)=><article className="co-line" key={i}>
        <strong>{item.name}</strong><small>{item.spec} · {money(item.unitPriceCents)}</small>
        <div className="co-row"><label>数量<input type="number" min="1" max="99" aria-label={item.name+' 待提交数量'} disabled={locked} value={item.quantity||''} onChange={e=>editQty(i,Number(e.target.value))}/></label>
        <button disabled={locked} onClick={()=>save({...draft,items:draft.items.filter((_,j)=>j!==i)})}>移除</button><b>{money(item.unitPriceCents*item.quantity)}</b></div>
      </article>)}<div className="co-total">本次加单 <b>{money(draft.items.reduce((n,i)=>n+i.quantity*i.unitPriceCents,0))}</b></div>
        <button disabled={!data||locked||draft.items.some(i=>i.quantity<1||i.quantity>99||!Number.isSafeInteger(i.quantity))} className="co-primary" onClick={submitBasket}>提交点单</button>
      </section>}
      {receipt&&<details className="co-receipt"><summary>最近一次结单 · {money(receipt.totalCents)}</summary>
        {receipt.lines.filter(l=>l.quantity>l.cancelled).map(l=><p key={l.id}>{l.name} · {l.spec} × {l.quantity-l.cancelled}　{money((l.quantity-l.cancelled)*l.unitPriceCents)}</p>)}
        {receipt.payments.map((p,i)=><div className="co-line" key={i}><strong>{p.payer}　{money(p.sumCents)}</strong>{p.items.map(it=>{const l=receipt.lines.find(l=>l.id===it.lineId);return <small key={it.lineId}>{l?.name} · {l?.spec} × {it.quantity}</small>;})}</div>)}
        <small>已结单 · 第三方收款待确认</small>
      </details>}
    </section><div className="co-menu-wrap" inert={locked||!data}><Menu onAdd={add}/></div></div>
    {target&&order&&<Dialog title="撤销已点明细" onClose={()=>setTarget(null)}><form onSubmit={e=>{e.preventDefault();action({action:'cancel',lineId:target.id,quantity:Number(cancelQty)});}}>
      <strong>{target.name} · {target.spec}</strong><label>撤单数量<input autoFocus type="number" required min="1" max={target.quantity-target.cancelled} value={cancelQty} onChange={e=>setCancelQty(e.target.value)}/></label>
      <span>扣减应收 {money(Number(cancelQty)*target.unitPriceCents)}</span><button className="co-primary" disabled={locked}>确认撤单</button>
    </form></Dialog>}
    {checkout&&order&&<Checkout order={order} onClose={()=>setCheckout(false)} onSubmit={payments=>action({action:'close',payments})}/>}
  </>;
}
