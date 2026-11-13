'use client';
import { useEffect, useRef, useState } from 'react';
import type { Store } from '@/lib/domain';
import type { Permission } from '@/lib/permissions';
import type { PurchaseOrderGroup } from '@/lib/purchase-orders';
import { useUnsavedChanges } from './use-unsaved-changes';
import BookingDefinitionCheck from './booking-definition-check';
import BookingInvoicePayment from './booking-invoice-payment';
import './preorder-invoice.css';

type Allocation = { purchaseId: string; quantity: number; amountCents: number };
type InvoiceRow = { id: string; name: string; liters: number; quantity: number; amountCents: number; confirmAlias?: boolean; allocations: Allocation[] };
type Invoice = { id: string; version: number; name: string; rows: InvoiceRow[]; status: string; attachmentUrl: string; instanceCode?: string; warning?: string; message?: string; payments?: unknown[] };
type Capability = {ready: boolean; message: string};
type Props = {
  state: Store; me: { id: string; permissions: Permission[] }; orders: PurchaseOrderGroup[];
  purchaseIds: string[]; onClose: () => void; onSaved: () => void;
};
const endpoint = '/api/procurement/booking-invoices';
const labels: Record<string,string> = { draft: '待核对', matched: '已核对', submitting: '提交中', unknown: '提交结果待查询', failed: '提交失败', submitted: '审批中', approved: '审批通过', rejected: '审批拒绝', canceled: '已撤销' };
const money = (cents: number | null | undefined) => cents == null ? '待补' : '¥' + (cents / 100).toFixed(2);
const normalized = (val: string) => val.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const newRow = (): InvoiceRow => ({ id: crypto.randomUUID(), name: '', liters: 0, quantity: 0, amountCents: 0, allocations: [] });

