'use client';

import {useRef, useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import type {SalesAnalysis, SalesIssue} from '@/lib/youzan-sales-analysis';
import {groupSalesIssues, hoursNote, reportHref, type IssueGroup} from '@/lib/youzan-review';
import type {SalesSource} from './youzan-sales-analysis';
import YouzanProductMappings from './youzan-product-mappings';
import YouzanLineEvidence from './youzan-line-evidence';

export type ReviewTarget = {beerId: string | null; beerName: string | null};
type Section = 'issues' | 'product' | 'evidence';
type Location = {section: Section; issue?: SalesIssue};
const sections = {issues: '待核对明细', product: '商品与杯型', evidence: '出杯核对'} as const;

function sourceHint(row:SalesIssue) {
  if(row.area==='supply') return '查看上枪、暂停和下枪时间。该问题影响酒桶归属和成本，已确认的出酒量仍然计入。';
  if(row.area==='amount') return '对照有赞原单和成功退款明细。';
  if(row.area==='product') return '原单缺少稳定的商品或规格编号，请核对有赞商品信息。';
  return '请核对原始订单和业务记录。';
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
  const filtered = issues.filter(row => [row.beerName, row.orderId, row.lineId, row.skuName??'', row.day??'', row.reason, ...row.kegIds]
    .some(value => value.toLocaleLowerCase().includes(needle)));
  const groups=groupSalesIssues(filtered);
  const notes = new Set<string>();
  if (!source.cutoffs.items) notes.add('缺少商品同步记录，仅计已收到的订单。');
  else if(!source.orderCoverage) notes.add('商品已同步至 '+source.cutoffs.items+'，后续订单未计入。');
  if (!source.cutoffs.refunds) notes.add('尚未收到该营业日的退款同步记录。');
  else if (!source.refundCoverage) notes.add('退款已同步至 '+source.cutoffs.refunds+'。');
  if(beer?.hoursStatus) notes.add(hoursNote(beer.hoursStatus)+'，暂不计算销售速度。');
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

  function detail(row:SalesIssue,index:number) {
    return <small key={index}>
      {row.scope==='cycle'&&row.day&&row.day!==day?<a href={reportHref(row.day)}>{row.day} 营业日报</a>:null}
      {' '}{orderIds.includes(row.orderId)?<a href={'#report-payment-'+row.orderId} onClick={event=>{
        event.preventDefault(); if(canLeave())openOrder(row.orderId);
      }}>订单 {row.orderId}</a>:'订单 '+row.orderId} · 明细 {row.lineId}
      {row.kegIds.map(id=><span key={id}> · {canViewInventory?
        <a href={'/?view=stock&kegId='+encodeURIComponent(id)}>桶 {id}</a>:'桶 '+id}</span>)}
    </small>;
  }
  function groupList(list:IssueGroup[]) {
    return <ul className="yz-review-list">{list.slice(0,limit).map(({key,issue:row,reasons,rows})=>
      <li key={key}>
        <div><strong>{row.beerName||'未命名商品'}</strong>
          {row.area!=='supply'&&row.skuName&&<span> · {row.skuName}</span>}
          <p>{reasons.join('、')}</p>
          {rows.length===1?detail(row,0):<details>
            <summary>涉及 {new Set(rows.map(r=>r.orderId)).size} 笔订单 · {rows.length} 条明细</summary>
            {rows.map(detail)}
          </details>}
          {row.review==='source'&&row.area!=='supply'&&<small>{sourceHint(row)}</small>}
        </div>
        {canMap&&row.scope!=='cycle'&&row.review!=='source'&&
          <Button type="button" variant="outline" onClick={()=>go({section:row.review==='product'?'product':'evidence',issue:row})}>
            {row.review==='product'?'核对商品与杯型':'核对订单行'}</Button>}
      </li>)}</ul>;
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
          {[...notes].map(note=><p className="youzan-hint" key={note}>{note}</p>)}
          {issues.length>0 ? <>
            <label className="yz-review-search">查找核对记录
              <Input type="search" value={query} placeholder="酒款、规格、日期、订单号或桶号" onChange={event=>{setQuery(event.target.value); setLimit(20);}}/>
            </label>
            <p className="yz-review-count">当日需核对 {groups.day.length} 项 · 同一商品规格合并显示</p>
            {groupList(groups.day)}
            {groups.supply.length>0&&<details className="yz-history-checks" open={!!needle||scoped||undefined}>
              <summary>上枪与换桶记录 · {groups.supply.length} 款</summary>
              <p>{sourceHint(groups.supply[0].issue)}</p>{groupList(groups.supply)}
            </details>}
            {groups.cycle.length>0&&<details className="yz-history-checks" open={!!needle||undefined}>
              <summary>整桶历史追溯 · {groups.cycle.length} 组</summary>
              <p>仅影响售罄结算。请到原营业日核对，未计入当日待办。</p>{groupList(groups.cycle)}
            </details>}
            {!filtered.length && <p>没有匹配的明细，请调整搜索条件。</p>}
            {Math.max(groups.day.length,groups.supply.length,groups.cycle.length)>limit &&
              <Button type="button" variant="outline" onClick={()=>setLimit(n=>n+20)}>查看更多明细</Button>}
          </> : <p>当前范围没有待核对的订单明细。</p>}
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
