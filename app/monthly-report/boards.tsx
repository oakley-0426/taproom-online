import {BEER_BOARDS} from '@/lib/beer-board';
import type {MonthlyReport} from '@/lib/monthly-report';
import {BoardHeading, BoardRail} from '../boards/board-rail';
import '../boards/boards.css';
import {hours,Table} from './display';

type Slot=MonthlyReport['supply']['slots'][number];

function SlotCard({slot}:{slot:Slot}){
  const [first,...others]=slot.beers;
  return <article className="board-live-card" data-slot-id={slot.slot}>
    <div className="board-live-left">
      <span className="board-live-id">{slot.slot}</span>
      <div className="board-live-info">
        {first?<><strong className="board-live-name">{first.name}</strong><span className="board-live-meta">{first.style} · {first.role}{others.length>0?' · '+hours(first.hours):''}</span></>:<span className="board-live-meta">本月无供应记录</span>}
        {others.length>0&&<details className="mr-board-detail"><summary>另 {others.length} 款</summary>{others.map(b=><div key={b.beerId}><strong>{b.name}</strong><small>{b.style} · {b.role} · {hours(b.hours)}</small></div>)}</details>}
      </div>
    </div>
    <div className="board-live-backup">
      <span className="board-next-label">月内有效供应</span>
      <strong className="board-next-name">{hours(slot.hours)}</strong>
      <details className="mr-board-detail"><summary>销售位规则</summary><span>{slot.plan}</span></details>
    </div>
  </article>;
}

export default function MonthlyBoards({slots}:{slots:Slot[]}){
  const unassigned=slots.filter(s=>s.boardIndex===null&&s.hours>0);
  return <>
    <BoardRail label="当月酒板">
      {BEER_BOARDS.map(board=>{
        const rows=slots.filter(s=>s.boardIndex===board.index);
        const total=rows.reduce((sum,row)=>sum+row.hours,0);
        return <section key={board.id} className={'board-live-browser board-color-'+board.index} aria-labelledby={'mr-board-'+board.id}>
          <BoardHeading board={board} boards={BEER_BOARDS} prefix="mr-board-" summary={rows.length+' 个销售位 · 月内 '+hours(total)}/>
          <div className="board-live-slots">{rows.map(row=><SlotCard key={row.slot} slot={row}/>)}</div>
        </section>;
      })}
    </BoardRail>
    {unassigned.length>0&&<section className="mr-section mr-board-unassigned"><h2>未分配销售位</h2>
      <Table title="未分配销售位的供应记录" columns={['月内供应酒款','风格','经营角色','有效供应']} rows={unassigned.flatMap(slot=>slot.beers.map(beer=>[beer.name,beer.style,beer.role,hours(beer.hours)]))}/>
    </section>}
  </>;
}
