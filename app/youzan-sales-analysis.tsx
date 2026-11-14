'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { SalesAnalysis, SalesTotals, BeerSales, KegSettlement } from '@/lib/youzan-sales-analysis';
import SalesReviewDialog, {type ReviewTarget} from './youzan-sales-review';
import './youzan-sales-analysis.css';

export type SalesSource = {
  orderCoverage: boolean;
  refundCoverage: boolean;
  unknownTimeLines: number;
  unmatchedLines: number;
  syncStart: string | null;
  syncEnd: string | null;
  changeAt: string | null;
};
type Result = { day: string; analysis: SalesAnalysis; canViewCosts: boolean; source: SalesSource };

const decimal = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 3});
const money = new Intl.NumberFormat('zh-CN', {style: 'currency', currency: 'CNY'});
const amount = (fen: number) => money.format(fen / 100);
const units = (n: number, unit: string) => decimal.format(n) + ' ' + unit;
const metric = (n: number | null | undefined, unit: string) => n == null ? '待核对' : units(n, unit);
const percent = (n: number | null | undefined) => n == null ? '待核对' : decimal.format(Math.round(n * 100) / 100) + '%';
const fee = (n: number | null | undefined) => n == null ? '待核对' : amount(n);
const labels = {cups:'总杯数', litres:'折算售出升数', netFen:'订单净销售额'};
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
  return <><span>待核对</span>{known != null && known !== 0 && <small>已核实 {format(known)}</small>}</>;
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

function SalesOverview({totals, source, openReview}: {totals: SalesTotals; source: SalesSource; openReview: () => void}) {
  const known = {netFen: totals.knownNetFen, cups: totals.knownCups, litres: totals.knownLitres};
  return <dl className="yz-sales-totals">{metrics.map(field => {
    const complete = totals[field] != null && source.orderCoverage && (field !== 'netFen' || source.refundCoverage);
    const value = complete ? totals[field] : known[field] || null;
    const formatted = value == null ? '待核对' : field === 'netFen' ? amount(value) : units(value, field === 'cups' ? '杯' : 'L');
    return <div key={field} className={'yz-kpi yz-kpi-' + field}>
      <dt>{labels[field]}</dt>
      <dd>{complete || value != null ? <strong className="yz-kpi-value">{formatted}</strong> :
          <button type="button" className="yz-kpi-link yz-kpi-value" onClick={openReview}>待核对</button>}
        {!complete && value != null && <small><button type="button" className="yz-kpi-link" onClick={openReview}>已核实部分 · {field === 'netFen' ? '总额' : '总量'}待核对</button></small>}
      </dd>
    </div>;
  })}</dl>;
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

function BeerRanking({beers, openReview}: {beers: BeerSales[]; openReview: (beer?: BeerSales) => void}) {
  const [sort, setSort] = useState<Ordering>('cups');
  const rows = [...beers].sort((a,b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || a.beerName.localeCompare(b.beerName, 'zh-CN'));
  const columns = [sort, ...metrics.filter(key => key !== sort)].slice(0,3) as Ordering[];
  const maximum = Math.max(rows[0]?.[sort] ?? 0, 0);
  let rank = 0;
  return <section className="yz-ranking" aria-labelledby="yz-rank-heading">
    <div className="yz-analysis-subhead">
      <h5 id="yz-rank-heading">酒款销量与速度 <small>{rows.length} 款</small></h5>
      <div className="yz-ranking-actions">
      <Button type="button" variant="outline" onClick={()=>openReview()}>待核对信息</Button>
      {rows.length > 1 && <label>排序<select value={sort} onChange={event => setSort(event.target.value as Ordering)}>
        {orderings.map(([key, label]) => <option key={key} value={key}>{label}从高到低</option>)}
      </select></label>}
      </div>
    </div>
    {rows.length ? <>
      <div className="yz-rank-grid yz-rank-head" aria-hidden="true">
        <span>酒款</span>{columns.map(field => <span key={field}>{rankLabels[field]}</span>)}<span/>
      </div>
      <ul className="yz-beer-list">{rows.map((beer, i) => {
        const value = beer[sort];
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
            <dl className="yz-beer-metrics">
              {metrics.map(field => <div key={field}><dt>{labels[field]}</dt><dd><SalesMetric row={beer} field={field}/></dd></div>)}
              <div><dt>有效在售</dt><dd>{metric(beer.hours, '小时')}</dd></div>
              <div><dt>每小时杯数</dt><dd>{metric(beer.cupsPerHour, '杯')}</dd></div>
              <div><dt>每小时升数</dt><dd>{metric(beer.litresPerHour, 'L')}</dd></div>
            </dl>
            {!!beer.reasons.length && <div className="yz-rank-review"><p>{beer.reasons.join('。')}</p>
              <Button type="button" variant="outline" onClick={()=>openReview(beer)}>核对这款酒</Button></div>}
          </div>
        </details></li>;
      })}</ul>
    </> : <p className="yz-empty">该营业日暂无可核对的酒款销量。</p>}
  </section>;
}

function AnalysisBody({analysis, day, source, canViewCosts, paymentSnapshot, openReview}: Result & {paymentSnapshot: PaymentSnapshot | null; openReview: (beer?: BeerSales) => void}) {
  return <>
    <div className="yz-overview">
      <SalesOverview totals={analysis.totals} source={source} openReview={()=>openReview()}/>
      {paymentSnapshot && <HourlyPayments day={day} snapshot={paymentSnapshot}/>}
    </div>
    {(!source.orderCoverage || !source.refundCoverage) && <p className="youzan-hint">{!source.orderCoverage && '订单明细尚未完整覆盖所选营业日。'}{!source.refundCoverage && '退款记录待核对，净销售额暂未完整。'}</p>}
    <BeerRanking beers={analysis.beers} openReview={openReview}/>
    <h5>单桶售罄结算</h5>
    {analysis.settlements.length ? analysis.settlements.map(row=><Settlement key={row.kegId} row={row} canViewCosts={canViewCosts}/>)
      : <p className="muted">该营业日没有已记录售罄的酒桶。</p>}
    {(source.unknownTimeLines > 0 || source.unmatchedLines > 0) && <p className="youzan-hint">点酒时间待核对 {source.unknownTimeLines} 行 · 商品匹配待核对 {source.unmatchedLines} 行</p>}
  </>;
}

export default function YouzanSalesAnalysis({day, paymentSnapshot, canMap}: {day: string; canMap: boolean; paymentSnapshot: PaymentSnapshot | null}) {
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
    {data ? <AnalysisBody {...data} openReview={openReview} paymentSnapshot={paymentSnapshot}/> : !error && <p role="status" className="muted">正在汇总点酒明细与酒桶记录…</p>}
    {target && data && <SalesReviewDialog day={day} target={target} analysis={data.analysis} source={data.source}
      canMap={canMap} refreshing={refreshing} error={error} refresh={()=>setAttempt(n=>n+1)}
      close={()=>setTarget(null)} restoreFocus={()=>opener.current?.focus()}/>}
  </section>;
}
