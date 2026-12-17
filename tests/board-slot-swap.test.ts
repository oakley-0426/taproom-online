import assert from 'node:assert/strict';
import {initial,command,validate,slots,type Store,type MountArrangement} from '../lib/domain';
import {boardOverview} from '../lib/board-overview';
import {moveBoardSlot,checkBoardMove} from '../lib/board-slot-swap';
import {boardMoveInput,type BoardMove} from '../lib/board-swap-input';
import type {SuccessionPlan} from '../lib/succession';

const today='2026-12-16',at=today+'T04:00:00.000Z',who={id:'admin',name:'测试'};
const stock=(state:Store,type:string,input:object)=>command(state,type,input,who,at).state;
const receive=(state:Store,beerId:string,count:number,slot='')=>stock(state,'receive',{beerId,slot,count,liters:20,expires:'2099-12-30'});
const mount=(state:Store,kegId:string,tap:number)=>stock(state,'mount',{kegId,tap,connectionConfirmed:true});
const plan=(slotId:string,nextBeerId:string,version:number):SuccessionPlan=>({
  id:'succession-'+slotId,_id:slotId,slotId,version,nextBeerId,expectedOn:'',liters:null,
  supply:null,preparationDays:null,reviewReason:'',boardSelection:true,createdAt:at,createdBy:who.id,
  updatedAt:at,updatedBy:who.id,mutations:[],history:[{action:'save',by:who.id,at,after:{nextBeerId}}],
});
function arrangements(plans:SuccessionPlan[]):MountArrangement[]{
  return plans.map(({slotId,nextBeerId,liters,version,createdAt})=>({slotId,nextBeerId,liters,version,
    selectedAt:createdAt,explicitSelection:true,supplyKind:null,kegId:null,boardSelection:true}));
}
const rows=(state:Store,plans:SuccessionPlan[])=>boardOverview(state,plans,[],today).boards.flatMap(item=>item.live);
function input(state:Store,plans:SuccessionPlan[],a:string,b:string):BoardMove{
  const live=rows(state,plans),at=(id:string)=>live.find(row=>row.slot.id===id)!;
  return boardMoveInput(1,live,at(a),at(b));
}
function swap(state:Store,plans:SuccessionPlan[],a:string,b:string){
  const before=structuredClone({state,plans}),from=rows(state,plans);
  const change=moveBoardSlot(state,plans,input(state,plans,a,b),who,at);
  assert.deepEqual({state,plans},before);
  const resultPlans=[...plans.filter(p=>!change.movedPlans.some(moved=>moved.id===p.id)),...change.movedPlans];
  const ids=from.map(row=>row.slot.id);
  const start=ids.indexOf(a),end=ids.indexOf(b);
  if(a[0]===b[0])ids.splice(end,0,...ids.splice(start,1));
  else [ids[start],ids[end]]=[ids[end],ids[start]];
  const after=rows(change.state,resultPlans);
  assert.deepEqual(after.map(row=>row.slot.id),slots.map(slot=>slot.id));
  for(const old of from){
    const id=slots[ids.indexOf(old.slot.id)].id;
    const current=after.find(row=>row.slot.id===id)!;
    assert.deepEqual(current,{...old,slot:current.slot,current:old.current?{...old.current,slot:id}:null});
  }
  assert.deepEqual(change.state.sessions.filter(row=>row.end),state.sessions.filter(row=>row.end));
  assert.deepEqual(change.state.events.slice(0,-1),state.events);
  assert.deepEqual(change.state.reports,state.reports);
  assert.deepEqual(change.state.purchases,state.purchases);
  assert.deepEqual(change.state.beers,state.beers);
  assert.deepEqual(change.state.counts,state.counts);
  assert.equal(change.state.nextKeg,state.nextKeg);
  assert.equal(change.state.kegs.length,state.kegs.length);
  assert.deepEqual(change.state.kegs.map(({slot,...keg})=>keg),state.kegs.map(({slot,...keg})=>keg));
  return {state:change.state,plans:resultPlans};
}

