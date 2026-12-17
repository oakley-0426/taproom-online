'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { dailySupplyGapText, type DailySupplyGap } from '@/lib/daily-board-report';
import { salesBoardHref } from '@/lib/sales-board-link';
import {rate} from './overview/format';
import {groupSalesIssues, hoursNote, unknownServings} from '@/lib/youzan-review';
import type { DailySalesSnapshot } from '@/lib/daily-report-snapshot';
import type { SalesTotals, BeerSales, KegSettlement } from '@/lib/youzan-sales-analysis';
import SalesReviewDialog, {type ReviewTarget} from './youzan-sales-review';
import './youzan-sales-analysis.css';

export type SalesSource = {
  orderCoverage: boolean;
  refundCoverage: boolean;
  unmatchedLines: number;
  syncStart: string | null;
  syncEnd: string | null;
  changeAt: string | null;
  cutoffs: DailySalesSnapshot['source']['cutoffs'];
};
type Result = DailySalesSnapshot;

const decimal = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 3});
const money = new Intl.NumberFormat('zh-CN', {style: 'currency', currency: 'CNY'});
const amount = (fen: number) => money.format(fen / 100);
const units = (n: number, unit: string) => decimal.format(n) + ' ' + unit;
const metric = (n: number | null | undefined, unit: string) => n == null ? '—' : units(n, unit);
const percent = (n: number | null | undefined) => n == null ? '—' : decimal.format(Math.round(n * 100) / 100) + '%';
const fee = (n: number | null | undefined) => n == null ? '—' : amount(n);
const labels = {cups:'总杯数', litres:'折算售出升数', netFen:'商品净销售额'};
const metrics = ['netFen', 'cups', 'litres'] as const;
type PaymentSnapshot = { orders: {paidAt: string}[]; orderCount: number; end: string };
const orderings = [
  ['cups','杯数'], ['litres','升数'], ['netFen','净销售额'], ['cupsPerHour','杯／小时'], ['litresPerHour','升／小时'],
] as const;
type Ordering = typeof orderings[number][0];
type Metric = typeof metrics[number];

function SalesMetric({row, field, incomplete = false}: {row: SalesTotals; field: Metric; incomplete?: boolean}) {
  const known = {cups: row.knownCups, litres: row.knownLitres, netFen: row.knownNetFen}[field];
  const format = (n: number) => field === 'netFen' ? amount(n) : units(n, field === 'cups' ? '杯' : 'L');
  const value = row[field];
  if (!incomplete && value != null) return <>{format(value)}</>;
  const missing=field==='litres'?unknownServings(row as BeerSales):0;
  const message=missing?missing+' 杯缺容量':field==='netFen'?'金额未齐':field==='cups'?'杯数未齐':'出酒记录未齐';
  return <><span>{known?format(known):'—'}</span><small>{known?'已计入 · ':''}{message}</small></>;
}

function ServingBreakdown({beer}:{beer:BeerSales}) {
  const sizes=[...(beer.cupSizes??[])].sort((a,b)=>(a.ml??Infinity)-(b.ml??Infinity));
  if(!sizes.length)return null;
  return <div className="yz-serving-math">
    {sizes.map(({name,ml,cups},index)=><span key={index}>
      {ml===null?<>{name} · {cups} 杯缺容量</>:<>
        {name&&name!==ml+' mL'?name+' ':''}{cups} × {ml} mL
      </>}</span>)}
    {beer.knownLitres>0&&<strong>{beer.litres===null?'已计 ':'合计 '}{units(beer.knownLitres,'L')}</strong>}
  </div>;
}

