'use client';

import {useEffect,useState} from 'react';
import type {MonthlyReport} from '@/lib/monthly-report';
import SystemPageFrame from '../system-page-frame';
import {Beers,Mix,type Drill} from './supply';
import MonthlyBoards from './boards';
import {Accounts,Stock} from './finance';
import {Metric,Notes,Table,hours,money,numeric,timestamp} from './display';
import './report.css';

const sections=['概览','品类','酒款与单桶','酒板','库存与备货','财务'] as const;
type Section=typeof sections[number];
function Review({supply}:{supply:MonthlyReport['supply']}){
  const cycles=new Map(supply.beers.map(b=>[JSON.stringify([b.beerId,b.liters]),b]));
  const review=supply.kegs.flatMap(keg=>{
    const cycle=cycles.get(JSON.stringify([keg.beerId,keg.liters]));
    if(!keg.active||!keg.complete||!cycle||cycle.priorMedian==null||keg.lifeHours<=cycle.priorMedian)return [];
    return [{keg,typical:cycle.priorMedian,samples:cycle.priorCount}];
  }).sort((a,b)=>(b.keg.lifeHours-b.typical)-(a.keg.lifeHours-a.typical));
  return <section className="mr-section"><h2>下月复盘</h2>{review.length?<><p className="mr-context">以下在枪桶的已知供应时长已超过同款同规格的历史售罄中位数。下次接桶前核对余量、备用桶和在途订单，再决定接续时间。</p><Table title="待核对接续时间" columns={['酒款与桶号','规格','已供应','历史中位数','历史样本']} rows={review.map(({keg,typical,samples})=>[keg.name+' · '+keg.id,numeric(keg.liters)+' L',hours(keg.lifeHours),hours(typical),samples+' 桶'])}/></>:<p className="mr-context">可核对的样本中暂无超过历史中位数的在枪桶。下次复盘时，可从酒款明细核对新增的正常售罄样本。</p>}</section>;
}

function Overview({report}:{report:MonthlyReport}){
  const {supply,finance,previous}=report;
  const unitChange=(current:number,prior:number,format:(n:number)=>string)=>{
    if(!previous.period.startVerified||!previous.period.endVerified||!report.period.startVerified||!report.period.endVerified)return '上月可核对部分 '+format(prior)+' · 边界待核对';
    const diff=current-prior;
    return '上月 '+format(prior)+' · '+(diff===0?'持平':(diff>0?'增加 ':'减少 ')+format(Math.abs(diff)));
  };
  return <section className="mr-section"><h2>本月概览</h2><p className="mr-context">上期参照 {previous.month}。{report.month===report.currentMonth?'本月统计至当前时刻。':''}{(!previous.period.startVerified||!previous.period.endVerified)?'上期营业月边界待核对，仅列可还原的数值。':''}</p><dl className="mr-grid mr-overview-grid">
    <Metric label="正常售罄" value={supply.finished+' 桶'} note={unitChange(supply.finished,previous.supply.finished,n=>numeric(n)+' 桶')}/>
    <Metric label="有效酒头小时" value={hours(supply.hours)} note={unitChange(supply.hours,previous.supply.hours,hours)}/>
    <Metric label="期末正在供应" value={supply.active+' 桶'} note={unitChange(supply.active,previous.supply.active,n=>numeric(n)+' 桶')}/>
    <Metric label="已知采购金额" value={money(finance.summary.orderedCents)} note={unitChange(finance.summary.orderedCents,previous.finance.summary.orderedCents,money)}/>
    <Metric label="已登记净付款" value={money(finance.summary.netPaidCents)} note={unitChange(finance.summary.netPaidCents,previous.finance.summary.netPaidCents,money)}/>
    <Metric label="期末已知待付款" value={money(finance.summary.outstandingCents)} note={finance.summary.unknownBalanceLines+' 行余额待核对'}/>
    </dl><p className="mr-context">本期涉及 {new Set(supply.kegs.map(k=>k.beerId)).size} 款酒、{supply.kegs.length} 桶。单桶记录待核对 {supply.incomplete} 桶。</p></section>;
}