let state=initial(who.id,at);
state=receive(state,'fixed-normal',2,'A1');
state=receive(state,'fixed-chat',1,'A2');
state=receive(state,'fixed-east',4);
state=receive(state,'fixed-maao',2,'B1');
state=mount(mount(mount(state,'K-000001',7),'K-000003',9),'K-000008',1);
state=stock(state,'pause',{kegId:'K-000001',sessionId:state.sessions[0].id,reason:'合成测试'});
let plans=[plan('A1','fixed-east',2),plan('A2','fixed-east',8),plan('A3','fixed-east',3)];
state.mountArrangements=arrangements(plans);
const original=input(state,plans,'A1','A2');
assert.equal(original.from.reserveId,'K-000004');
assert.equal(original.to.reserveId,'K-000005');
for(const invalid of [null,{},[original],{...original,extra:true},{...original,revision:0.1},
  {...original,to:original.from},{...original,to:{...original.to,slotId:'X1'}},
  {...original,to:{...original.to,slotId:'B5'}},{...original,from:{...original.from,tap:20}}]){
  assert.throws(()=>checkBoardMove(invalid));
}
for(const patch of [{sessionId:'old'},{reserveId:'changed'},{waitingId:'changed'},{version:5}]){
  assert.throws(()=>moveBoardSlot(state,plans,{...original,to:{...original.to,...patch}},who,at),/已变化/);
}
assert.throws(()=>moveBoardSlot(state,plans,input(state,plans,'A5','A1'),who,at),/开始拖动/);
for(const invalid of [[],slots.map(()=>'A1'),slots.map(({id})=>id==='A2'?'X2':id)])
  assert.throws(()=>validate({...state,boardSlotOrder:invalid}),/销售位顺序/);
const long=input(state,plans,'A1','A4');
assert.deepEqual(long.between.map(s=>s.slotId),['A2','A3']);
for(const between of [[],null,[long.to,long.from],long.between.slice().reverse(),[long.between[0],long.between[0]]])
  assert.throws(()=>checkBoardMove({...long,between}));
for(const patch of [{sessionId:'old'},{reserveId:'changed'},{waitingId:'changed'},{version:5}]){
  const between=long.between.map((row,i)=>i===0?{...row,...patch}:row);
  assert.throws(()=>moveBoardSlot(state,plans,{...long,between},who,at),/已变化/);
}
const four=swap(state,plans,'A1','A4');
assert.deepEqual(four.plans.map(p=>p.slotId),['A4','A1','A2']);
assert.deepEqual(four.state.boardSlotOrder!.slice(0,5),['A4','A1','A2','A3','A5']);
assert.deepEqual(input(four.state,four.plans,'A4','A1').between.map(s=>s.slotId),['A3','A2']);
const undo=swap(four.state,four.plans,'A4','A1');
assert.deepEqual(rows(undo.state,undo.plans),rows(state,plans));
assert.deepEqual(undo.state.boardSlotOrder,slots.map(s=>s.id));
console.log('PASS insertion in both directions with competing reserves and a vacant row, invalid and stale intermediate rows rejected');
// A cross-board move leaves every other row untouched, even when both
// endpoints have competing reserves and other rows have assignments.
const across=input(state,plans,'A2','B1');
assert.equal(across.action,'exchange');
assert.deepEqual(across.between,[]);
assert.throws(()=>checkBoardMove({...across,action:'insert'}));
assert.throws(()=>checkBoardMove({...across,between:[long.between[0]]}));
assert.throws(()=>checkBoardMove({...original,action:'exchange'}));
const crossed=swap(state,plans,'A2','B1');
assert.equal(crossed.state.kegs[7].slot,'A2');
assert.equal(crossed.state.kegs[2].slot,'B1');
assert.deepEqual(swap(crossed.state,crossed.plans,'B1','A2').state.kegs,state.kegs);
const far=swap(state,plans,'A1','D5');
assert.equal(rows(far.state,far.plans)[0].current,null);
const farBack=swap(far.state,far.plans,'D5','A1');
assert.deepEqual(rows(farBack.state,farBack.plans),rows(state,plans));
assert.deepEqual(farBack.state.boardSlotOrder,slots.map(s=>s.id));
console.log('PASS A2↔B1 and A1↔D5 exchanges, empty target, rejected same-board exchange and cross-board insertion');
const one=swap(state,plans,'A1','A2');
assert.equal(one.state.sessions[0].paused,true);
assert.equal(one.state.sessions[0].tap,7);
assert.equal(one.state.kegs[1].slot,'A2');
assert.equal(one.state.kegs[3].slot,'','a recommendation must not reserve unassigned inventory');
assert.equal(one.plans.find(row=>row.slotId==='A2')!.id,'succession-A1');
const back=swap(one.state,one.plans,'A2','A1');
assert.deepEqual(back.state.sessions,state.sessions);
assert.deepEqual(back.state.kegs,state.kegs);
assert.deepEqual(rows(back.state,back.plans),rows(state,plans));
console.log('PASS adjacent insertion preserves live identity, paused/tap/time, exact competing reserve kegs, unassigned stock and unrelated rows');

