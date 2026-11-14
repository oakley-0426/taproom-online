import {useRef,useState} from 'react';
import type {MonthlyReport} from '@/lib/monthly-report';
import {Table, hours, numeric, percent, timestamp} from './display';

import BeerMaintenance from './beer-maintenance';

type Supply=MonthlyReport['supply'];
const dimensions=[['category','大类'],['style','细分风格'],['role','经营角色']] as const;

export function Mix({supply,onDrill}:{supply:Supply;onDrill:(kind:'category'|'style'|'role',value:string)=>void}){
  const [dimension,setDimension]=useState<typeof dimensions[number][0]>('category');
  const rows=supply.groups.filter(g=>g.kind===dimension).sort((a,b)=>b.hours-a.hours);
  return <><section className="mr-section"><header className="mr-section-head"><h2>酒单与品类</h2><label>汇总层级<select value={dimension} onChange={e=>setDimension(e.target.value as typeof dimension)}>{dimensions.map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label></header>
    <p className="mr-context">有效酒头小时按桶累计。覆盖时间合并重叠供应，峰值款数为同时在售的最多酒款数。</p>
    <Table title="品类供应" columns={['分类','有效小时及占比','覆盖时间','峰值款数','酒款数','正常售罄','售罄最多的酒款及占比']} rows={rows.map(g=>[<button className="mr-link" onClick={()=>onDrill(dimension,g.name)}>{g.name}</button>,<div className="mr-share"><span>{numeric(g.hours)} h · {percent(g.share)}</span><meter min="0" max="1" value={g.share} aria-label="酒头小时占比"/></div>,hours(g.coverage),g.peak,g.beerCount,g.finished,g.finished&&g.leader?g.leader+' · '+percent(g.leaderShare):'—'])}/>
  </section>
  <section className="mr-section"><h2>每周品类覆盖</h2><Table title="每周覆盖" columns={['区间','大类','覆盖','多款同时供应','无覆盖']} rows={supply.weeks.map(w=>[timestamp(w.start)+' 至 '+timestamp(w.end),w.category,hours(w.coverage),hours(w.parallel),hours(w.gap)])}/></section></>;
}

export type Drill={kind:'category'|'style'|'role';value:string};
export function Beers({supply,drill,onClear,onSaved}:{supply:Supply;drill:Drill|null;onClear:()=>void;onSaved:(name:string)=>void}){
  const [search,setSearch]=useState(''),[status,setStatus]=useState(''),[onlyBeer,setOnlyBeer]=useState(''),[limit,setLimit]=useState(30);
  const [target,setTarget]=useState<Supply['beers'][number]|null>(null);
  const trigger=useRef<HTMLElement|null>(null);
  const match=(...text:string[])=>text.join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const selected=supply.kegs.filter(k=>!drill||k[drill.kind]===drill.value);
  const groupIds=new Set(selected.map(k=>k.beerId+'|'+k.liters));
  const rows=supply.beers.filter(b=>(!drill||groupIds.has(b.beerId+'|'+b.liters))&&match(b.name,b.beerId));
  const kegs=selected.filter(k=>(!onlyBeer||k.beerId+'|'+k.liters===onlyBeer)&&(!status||k.status===status)&&match(k.id,k.name,k.style,k.role));
  return <><section className="mr-section"><header className="mr-section-head"><h2 id="mr-beers-heading" tabIndex={-1}>酒款与规格</h2><label>搜索酒款或桶号<input type="search" value={search} onChange={e=>{setSearch(e.target.value);setLimit(30);}}/></label></header>
    {drill&&<button className="mr-more" onClick={onClear}>清除分类筛选 · {drill.value} ×</button>}
    <p className="mr-context">点击酒名可维护待补资料；点击「查看单桶」可核对这款酒的记录。中位数和范围取正常售罄且记录完整的整桶有效时长。</p>
    <Table title="酒款周期" columns={['酒款','桶规格','有效样本','中位数','最短 – 最长','历史中位数（样本）','未售罄','排除样本','单桶明细']} rows={rows.map(b=>[<button type="button" className="mr-link mr-beer-trigger" aria-haspopup="dialog" onClick={e=>{trigger.current=e.currentTarget;setTarget(b);}}>{b.name}</button>,numeric(b.liters)+' L',b.count,hours(b.median),b.min==null||b.max==null?'—':numeric(b.min)+' – '+hours(b.max),b.priorMedian==null?'—':hours(b.priorMedian)+'（'+b.priorCount+' 桶）',b.open,b.excluded,<a href="#mr-kegs" className="mr-link" onClick={()=>{setOnlyBeer(b.beerId+'|'+b.liters);setStatus('');setLimit(30);}} aria-label={b.name+' · '+b.liters+' L 查看单桶'}>查看单桶</a>])}/>
    </section><section className="mr-section" id="mr-kegs"><header className="mr-section-head"><h2>单桶记录 <small>{kegs.length} 桶</small></h2><label>期末状态<select value={status} onChange={e=>{setStatus(e.target.value);setLimit(30);}}><option value="">全部状态</option>{Array.from(new Set(selected.map(k=>k.status))).map(s=><option key={s}>{s}</option>)}</select></label></header>
    {onlyBeer&&<button className="mr-more" onClick={()=>setOnlyBeer('')}>显示所有酒款 ×</button>}
    {!kegs.length&&<p className="mr-empty">当前条件下没有单桶记录。</p>}
    {kegs.slice(0,limit).map(k=><details key={k.id} className="mr-keg"><summary><span><strong>{k.name}</strong><small>{k.id} · {numeric(k.liters)} L</small></span><span>{k.status}<small>月内 {hours(k.hours)}</small></span></summary><div><p>{k.category} / {k.style} · {k.role}</p><p>截至期末整桶已知供应 {hours(k.lifeHours)}{!k.complete?' · 记录不完整':''}</p>{k.waitDays!=null&&<p>到货至首次上枪 {numeric(k.waitDays)} 天</p>}{k.nextHours!=null&&<p>售罄至下次接回 {hours(k.nextHours)}</p>}{k.issues.map((issue,i)=><p key={i} className="mr-issue">{issue}</p>)}<Table title="单桶事件" columns={['事件','门店时间','物理酒头','销售位']} rows={k.events.map(e=>[e.type,timestamp(e.at),e.tap||'待核对',e.slot||'待核对'])}/></div></details>)}
    {limit<kegs.length&&<button className="mr-more" onClick={()=>setLimit(n=>n+30)}>显示更多酒桶</button>}
    </section>{target&&<BeerMaintenance key={target.beerId} target={target} trigger={trigger.current} onClose={()=>setTarget(null)} onSaved={()=>{setTarget(null);onSaved(target.name);}}/>}</>;
}