function Amount({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [display, setDisplay] = useState(value ? (value / 100).toFixed(2) : '');
  useEffect(() => { setDisplay(old => Math.round(Number(old)*100) === value ? old : value ? (value / 100).toFixed(2) : ''); }, [value]);
  return <input aria-label={label} inputMode="decimal" value={display} onChange={e => {
    const next = e.target.value;
    if (/^\d{0,9}(?:\.\d{0,2})?$/.test(next)) { setDisplay(next); onChange(Math.round((Number(next)||0)*100)); }
  }}/>;
}

export default function PreorderInvoiceWorkbench({ state, me, orders, purchaseIds, onClose, onSaved }: Props) {
  const lines = orders.flatMap(o => o.lines.map(l => ({ ...l, orderNumber: o.number })));
  const chosen = lines.filter(l => purchaseIds.includes(l.purchaseId));
  const supplierId = chosen[0]?.supplierId;
  const allowed = chosen.length > 0 && !!supplierId && chosen.every(l => l.supplierId === supplierId) && me.permissions.includes('purchase.pay');
  const dialog = useRef<HTMLDialogElement>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoice, active] = useState<Invoice | null>(null);
  const [rows, editRows] = useState<InvoiceRow[]>([]);
  const [cap, setCap] = useState<Capability | null>(null);
  const [expanded, expand] = useState(false);
  const [message, notify] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [attempt, retry] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const dirty = !!invoice && JSON.stringify(rows) !== JSON.stringify(invoice.rows);
  useUnsavedChanges(dirty, busy, '付款单核对');
  function mayLeave() { return !busy && window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})); }
  function close() { if (mayLeave()) onClose(); }
  function choose(next: Invoice) { active(next); editRows(structuredClone(next.rows)); notify(next.warning || ''); }
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    if (!allowed) { setLoading(false); return; }
    const c = new AbortController();
    setLoading(true);
    fetch(endpoint + '?supplierId=' + encodeURIComponent(supplierId!), { cache: 'no-store', signal: c.signal })
      .then(async r => { const data = await r.json(); if (!r.ok) throw Error(data.message || data.error || '付款单读取失败'); return data; })
      .then(data => { if(!c.signal.aborted){setInvoices(data.invoices); active(current => current ? data.invoices.find((doc: Invoice) => doc.id===current.id)||current : null); setCap(data.capability); notify('');} })
      .catch(e => { if (!c.signal.aborted) notify(e.message); })
      .finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [supplierId, allowed, attempt]);
  async function mutate(action: 'upload' | 'saveDraft' | 'save' | 'submit' | 'refresh') {
    if (!allowed || lock.current) return;
    lock.current = true; setBusy(true); notify('');
    try {
      let init: RequestInit;
      if (action === 'upload') {
        if (!file) throw Error('请选择付款单原件');
        const data = new FormData(); data.set('file',file); data.set('supplierId',supplierId!);
        init = { method: 'POST', body: data };
      } else {
        if (!invoice) return;
        init = { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify({
          action, id: invoice.id, version: invoice.version, ...(action.startsWith('save') ? { rows } : {})
        }) };
      }
      const response = await fetch(endpoint, init);
      const data = await response.json();
      if (!response.ok) throw Error(data.message || data.error || '办理失败，请重试');
      const next: Invoice = data.invoice;
      choose(next); setInvoices(old => [next, ...old.filter(i => i.id !== next.id)]);
      notify(data.warning || next.message || next.warning || ({ upload: '已保存原件，请逐行核对。', saveDraft: '核对草稿已保存。', save: '匹配已保存，可以提交审批。', submit: labels[next.status], refresh: labels[next.status] }[action]));
      onSaved();
    } catch (e) { notify(e instanceof Error ? e.message : '网络异常，请重试'); }
    finally { setBusy(false); lock.current = false; }
  }
  const sameSupplier = lines.filter(l => l.supplierId === supplierId);
  const aliases = new Map<string, Set<string>>();
  const lineById = new Map(sameSupplier.map(line => [line.purchaseId,line]));
  for (const doc of invoices) {
    if (doc.status === 'draft') continue;
    for (const row of doc.rows.filter(row => row.confirmAlias)) {
      for (const allocation of row.allocations) {
        const line = lineById.get(allocation.purchaseId);
        if (line && line.liters === row.liters) {
          const names = aliases.get(line.beerId) || new Set<string>();
          names.add(normalized(row.name)); aliases.set(line.beerId,names);
        }
      }
    }
  }
  const editable = !!invoice && !invoice.payments?.length && ['draft','matched','failed'].includes(invoice.status);
  const change = (index: number, patch: Partial<InvoiceRow>) => editRows(prev => prev.map((r,i) => i === index ? { ...r, ...patch } : r));
  const complete = rows.length > 0 && rows.every(r => r.name.trim() && r.quantity > 0 && r.amountCents > 0 && r.allocations.every(a => a.purchaseId && a.quantity > 0 && a.amountCents > 0) && r.allocations.reduce((s,a) => s+a.quantity,0)===r.quantity && r.allocations.reduce((s,a) => s+a.amountCents,0)===r.amountCents);
  const relevant = (i: Invoice) => i.rows.some(r => r.allocations.some(a => purchaseIds.includes(a.purchaseId)));
  return <dialog ref={dialog} className="booking-invoice" aria-labelledby="booking-invoice-title" onCancel={e => {e.preventDefault();close();}}>
    <header><div><small>{chosen[0]?.supplierName}</small><h2 id="booking-invoice-title">供应商付款单</h2></div><button type="button" disabled={busy} onClick={close}>关闭</button></header>
    {!allowed ? <p role="alert">请选择同一家供应商的明细，并使用有采购付款权限的账号。</p> : <>
    <p>已选 {chosen.length} 条订购明细 · 标签价待付 {money(chosen.some(l => l.estimateCents == null) ? null : chosen.reduce((s,l) => s+(l.estimateCents||0),0))}</p>
    <fieldset disabled={busy || loading}><legend>付款单原件</legend>
      <label>选择原件（图片或 PDF，最多 5 MiB）<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e => setFile(e.target.files?.[0]||null)}/></label>
      <button type="button" disabled={!file} onClick={() => {if (mayLeave()) void mutate('upload');}}>上传付款单</button>
      {!!invoices.length && <label>查看已上传的付款单<select value={invoice?.id||''} onChange={e => {
        const doc = invoices.find(i => i.id===e.target.value);
        if (doc && (mayLeave())) choose(doc);
      }}><option value="" disabled>选择原件或既有申请</option>{[...invoices].sort((a,b)=>Number(relevant(b))-Number(relevant(a))).map(i => <option key={i.id} value={i.id}>{relevant(i)?'所选明细 · ':''}{i.name} · {labels[i.status] || i.status}</option>)}</select></label>}
    </fieldset>
    {loading && <p role="status">正在读取付款单…</p>}
    {!loading && !cap && <button type="button" onClick={()=>retry(attempt+1)}>重新读取</button>}
    {cap && <BookingDefinitionCheck/>}
    {invoice && <section><div className="booking-invoice-reference"><a href={invoice.attachmentUrl} target="_blank" rel="noopener noreferrer">查看原件 · {invoice.name}</a><strong>{labels[invoice.status] || invoice.status}</strong>{invoice.instanceCode && <small>飞书实例 {invoice.instanceCode}</small>}</div>
      <label className="booking-expand"><input type="checkbox" checked={expanded} onChange={e=>expand(e.target.checked)}/>展开同供应商其他待付明细</label>
      {rows.map((r,idx) => {
        const candidates = sameSupplier.filter(l=> chosen.some(c=>c.purchaseId===l.purchaseId) || r.allocations.some(a=>a.purchaseId===l.purchaseId) || expanded && l.ordered-l.cancelled-l.settled>0);
        const matches = candidates.filter(l=> r.liters>0 && r.liters===l.liters && (aliases.get(l.beerId)?.has(normalized(r.name)) || [l.beerName,state.beers.find(b=>b.id===l.beerId)?.catalog?.['5']].some(n=>n && normalized(n)===normalized(r.name))));
        const setAlloc = (aidx: number, patch: Partial<Allocation>) => change(idx,{allocations:r.allocations.map((a,i)=>i===aidx?{...a,...patch}:a)});
        return <fieldset disabled={busy || !editable} key={r.id}><legend>单据第 {idx+1} 行</legend>
          <label>原件酒名<input value={r.name} maxLength={200} onChange={e=>change(idx,{name:e.target.value})}/></label>
          <div className="booking-invoice-values"><label>容量（L）<input type="number" min="0" step="any" value={r.liters||''} onChange={e=>change(idx,{liters:Number(e.target.value)})}/></label><label>单据桶数<input type="number" min="1" value={r.quantity||''} onChange={e=>change(idx,{quantity:Number(e.target.value)})}/></label><label>行金额（元）<Amount value={r.amountCents} label="单据行金额" onChange={n=>change(idx,{amountCents:n})}/></label></div>
          {!!matches.length && <small>{matches.length===1?'名称和规格相符，请核对原订日期':'同款同规格有多次预订，请选择具体原单'}</small>}
          {r.allocations.map((a,ai)=>{
            const l=sameSupplier.find(line=>line.purchaseId===a.purchaseId);
            return <div className="booking-invoice-allocation" key={ai}><label>分配到原订明细<select value={a.purchaseId} onChange={e=>setAlloc(ai,{purchaseId:e.target.value})}><option value="">选择具体订购行</option>{candidates.map(l=><option key={l.purchaseId} value={l.purchaseId}>{matches.includes(l)?'名称规格符合 · ':''}{l.orderNumber} · {l.beerName} · {l.liters}L · {l.orderDate} · 预计 {l.expectedArrival||'待补'} · {l.ordered}桶</option>)}</select></label>
            {l && <small>原订 {l.ordered} 桶 · 标签单价 ¥{l.labelPrice||'待补'} · 折后单价 {l.purchaseCost?'¥'+l.purchaseCost:'待补'} · 预计待付 {money(l.estimateCents)}</small>}
            <div className="booking-invoice-values"><label>分配桶数<input type="number" min="1" value={a.quantity||''} onChange={e=>setAlloc(ai,{quantity:Number(e.target.value)})}/></label><label>申请金额（元）<Amount value={a.amountCents} label="分配申请金额" onChange={n=>setAlloc(ai,{amountCents:n})}/></label>
            {editable && <button type="button" onClick={()=>change(idx,{allocations:r.allocations.filter((_,i)=>i!==ai)})}>移除分配</button>}</div></div>;
          })}
          {(editable || r.confirmAlias) && <label className="booking-expand"><input type="checkbox" checked={!!r.confirmAlias} onChange={e=>change(idx,{confirmAlias:e.target.checked})}/>确认该供应商的此名称是所选酒款的别名</label>}
          {editable && <div className="booking-invoice-actions"><button type="button" onClick={()=>change(idx,{allocations:[...r.allocations,{purchaseId:matches.length===1&&!r.allocations.length?matches[0].purchaseId:'',quantity:Math.max(0,r.quantity-r.allocations.reduce((s,a)=>s+a.quantity,0)),amountCents:Math.max(0,r.amountCents-r.allocations.reduce((s,a)=>s+a.amountCents,0))}]})}>关联订购明细</button><button type="button" onClick={()=>editRows(rows.filter((_,i)=>i!==idx))}>移除此行</button></div>}
        </fieldset>;
      })}
      {editable && <button type="button" disabled={busy} onClick={()=>editRows([...rows,newRow()])}>添加单据行</button>}
      <p><strong>本次申请合计 {money(rows.reduce((s,r)=>s+r.allocations.reduce((a,v)=>a+v.amountCents,0),0))}</strong></p>
      <div className="booking-invoice-actions">{editable && <><button type="button" disabled={busy} onClick={()=>void mutate('saveDraft')}>保存待核对</button><button type="button" disabled={busy || !complete} onClick={()=>void mutate('save')}>确认逐行匹配</button></>}
      {['matched','failed','submitting','unknown'].includes(invoice.status) && !invoice.payments?.length && <button type="button" disabled={busy || dirty || !cap?.ready} onClick={()=>void mutate('submit')}>{['submitting','unknown'].includes(invoice.status)?'查询并重试原申请':'提交飞书付款审批'}</button>}
      {['submitted','submitting','unknown'].includes(invoice.status) && <button type="button" disabled={busy} onClick={()=>void mutate('refresh')}>查询原审批进度</button>}</div>
      {invoice.message && <p>{invoice.message}</p>}
      {cap && !cap.ready && <p>{cap.message}</p>}
      {invoice.status!=='draft' && <BookingInvoicePayment invoiceId={invoice.id} onSaved={()=>{onSaved();retry(n=>n+1);}}/>}
    </section>}</>}
    {message && <p role="status" className="booking-invoice-message">{message}</p>}
  </dialog>;
}

