import type {BoardLiveRow} from './board-overview';

export function slotSnapshot(row:BoardLiveRow) {
  return {
    slotId:row.slot.id,
    sessionId:row.current?.id??'',
    waitingId:row.waiting?.kegId??'',
    reserveId:row.reserve?.kegId??'',
    version:row.plan?.version??0,
  };
}
export type SlotSnapshot=ReturnType<typeof slotSnapshot>;
export type BoardMove={action:'insert'|'exchange';revision:number;from:SlotSnapshot;between:SlotSnapshot[];to:SlotSnapshot};

// Across boards, exchange only the two endpoints, including an empty target.
// A1 → A4 gives A1→A4, A2→A1, A3→A2, A4→A3. The reverse walk restores it.
export function moveSteps<T>(items:readonly T[],from:T,to:T,action:BoardMove['action']) {
  const start=items.indexOf(from),end=items.indexOf(to);
  if(start<0||end<0||start===end)return [];
  if(action==='exchange')return [{from,to},{from:to,to:from}];
  const path=items.slice(Math.min(start,end),Math.max(start,end)+1);
  if(start>end)path.reverse();
  return path.map((item,i)=>({from:item,to:i===0?to:path[i-1]}));
}

function actionFor(from:BoardLiveRow,to:BoardLiveRow) {
  return from.slot.board===to.slot.board?'insert':'exchange';
}

export function rowSteps(rows:readonly BoardLiveRow[],from:BoardLiveRow,to:BoardLiveRow) {
  // A background refresh can replace the row objects during a gesture.
  const source=rows.find(row=>row.slot.id===from.slot.id);
  const target=rows.find(row=>row.slot.id===to.slot.id);
  return source&&target?moveSteps(rows,source,target,actionFor(source,target)):[];
}

export function boardMoveInput(revision:number,rows:readonly BoardLiveRow[],from:BoardLiveRow,to:BoardLiveRow):BoardMove {
  const between=rowSteps(rows,from,to).slice(1,-1).map(step=>slotSnapshot(step.from));
  return {action:actionFor(from,to),revision,from:slotSnapshot(from),between,to:slotSnapshot(to)};
}
