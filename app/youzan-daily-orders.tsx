'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { defaultReportDay, fixedYouzanWindow } from '@/lib/store-business-hours';
import type { YouzanOrder as Order } from '@/lib/youzan-client';
import YouzanSalesAnalysis from './youzan-sales-analysis';
import './youzan-daily-orders.css';

type DailyOrders = {
  day: string;
  configured: boolean;
  window: { start: string; end: string; basis: string; phase?: 'upcoming'|'open'|'closed' };
  legacyWindow?: { start:string; end:string; syncedAt:string } | null;
  report: {
    syncedAt: string;
    orderCount: number;
    paymentFen: number;
    recentWindow: boolean;
    outsideHours?: {start:string; end:string; orderCount:number; paymentFen:number} | null;
    orders: Order[];
  } | null;
};

const yuan = new Intl.NumberFormat('zh-CN', {style: 'currency', currency: 'CNY'});
const shanghaiTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

function displayTime(value: string) {
  if (!value) return '待核对';
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value)) return value.replace('T', ' ');
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? value : shanghaiTime.format(timestamp);
}

function paymentHours(day: string, window: DailyOrders['window']) {
  const clock = (timestamp: string) => timestamp.slice(11).replace(/:00$/, '');
  const endDay = window.end.slice(0, 10);
  if (!window.start.startsWith(day + ' ') || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(window.end)) {
    return window.start + ' 至 ' + window.end;
  }
  return clock(window.start) + ' 至 ' + (endDay > day ? '次日 ' : '') + clock(window.end);
}

const tradeLabels: Record<string, string> = {
  WAIT_BUYER_PAY: '待付款', WAIT_SELLER_SEND_GOODS: '待发货', WAIT_BUYER_CONFIRM_GOODS: '待收货',
  TRADE_SUCCESS: '交易完成', TRADE_CLOSED: '交易关闭', TRADE_CLOSE: '交易关闭',
  TRADE_REFUND: '退款中', PAID: '已付款',
};
const refundLabels: Record<number, string> = {
  0: '无退款', 1: '退款处理中', 11: '退款处理中', 2: '部分退款成功', 12: '全额退款成功',
};

function OrderDetails({order,day}: {order: Order; day?: string}) {
  const afterMidnight = !!day && order.paidAt?.slice(0,10) > day;
  return <details className="youzan-order">
    <summary>
      <span className="youzan-order-id">{order.tid}</span>{afterMidnight && <small className="youzan-overnight">次日凌晨</small>}
      <span>{yuan.format(order.paymentFen / 100)}</span>
    </summary>
    <div className="youzan-order-info">
      <span>交易单创建时间 {order.createdAt ? displayTime(order.createdAt) : "未提供"}</span>
      <span>付款时间 {displayTime(order.paidAt)}</span>
      <span>交易成功时间 {order.succeededAt ? displayTime(order.succeededAt) : "未记录"}</span>
      <span>{tradeLabels[order.status] ?? (order.status || '交易状态待核对')}</span>
      <span>{order.refundState === null ? '退款状态待核对' : refundLabels[order.refundState] ?? '退款状态待核对'}</span>
    </div>
    {order.items.length > 0 ? <ul className="youzan-items">
      {order.items.map((item, index) => <li key={item.oid || index}>
        <span>{item.title || '未提供商品名称'}</span><span>× {item.quantity}</span>
        <span>{yuan.format(item.paymentFen / 100)}</span>
      </li>)}
    </ul> : <p className="muted">该订单未返回商品明细。</p>}
  </details>;
}

