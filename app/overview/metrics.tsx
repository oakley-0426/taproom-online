import {useEffect,useRef,useState} from 'react';
import {reportHref} from '@/lib/youzan-review';
import {Check,ChevronRight,X} from 'lucide-react';
import type {Overview,LiveSlot} from '@/lib/overview';
import {remainingText,progressText} from './live';
import {litres,money,rate} from './format';

const keys=[
  {id:'net',label:'营业净额'},
  {id:'gross',label:'生啤毛利额'},
  {id:'margin',label:'生啤毛利率'},
  {id:'orders',label:'付款订单'},
  {id:'ml',label:'生啤销量'},
  {id:'average',label:'订单均额'},
] as const;
type Key=typeof keys[number]['id'];
function format(k:Key,value:number|null) {
  if(value===null)return '—';
  if(k==='margin')return rate(value);
  if(k==='ml')return litres(value);
  if(k==='orders')return value+' 笔';
  return money(value);
}
function segments(values:(number|null)[],max:number,min=0) {
  const points=values.map((value,i)=>value===null?null:{x:i/(values.length-1)*100,y:95-(value-min)/(max-min||1)*90});
  const runs:{x:number;y:number}[][]=[];
  points.forEach((p,i)=>{if(!p)return;if(!points[i-1])runs.push([]);runs.at(-1)!.push(p);});
  return runs;
}
export function Kpis({data,open}:{data:Overview;open:()=>void}) {
  const {summary:s,previous:p,period}=data;
  const status=s.gross===null?s.missing?'待同步':s.missingCost?'缺进价':'未匹配':s.partial?s.estimated?'部分预估':'部分':s.estimated?'预估':s.matched>0?'已校准':'无销售';
  return <div className="ov-summary">
    <section className="ov-kpis" aria-label="核心经营指标">
      {keys.map(({id,label})=>{
        const v=s[id],prev=p[id],profit=id==='gross'||id==='margin';
        const delta=prev===null||v===null||s.partial||p.partial?null:id==='margin'?v-prev:prev>0?(v-prev)/prev*100:null;
        const content=<><span className="ov-k-label">{label}{profit&&<small>{status}</small>}{id==='ml'&&s.volumePartial&&<small>已计</small>}
          {(profit||id==='net')&&<ChevronRight size={14}/>}</span>
          <strong className={format(id,v).length>11?'ov-long':''}>{format(id,v)}</strong>
          <span className="ov-k-tail">{id==='ml'&&s.cups!==null?<span>{s.cupsPartial?'已计 ':''}{s.cups} 杯</span>:<span>{delta===null?'':period.start===period.end?'较上周同日':'较上期'}
            <b data-up={delta!==null?delta>=0:undefined}>{delta===null?'':<>{delta<0?'−':'+'}{Math.abs(delta).toFixed(1)}{id==='margin'?' 个百分点':'%'}</>}</b></span>}
</span></>;
        return profit?<button key={id} type="button" className="ov-kpi" onClick={open}>{content}</button>:
          id==='net'?<a key={id} href={reportHref(data.period.end)} className="ov-kpi">{content}</a>:<div key={id} className="ov-kpi">{content}</div>;
      })}
    </section>
    {s.partial&&<p className="ov-warning">{s.missing>0?'所选期间有 '+s.missing+' 个营业日数据不完整。':''}
      {s.issues>0?'生啤毛利仅计入已匹配明细。':''}<button onClick={open}>查看核算范围<ChevronRight size={13}/></button></p>}
  </div>;
}

