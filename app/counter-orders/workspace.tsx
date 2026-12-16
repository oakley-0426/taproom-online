'use client';
import {useEffect,useState} from 'react';
import type {OrderTable} from '@/lib/table-order-types';
import {orderUrl,send,useQuery} from './client';
import Menu from './menu';
import TablePanel from './table-panel';
import Dialog from './dialog';

export default function CounterWorkspace({userId}:{userId:string}) {
  const [manage,setManage]=useState(false),[table,setTable]=useState<OrderTable|null>(null),[generation,refresh]=useState(0);
  const [input,setInput]=useState(''),[area,setArea]=useState(''),[importing,setImporting]=useState(false),[notice,setNotice]=useState('');
  const {data,error}=useQuery<{tables:OrderTable[]}>(orderUrl,generation);
  const tables=data?.tables||[],areas=Array.from(new Set(tables.map(t=>t.area)));
  const filtered=tables.filter(t=>(!area||t.area===area)&&t.name.toLowerCase().includes(input.trim().toLowerCase()));
  useEffect(()=>{const reload=()=>refresh(x=>x+1);window.addEventListener('taproom:refresh',reload);return()=>window.removeEventListener('taproom:refresh',reload);},[]);
  return <main className="co-workspace">{table?<TablePanel key={table.id} userId={userId} table={table} onBack={()=>{setTable(null);refresh(x=>x+1);}}/>:<>
    <div className="co-actions"><div className="co-tabs" aria-label="切换点单视图"><button aria-pressed={!manage} onClick={()=>setManage(false)}>桌号点单</button><button aria-pressed={manage} onClick={()=>setManage(true)}>商品管理</button></div>
      {!manage&&<button onClick={()=>{setNotice('');setImporting(true);}}>导入桌号</button>}</div>
    {manage?<Menu manage/>:<section className="co-card"><div className="co-heading"><h2>选择桌号</h2>{tables.length>0&&<small>已录入 {tables.length} 桌</small>}</div>
      {tables.length>0&&<div className="co-filters"><input type="search" aria-label="搜索桌号" placeholder="搜索桌号" value={input} onChange={e=>setInput(e.target.value)}/><select aria-label="桌号区域" value={area} onChange={e=>setArea(e.target.value)}><option value="">全部区域</option>{areas.map(a=><option key={a}>{a}</option>)}</select></div>}
      {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error} <button onClick={()=>refresh(x=>x+1)}>重试</button></p>}
      {!error&&!data&&<p role="status">正在读取桌号…</p>}{data&&!tables.length&&<p>尚未录入桌号。可从「导入桌号」添加门店清单。</p>}
      {data&&!!tables.length&&!filtered.length&&<p>没有匹配的桌号。</p>}
      {areas.map(a=>{const rows=filtered.filter(t=>t.area===a);return !!rows.length&&<section className="co-area" key={a}><h3>{a} <small>{rows.length} 桌</small></h3><div className="co-tables">{rows.map(t=><button key={t.id} data-open={t.open} onClick={()=>setTable(t)}><strong>{t.name}</strong><span>{t.open?'已挂单':'空桌'}</span></button>)}</div></section>;})}
    </section>}
    {importing&&<ImportTables onClose={()=>setImporting(false)} onDone={added=>{setNotice('本次新增 '+added+' 桌');setImporting(false);refresh(x=>x+1);}}/>}
  </>}</main>;
}
function ImportTables({onClose,onDone}:{onClose:()=>void;onDone:(added:number)=>void}) {
  const [input,setInput]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function submit() {
    setError('');
    try{
      const tables=input.trim().split(/\r?\n/).map((row,i)=>{
        const cells=row.split('\t').map(s=>s.trim());
        if(cells.length!==2||cells.some(c=>!c))throw Error('第 '+(i+1)+' 行应包含区域和桌号两列');
        return {area:cells[0],name:cells[1]};
      });
      setBusy(true);const result=await send<{added:number}>(orderUrl,{action:'importTables',tables});onDone(result.added);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <Dialog title="分批导入桌号" onClose={onClose} busy={busy}><form onSubmit={e=>{e.preventDefault();void submit();}}>
    <label>区域和桌号<textarea autoFocus required rows={8} value={input} placeholder={'外摆区\t外摆01'} onChange={e=>setInput(e.target.value)}/></label>
    <small>从表格复制区域、桌号两列，每行一桌，不含表头；已有桌号会按区域和原名去重。</small>
    {error&&<p role="alert">{error}</p>}<button className="co-primary" disabled={busy}>{busy?'正在导入…':'导入桌号'}</button></form></Dialog>;
}
