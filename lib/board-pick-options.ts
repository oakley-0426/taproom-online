import type {BoardLiveRow,BoardStock} from './board-overview';

export function boardPickOptions(row:BoardLiveRow,stock:BoardStock[],today:string){
 const candidates=new Map(row.candidates.map(value=>[value.beer.id,value]));
 return stock.map(({beer,kegs})=>{
  const candidate=candidates.get(beer.id);
  const reasons=new Set<string>();
  if(!candidate){
   if(row.slot.fixed && row.slot.fixed!==beer.id)reasons.add('本位仅限固定酒款');
   else for(const keg of kegs){
    if(keg.status==='hold')reasons.add('异常待处理');
    else if(keg.status==='partial')reasons.add('余酒待核对');
    else if(keg.expires && keg.expires<today)reasons.add('已过期');
    else if(keg.slot && keg.slot!==row.slot.id)reasons.add('已分配至其他位');
    else reasons.add('暂无可用备桶');
   }
  }
  const availability=candidate?'可用 '+candidate.available+' 桶':[...reasons].join('、');
  return {id:beer.id,disabled:!candidate,label:beer.name+' · 在库 '+beer.stockCount+' 桶 · '+availability};
 }).sort((a,b)=>Number(a.disabled)-Number(b.disabled));
}