export function Trend({data,choose}:{data:Overview;choose:(d:string)=>void}) {
  const [index,setIndex]=useState<number|null>(null);
  const periods=[data.trend.slice(14),data.trend.slice(0,14)];
  const series=periods.map(rows=>rows.map(d=>d.net));
  const max=Math.max(100,...series.flatMap(s=>s.map(d=>d??0)));
  const step=10**Math.floor(Math.log10(max/4));
  const top=Math.ceil(max/4/step)*step*4;
  const selected=index??series[0].findLastIndex(n=>n!==null);
  return <section className="ov-panel ov-trend">
    <header><h2>营业净额趋势</h2><div className="ov-legend"><span>近 14 日</span><span>前 14 日</span></div></header>
    <div className="ov-plot">
      {[0,1,2,3,4].map(i=><div className="ov-level" key={i} style={{top:5+22.5*i+'%'}}><span>{(top*(4-i)/400).toLocaleString('zh-CN',{maximumFractionDigits:2})}</span></div>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="两期营业净额对比">
        <defs><linearGradient id="ov-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#417d58" stopOpacity=".16"/><stop offset="1" stopColor="#417d58" stopOpacity=".01"/></linearGradient></defs>
        {series.map((s,n)=>segments(s,top).map((run,i)=><g key={n+'-'+i}>
          {!n&&<polygon fill="url(#ov-fill)" points={run[0].x+',95 '+run.map(p=>p.x+','+p.y).join(' ')+' '+run.at(-1)!.x+',95'}/>}
          <polyline fill="none" stroke={n?'#bd862e':'#286049'} strokeWidth={n?1.7:2.5} strokeDasharray={n?'5 4':undefined} strokeLinejoin="round" vectorEffect="non-scaling-stroke" points={run.map(p=>p.x+','+p.y).join(' ')}/>
        </g>))}
      </svg>
      {periods[0].map((d,i)=><button type="button" key={d.day} style={{left:i/13*100+'%'}} aria-label={d.day+' 营业净额 '+money(d.net)}
        onMouseEnter={()=>setIndex(i)} onFocus={()=>setIndex(i)} onClick={()=>choose(d.day)}>
        {series.map((s,n)=>s[i]!==null&&(selected===i||s[i-1]==null&&s[i+1]==null)&&
          <i key={n} data-prev={n===1} style={{top:95-s[i]!/top*90+'%'}}/>)}
        {[0,3,6,9,13].includes(i)&&<span>{d.day.slice(5).replace('-','/')}</span>}
      </button>)}
      {selected>=0?<div className="ov-tip" style={{left:Math.min(84,Math.max(16,selected*100/13))+'%'}}>
        {periods[0][selected].day.slice(5).replace('-','/')}　{money(series[0][selected])}
        {index!==null&&<small>前期　{money(series[1][selected])}</small>}</div>:<p>暂无同步数据</p>}
    </div>
  </section>;
}
export function Attention({data}:{data:Overview}) {
  const [all,setAll]=useState(false);
  const list=data.attention;
  return <section className="ov-panel ov-attention">
    <header><h2>今日需要关注</h2><small>{list.length} 项</small>
      {list.length>4&&<button onClick={()=>setAll(!all)}>{all?'收起':'全部待办'}<ChevronRight size={14}/></button>}</header>
    {list.length?(all?list:list.slice(0,4)).map(a=>{
      return <a key={a.label} className="ov-task" data-type={a.kind} href={a.href}>
        <span><b>{a.label}</b><small>{a.note}</small></span><ChevronRight size={15}/></a>;
    }):<p className="ov-blank"><Check size={20}/>当前没有需跟进的事项</p>}
  </section>;
}

function Ranking({data,full=false}:{data:Overview;full?:boolean}) {
  const max=Math.max(1,...data.ranking.map(r=>Math.abs(r.hourly)));
  return data.ranking.length?<div className="ov-ranking">
    <div><span>酒款</span><span>结算</span><span>单桶毛利</span><span>每在售小时毛利 ↓</span></div>
    {data.ranking.slice(0,full?undefined:3).map((r,i)=><div key={i}>
      <b><em>{i+1}</em>{r.name}</b><span>{r.count} 桶</span><span>{money(r.average)}</span>
      <span><i style={{width:Math.max(1,Math.abs(r.hourly)/max*100)+'%'}}/>{money(r.hourly)}</span></div>)}
  </div>:<p className="ov-blank">暂无可核算的售罄酒桶</p>;
}
export function Resources({data,open}:{data:Overview;open:()=>void}) {
  const f=data.funds;
  const details=(r:typeof f.stock)=>r.count+' 桶有记录'+(r.missing?' · '+r.missing+' 桶待核对':'');
  return <div className="ov-bottom">
    <section className="ov-panel"><header><h2>酒款盈利效率</h2><span>近 30 日</span>
      {data.ranking.length>0&&<button onClick={open}>全部酒款<ChevronRight size={14}/></button>}</header>
      <Ranking data={data}/><p className="ov-foot">按完整售罄桶的累计毛利和在售时长核算{data.skipped?'，另有 '+data.skipped+' 桶待核对':''}</p></section>
    <section className="ov-panel"><header><h2>库存与资金</h2><span>当前</span><a href="/?view=stock">查看库存<ChevronRight size={14}/></a></header>
      <div className="ov-funds">
        <div><b>未开桶已知成本</b><small>{details(f.stock)}</small><strong>{money(f.stock.value)}</strong></div>
        <div><b>开桶余量估值</b><small>{details(f.open)}</small><strong>{money(f.open.value)}</strong></div>
        <a href="/orders"><b>已订未收</b><small>其中 {f.transit} 桶在途</small><strong>{f.pending} 桶</strong></a>
        <a href="/orders"><b>已知待付款</b><small>{f.unknown?f.unknown+' 行待核对':'按订购明细'}</small><strong>{money(f.outstanding)}</strong></a>
      </div>
    </section>
  </div>;
}


export function Details({data,selected,close}:{data:Overview;selected:LiveSlot|'margin'|'ranking'|'sync';close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  const s=data.summary,row=typeof selected==='object'?selected:null, live=row?.live;
  const title=row?row.slot+'　'+row.name:selected==='margin'?'生啤毛利核算':selected==='sync'?'有赞同步记录':'酒款盈利效率';
  const line=(a:string,b:string)=><div><dt>{a}</dt><dd>{b}</dd></div>;
  return <dialog className="ov-dialog" ref={ref} aria-labelledby="ov-title" onCancel={close}
    onClick={e=>{if(e.target===ref.current)close();}}>
    <div>
      <header><h2 id="ov-title">{title}</h2><button type="button" aria-label="关闭" onClick={close}><X size={19}/></button></header>
      {row && live && <>
        <p>{row.style} · {row.status} · {live.kegId}</p>
        <dl>
          {line('酒桶容量',litres(live.capacity))}
          {line('当前准备杯型',live.cupMl?live.cupMl+' ml':'待核对')}
          {line('已确认出杯',live.cups+' 杯')}
          {line('累计折算销量',litres(live.ml))}
          {line('理论剩余杯数',remainingText(live))}
          {line('销售进度',progressText(live))}
          {line('已匹配销售净额',money(live.net))}
          {line('已分摊成本',money(live.cost))}
          {line('预估毛利额',money(live.net!==null && live.cost!==null ? live.net-live.cost:null))}
          {line('下一款',row.backup??'未安排')}
        </dl>
        {live.issues.length>0&&<p className="ov-caution">{live.issues.join(' · ')}。仅列已核对的出杯记录。</p>}
        <p>销售进度按各杯型实际售出杯数 × 每杯容量折算，会员杯按 440 mL。余杯按当前准备杯型计算，只计整杯，未扣酒损。</p>
        <a href="/boards">打开酒板概况 <ChevronRight size={14}/></a>
      </>}
      {selected==='margin'&&<>
        <p>{data.period.start} {data.period.start!==data.period.end?'至 '+data.period.end:''} · 北京时间 18:00 至次日 02:00</p>
        <dl>
          {line('全店营业净额',money(s.net))}
          {line(s.cupsPartial?'已计生啤杯数':'生啤杯数',s.cups===null?'—':s.cups+' 杯')}
          {line(s.volumePartial?'已计生啤升数':'生啤升数',litres(s.ml))}
          {line('已识别生啤净额',money(s.net===null?null:s.draft))}
          {line('已匹配生啤净额',money(s.gross===null?null:s.matched))}
          {line('成本匹配率',rate(s.coverage))}
          {line('分摊采购成本',money(s.cost))}
          {line('已校准毛利',money(s.gross===null?null:s.calibratedGross))}
          {line('未售罄预估毛利',money(s.gross===null?null:s.estimatedGross))}
          {line('生啤毛利额',money(s.gross))}
          {line('生啤毛利率',rate(s.margin))}
        </dl>
        {s.partial&&<p className="ov-caution">所选期间数据不完整，暂按已核对记录计算。{s.missingCost?'有酒桶缺少进价。':''}</p>}
        <p>全店收入包含瓶罐等其他商品。生啤毛利率以已匹配的生啤净额为分母。未售罄按折算销量分摊整桶进价，售罄后按各日销量占比校准。</p>
        {data.adjustments.length>0&&<><h3>售罄校准</h3>
          {data.adjustments.map(a=><div className="ov-adjustment" key={a.id}><b>{a.name} · {a.id}</b>
            <span>整桶估算酒损 {litres(a.lossMl)} · {money(a.lossCost)}</span><span>本期分摊酒损 {money(a.delta)} · 已计入成本</span></div>)}</>}
        <a href={reportHref(data.period.end)}>查看营业日报 <ChevronRight size={14}/></a>
      </>}
      {selected==='sync'&&<><p>以下均为北京时间，显示有赞各项数据已同步到的时刻。</p><dl>
        {line('收款',data.cutoff.lastPayment??'等待同步')}{line('商品明细',data.cutoff.lastItem??'等待同步')}
        {line('退款',data.cutoff.lastRefund??'等待同步')}</dl><p>刷新会读取最新的已同步数据。酒板使用当前上枪信息，切换日期不会改变酒板。</p>
        <a href={reportHref(data.period.end)}>查看营业日报 <ChevronRight size={14}/></a></>}
      {selected==='ranking'&&<><p>近 30 日 · 按售罄桶累计毛利除以实际在售时长排序，扣除暂停时段。</p><Ranking data={data} full/></>}
    </div>
  </dialog>;
}
