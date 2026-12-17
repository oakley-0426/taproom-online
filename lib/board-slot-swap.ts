import {boardRotation} from './board-rotation';
import {dayOf, slots, uid, validate, type Store} from './domain';
import {moveSteps,type BoardMove,type SlotSnapshot} from './board-swap-input';
import {SuccessionError, type SuccessionPlan} from './succession';

function validPosition(value:unknown):value is SlotSnapshot {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const row=value as Record<string,unknown>;
  return Object.keys(row).length===5&&Number.isSafeInteger(row.version)&&Number(row.version)>=0&&
    ['slotId','sessionId','waitingId','reserveId'].every(field=>typeof row[field]==='string'&&row[field].length<=200);
}

export function checkBoardMove(value:unknown):asserts value is BoardMove {
  const input=value as Partial<BoardMove>|null;
  if(!input||(input.action!=='insert'&&input.action!=='exchange')||Object.keys(input).length!==5||!Number.isSafeInteger(input.revision)||
     Number(input.revision)<0||!validPosition(input.from)||!validPosition(input.to)||
     !Array.isArray(input.between)||input.between.length>3||!input.between.every(validPosition))
    throw new SuccessionError('移位资料不完整，请刷新酒板');
  const {from,to,between}=input;
  const source=slots.find(slot=>slot.id===from.slotId);
  const target=slots.find(slot=>slot.id===to.slotId);
  if(!source||!target||source===target)
    throw new SuccessionError('请选择两个不同的销售位');
  if(input.action!==(source.board===target.board?'insert':'exchange'))
    throw new SuccessionError('同板请顺移，跨板请互换，请刷新酒板后重试');
  const path=moveSteps(slots,source,target,input.action);
  if(path.length!==between.length+2||between.some((row,index)=>row.slotId!==path[index+1].from.id))
    throw new SuccessionError('请核对起点和目标之间的所有销售位');
}

function liveFacts(state:Store,today:string) {
  const rotation=boardRotation(state,state.mountArrangements??[],today);
  return new Map(slots.map(({id})=>{
    const live=state.sessions.find(session=>!session.end&&session.slot===id);
    const position=rotation.get(id);
    return [id,{
      sessionId:live?.id??'',kegId:live?.kegId??'',
      waitingId:position?.waiting?.id??'',reserveId:position?.reserve?.id??'',
    }];
  }));
}

/** Move the whole arrangement, including its existing history and receipts.
 * The store revision advances once. Moving a plan is not a new selection:
 * keep its identity/version so a waiting successor is never selected twice. */
export function moveBoardSlot(original:Store,plans:SuccessionPlan[],input:BoardMove,
                               actor:{id:string;name:string},at:string) {
  checkBoardMove(input);
  validate(original);
  const from=input.from.slotId,to=input.to.slotId,today=dayOf(at);
  const affected=[input.from,...input.between,input.to];
  const steps=moveSteps(affected,input.from,input.to,input.action);
  const moves=new Map(steps.map(step=>[step.from.slotId,step.to.slotId]));
  const destination=(id:string)=>moves.get(id)??id;
  const before=liveFacts(original,today);
  for(const expected of affected) {
    const actual=before.get(expected.slotId)!;
    const plan=plans.find(item=>item.slotId===expected.slotId);
    if(actual.sessionId!==expected.sessionId||actual.waitingId!==expected.waitingId||
       actual.reserveId!==expected.reserveId||(plan?.version??0)!==expected.version)
      throw new SuccessionError('主款或备款已变化，请刷新酒板后重新拖动',409);
    if(expected===input.from&&!actual.sessionId&&!actual.waitingId&&!actual.reserveId&&!plan?.nextBeerId)
      throw new SuccessionError('请从有主款或备款的销售位开始拖动');
  }
  const state=structuredClone(original);
  state.boardSlotOrder=(state.boardSlotOrder??slots.map(slot=>slot.id)).map(destination);
  for(const session of state.sessions)if(!session.end)session.slot=destination(session.slot);
  const movedKegs:string[]=[];
  for(const keg of state.kegs) {
    if(moves.has(keg.slot)&&['active','ready','partial'].includes(keg.status)) {
      keg.slot=destination(keg.slot);
      movedKegs.push(keg.id);
    }
  }
  for(const arrangement of state.mountArrangements??[])arrangement.slotId=destination(arrangement.slotId);
  const movedPlans=plans.filter(plan=>moves.has(plan.slotId)).map(plan=>{
    const slotId=destination(plan.slotId);
    return {...plan,_id:slotId,slotId};
  });
  validate(state);
  const after=liveFacts(state,today);
  for(const [id,was] of before) {
    const now=after.get(destination(id))!;
    if(was.sessionId!==now.sessionId||was.kegId!==now.kegId||
       was.waitingId!==now.waitingId||was.reserveId!==now.reserveId)
      throw new SuccessionError('无法完整移动主款和备款，原安排已保留，请刷新核对',409);
  }
  const summary=input.action==='exchange'
    ?from+' ↔ '+to+' 主款和备款已整行互换'
    :from+' → '+to+' 主款和备款已一起移动，其余 '+(affected.length-1)+' 位已顺移';
  const day=state.closedDays.includes(state.businessDay)?today:state.businessDay;
  state.events.push({id:uid(),type:'boardSlotMove',slot:from,summary,actor:actor.name,actorId:actor.id,
    occurredAt:at,recordedAt:at,day,reason:''});
  const changes={from,to,action:input.action,movedKegs,positions:affected.map(({slotId})=>({
    slotId,destination:destination(slotId),...before.get(slotId),
    planId:plans.find(plan=>plan.slotId===slotId)?.id??null,
  }))};
  return {state,movedPlans,changes,message:summary};
}