function ReportReader(){
  const [selected,setSelected]=useState(''),[report,setReport]=useState<MonthlyReport|null>(null),[limitMonth,setLimitMonth]=useState(''),[error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [section,setSection]=useState<Section>('概览'),[drill,setDrill]=useState<Drill|null>(null),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let controller:AbortController|undefined,disposed=false;
    const clear=()=>{controller?.abort();setReport(null);setError('');};
    const load=async(keep=false)=>{
      if(keep){controller?.abort();setError('');}else clear();
      if(document.hidden||disposed)return;
      const current=new AbortController();
      controller=current;
      try{
        const query=selected?'?month='+encodeURIComponent(selected):'';
        const response=await fetch('/api/monthly-report'+query,{cache:'no-store',signal:current.signal});
        if(!response.ok){
          if(response.status===401||response.status===403)throw Error('当前账号无法查看经营月报，请重新核对登录身份。');
          throw Error('月报读取失败，请稍后重试。');
        }
        const data:MonthlyReport=await response.json();
        if(!disposed&&!current.signal.aborted){setReport(data);setLimitMonth(data.currentMonth);if(keep)setNotice(n=>n+' 月报已更新。');}
      }catch(cause){if(!disposed&&!current.signal.aborted)setError(cause instanceof TypeError?'无法连接服务器，请检查网络后重试。':cause instanceof Error?cause.message:'月报读取失败。');}
    };
    const onVisibility=()=>{if(document.hidden)clear();else void load();};
    const onRestore=(event:PageTransitionEvent)=>{if(event.persisted)void load();};
    const reload=()=>void load(), afterSave=()=>void load(true);
    void load();
    window.addEventListener('taproom:monthly-beer-saved',afterSave);window.addEventListener('taproom:refresh',reload);window.addEventListener('taproom:account-ended',clear);
    window.addEventListener('pagehide',clear);window.addEventListener('pageshow',onRestore);
    document.addEventListener('visibilitychange',onVisibility);
    return ()=>{disposed=true;controller?.abort();window.removeEventListener('taproom:monthly-beer-saved',afterSave);window.removeEventListener('taproom:refresh',reload);window.removeEventListener('taproom:account-ended',clear);window.removeEventListener('pagehide',clear);window.removeEventListener('pageshow',onRestore);document.removeEventListener('visibilitychange',onVisibility);};
  },[selected,attempt]);
  const selectMonth=(month:string)=>{if(!month||month===report?.month)return;setReport(null);setError('');setDrill(null);setNotice('');setSelected(month);};
  return <main className="mr-report"><div className="mr-controls"><label htmlFor="mr-month">营业月份<input id="mr-month" type="month" value={selected||report?.month||''} max={limitMonth||undefined} onChange={e=>{if(e.target.validity.valid)selectMonth(e.target.value);}}/></label>{report&&<p className="mr-cutoff"><span>统计截至 <time dateTime={new Date(report.period.cutoff).toISOString()}>{timestamp(report.period.cutoff)}</time></span><span>门店时间 · 上海</span></p>}</div>
    <nav className="mr-tabs" aria-label="月报分区">{sections.map(s=><button key={s} type="button" aria-current={s===section?'page':undefined} onClick={()=>setSection(s)}>{s}</button>)}</nav>
    {notice&&<p role="status" className="mr-save-notice">{notice}</p>}
    {error?<div className="mr-section"><p role="alert">{error}</p><button className="mr-more" onClick={()=>setAttempt(i=>i+1)}>重试</button></div>:!report?<p className="mr-empty" role="status">正在读取月报…</p>:
    <div key={report.month}>
      {section==='概览'&&<><Overview report={report}/><Review supply={report.supply}/><Notes notes={[...report.period.notes,...report.supply.notes,...report.finance.notes]}/></>}
      {section==='品类'&&<Mix supply={report.supply} onDrill={(kind,value)=>{setDrill({kind,value});setSection('酒款与单桶');}}/>}
      {section==='酒款与单桶'&&<Beers supply={report.supply} drill={drill} onClear={()=>setDrill(null)} onSaved={name=>{setNotice(name+'的酒款主档已保存。');window.dispatchEvent(new Event('taproom:monthly-beer-saved'));}}/>}
      {section==='酒板'&&<MonthlyBoards slots={report.supply.slots}/>}
      {section==='库存与备货'&&<Stock finance={report.finance}/>}
      {section==='财务'&&<Accounts finance={report.finance}/>}
      {section==='酒板'&&(!report.period.startVerified||!report.period.endVerified)&&<p className="mr-context">营业月交界记录不完整，酒板仅统计可核对的供应区间。</p>}
      {section!=='概览'&&section!=='酒板'&&<Notes notes={[...report.period.notes,...(section==='财务'||section==='库存与备货'?report.finance.notes:report.supply.notes)]}/>}
    </div>}
  </main>;
}

export default function MonthlyReportPanel(){
  return <SystemPageFrame page="monthly-report" title="经营月报"><ReportReader/></SystemPageFrame>;
}
