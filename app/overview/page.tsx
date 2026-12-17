'use client';

import {useEffect, useState} from 'react';
import {CalendarDays,ChevronDown,RefreshCw} from 'lucide-react';
import SystemPageFrame from '../system-page-frame';
import type {Overview,LiveSlot} from '@/lib/overview';
import {Kpis,Trend,Attention,Details,Resources} from './metrics';
import {stamp} from './format';
import {LiveBoards} from './live';
import './overview.css';

const ranges=[['current','当前营业日'],['last','上个营业日'],['week','近 7 日'],['thirty','近 30 日'],['month','本月'],['custom','自定义']];
const dateLabel=(s:string)=>Number(s.slice(5,7))+'月'+Number(s.slice(8,10))+'日';
type Selection={range:string;start?:string;end?:string};

function Dashboard() {
  const [selection,setSelection]=useState<Selection>({range:'current'});
  const [data,setData]=useState<Overview|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [custom,setCustom]=useState(false);
  const [detail,setDetail]=useState<LiveSlot|'margin'|'ranking'|'sync'|null>(null);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    let disposed=false, request:AbortController|undefined;
    const clear=()=>{request?.abort();setData(null);setDetail(null);setCustom(false);};
    const load=async()=>{
      if(document.hidden||disposed)return;
      request?.abort();
      const ctrl=new AbortController();
      request=ctrl;
      setLoading(true);setError('');
      try {
        const r=await fetch('/api/overview?'+new URLSearchParams(selection),{cache:'no-store',signal:ctrl.signal});
        const body=await r.json();
        if(disposed||ctrl.signal.aborted)return;
        if(!r.ok) {clear();setError(body.message||'暂时无法查看经营概况');setLoading(false);return;}
        setData(body);setLoading(false);
      } catch {
        if(disposed||ctrl.signal.aborted)return;
        clear();setLoading(false);setError('暂时无法连接，请检查网络后重试。');
      }
    };
    const restore=()=>document.hidden?clear():void load();
    const refresh=()=>{setDetail(null);void load();};
    const tick=window.setInterval(()=>{if(!document.querySelector('.ov-dialog[open]'))void load();},120000);
    void load();
    document.addEventListener('visibilitychange',restore);
    window.addEventListener('taproom:account-ended',clear);
    window.addEventListener('pagehide',clear);
    window.addEventListener('pageshow',restore);
    window.addEventListener('taproom:refresh',refresh);
    return ()=>{
      disposed=true;request?.abort();clearInterval(tick);
      document.removeEventListener('visibilitychange',restore);
      window.removeEventListener('taproom:account-ended',clear);
      window.removeEventListener('pagehide',clear);
      window.removeEventListener('pageshow',restore);
      window.removeEventListener('taproom:refresh',refresh);
    };
  },[selection,reload]);
  const choose=(next:Selection)=>{setCustom(false);setData(null);setError('');setLoading(true);setSelection(next);};
  const period=data?.period;
  return <main className="ov" aria-label="经营概况">
    <div className="ov-controls">
      <button type="button" className="ov-calendar" onClick={()=>setCustom(!custom)} aria-expanded={custom}>
        <CalendarDays size={17}/>{period ? (period.start===period.end?dateLabel(period.end):dateLabel(period.start)+' – '+dateLabel(period.end)):'选择日期'}<ChevronDown size={15}/>
      </button>
      <nav className="ov-ranges" aria-label="营业日范围">{ranges.map(([range,title])=>
        <button key={range} aria-pressed={selection.range===range} onClick={()=>range==='custom'?setCustom(!custom):choose({range})}>{title}</button>)}</nav>
      {data&&<button className="ov-sync" onClick={()=>setDetail('sync')} title="查看同步状态">
        <i data-warn={!data.cutoff.lastPayment || data.summary.partial}/>{loading?'刷新中…':data.cutoff.lastPayment?'收款至 '+stamp(data.cutoff.lastPayment):'等待有赞同步'}</button>}
    </div>
    {custom&&<form className="ov-dates" onSubmit={e=>{
      e.preventDefault();const fields=new FormData(e.currentTarget);
      choose({range:'custom',start:String(fields.get('start')),end:String(fields.get('end'))});
    }}>
      <label>开始<input name="start" type="date" required max={period?.today} defaultValue={period?.start||selection.start}/></label>
      <label>结束<input name="end" type="date" required max={period?.today} defaultValue={period?.end||selection.end}/></label>
      <button type="submit">查看</button><button type="button" onClick={()=>setCustom(false)}>取消</button>
    </form>}
    {error?<section className="ov-panel ov-message"><p role="alert">{error}</p>
      <button type="button" onClick={()=>setReload(n=>n+1)}><RefreshCw size={14}/>重新读取</button>
      <button type="button" onClick={()=>choose({range:'current'})}>返回当前营业日</button></section>:
      !data?<section className="ov-panel ov-message" role="status">正在核对销售和在枪记录…</section>:
      <>
        <Kpis data={data} open={()=>setDetail('margin')}/>
        <LiveBoards data={data} open={setDetail}/>
        <div className="ov-mid"><Trend data={data} choose={d=>choose({range:'custom',start:d,end:d})}/><Attention data={data}/></div>
        <Resources data={data} open={()=>setDetail('ranking')}/>
        {detail&&<Details data={data} selected={detail} close={()=>setDetail(null)}/>}
      </>}
  </main>;
}

export default function OverviewPage() {
  return <SystemPageFrame page="overview" title="经营概况"><Dashboard/></SystemPageFrame>;
}
