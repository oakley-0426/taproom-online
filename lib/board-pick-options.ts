import type {BoardLiveRow,BoardOverview} from './board-overview';

import {expiryNotice} from './board-expiry';

export function boardPickOptions(row:BoardLiveRow,view:Pick<BoardOverview,'boards'|'uncategorized'>,today:string){
 const stock=[...view.boards.flatMap(board=>board.stock),...view.uncategorized.stock];
 const sameBoard=new Set(view.boards.find(board=>board.index===row.slot.board)?.stock.map(item=>item.beer.id));
 const candidates=new Map(row.candidates.map(value=>[value.beer.id,value]));
 return stock.map(({beer,kegs})=>{
  const candidate=candidates.get(beer.id);
  const reasons=new Set<string>();
  if(!candidate){
   for(const keg of kegs){
    if(keg.status==='hold')reasons.add('异常待处理');
    else if(keg.status==='partial')reasons.add('余酒待核对');
    else if(keg.expires && keg.expires<today)reasons.add('已过期');
    else if(keg.slot && keg.slot!==row.slot.id)reasons.add('已分配至其他位');
    else reasons.add('暂无可用备桶');
   }
  }
  const availability=candidate?'可用 '+candidate.available+' 桶':[...reasons].join('、');
  const saved=beer.id===row.plan?.nextBeerId;
  const recommended=!!candidate&&sameBoard.has(beer.id);
  const near=expiryNotice(candidate?.firstExpiry,today);
  const badge=[saved?'已存备款':'',near,recommended?'同酒板':''].filter(Boolean).join(' · ')||undefined;
  return {id:beer.id,disabled:!candidate,rank:saved?0:near?1:recommended?2:candidate?3:4,expiry:candidate?.firstExpiry||'9999',badge,label:beer.name+' · 在库 '+beer.stockCount+' 桶 · '+availability+(near?' · 到期 '+candidate?.firstExpiry:'')};
 }).sort((a,b)=>a.rank-b.rank||a.expiry.localeCompare(b.expiry));
}