function Settlement({row, canViewCosts}: {row: KegSettlement; canViewCosts: boolean}) {
  const time = new Date(row.soldOutAtMs).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai',hour12:false});
  return <details className="yz-settlement">
    <summary><strong>{row.beerName}</strong><span>{row.kegId}</span></summary>
    <p className="muted">售罄于 {time}</p>
    <dl className="yz-settlement-grid">
      <div><dt>桶容量</dt><dd>{metric(row.capacityL, 'L')}</dd></div>
      <div><dt>总杯数</dt><dd><SalesMetric row={row} field="cups"/></dd></div>
      <div><dt>售出升数</dt><dd><SalesMetric row={row} field="litres"/></dd></div>
      <div><dt>估算酒损</dt><dd>{metric(row.lossL, 'L')}</dd></div>
      <div><dt>估算酒损率</dt><dd>{percent(row.lossPercent)}</dd></div>
      <div><dt>单桶净销售额</dt><dd><SalesMetric row={row} field="netFen"/></dd></div>
      {canViewCosts && <>
        <div><dt>整桶进货成本</dt><dd>{fee(row.costFen)}</dd></div>
        <div><dt>单桶毛利额</dt><dd>{fee(row.grossFen)}</dd></div>
        <div><dt>单桶毛利率</dt><dd>{row.netFen === 0 ? '不适用' : percent(row.marginPercent)}</dd></div>
      </>}
    </dl>
    {row.cupSizes.length > 0 && <div className="yz-cups"><h5>按杯型统计</h5><ul>
      {row.cupSizes.map((cup, index) => <li key={index}>{cup.name || '杯型待核对'} · {metric(cup.ml,'mL')} · {units(cup.cups,'杯')}</li>)}
    </ul></div>}
    <p className="muted">估算酒损按桶容量减去折算售出升数计算。</p>
    {row.reasons.length > 0 && <ul className="yz-reasons">{row.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
  </details>;
}

function SalesOverview({snapshot}: {snapshot: DailySalesSnapshot}) {
  const {analysis,reconciliation,packagedUnits,source}=snapshot;
  const {payments,items,refunds}=source.cutoffs;
  // An absent sync watermark cannot establish a zero. Keep any known figures.
  const count=(cutoff:string|null,n:number,unit:string)=>cutoff||n?units(n,unit):'—';
  const profit=snapshot.canViewCosts?snapshot.profit:null;
  const missing=analysis.beers.reduce((n,row)=>n+unknownServings(row),0);
  const noSalesData=!payments&&!items&&!refunds&&!reconciliation.orderCount&&!reconciliation.refundFen&&
    !analysis.totals.knownCups&&!analysis.totals.knownLitres&&!packagedUnits&&reconciliation.netFen==null;
  if(noSalesData)return <p className="youzan-hint">暂无同步记录。已记录售罄 {analysis.settlements.length} 桶。</p>;
  const values=[
    ['收款（退款前）',fee(payments||reconciliation.orderCount?reconciliation.paymentFen:null)],
    ['已确认退款',fee(refunds||reconciliation.refundFen?reconciliation.refundFen:null)],
    ['整单净额',fee(reconciliation.netFen)],
    ['付款订单',count(payments,reconciliation.orderCount,'笔')],
    [analysis.totals.cups===null?'已计生啤杯数':'生啤杯数',count(analysis.totals.cups===null?null:items,analysis.totals.knownCups,'杯')],
    [analysis.totals.litres===null?'已计生啤升数':'生啤升数',count(analysis.totals.litres===null?null:items,analysis.totals.knownLitres,'L')],
    ['瓶罐销量',count(items,packagedUnits,'件')],
    ['当晚售罄',units(analysis.settlements.length,'桶')],
  ];
  const cutoff=(value:string|null)=>value??'暂无';
  return <>
    <dl className="yz-sales-totals">{values.map(([label,value],index)=><div key={label} className={index===2?'yz-kpi yz-kpi-netFen':'yz-kpi'}>
      <dt>{label}</dt><dd><strong className="yz-kpi-value">{value}</strong></dd>
    </div>)}</dl>
    {profit&&<div className="yz-profit">
      <span>生啤毛利额 <strong>{fee(profit.gross)}</strong></span>
      <span>毛利率 <strong>{rate(profit.margin)}</strong></span>
      <small>{profit.gross===null?'暂缺可匹配的销售及进价记录':<>
        {profit.partial?'仅含已匹配酒桶 · ':''}{profit.estimated?'含未售罄预估 · ':''}
        生啤净额 {amount(profit.matched)} − 成本 {fee(profit.cost)}
      </>}</small>
    </div>}
    {missing>0&&<p className="youzan-hint">另有 {missing} 杯缺少容量，杯数已计入，升数暂未计入。</p>}
    <p className="youzan-hint">{payments||items||refunds
      ?<>同步截至 · 收款 {cutoff(payments)} · 商品 {cutoff(items)} · 退款 {cutoff(refunds)}
        {(!payments||!items||!refunds||payments!==items||items!==refunds||payments!==source.syncEnd)&&'。数据尚不完整。'}</>
      :'暂无完整同步记录，当前只列已收到的订单。'}</p>
  </>;
}

function showPayment(tid:string) {
  const order=document.getElementById('report-payment-'+tid);
  if(!(order instanceof HTMLDetailsElement))return;
  if(order.parentElement instanceof HTMLDetailsElement)order.parentElement.open=true;
  order.open=true;
  order.querySelector('summary')?.focus({preventScroll:true});
  order.scrollIntoView({block:'center'});
}

function Reconciliation({snapshot}: {snapshot: DailySalesSnapshot}) {
  const {orders,unpaid}=snapshot.reconciliation;
  return <>
    {orders.length>0&&<details className="yz-settlement"><summary>整单收款与退款明细 · {orders.length} 笔</summary>
      {orders.map(row=><details className="yz-settlement" key={row.tid} id={'report-payment-'+row.tid}>
        <summary>订单 {row.tid} · 付款 {amount(row.paymentFen)} · 净额 {fee(row.netFen)}</summary>
        <p>付款时间 {row.paidAt}</p>
        {row.refunds.map(refund=><p key={refund.id}>退款 {refund.id} · {fee(refund.amountFen)}</p>)}
        {row.issues.map(issue=><p key={issue}>待核对 · {issue}</p>)}
      </details>)}
    </details>}
    {unpaid.length>0&&<details className="yz-settlement"><summary>待付款订单 · {unpaid.length} 笔</summary>
      {unpaid.map(row=><p key={row.tid}>{row.tid} · {row.createdAt}</p>)}
    </details>}
  </>;
}

export function ArchivedSales({snapshot}: {snapshot: DailySalesSnapshot}) {
  return <section><h5>交班时的收款与销量</h5><SalesOverview snapshot={snapshot}/><Reconciliation snapshot={snapshot}/>
    {snapshot.analysis.settlements.map(row=><Settlement key={row.kegId} row={row} canViewCosts={false}/>)}
  </section>;
}

const hourLabels = ['18', '19', '20', '21', '22', '23', '00', '01'];

function HourlyPayments({day, snapshot}: {day: string; snapshot: PaymentSnapshot}) {
  const opening = Date.parse(day + 'T18:00:00+08:00');
  const offset = (time: string) => (Date.parse(time.replace(' ', 'T') + '+08:00') - opening) / 3_600_000;
  const cutoff = offset(snapshot.end);
  const counts = hourLabels.map(() => 0);
  let counted = 0;
  for (const order of snapshot.orders) {
    const at = offset(order.paidAt);
    if (at >= 0 && at < counts.length && at <= cutoff) {
      counts[Math.floor(at)]++;
      counted++;
    }
  }
  const peak = Math.max(...counts);
  const peakIndex = counts.indexOf(peak);
  const peaks = counts.filter(value => value === peak).length;
  const valid = Number.isFinite(cutoff) && counted === snapshot.orderCount && counted === snapshot.orders.length;
  return <section className="yz-hourly" aria-labelledby="yz-hours-heading">
    <div className="yz-chart-title"><h5 id="yz-hours-heading">分时付款订单</h5><span>{snapshot.orderCount} 笔</span></div>
    {valid ? <>
      <ol className="yz-hour-chart" aria-label="北京时间每小时付款笔数">
        {counts.map((count, i) => <li key={i} className="yz-hour-bin" data-peak={count > 0 && count === peak}>
          <span className="yz-hour-plot">
            <span className="yz-hour-count">{i > cutoff ? '—' : count}</span>
            <i aria-hidden="true" style={{height: peak ? 44 * count / peak : 0}}/>
          </span>
          <span className="yz-hour-label">{hourLabels[i]}<span className="yz-sr"> 时，{i > cutoff ? '尚未计入' : count + ' 笔'}</span></span>
        </li>)}
      </ol>
      <p className="yz-chart-note">{peak > 0
        ? peaks === 1 ? '付款高峰 ' + hourLabels[peakIndex] + ':00–' + (hourLabels[peakIndex + 1] ?? '02') + ':00 · ' + peak + ' 笔'
          : peaks + ' 个时段并列高峰 · 各 ' + peak + ' 笔'
        : '已同步时段内暂无付款订单。'}{cutoff < 7 + 3599/3600 && '（截至 ' + snapshot.end.slice(11,16) + '）'}</p>
    </> : <p className="yz-chart-note">付款时刻或订单笔数待核对，暂未生成分时分布。</p>}
  </section>;
}

const rankLabels: Record<Ordering, string> = {
  cups: '杯数', litres: '售出升数', netFen: '净销售额', cupsPerHour: '每小时杯数', litresPerHour: '每小时升数',
};
function RankValue({beer, field}: {beer: BeerSales; field: Ordering}) {
  if (field === 'cupsPerHour' || field === 'litresPerHour') {
    return <>{metric(beer[field], field === 'cupsPerHour' ? '杯' : 'L')}</>;
  }
  return <SalesMetric row={beer} field={field}/>;
}

function BeerRanking({analysis, openReview}: {analysis:Result['analysis']; openReview: (beer?: BeerSales) => void}) {
  const {beers,issues}=analysis;
  const noHours=beers.filter(b=>b.hours===null).length;
  const hasSpeed=noHours<beers.length;
  const [requested, setSort] = useState<Ordering>('cups');
  const sort=!hasSpeed&&(requested==='cupsPerHour'||requested==='litresPerHour')?'cups':requested;
  const rows = [...beers].sort((a,b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || a.beerName.localeCompare(b.beerName, 'zh-CN'));
  const columns = [sort, ...metrics.filter(key => key !== sort)].slice(0,3) as Ordering[];
  const extraMetrics=metrics.filter(field=>!columns.includes(field));
  const maximum = Math.max(rows[0]?.[sort] ?? 0, 0);
  let rank = 0;
  return <section className="yz-ranking" aria-labelledby="yz-rank-heading">
    <div className="yz-analysis-subhead">
      <h5 id="yz-rank-heading">酒款销量与速度 <small>{rows.length} 款</small></h5>
      <div className="yz-ranking-actions">
      <Button type="button" variant="outline" onClick={()=>openReview()}>待核对信息</Button>
      {rows.length > 1 && <label>排序<select value={sort} onChange={event => setSort(event.target.value as Ordering)}>
        {orderings.filter(([key])=>hasSpeed||!key.endsWith('PerHour')).map(([key, label]) => <option key={key} value={key}>{label}从高到低</option>)}
      </select></label>}
      </div>
    </div>
    {rows.length ? <>
      <p className="yz-rank-note">会员杯按 440 mL 折算。净销售额按有赞商品实付扣除已确认的退款。
        {noHours>0&&<span>{noHours} 款暂缺可核实的在售时段，仅展示销量和金额。</span>}</p>
      <div className="yz-rank-grid yz-rank-head" aria-hidden="true">
        <span>酒款</span>{columns.map(field => <span key={field}>{rankLabels[field]}</span>)}<span/>
      </div>
      <ul className="yz-beer-list">{rows.map((beer, i) => {
        const value = beer[sort];
        const unresolved=issues.filter(r=>r.scope!=='cycle'&&r.area!=='supply'&&
          (beer.beerId?r.beerId===beer.beerId:!r.beerId&&r.beerName===beer.beerName));
        const reasons=[...new Set(unresolved.map(r=>r.reason))];
        if (!i || value !== rows[i - 1][sort]) rank = i + 1;
        return <li key={JSON.stringify([beer.beerId, beer.beerName])}><details className="yz-rank-item">
          <summary className="yz-rank-grid">
            <span className="yz-rank-name"><span className="yz-rank-no">{value == null ? '—' : String(rank).padStart(2, '0')}</span>
              <strong>{beer.beerName || '酒款待核对'}</strong></span>
            {columns.map((field, index) => <span className="yz-rank-cell" key={field}>
              <span className="yz-col-label">{rankLabels[field]}</span><RankValue beer={beer} field={field}/>
              {index === 0 && value != null && value > 0 && <span aria-hidden="true" className="yz-track"><i style={{width: (value/maximum * 100)+'%'}}/></span>}
            </span>)}
            <span aria-hidden="true" className="yz-rank-chevron">⌄</span>
          </summary>
          <div className="yz-rank-detail">
            <ServingBreakdown beer={beer}/>
            {(beer.hours!==null||extraMetrics.length>0)&&<dl className="yz-beer-metrics">
              {extraMetrics.map(field=><div key={field}><dt>{labels[field]}</dt><dd><SalesMetric row={beer} field={field}/></dd></div>)}
              {beer.hours!==null&&<>
                <div><dt>有效在售</dt><dd>{metric(beer.hours,'小时')}</dd></div>
                {sort!=='cupsPerHour'&&<div><dt>每小时杯数</dt><dd>{metric(beer.cupsPerHour,'杯')}</dd></div>}
                {sort!=='litresPerHour'&&<div><dt>每小时升数</dt><dd>{metric(beer.litresPerHour,'L')}</dd></div>}
              </>}
            </dl>}
            {!beer.cupSizes?.length&&beer.cups===0&&<p>当前已同步的明细中没有出杯记录。</p>}
            {beer.hoursStatus&&hasSpeed&&<p>{hoursNote(beer.hoursStatus)}，暂不计算销售速度。</p>}
            {reasons.length>0&&<div className="yz-rank-review"><p>{reasons.join('。')}</p>
              <Button type="button" variant="outline" onClick={()=>openReview(beer)}>核对这款酒</Button></div>}
          </div>
        </details></li>;
      })}</ul>
    </> : <p className="yz-empty">该营业日暂无可核对的酒款销量。</p>}
  </section>;
}

function AnalysisBody({paymentSnapshot, openReview, supplyGaps, ...snapshot}: Result & {paymentSnapshot: PaymentSnapshot | null; openReview: (beer?: BeerSales) => void; supplyGaps?: DailySupplyGap[]}) {
  const {analysis,reconciliation,day,canViewCosts}=snapshot;
  const groups=groupSalesIssues(analysis.issues);
  const hasItems=!!snapshot.source.cutoffs.items||reconciliation.orders.some(o=>!o.issues.includes('缺商品明细'));
  const moneyIssues=reconciliation.orders.filter(row=>row.issues.length);
  return <>
    <SalesOverview snapshot={snapshot}/>
    <section className="yz-ranking">
      <div className="yz-analysis-subhead">
        <h5>交班待办</h5>
        {analysis.issues.length>0&&<Button type="button" variant="outline" onClick={()=>openReview()}>
          {groups.day.length?'核对 '+groups.day.length+' 项明细':'查看核对记录'}</Button>}
      </div>
      {groups.day.length>0&&<p>{[...new Set(groups.day.flatMap(g=>g.reasons))].join(' · ')}</p>}
      {(groups.supply.length>0||groups.cycle.length>0)&&<p className="muted">
        {groups.supply.length>0&&<>另有 {groups.supply.length} 款需核实上枪或换桶记录，影响分桶与成本。</>}
        {groups.cycle.length>0&&<>整桶历史追溯 {groups.cycle.length} 组，未计入当日待办。</>}
      </p>}
      {moneyIssues.map(row=><p key={row.tid}>
        <a href={'#report-payment-'+row.tid} onClick={event=>{event.preventDefault();showPayment(row.tid);}}>{row.tid} · {amount(row.paymentFen)}</a> · {row.issues.join('、')}
      </p>)}
      {supplyGaps&&supplyGaps.length>0&&<details className="yz-supply-gaps" open={supplyGaps.length<=4||undefined}>
        <summary>{supplyGaps.length} 个销售位缺备用 · 其中 {supplyGaps.filter(gap=>gap.outstanding>0).length} 个已订未收</summary>
        {supplyGaps.map(gap=><p key={gap.slot}><a href={salesBoardHref(gap.slot)}>{dailySupplyGapText(gap)}</a></p>)}
      </details>}
      {!moneyIssues.length&&!analysis.issues.length&&!supplyGaps?.length&&<p className="muted">暂无交班待办。</p>}
    </section>
    {paymentSnapshot&&<HourlyPayments day={day} snapshot={paymentSnapshot}/>}
    {hasItems?<BeerRanking analysis={analysis} openReview={openReview}/>:<p className="muted">暂无可统计的商品明细，暂不展示酒款排名。</p>}
    <h5>整桶售罄结算</h5>
    {analysis.settlements.length ? analysis.settlements.map(row=><Settlement key={row.kegId} row={row} canViewCosts={canViewCosts}/>)
      : <p className="muted">该营业日没有已记录售罄的酒桶。</p>}
    <Reconciliation snapshot={snapshot}/>
  </>;
}

export default function YouzanSalesAnalysis({day, paymentSnapshot, canMap, canViewInventory, supplyGaps}: {day: string; canMap: boolean; canViewInventory: boolean; paymentSnapshot: PaymentSnapshot | null; supplyGaps?: DailySupplyGap[]}) {
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState<ReviewTarget | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  function openReview(beer?: BeerSales) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTarget({beerId: beer?.beerId ?? null, beerName: beer?.beerName ?? null});
  }
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      setRefreshing(true); setError('');
      try {
        const response = await fetch('/api/reports/youzan/analysis?day='+encodeURIComponent(day), {cache:'no-store', signal:controller.signal});
        const result = await response.json().catch(()=>null);
        if (!response.ok || result?.day !== day || !result?.analysis || !result?.source) {
          if (!controller.signal.aborted && (response.status === 401 || response.status === 403)) {
            setData(null); setTarget(null);
          }
          throw new Error(result?.error || result?.message || '暂时无法读取销售分析，请重试。');
        }
        if (!controller.signal.aborted) setData(result);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : '读取销售分析失败');
        }
      } finally {
        if (!controller.signal.aborted) setRefreshing(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [day, attempt]);
  return <section aria-labelledby="yz-sales-heading" className="yz-analysis">
    <h4 id="yz-sales-heading">每日销售分析</h4>
    {error && <div className="youzan-hint youzan-error" role="alert">{error}
      <Button type="button" variant="outline" onClick={()=>setAttempt(n=>n+1)}>重新读取分析</Button></div>}
    {data?.day===day ? <AnalysisBody {...data} openReview={openReview} paymentSnapshot={paymentSnapshot} supplyGaps={supplyGaps}/> : !error && <p role="status" className="muted">正在汇总点酒明细与酒桶记录…</p>}
    {target && data?.day===day && <SalesReviewDialog day={day} target={target} analysis={data.analysis} source={data.source}
      canMap={canMap} canViewInventory={canViewInventory}
      orderIds={data.reconciliation.orders.map(row=>row.tid)}
      openOrder={tid=>{setTarget(null);requestAnimationFrame(()=>showPayment(tid));}}
      refreshing={refreshing} error={error} refresh={()=>setAttempt(n=>n+1)}
      close={()=>setTarget(null)} restoreFocus={()=>opener.current?.focus()}/>}
  </section>;
}
