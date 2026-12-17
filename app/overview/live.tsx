import {ChevronRight,Info} from 'lucide-react';
import type {LiveSlot,Overview} from '@/lib/overview';
import {stamp} from './format';

export function remainingText(live:NonNullable<LiveSlot['live']>){
  if(live.remaining===null) return '—';
  return (live.uncertain&&!live.over?'≤ ':'')+live.remaining+' 杯';
}
export function progressText(live:NonNullable<LiveSlot['live']>){
  if(live.progress===null) return '—';
  return (live.uncertain&&!live.over?'≥ ':'')+live.progress+'%';
}
function Position({row,open}:{row:LiveSlot;open:(row:LiveSlot)=>void}) {
  const {live,name,slot,status}=row;
  const tone=!live?'empty':live.over?'bad':status==='暂停'?'hold':live.uncertain?'review':
    (live.progress??0)>=90?'low':(live.progress??0)>=80?'warn':'ok';
  const note=!live?status:live.over?'超出容量':status==='暂停'?'暂停':
    live.uncertain?(live.issues.some(i=>i.includes('上枪'))?'缺时段':live.issues.some(i=>i.includes('出酒桶'))?'待分桶':
      live.issues.some(i=>i.includes('杯型'))?'缺杯型':live.issues.some(i=>i.includes('出杯数'))?'缺杯数':
      live.issues.some(i=>i.includes('容量'))?'缺容量':'待同步'):!live.cupMl?'缺杯型':'';
  const content=<>
    <span className="ov-id"><i/>{slot}</span>
    <span className="ov-name" title={name}>{name}</span>
    {note&&<span className="ov-style" title={note}>{note}</span>}
    {live&&<span className="ov-left"><span>余 </span><b>{remainingText(live)}</b></span>}
    {live?<span className="ov-quantity">
      <span className="ov-track" aria-hidden="true">{live.progress!==null&&<i style={{width:Math.min(100,live.progress)+'%'}}/>}</span>
      <b className="ov-percent">{progressText(live)}</b>
    </span>:null}
  </>;
  if(!live)return <div data-slot-id={slot} className="ov-row" data-tone={tone}>{content}</div>;
  return <button className="ov-row" type="button" data-tone={tone} data-slot-id={slot} onClick={()=>open(row)}
    aria-label={[slot,name,status,'理论剩余 '+remainingText(live),'销售进度 '+progressText(live),...live.issues].join('，')}>
    {content}
  </button>;
}

export function LiveBoards({data,open}:{data:Overview;open:(row:LiveSlot)=>void}) {
  const rows=data.boards.flatMap(b=>b.rows);
  const count=(status:string)=>rows.filter(r=>r.status===status).length;
  return <section id="live" aria-label="酒板实况" className="ov-panel ov-live">
    <header><h2>酒板实况</h2>
      <div className="ov-status">{['在售','暂停','待上枪','空位'].map((s,i)=>i===3&&!count(s)?null:
        <span key={s}><i/>{s} {count(s)}</span>)}</div>
      <a href="/boards">查看酒板<ChevronRight size={15}/></a></header>
    <div className="ov-live-note"><span>理论剩余杯数 · 销售进度</span>
      <span>{data.cutoff.lastItem?'有赞明细至 '+stamp(data.cutoff.lastItem):'待同步有赞明细'} · 当前在枪</span></div>
    <div className="ov-boards">{data.boards.map(board=>{
      const active=board.rows.filter(r=>r.status==='在售').length;
      const near=board.rows.filter(r=>r.live && !r.live.uncertain && (r.live.progress??0)>=80).length;
      return <section key={board.name} aria-label={board.name}>
        <div className="ov-board-header"><h3>{board.name}</h3><span>{active} 个在售</span>{near>0&&<b>{near} 个将尽</b>}</div>
        {board.rows.map(row=><Position key={row.slot} row={row} open={open}/>)}
      </section>;
    })}</div>
    <p className="ov-foot"><Info size={14}/>按本桶累计出杯量折算，未扣酒损。剩余按当前杯型取整，点销售位查看明细。{rows.some(r=>r.live?.uncertain)&&'数据不全时，≤ 表示剩余上限，≥ 表示已确认进度。'}</p>
  </section>;
}