type OffhoursData = {
  day:string; start:string; end:string;
  report:{orderCount:number; paymentFen:number; orders:Order[]; syncedAt:string} | null;
};
function OffhoursPayments({day, revision, summary}: {day:string; revision:number; summary?: {orderCount:number;paymentFen:number} | null}) {
  const [opened, setOpened] = useState(false);
  const [data, setData] = useState<OffhoursData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [limit, setLimit] = useState(20);
  useEffect(()=>{
    if(!opened) return;
    const controller=new AbortController();
    async function read() {
      setError(''); setData(null); setLimit(20);
      try{
        const response=await fetch('/api/reports/youzan/offhours?day='+encodeURIComponent(day),{cache:'no-store',signal:controller.signal});
        const body=await response.json().catch(()=>null);
        if(!response.ok || !body || body.day!==day) throw new Error(body?.error||'暂时无法读取营业时间外付款。');
        if(!controller.signal.aborted)setData(body);
      }catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'读取失败。');}
    }
    void read(); return ()=>controller.abort();
  }, [day,opened,revision,attempt]);
  return <details className="yz-mappings youzan-offhours" onToggle={e=>{if(e.currentTarget.open)setOpened(true);}}>
    <summary>营业时间外付款{summary && <small className="youzan-overnight">{summary.orderCount} 笔 · {yuan.format(summary.paymentFen/100)}</small>}</summary>
    {opened && <>
      <p className="muted">核对所选日 02:00 至 18:00 前的付款，单独统计。</p>
      {error ? <div role="alert" className="youzan-hint youzan-error">{error}<Button type="button" variant="outline" onClick={()=>setAttempt(n=>n+1)}>重新读取付款</Button></div>
      : !data ? <p role="status">正在读取营业时间外付款…</p>
      : <><p className="youzan-period">{data.start} 至 {data.end}</p>
        {!data.report ? <p>该日营业时间外付款尚未同步，与营业订单一同更新。</p> : <>
          <dl className="youzan-metrics"><div><dt>营业时间外付款订单</dt><dd>{data.report.orderCount} <small>笔</small></dd></div><div><dt>营业时间外付款总额（退款前）</dt><dd>{yuan.format(data.report.paymentFen/100)}</dd></div></dl>
          <p className="muted">上次同步 {displayTime(data.report.syncedAt)}</p>
          {data.report.orders.length ? <>
            {data.report.orders.slice(0,limit).map(order=><OrderDetails key={order.tid} order={order}/>)}
            {data.report.orders.length>limit && <Button type="button" variant="outline" onClick={()=>setLimit(n=>n+20)}>查看更多营业时间外订单</Button>}
          </> : <p>该时段没有已付款订单。</p>}
        </>}
      </>}
    </>}
  </details>;
}

