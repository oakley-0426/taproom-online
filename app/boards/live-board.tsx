'use client';

import {BoardHeading, BoardRail} from './board-rail';
import {ChevronDown, GripVertical} from 'lucide-react';
import {useBoardSwap,type SwapControl} from './use-board-swap';
import BoardMountTime from './board-mount-time';
import BoardArtwork from './board-artwork';
import type {BoardBeer, BoardLiveRow, BoardOverview} from '@/lib/board-overview';
import {expiryNotice} from '@/lib/board-expiry';

export function liveStyle(beer?: BoardBeer | null) {
  return [beer?.styleLabel, beer?.style].map(value => value?.trim()).find(value =>
    value && !['待分类', '未分类', '未知', '其他'].includes(value)
  ) || '';
}

export function BeerStock({beer}: {beer: BoardBeer}) {
  return <span className="board-live-stock">同款在库 {beer.stockCount} 桶</span>;
}

function reserveName(row: BoardLiveRow) {
  return row.reserve?.beer.name || (row.candidates.length ? '待选备款' : '暂无可用备桶');
}

function ExpiryFlag({expires, today}: {expires?: string; today: string}) {
  const notice = expiryNotice(expires, today);
  return notice ? <span className={'board-live-issue'+(notice==='已过期'?' is-expired':'')}>{notice}</span> : null;
}

export function BoardReserveSummary({row, today, compact = false}: {row: BoardLiveRow; today: string; compact?: boolean}) {
  const {reserve} = row;
  const empty = !row.current && !row.waiting && !row.plan && !row.candidates.length;
  return <>
    <span className="board-next-label">下一款
      {reserve ? <span className="board-ready">{row.plan?.selectedAt && row.plan.nextBeerId===reserve.beer.id ? '已备妥' : '自动推荐'}</span> : !empty && <span className="board-missing">缺备款</span>}
      <ExpiryFlag expires={reserve?.expires} today={today}/>
    </span>
    <strong className="board-next-name">{reserveName(row)}</strong>
    {reserve && <>
      <span className="board-next-spec">{reserve.liters} L · <BeerStock beer={reserve.beer}/></span>
      {!compact && <span className="board-next-status">备桶 {reserve.kegId} · 到期 {reserve.expires || '待核对'}</span>}
    </>}
  </>;
}

function BoardSummary({rows}: {rows: BoardLiveRow[]}) {
  const paused = rows.filter(row=>row.current?.paused).length;
  const serving = rows.filter(row=>row.current && !row.current.paused).length;
  const missing = rows.filter(row=>!row.reserve).length;
  return <span className="board-live-summary">
    <span>{rows.length} 个销售位</span>
    <span className="board-ready">供应中 {serving}</span>
    <span className={paused ? 'board-paused-count' : ''}>暂停 {paused}</span>
    <span className={rows.some(row=>(row.current||row.waiting||row.plan)&&!row.reserve) ? 'board-missing' : ''}>缺备款 {missing}</span>
  </span>;
}

type Props = {
  boards: BoardOverview['boards'];
  today: string;
  onSlot: (slotId: string, trigger: HTMLElement) => void;
  onOperate: (row: BoardLiveRow, trigger: HTMLElement, mode?: 'reserve') => void;
  onPick?: (row: BoardLiveRow, trigger: HTMLElement) => void;
  pickDisabled: boolean;
  canManageTap: boolean;
  canMount: boolean;
  swap?: SwapControl;
};

export default function LiveBoard({boards, today, onSlot, onOperate, onPick, pickDisabled, canManageTap, canMount, swap}: Props) {
  const movement=useBoardSwap(boards,swap);
  return <>
    {movement.message&&<p className="board-swap-hint" role="status"><GripVertical size={14} aria-hidden/>{movement.message}</p>}
    <BoardRail label="在枪酒板">
    {boards.map(board => <section key={board.id} className={'board-live-browser board-color-' + board.index}
      aria-labelledby={'board-live-title-' + board.id}>
      <BoardHeading board={board} boards={boards} prefix="board-live-title-" summary={<BoardSummary rows={board.live}/>}/>
      <div className="board-live-slots">
        {board.live.map(row => {
          const {slot, current, plan, waiting, reserve} = row;
          const active = current || waiting;
          const beer = active?.beer;
          const style = liveStyle(beer);
          const action = reserve || plan?.selectedAt ? '更换备款' : '选择备款';
          const pick = row.pickBlocked ? undefined : onPick;
          const next = <>
            <BoardReserveSummary row={row} today={today} compact/>
            {pick && <span className="board-next-action">{action} <ChevronDown aria-hidden size={14}/></span>}
          </>;
          const canOperate = current ? canManageTap : canMount;
          const status = current ? (current.paused ? '暂停供应' : '供应中') : waiting ? '待上枪' : '尚未上枪';
          const handle=movement.handle(row);
          const left = <>
              <span className="board-live-leading">
                {handle?<span className="board-swap-space" aria-hidden/>:<span className="board-live-id">{slot.id}</span>}
                {beer && <BoardArtwork beer={beer} compact/>}
              </span>
              <span className="board-live-info">
                {beer && <strong className="board-live-name">{beer.name}</strong>}
                <span className="board-live-supply">
                  <span className={'board-live-state' + (current?.paused ? ' is-paused' : current ? ' is-active' : '')}>{status}</span>
                  <ExpiryFlag expires={active?.expires} today={today}/>
                  {(current?.issue || plan?.review) && <span className="board-live-issue">待核对</span>}
                </span>
                {beer && <span className="board-live-meta">
                  {style && <span className="board-live-style">{style}</span>}
                  {active?.liters && <span>{active.liters} L</span>}
                  <BeerStock beer={beer}/>
                </span>}
                {current && <BoardMountTime mountedAt={current.mountedAt}/>}
              </span>
          </>;
          return <div className="board-slot-track" key={slot.id} data-slot-id={slot.id} data-swap={movement.stateFor(row)}>
          <article className="board-live-card" {...movement.cardProps(row)}>
            <div className="board-live-left">
              {handle}
              <button id={'board-slot-' + slot.id} className="board-live-detail-trigger" type="button" aria-haspopup="dialog"
                aria-label={[slot.id, beer?.name, status, expiryNotice(active?.expires, today), canOperate ? (current ? '维护在枪状态' : '办理上枪') : '销售位详情'].filter(Boolean).join(' ')}
                onClick={event => {movement.clear(); canOperate ? onOperate(row, event.currentTarget, !active && reserve ? 'reserve' : undefined) : onSlot(slot.id, event.currentTarget);}}>
                {left}
              </button>
            </div>
            <div className="board-live-backup">
              {pick ? <button type="button" className="board-live-next" aria-haspopup="dialog"
                aria-label={[slot.id, action, reserveName(row), reserve && ('同款在库 ' + reserve.beer.stockCount + ' 桶'), expiryNotice(reserve?.expires, today)].filter(Boolean).join('，')}
                disabled={pickDisabled} onClick={event => {movement.clear();pick(row, event.currentTarget);}}>{next}</button>
                : <div className="board-live-next">{next}</div>}
            </div>
          </article></div>;
        })}
      </div>
    </section>)}
  </BoardRail></>;
}
