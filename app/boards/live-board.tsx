'use client';

import {BoardHeading, BoardRail} from './board-rail';
import {ChevronDown} from 'lucide-react';
import {Button} from '@/components/ui/button';
import BoardMountTime from './board-mount-time';
import BoardArtwork from './board-artwork';
import type {BoardBeer, BoardLiveRow, BoardOverview} from '@/lib/board-overview';

export function liveStyle(beer?: BoardBeer | null) {
  return [beer?.styleLabel, beer?.style].map(value => value?.trim()).find(value =>
    value && !['待分类', '未分类', '未知', '其他'].includes(value)
  ) || '';
}

export function BeerStock({beer}: {beer: BoardBeer}) {
  return <span className="board-live-stock">在库 {beer.stockCount} 桶</span>;
}

function reserveName(row: BoardLiveRow) {
  return row.reserve?.beer.name || (row.candidates.length ? '待选备款' : '库存为空');
}

export function BoardReserveSummary({row}: {row: BoardLiveRow}) {
  const {reserve} = row;
  return <>
    <span className="board-next-label">备款</span>
    <strong className="board-next-name">{reserveName(row)}</strong>
    {reserve && <>
      <BeerStock beer={reserve.beer}/>
      <span className="board-next-status">备桶 {reserve.kegId}</span>
    </>}
  </>;
}

type Props = {
  boards: BoardOverview['boards'];
  onSlot: (slotId: string, trigger: HTMLElement) => void;
  onOperate: (row: BoardLiveRow, trigger: HTMLElement, mode?: 'reserve') => void;
  onPick?: (row: BoardLiveRow, trigger: HTMLElement) => void;
  pickDisabled: boolean;
  canManageTap: boolean;
  canMount: boolean;
  canFinish: boolean;
};

export default function LiveBoard({boards, onSlot, onOperate, onPick, pickDisabled, canManageTap, canMount, canFinish}: Props) {
  return <BoardRail label="在枪酒板">
    {boards.map(board => <section key={board.id} className={'board-live-browser board-color-' + board.index}
      aria-labelledby={'board-live-title-' + board.id}>
      <BoardHeading board={board} boards={boards} prefix="board-live-title-" summary={board.live.length+'个销售位 · 每位1在售＋1备用'}/>
      <div className="board-live-slots">
        {board.live.map(row => {
          const {slot, current, plan, waiting, reserve} = row;
          const beer = current ? current.beer : waiting?.beer;
          const style = liveStyle(beer);
          const action = reserve || plan?.selectedAt ? '调整备款' : '选择备款';
          const pick = row.pickBlocked ? undefined : onPick;
          const next = <>
            <BoardReserveSummary row={row}/>
            {pick && <span className="board-next-action">{action} <ChevronDown aria-hidden size={14}/></span>}
          </>;
          const canOperate = current ? canManageTap : canMount;
          const showMount = reserve && canMount && (!current || canFinish);
          const left = <>
              <span className="board-live-leading">
                <span className="board-live-id">{slot.id}</span>
                {beer && <BoardArtwork beer={beer} compact/>}
              </span>
              <span className="board-live-info">
                {beer && <span className="board-live-beer">
                  <strong className="board-live-name">{beer.name}</strong>
                  <BeerStock beer={beer}/>
                  {style && <span className="board-live-meta board-live-style">{style}</span>}
                </span>}
                <span className="board-live-supply">
                  <span className={'board-live-state' + (current?.paused ? ' is-paused' : current ? ' is-active' : '')}>
                    {current ? (current.paused ? '暂停供应' : '供应中') : waiting ? '待上枪 · ' + waiting.kegId : '尚未上枪'}
                  </span>
                  {(current?.issue || plan?.review) && <span className="board-live-issue">待核对</span>}
                </span>
                {current && <BoardMountTime mountedAt={current.mountedAt}/>}
              </span>
          </>;
          return <article key={slot.id} className="board-live-card" data-slot-id={slot.id}>
            <div className="board-live-left">
              <button id={'board-slot-' + slot.id} className="board-live-detail-trigger" type="button" aria-haspopup="dialog"
                aria-label={[slot.id, beer?.name, canOperate ? (current ? '维护在枪状态' : '办理上枪') : '销售位详情'].filter(Boolean).join(' ')}
                onClick={event => canOperate ? onOperate(row, event.currentTarget) : onSlot(slot.id, event.currentTarget)}>
                {left}
              </button>
            </div>
            <div className="board-live-backup">
            {pick ? <button type="button" className="board-live-next" aria-haspopup="dialog"
              aria-label={[slot.id, action, reserveName(row), reserve && ('在库 ' + reserve.beer.stockCount + ' 桶，备桶 ' + reserve.kegId)].filter(Boolean).join('，')}
              disabled={pickDisabled} onClick={event => pick(row, event.currentTarget)}>{next}</button>
              : <div className="board-live-next">{next}</div>}
            {showMount && <Button type="button" size="sm" className="board-live-mount" aria-haspopup="dialog"
              aria-description={slot.id+' · '+reserve.beer.name+' · '+reserve.kegId}
              onClick={event => onOperate(row, event.currentTarget, 'reserve')}>上枪</Button>}
            </div>
          </article>;
        })}
      </div>
    </section>)}
  </BoardRail>;
}