function YouzanDay({day, canSync, canMap}: {day: string; canSync: boolean; canMap: boolean}) {
  const [data, setData] = useState<DailyOrders | null>(null);
  const [phase, setPhase] = useState<'reading' | 'syncing' | 'idle'>('reading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [limit, setLimit] = useState(20);
  const [syncRevision, setSyncRevision] = useState(0);
  const active = useRef<AbortController | null>(null);

  const load = useCallback(async (sync: boolean) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase(sync ? 'syncing' : 'reading');
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/reports/youzan?day=' + encodeURIComponent(day), {
        method: sync ? 'POST' : 'GET', cache: 'no-store', signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!response.ok || !result) {
        if (response.status === 401 || response.status === 403) setData(null);
        throw new Error(typeof result?.error === 'string' ? result.error : '读取有赞订单失败，请重试。');
      }
      setData(result);
      if (sync) {
        const pending = [
          result.salesSync?.orders === 'failed' && '订单变更明细',
          result.salesSync?.refunds === 'failed' && '退款记录',
          result.salesSync?.offhours === 'failed' && '营业时间外付款',
        ].filter(Boolean);
        setNotice(pending.length ? '付款订单已更新。'+pending.join('、')+'同步失败，系统将自动重试。' : '已更新所选营业日的订单。');
        setSyncRevision(value => value + 1);
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '网络连接中断，请重试。');
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (!controller.signal.aborted) setPhase('idle');
      }
    }
  }, [day]);

  useEffect(() => {
    void load(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [load]);

  const report = data?.report;
  return <>
    <p className="youzan-hours">
      {data?.window ? <><span>付款时段（北京时间）</span> {paymentHours(day, data.window)}</>
        : '营业时间 · 北京时间 18:00 至次日 02:00'}
    </p>
    {canSync && data?.configured && <Button className="youzan-sync" type="button" disabled={phase !== 'idle'} onClick={() => void load(true)}>
      {phase === 'syncing' ? '正在同步…' : '同步该日订单'}
    </Button>}
    <div className="youzan-day">
    {data && !data.configured && <p className="youzan-hint">有赞订单尚未配置，请管理员运行有赞订单配置工具。</p>}
    {error && <div className="youzan-hint youzan-error" role="alert"><span>{error}</span>
      <Button variant="outline" type="button" disabled={phase !== 'idle'} onClick={() => void load(false)}>重新读取</Button>
    </div>}
    <p className="youzan-feedback" role="status">{phase === 'reading' ? '正在读取已同步的订单…' : phase === 'syncing' ? '正在向有赞查询所选时段的订单…' : notice}</p>
    {data && <YouzanSalesAnalysis key={'analysis-'+syncRevision} day={day} canMap={canMap}
      paymentSnapshot={report && data ? {orders: report.orders, orderCount: report.orderCount, end: data.window.end} : null}/>}
    {data && <OffhoursPayments day={day} revision={syncRevision} summary={data.report?.outsideHours}/>}
    {data?.legacyWindow && <p className="youzan-hint">上次按旧时段 {data.legacyWindow.start} 至 {data.legacyWindow.end} 同步。请重新同步此日，更新为 18:00 至次日 02:00 的订单。</p>}
    {data?.window?.phase==='upcoming' && <p className="youzan-hint">该营业日尚未开始，18:00 开始计入营业付款。当前可核对该日营业时间外付款。</p>}
    {data?.window?.phase==='open' && <p className="muted">营业中，订单统计截至上述查询时刻。</p>}
    {data?.configured && !report && !data.legacyWindow && data.window?.phase!=='upcoming' && <p className="muted">{canSync ? '该营业日尚未同步。' : '该营业日尚未同步，请联系有日报更新权限的员工。'}</p>}
    {report && <>
      <dl className="youzan-metrics">
        <div><dt>付款订单</dt><dd>{report.orderCount} <small>笔</small></dd></div>
        <div><dt>付款总额（退款前）</dt><dd>{yuan.format(report.paymentFen / 100)}</dd></div>
      </dl>
      <p className="muted">上次同步 {displayTime(report.syncedAt)}{report.recentWindow ? ' · 近期订单可能延迟，可稍后再同步。' : ''}</p>
      {report.orders.length ? <>
        <h4>订单明细</h4>
        {report.orders.slice(0, limit).map(order => <OrderDetails key={order.tid} order={order} day={day}/>)}
        {report.orders.length > limit && <Button variant="outline" type="button" onClick={() => setLimit(value => value + 20)}>查看更多订单</Button>}
      </> : <p className="muted">本次同步未查到该时段的已付款订单。</p>}
    </>}
    </div>
  </>;
}

export default function YouzanDailyOrders({canSync, canMap}: {canSync: boolean; canMap: boolean}) {
  const [now, setNow] = useState(()=>Date.now());
  const [selected, setSelected] = useState<string | null>(null);
  const lastOpenedDay = defaultReportDay(now);
  const day = selected ?? lastOpenedDay;
  const today = new Date(now + 8 * 3_600_000).toISOString().slice(0,10);
  useEffect(()=>{
    const nextOpen = fixedYouzanWindow(lastOpenedDay).openMs + 86_400_000;
    const timer = window.setTimeout(()=>setNow(Date.now()),Math.max(1,nextOpen-Date.now()));
    const onFocus=()=>setNow(Date.now());
    window.addEventListener('focus',onFocus);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('focus',onFocus);};
  }, [lastOpenedDay]);
  return <section className="report-item youzan-daily" aria-labelledby="youzan-daily-heading">
    <h3 id="youzan-daily-heading">有赞门店订单</h3>
    <label className="youzan-date">营业日<Input type="date" max={today} value={day} onChange={event => setSelected(event.target.value)} /></label>
    {day ? <YouzanDay key={day} day={day} canSync={canSync} canMap={canMap}/> : <>
      <p className="youzan-hours">营业时间 · 北京时间 18:00 至次日 02:00</p>
      <p className="youzan-day muted" role="status">请选择营业日。</p>
    </>}
  </section>;
}
