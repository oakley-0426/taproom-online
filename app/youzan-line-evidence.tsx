'use client';

import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

import type { ReviewEditState } from './youzan-product-mappings';

type EditStateHandler = (state: ReviewEditState) => void;
type Evidence = {orderedAt:string|null; precision:'minute'|'second'|null; poured:number|null; basis:string};
type Line = {key:string; orderId:string; lineId:string; title:string; sku:string; quantity:number; version:number; fingerprint:string; needsTime:boolean; needsPoured:boolean; existing:Evidence|null; stale:boolean};
type Result = {day:string; lines:Line[]};
function Editor({day,line,done,cancel,refresh,onEditState}:{day:string;line:Line;done:()=>void;cancel:()=>void;refresh:()=>void;onEditState?:EditStateHandler}) {
  const prior=line.existing;
  const [stamp,setStamp]=useState('');
  const [precision,setPrecision]=useState<'minute'|'second'>(prior?.precision||'minute');
  const [quantity,setQuantity]=useState('');
  const [basis,setBasis]=useState('');
  const [verified,setVerified]=useState(false),[clear,setClear]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
  let orderedAt:string|null=null;
  if(stamp) orderedAt=stamp.slice(0,16).replace('T',' ')+':'+(precision==='second' ? stamp.slice(17,19)||'00' : '00');
  const poured=quantity===''?null:Number(quantity);
  const valid=basis.trim().length>=2 && basis.trim().length<=180 && (clear || ((orderedAt!==null || poured!==null) && (!orderedAt || verified) &&
    (poured===null || (Number.isInteger(poured) && poured>=0 && poured<=line.quantity))));
  async function submit(){
    if(!valid || busy || conflict) return;
    setBusy(true);setError('');onEditState?.('saving');
    try{
      const response=await fetch('/api/reports/youzan/evidence?day='+encodeURIComponent(day),{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(clear ? {day,key:line.key,version:line.version,fingerprint:line.fingerprint,clear:true,basis:basis.trim()} : {day,key:line.key,version:line.version,fingerprint:line.fingerprint,orderedAt,precision:orderedAt?precision:null,poured,basis:basis.trim(),singleEvent:!!orderedAt&&verified})});
      const result=await response.json().catch(()=>null);
      if(!response.ok){setConflict(response.status===409);throw new Error(result?.error||'保存核对记录失败，请重试。');}
      done();
    }catch(cause){onEditState?.('editing');setError(cause instanceof Error?cause.message:'网络中断，请重试。');}
    finally{setBusy(false);}
  }
  return <div className="yz-map-editor">
    <p className="muted">按原始点酒记录或出杯凭据填写可确认的项目。留空的项目沿用已有核对记录。</p>
    {(prior || line.stale) && <label className="checkline"><input type="checkbox" checked={clear} disabled={busy} onChange={e=>setClear(e.target.checked)}/>撤销本行此前核对的时间与杯数</label>}
    {!clear && line.needsTime && <><label>点酒时间（北京时间）<Input type="datetime-local" value={stamp} step={precision==='second'?1:60} disabled={busy} onChange={e=>{setStamp(e.target.value);setVerified(false);}}/></label>
    {stamp && <>
      <label>原始记录的时间精度<select disabled={busy} value={precision} onChange={e=>{const value=e.target.value as typeof precision;setPrecision(value);if(value==='minute')setStamp(stamp.slice(0,16));setVerified(false);}}><option value="minute">精确到分钟</option><option value="second">精确到秒</option></select></label>
      <label className="checkline"><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/>已核实本商品行的全部杯数来自这一次点酒</label>
    </>}
    </>}
    {!clear && line.needsPoured && <label>已核实出杯数<Input type="number" min="0" max={line.quantity} step="1" disabled={busy} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
    }
    <label>核对依据（2–180 字）<Input disabled={busy} maxLength={180} value={basis} placeholder="如当班点酒小票及出杯记录" onChange={e=>setBasis(e.target.value)}/></label>
    <div className="yz-map-actions"><Button type="button" disabled={!valid||busy||conflict} onClick={()=>void submit()}>{busy?'正在保存…':clear?'确认撤销并记录依据':'保存核对记录'}</Button><Button type="button" disabled={busy} variant="outline" onClick={cancel}>取消</Button></div>
    {error && <div className="youzan-hint youzan-error" role="alert">{error}{conflict && <Button type="button" variant="outline" onClick={refresh}>读取最新明细</Button>}</div>}
  </div>;
}

