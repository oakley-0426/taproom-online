'use client';

import {useRef, useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import type {SalesAnalysis, SalesIssue} from '@/lib/youzan-sales-analysis';
import type {SalesSource} from './youzan-sales-analysis';
import YouzanProductMappings from './youzan-product-mappings';
import YouzanLineEvidence from './youzan-line-evidence';

export type ReviewTarget = {beerId: string | null; beerName: string | null};
type Section = 'issues' | 'product' | 'evidence';
type Location = {section: Section; issue?: SalesIssue};
const sections = {issues: '待核对明细', product: '商品与杯型', evidence: '出杯核对'} as const;

function sourceHint(reason: string) {
  if (/退款|金额/.test(reason)) return '核对有赞原单和退款单，随后同步该日订单。';
  if (/覆盖|营业日订单/.test(reason)) return '请在日报同步该日订单，再查看结果。';
  if (/供应|在售|多个桶/.test(reason)) return '请核对该桶的上枪、暂停和下枪时间。';
  if (/杯型|映射/.test(reason)) return '原单缺少可识别的商品或规格编号，请先核对有赞商品明细。';
  return '请核对原始订单和相关业务记录。';
}

export default function SalesReviewDialog({day, target, analysis, source, canMap, canViewInventory, orderIds, openOrder, refreshing, error, refresh, close, restoreFocus}: {
  day: string; target: ReviewTarget; analysis: SalesAnalysis; source: SalesSource; canMap: boolean;
  canViewInventory: boolean; orderIds: string[]; openOrder: (tid:string) => void;
  refreshing: boolean; error: string; refresh: () => void; close: () => void; restoreFocus: () => void;
}) {
  const [scope, setScope] = useState(target);
  const [location, setLocation] = useState<Location>({section:'issues'});
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(20);
  const [edit, setEdit] = useState<'idle'|'editing'|'saving'>('idle');
  const scroll = useRef<HTMLDivElement>(null);
  const scoped = scope.beerName !== null;
  const matchesScope = (row: ReviewTarget) => !scoped || (scope.beerId ? row.beerId === scope.beerId : !row.beerId && row.beerName === scope.beerName);
  const issues = analysis.issues.filter(matchesScope);
  const beer = scoped ? analysis.beers.find(matchesScope) : undefined;
  const needle = query.trim().toLocaleLowerCase();
  const filtered = issues.filter(row => [row.beerName, row.orderId, row.lineId, row.reason, ...row.kegIds]
    .some(value => value.toLocaleLowerCase().includes(needle)));
  const notes = new Set<string>();
  if (!source.orderCoverage) notes.add('营业日订单覆盖不完整');
  if (!source.refundCoverage) notes.add('该营业日的退款记录尚未完整同步');
  for (const reason of beer?.reasons ?? []) {
    if (!issues.some(row => row.reason === reason)) notes.add(reason);
  }
  const historyChecks = scoped ? [] : analysis.beers.filter(row => row.reasons.includes('有效在售时长待核对'));
  function canLeave() {
    return edit === 'idle' || (edit === 'editing' && window.confirm('要放弃当前编辑的内容吗？'));
  }
  function go(next: Location) {
    if (!canLeave()) return;
    setEdit('idle'); setLocation(next);
    scroll.current?.scrollTo(0, 0);
  }
  function showAll() {
    if (!canLeave()) return;
    setEdit('idle'); setScope({beerId:null, beerName:null});
    setLocation({section:'issues'}); setQuery(''); setLimit(20);
  }

  return <Dialog open onOpenChange={open=>{if (!open && canLeave()) close();}}>
    <DialogContent className="yz-review-dialog" onCloseAutoFocus={event=>{event.preventDefault(); restoreFocus();}}>
      <DialogHeader>
        <DialogTitle>销售待核对信息</DialogTitle>
        <DialogDescription>{day} 营业日{scoped ? ' · '+(scope.beerName || '酒款待核对') : ' · 全部酒款'}</DialogDescription>
      </DialogHeader>
      <div className="yz-review-nav" aria-label="核对内容">
        {(Object.keys(sections) as Section[]).filter(section=>canMap || section==='issues').map(section=>
          <Button type="button" key={section} aria-pressed={section===location.section}
            variant={section===location.section?'default':'outline'} disabled={edit==='saving'}
            onClick={()=>{if(section!==location.section) go({section});}}>{sections[section]}</Button>)}
        {scoped && <Button type="button" variant="ghost" disabled={edit==='saving'} onClick={showAll}>查看全部酒款</Button>}
      </div>
      <div className="yz-review-scroll" ref={scroll}>
        {refreshing && <p role="status">正在更新核对结果…</p>}
        {error && <div role="alert" className="youzan-hint youzan-error">核对清单未能更新。{error}
          <Button type="button" variant="outline" onClick={refresh}>重新读取</Button></div>}
        {location.section==='issues' && <>
          {!canMap && <p className="muted">当前账号可查看核对明细。维护记录需要日报更新和酒款查看权限。</p>}
          {[...notes].map(note=><p className="youzan-hint" key={note}>{note}。{sourceHint(note)}</p>)}
          {historyChecks.length>0 && <details className="yz-history-checks">
            <summary>有效在售时长待核对 · {historyChecks.length} 款</summary>
            <p>{historyChecks.map(row=>row.beerName || '酒款待核对').join('、')}</p>
            <small>{sourceHint('在售')}</small>
          </details>}
          {issues.length>0 ? <>
            <label className="yz-review-search">查找待核对明细
              <Input type="search" value={query} placeholder="酒款、问题、订单号或桶号" onChange={event=>{setQuery(event.target.value); setLimit(20);}}/>
            </label>
            <p className="yz-review-count">共 {filtered.length} 项</p>
            <ul className="yz-review-list">{filtered.slice(0,limit).map(row=>
              <li key={JSON.stringify([row.orderId,row.lineId,row.reason])}>
                <div><strong>{row.beerName || '酒款待核对'}</strong><p>{row.reason}</p>
                  <small>
                    {orderIds.includes(row.orderId)?<a href={'#report-payment-'+row.orderId} onClick={event=>{
                      event.preventDefault(); if(canLeave())openOrder(row.orderId);
                    }}>订单 {row.orderId}</a>:`订单 ${row.orderId}`} · 明细 {row.lineId}
                    {row.kegIds.map(id=><span key={id}> · {canViewInventory?
                      <a href={'/?view=stock&kegId='+encodeURIComponent(id)}>桶 {id}</a>:`桶 ${id}`}</span>)}
                  </small>
                  {row.review==='source' && <small>{sourceHint(row.reason)}</small>}
                </div>
                {canMap && row.review!=='source' && <Button type="button" variant="outline" onClick={()=>go({section:row.review==='product'?'product':'evidence',issue:row})}>
                  {row.review==='product'?'核对商品与杯型':'核对订单行'}</Button>}
              </li>)}</ul>
            {!filtered.length && <p>没有匹配的明细，请调整搜索条件。</p>}
            {filtered.length>limit && <Button type="button" variant="outline" onClick={()=>setLimit(n=>n+20)}>查看更多明细</Button>}
          </> : <p>{notes.size ? '没有可逐行列出的待核对明细。' : '当前范围没有待核对的订单明细。'}</p>}
        </>}
        {canMap && location.section==='product' && <YouzanProductMappings key={location.issue?.productKey ?? 'products'}
          day={day} embedded initialProductKey={location.issue?.productKey ?? undefined}
          initialQuery={location.issue ? '' : scope.beerName ?? ''} onEditState={setEdit} onSaved={refresh}/>}
        {canMap && location.section==='evidence' && <YouzanLineEvidence day={day} embedded
          initialQuery={location.issue ? '' : scope.beerName ?? ''} initialOrderId={location.issue?.orderId}
          initialLineId={location.issue?.lineId} onEditState={setEdit} onSaved={refresh}/>}
      </div>
    </DialogContent>
  </Dialog>;
}
