import {dayOf,shortage,slots,type Report,type Store} from './domain';
import {purchaseReceiptProgress} from './procurement';
import {BEER_BOARDS,beerBoard,type BeerBoardId} from './beer-board';

export type DailyBoardSnapshot={schema:1;day:string;supplyAt:string;boards:{id:BeerBoardId;name:string;consumption:string[];purchasing:string[]}[];unclassified:string[];gaps?:DailySupplyGap[]};

export type DailySupplyGap={slot:string;available:number;missing:number;outstanding:number;arrivals:(string|null)[];arranged:boolean};

/** Immutable presentation of existing facts, never a new sales or ordering algorithm. */
export function dailyBoardSnapshot(state:Store,day:string,at:string):DailyBoardSnapshot{
 const result:DailyBoardSnapshot={schema:1,day,supplyAt:at,boards:BEER_BOARDS.map(board=>({id:board.id,name:board.name,consumption:[],purchasing:[]})),unclassified:[],gaps:[]};
 for(const event of state.events.filter(event=>event.day===day&&event.type==='finish')){
  const keg=state.kegs.find(keg=>keg.id===event.kegId),beer=keg&&state.beers.find(beer=>beer.id===keg.beerId),position=slots.find(slot=>slot.id===event.slot);
  const boardId=position?BEER_BOARDS[position.board]?.id:beer?beerBoard(beer,state):undefined,board=result.boards.find(board=>board.id===boardId);
  const line=`${beer?.name||'酒款待核对'}${event.kegId?' · '+event.kegId:''}：售罄记录；实际当日消耗升数待核对${!position&&board?'（归属按生成时资料）':''}`;
  if(board)board.consumption.push(line);else result.unclassified.push(line);
 }
 for(const gap of dailySupplyGaps(state,at)){
  result.gaps!.push(gap);
  const slot=slots.find(slot=>slot.id===gap.slot)!;
  result.boards[slot.board].purchasing.push(dailySupplyGapText(gap));
 }
 for(const beer of state.beers){
  if(!beerBoard(beer,state)&&state.kegs.some(keg=>keg.beerId===beer.id&&['ready','partial','active','hold'].includes(keg.status)))result.unclassified.push(`${beer.name}：待补所属酒板，回原库存核对`);
 }
 return result;
}

export function dailySupplyGaps(state:Store,at:string):DailySupplyGap[]{
 return shortage(state,dayOf(at)).filter(gap=>gap.missing).map(gap=>{
  const plan=state.mountArrangements?.find(row=>row.slotId===gap.slot.id);
  const live=state.kegs.find(keg=>keg.id===gap.live?.kegId);
  const last=state.events.findLast(event=>event.slot===gap.slot.id&&event.type==='finish');
  const beerId=plan?.nextBeerId||live?.beerId||state.kegs.find(keg=>keg.id===last?.kegId)?.beerId;
  const incoming=state.purchases.filter(row=>beerId&&row.beerId===beerId&&purchaseReceiptProgress(row).remaining>0);
  const outstanding=incoming.reduce((sum,row)=>sum+purchaseReceiptProgress(row).remaining,0);
  const arrivals=[...new Set(incoming.map(row=>row.booking?.expectedArrival||null))];
  return {slot:gap.slot.id,available:gap.reserve.length,missing:gap.missing,outstanding,arrivals,arranged:!!plan?.supplyKind};
 });
}

export function dailySupplyGapText(gap:DailySupplyGap){
 return `${gap.slot}：缺${gap.missing}桶备用 · 可用 ${gap.available} 桶 · 已订未收 ${gap.outstanding} 桶`+
  (gap.outstanding?` · 预计到货 ${gap.arrivals.map(value=>value??'待确认').join('、')} · 跟进到货`:'')+
  (gap.arranged?' · 已安排接续':'');
}

export function dailyBoardText(snapshot:DailyBoardSnapshot){
 const lines=['【四板每日消耗与待采购核对】','消耗依据目标营业日的售罄记录；没有实际计量时不推算升数。','待采购核对依据生成时供给快照，不是目标日历史日末库存。'];
 for(const board of snapshot.boards)lines.push('',`【${board.name}】`,'每日消耗',...(board.consumption.length?board.consumption.map(line=>'• '+line):['• 未记录售罄；实际消耗待核对']),'待采购',...(board.purchasing.length?board.purchasing.map(line=>'• '+line):['• 生成时未见备用缺口；仍需按原订单核对']));
 if(snapshot.unclassified.length)lines.push('','【待核对归属】',...snapshot.unclassified.map(line=>'• '+line));
 return lines;
}


/** Format only the generated board block. Preserve the original archived observations and events. */
export function presentDailyReport<T extends Pick<Report,'text'|'boardSnapshot'>>(report:T):T{
 const snapshot=report.boardSnapshot;
 if(snapshot?.schema!==1)return report;
 const boards=snapshot.boards.map(board=>{
  const name=BEER_BOARDS.find(item=>item.id===board.id)?.name??board.name;
  const purchasing=board.purchasing.map(line=>line.replace(/^([A-D][1-5]) [^：\n]+(?=：缺\d+桶备用，待核对在库、接续与未收订单$)/,'$1'));
  return name===board.name&&purchasing.every((line,i)=>line===board.purchasing[i])?board:{...board,name,purchasing};
 });
 if(boards.every((board,i)=>board===snapshot.boards[i]))return report;
 const boardSnapshot={...snapshot,boards};
 const original=dailyBoardText(snapshot).join('\n');
 const text=report.text.replace(original,()=>dailyBoardText(boardSnapshot).join('\n'));
 return {...report,text,boardSnapshot};
}