export default function YouzanLineEvidence({day, onSaved, embedded = false, initialQuery = '', initialOrderId, initialLineId, onEditState}: {
  day: string; onSaved: () => void; embedded?: boolean; initialQuery?: string;
  initialOrderId?: string; initialLineId?: string; onEditState?: EditStateHandler;
}){
  const [target, setTarget] = useState(initialOrderId ? {orderId: initialOrderId, lineId: initialLineId} : null);
  const [open,setOpen]=useState(embedded),[data,setData]=useState<Result|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [attempt,setAttempt]=useState(0),[editing,setEditing]=useState(''),[limit,setLimit]=useState(20),[query,setQuery]=useState(initialOrderId ? '' : initialQuery);
  function edit(key: string) {
    setEditing(key);
    onEditState?.(key ? 'editing' : 'idle');
  }
  function refresh(){edit('');setAttempt(n=>n+1);}
  function saved(){setNotice('核对记录已保存。');refresh();onSaved();}
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    async function load(){
      setData(null);setError('');
      try{
        const response=await fetch('/api/reports/youzan/evidence?day='+encodeURIComponent(day),{cache:'no-store',signal:controller.signal});
        const body=await response.json().catch(()=>null);
        if(!response.ok || body?.day!==day || !Array.isArray(body?.lines))throw new Error(body?.error||'暂时无法读取待核对明细。');
        if(!controller.signal.aborted)setData(body);
      }catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'读取失败。');}
    }
    void load();return()=>controller.abort();
  },[day,open,attempt]);
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase('zh-CN');
  const search = normalize(query);
  const rows = (data?.lines || []).filter(line => (!target || (line.orderId === target.orderId && (!target.lineId || line.lineId === target.lineId))) &&
    [line.orderId, line.lineId, line.title, line.sku].some(value => value && normalize(value).includes(search)));
  const content = <>
      {notice && <p role="status">{notice}</p>}
      {error ? <div role="alert" className="youzan-hint youzan-error">{error}<Button type="button" variant="outline" onClick={refresh}>重新读取明细</Button></div>
      : !data ? <p role="status">正在读取明细…</p>
      : !data.lines.length ? <p>该营业日暂无需要核对的订单行。</p> : <>
        {target ? <div className="yz-map-actions"><p>订单 {target.orderId}{target.lineId && ' · 明细 '+target.lineId}</p>
          <Button type="button" variant="outline" disabled={!!editing} onClick={()=>setTarget(null)}>查看全部明细</Button>
        </div> : <label>查找订单明细<Input type="search" disabled={!!editing} placeholder="订单号、商品或规格" value={query} onChange={e=>{setQuery(e.target.value);setLimit(20);}}/></label>}
        <ul className="yz-map-list">{rows.slice(0,limit).map(line=><li key={line.key}>
          <div className="yz-map-item"><div><strong>{line.title||'商品名称待核对'}</strong>{line.sku&&' · '+line.sku}
            <small>订单 {line.orderId} · 明细 {line.lineId} · 原单数量 {line.quantity}</small>
            <p>{[line.stale&&'原单已变更，需重新核对',line.needsTime&&!line.existing?.orderedAt&&'点酒时间待核对',line.needsPoured&&line.existing?.poured==null&&'出杯数待核对'].filter(Boolean).join(' · ')||'已核对'}</p>
            {line.existing && <p className="muted">{[line.existing.orderedAt && '原记录时间 '+line.existing.orderedAt,line.existing.poured!=null && '记录出杯 '+line.existing.poured+' 杯',line.existing.basis].filter(Boolean).join(' · ')}</p>}
          </div>{editing!==line.key && <Button type="button" variant="outline" disabled={!!editing} onClick={()=>{setNotice('');edit(line.key);}}>{line.existing?'复核记录':'填写依据'}</Button>}</div>
          {editing===line.key&&<Editor day={day} line={line} done={saved} refresh={refresh} cancel={()=>edit('')} onEditState={onEditState}/>}
        </li>)}</ul>
        {!rows.length&&<p>{target ? '所选行当前没有可维护的点酒时间或出杯记录。' : '未找到匹配的明细。'}</p>}
        {rows.length>limit&&<Button type="button" variant="outline" onClick={()=>setLimit(n=>n+20)}>查看更多明细</Button>}
      </>}
  </>;
  return embedded ? <div className="yz-mappings">{content}</div> :
    <details className="yz-mappings" onToggle={e=>{if(e.currentTarget.open)setOpen(true);}}>
      <summary>核对点酒时间与出杯数</summary>{open && content}
    </details>;
}
