import {salesBoardHref} from '@/lib/sales-board-link';
import type {DailyBoardSnapshot} from '@/lib/daily-board-report';

export default function DailyBoardReport({snapshot}:{snapshot:DailyBoardSnapshot}){
 return <section className="daily-board-summary" aria-label="四板营业日报"><p className="muted">售罄记录归于 {snapshot.day}。补货跟进依据生成时的库存和未收订单。</p><div className="daily-board-grid">{snapshot.boards.map((board,index)=><section className={'daily-board daily-board-'+index} key={board.id}><header><h4>{board.name}</h4></header><h5>每日消耗</h5><ul>{(board.consumption.length?board.consumption:['未记录售罄；实际消耗待核对']).map((line,i)=><li key={i}>{line}</li>)}</ul><h5>待采购</h5><ul>{(board.purchasing.length?board.purchasing:['生成时未见备用缺口；仍需按原订单核对']).map((line,i)=><li key={i}>{snapshot.gaps?.find(gap=>line.startsWith(gap.slot+'：'))?<a href={salesBoardHref(line.split('：')[0])}>{line}</a>:line}</li>)}</ul></section>)}</div>{snapshot.unclassified.length>0&&<details><summary>待核对归属 · {snapshot.unclassified.length} 项</summary><ul>{snapshot.unclassified.map((line,i)=><li key={i}>{line}</li>)}</ul></details>}</section>;
}