// One occupied row, an empty row and then a sequence of sales and waiting promotions.
state=receive(initial(who.id,at),'fixed-normal',3,'A1');
state=mount(state,'K-000001',6);
plans=[plan('A1','fixed-normal',9)];
state.mountArrangements=arrangements(plans);
({state,plans}=swap(state,plans,'A1','A5'));
state=stock(state,'finish',{kegId:'K-000001',sessionId:state.sessions[0].id});
const firstSale=structuredClone(state.sessions[0]);
assert.equal(firstSale.slot,'A5');
assert.equal(firstSale.successorKegId,'K-000002');
({state,plans}=swap(state,plans,'A5','A3'));
({state,plans}=swap(state,plans,'A3','A1'));
assert.deepEqual(input(state,plans,'A1','A2').from,{slotId:'A1',sessionId:'',waitingId:'K-000002',reserveId:'K-000003',version:9});
assert.deepEqual(state.sessions[0],firstSale);
assert.equal(state.kegs[0].slot,'A5','sold keg remains at historical sale position');
state=mount(state,'K-000002',6);
({state,plans}=swap(state,plans,'A1','A4'));
assert.equal(input(state,plans,'A4','A3').from.reserveId,'K-000003');
console.log('PASS empty position, waiting successor and next reserve survive repeated moves before and after mounting. Sales history is immutable');

// Repeated moves with no plan must preserve automatically recommended kegs.
state=initial(who.id,at);
for(const [i,beer] of state.beers.entries()){
  state=receive(state,beer.id,1,'C'+(i+1));state=mount(state,state.kegs.at(-1)!.id,i+1);
  state=receive(state,beer.id,2);
}
for(let i=0;i<40;i++){
  const live=rows(state,[]).filter(row=>row.slot.board===2&&row.current);
  const a=live[i%live.length].slot.id,b='C'+((i*7)%5+1);
  if(a!==b)state=swap(state,[],a,b).state;
}
console.log('PASS repeated automatic reserve moves, 20-row membership, stable IDs, no duplicate or lost keg');

// Cross a board before and after selling out. The historical sale stays on
// the board where it occurred, while the waiting keg follows its group.
state=receive(initial(who.id,at),'fixed-normal',3,'A1');
state=mount(state,'K-000001',6);
({state,plans}=swap(state,[],'A1','C5'));
state=stock(state,'finish',{kegId:'K-000001',sessionId:state.sessions[0].id});
assert.equal(state.sessions[0].rotationKey,'A1');
assert.equal(state.sessions[0].slot,'C5');
assert.throws(()=>validate({...state,sessions:[{...state.sessions[0],rotationKey:'X1'}]}),/接续销售位/);
({state,plans}=swap(state,plans,'C5','B2'));
assert.equal(state.sessions[0].slot,'C5');
assert.equal(input(state,plans,'B2','D5').from.waitingId,'K-000002');
state=mount(state,'K-000002',6);
assert.equal(input(state,plans,'B2','D5').from.reserveId,'K-000003');
console.log('PASS cross-board sell-out, waiting successor and next reserve without rewriting the actual sale slot');

// Two full boards must exchange exactly two rows. Cover all 300 directed
// cross-board pairs, with distinct active kegs and reserves in every slot.
state=initial(who.id,at);
for(const [index,slot] of slots.entries()){
  const id='full-'+slot.id;
  state.beers.push({...state.beers[0],id,name:'满板 '+slot.id});
  state=receive(state,id,2,slot.id);
  state=mount(state,state.kegs.at(-2)!.id,index+1);
}
let checked=0;
for(const a of slots)for(const b of slots){
  if(a.board===b.board)continue;
  const exchanged=swap(state,[],a.id,b.id);
  assert.equal(exchanged.state.sessions.length,20);
  assert.equal(exchanged.state.sessions.filter((s,i)=>s.slot!==state.sessions[i].slot).length,2);
  assert.equal(exchanged.state.kegs.filter((k,i)=>k.slot!==state.kegs[i].slot).length,4);
  checked++;
}
assert.equal(checked,300);
console.log('PASS all 300 directed full-board exchanges, 5 positions per board, only two main/reserve pairs changed');
