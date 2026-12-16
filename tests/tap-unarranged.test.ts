import assert from 'node:assert/strict';
import {test} from 'node:test';
import {command,initial,current,mountArrangement,validate,shortage,type Store} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {parseAssistantIntent,resolveAssistantIntent} from '../lib/system-assistant-tools';
import {reconcileSuccession} from '../lib/succession-store';
import type {SuccessionPlan} from '../lib/succession';
const at='2026-11-06T08:00:00.000Z',user={id:'test-owner',name:'合成',permissions:allPermissions};
function fixture(){let state=initial(user.id,at);for(const beerId of ['fixed-normal','fixed-chat'])state=command(state,'receive',{beerId,count:2,liters:20,expires:'2099-01-01'},user,at).state;return state;}
const mount=(s:Store,id:string,tap:number)=>command(s,'mount',{kegId:id,tap,scannedCode:id,connectionConfirmed:true},user,at).state;
function plan(extra:Partial<SuccessionPlan>={}):SuccessionPlan{return {_id:'A1',id:'succession-test',slotId:'A1',version:1,nextBeerId:'fixed-normal',expectedOn:'',liters:20,preparationDays:null,supply:null,reviewReason:'',createdAt:at,createdBy:user.id,updatedAt:at,updatedBy:user.id,history:[],mutations:[],...extra};}
function dbFor(plans:SuccessionPlan[]){const updates:SuccessionPlan[]=[];return {updates,db:{collection:()=>({find:()=>({toArray:async()=>plans}),replaceOne:async(_filter:any,value:SuccessionPlan)=>{updates.push(structuredClone(value));},findOne:async()=>null})} as any};}
test('multiple unarranged physical bindings retain unique taps and beers; no sales position is invented',()=>{
 const before=fixture(),s=mount(mount(before,'K-000001',8),'K-000003',9);validate(s);assert.equal(before.sessions.length,0);assert.equal(s.sessions.length,2);assert(s.sessions.every(x=>x.slot===''));assert(shortage(s).every(row=>!row.live));
 assert.throws(()=>mount(s,'K-000002',10),/同款酒/);assert.throws(()=>mount(s,'K-000004',8),/酒头已被占用/);
 const stopped=command(s,'pause',{kegId:'K-000001',sessionId:current(s,'K-000001')!.id,reason:'清洁暂停'},user,at).state;assert.throws(()=>mount(stopped,'K-000002',10),/同款酒/);
});
test('supplementing a live unarranged keg changes only the sales assignment; firstAt and physical binding stay stable',()=>{
 const before=mount(fixture(),'K-000001',8),binding=structuredClone(current(before,'K-000001')!),s=command(before,'assign',{kegId:'K-000001',slot:'A1'},user,at).state;
 assert.equal(s.sessions.length,1);assert.deepEqual({...s.sessions[0],slot:''},binding);assert.equal(s.kegs[0].firstAt,before.kegs[0].firstAt);assert.equal(s.events.filter(e=>e.type==='mount').length,1);assert.equal(shortage(s).find(row=>row.slot.id==='A1')!.live?.tap,8);
 assert.throws(()=>command(s,'assign',{kegId:'K-000001',slot:'A1'},user,at),/仅可用备用桶/);
 assert.throws(()=>command(before,'assign',{kegId:'K-000001',slot:'A1'},{...user,permissions:['tap.mount']},at),/权限/);
});
test('saved arrangements are inherited and ambiguity or conflicting allocation stops both manual and assistant paths',()=>{
 const s=fixture();s.mountArrangements=[{slotId:'A1',nextBeerId:'fixed-normal',liters:20,version:1,supplyKind:'keg',kegId:'K-000001'}];assert.equal(mount(s,'K-000001',8).sessions[0].slot,'A1');assert.equal(s.kegs[0].slot,'');
 s.mountArrangements.push({...s.mountArrangements[0],slotId:'A2'});assert.throws(()=>mount(s,'K-000001',8),/多个销售位/);
 const preview=resolveAssistantIntent(parseAssistantIntent({tool:'plan_operations',args:{operations:[{action:'mount',target:'K-000001',tap:8}]}}),{state:s,permissions:allPermissions,now:Date.parse(at)});assert.equal(preview.status,'needs_clarification');
 const unarranged=fixture(),ready=resolveAssistantIntent(parseAssistantIntent({tool:'plan_operations',args:{operations:[{action:'mount',target:'K-000001',tap:8}]}}),{state:unarranged,permissions:['inventory.view','tap.mount'],now:Date.parse(at)});assert.equal(ready.status,'ready','mount-only staff can use saved arrangement or an unarranged keg without allocation power');
});
test('same-beer fresh keg preserves the next other beer; an explicit guarantee for this fresh keg alone advances',async()=>{
 let old=command(fixture(),'assign',{kegId:'K-000001',slot:'A1'},user,at).state;old=command(old,'assign',{kegId:'K-000002',slot:'A1'},user,at).state;old=mount(old,'K-000001',8);
 const off=command(old,'finish',{kegId:'K-000001',sessionId:old.sessions[0].id},user,at).state,next=mount(off,'K-000002',8);
 const other=plan({nextBeerId:'fixed-chat'}),first=dbFor([other]);await reconcileSuccession(first.db,{} as any,next,old.sessions,old.kegs);assert.equal(first.updates.length,0);assert.equal(other.nextBeerId,'fixed-chat');assert.equal(other.version,1);
 const generic=plan(),second=dbFor([generic]);await reconcileSuccession(second.db,{} as any,next,old.sessions,old.kegs);assert.equal(second.updates.length,0,'generic same-beer intention does not consume a routine renewal');
 const specific=plan({supply:{kind:'keg',kegId:'K-000002',adoptPartial:false,reason:''}}),third=dbFor([specific]);await reconcileSuccession(third.db,{} as any,next,old.sessions,old.kegs);assert.equal(third.updates.length,1);assert.equal(specific.nextBeerId,'');assert.equal(specific.supply,null);assert.equal(specific.history[0].action,'mounted');
});
test('unarranged mount never consumes a sales plan; later supplement can consume a matching plan once',async()=>{
 const before=fixture(),mounted=mount(before,'K-000001',8),saved=plan({supply:{kind:'keg',kegId:'K-000001',adoptPartial:false,reason:''}}),testDb=dbFor([saved]);await reconcileSuccession(testDb.db,{} as any,mounted,before.sessions,before.kegs);assert.equal(testDb.updates.length,0);
 const assigned=command(mounted,'assign',{kegId:'K-000001',slot:'A1'},user,at).state;await reconcileSuccession(testDb.db,{} as any,assigned,mounted.sessions,mounted.kegs);assert.equal(testDb.updates.length,1);await reconcileSuccession(testDb.db,{} as any,assigned,assigned.sessions,assigned.kegs);assert.equal(testDb.updates.length,1);assert.equal(assigned.sessions[0].id,mounted.sessions[0].id);
});
test('temporary off and remount preserve first opening time and do not consume succession twice',async()=>{
 const mounted=mount(fixture(),'K-000001',8),first=mounted.kegs[0].firstAt,off=command(mounted,'temporary',{kegId:'K-000001',sessionId:mounted.sessions[0].id,reason:'清洁'},user,at).state,remounted=mount(off,'K-000001',8);assert.equal(remounted.kegs[0].firstAt,first);assert.equal(remounted.sessions.length,2);assert(remounted.sessions.every(row=>row.slot===''));
});

test('same-beer replacement can inherit only the explicit latest finished binding, without allocation power',()=>{
 let s=command(fixture(),'assign',{kegId:'K-000001',slot:'A1'},user,at).state;s=mount(s,'K-000001',8);const previous=s.sessions[0];s=command(s,'finish',{kegId:'K-000001',sessionId:previous.id},user,at).state;
 const staff={...user,permissions:['inventory.view','tap.mount'] as typeof allPermissions},next=command(s,'mount',{kegId:'K-000002',renewalSessionId:previous.id,scannedCode:'K-000002',connectionConfirmed:true},staff,at).state;assert.equal(next.kegs[1].slot,'A1');assert.equal(next.sessions.at(-1)!.slot,'A1');assert.equal(next.sessions.at(-1)!.tap,8);
 assert.throws(()=>command(s,'mount',{kegId:'K-000002',tap:9,renewalSessionId:previous.id,scannedCode:'K-000002',connectionConfirmed:true},staff,at),/原换桶绑定/);
});

test('mount from a board slot verifies the physical keg, slot assignment and mount in one command',()=>{
 const s=fixture(),staff={...user,permissions:['inventory.view','tap.mount'] as typeof allPermissions};
 const input={kegId:'K-000001',tap:11,boardSlot:'A4',boardWaitingId:'',assignForBoard:true,connectionConfirmed:true,ruleConfirmed:true};
 assert.equal(command(s,'mount',{...input,ruleConfirmed:false},user,at).state.sessions[0].slot,'A4');
 assert.throws(()=>command(s,'mount',input,staff,at),/权限/);
 assert.throws(()=>command(s,'mount',{...input,assignForBoard:false},staff,at),/分配授权/);
 assert.equal(command(s,'mount',{...input,boardSlot:'D2'},user,at).state.sessions[0].slot,'D2');
 assert.throws(()=>command(s,'mount',{...input,boardWaitingId:'K-000001'},user,at),/待上枪桶已变化/);
 const expired=structuredClone(s);expired.kegs[0].expires='2026-01-01';
 assert.throws(()=>command(expired,'mount',input,user,at),/超过到期/);
 const placed=command(s,'mount',input,user,at).state;
 assert.throws(()=>command(placed,'mount',{...input,kegId:'K-000003',tap:12},user,at),/已有酒在枪/);
 assert.equal(placed.kegs[0].slot,'A4');assert.equal(placed.sessions[0].slot,'A4');assert.equal(placed.sessions[0].tap,11);
 const sold=command(placed,'finish',{kegId:input.kegId,sessionId:placed.sessions[0].id},user,at).state;
 assert.equal(sold.sessions[0].successorKegId,'K-000002');
 assert.throws(()=>command(sold,'mount',{...input,kegId:'K-000002'},user,at),/待上枪桶已变化/);
 const remounted=command(sold,'mount',{...input,kegId:'K-000002',boardWaitingId:'K-000002',assignForBoard:false},staff,at).state;
 assert.equal(current(remounted,'K-000002')?.slot,'A4');
 assert.throws(()=>command(remounted,'pause',{kegId:'K-000002',sessionId:placed.sessions[0].id,reason:'旧链接'},user,at),/旧绑定/);
 assert.equal(s.kegs[0].slot,'');assert.equal(s.sessions.length,0);
});

test('a right-side reserve replaces a live keg only as one confirmed same-tap change',()=>{
 let store=fixture();
 store=command(store,'assign',{kegId:'K-000001',slot:'A1'},user,at).state;
 store=mount(store,'K-000001',7);
 const binding=current(store,'K-000001')!;
 const payload={boardSlot:'A1',kegId:'K-000002',sessionId:binding.id,boardWaitingId:'',soldOutConfirmed:true,connectionConfirmed:true,assignForBoard:true};
 const apply=(change:Record<string,unknown>={})=>command(store,'boardReserveMount',{...payload,...change},user,at).state;
 const before=structuredClone(store);
 assert.throws(()=>apply({tap:8}),/沿用原酒头/);
 assert.throws(()=>apply({sessionId:''}),/当前桶已变化/);
 assert.throws(()=>apply({kegId:'K-000003'}),/备桶已变化/);
 assert.throws(()=>apply({soldOutConfirmed:false}),/已售罄/);
 assert.throws(()=>apply({scannedCode:'K-000001'}),/桶号/);
 assert.throws(()=>apply({connectionConfirmed:false}),/接桶/);
 assert.throws(()=>command(store,'boardReserveMount',payload,{...user,permissions:['tap.mount','inventory.assign']},at),/权限/);
 assert.deepEqual(store,before,'a rejected mount cannot finish the old keg');
 const after=apply();
 assert.equal(after.kegs[0].status,'empty');
 assert.equal(after.sessions.find(row=>row.id===binding.id)?.endKind,'finish');
 assert.equal(after.sessions.at(-1)?.tap,7);
 assert.equal(after.sessions.at(-1)?.slot,'A1');
 assert.equal(after.sessions.at(-1)?.kegId,'K-000002');
 assert.deepEqual(after.events.slice(before.events.length).map(event=>event.type),['finish','mount']);
});

test('mounting the right reserve leaves a different waiting physical keg intact',()=>{
 let state=initial(user.id,at);
 state=command(state,'receive',{beerId:'fixed-normal',count:3,slot:'A1',liters:20,expires:'2099-01-01'},user,at).state;
 state=mount(state,'K-000001',1);
 state=command(state,'finish',{kegId:'K-000001',sessionId:state.sessions[0].id},user,at).state;
 const waiting=structuredClone(state.kegs[1]),history=structuredClone(state.sessions[0]);
 const payload={boardSlot:'A1',kegId:'K-000003',sessionId:'',boardWaitingId:'K-000002',tap:8,connectionConfirmed:true};
 assert.throws(()=>command(state,'boardReserveMount',{...payload,boardWaitingId:''},user,at),/当前桶已变化/);
 const next=command(state,'boardReserveMount',payload,{...user,permissions:['tap.mount']},at).state;
 assert.deepEqual(next.sessions[0],history);
 assert.deepEqual(next.kegs[1],waiting);
 assert.equal(next.kegs[1].status,'ready');
 assert.equal(next.sessions.at(-1)?.previousWaitingKegId,waiting.id);
 assert.equal(current(next,'K-000003')?.slot,'A1');
 assert.equal(current(next,'K-000002'),undefined);
});

test('an ordinary untagged beer selected on board D mounts from the right on D1',async()=>{
 let s=initial(user.id,at);
 const beer=command(s,'beerSave',{name:'无风味标签的同板酒',brewery:'合成',style:'拉格',origin:'中国',abv:'4',tags:[],board:'special'},user,at);
 s=command(beer.state,'receive',{beerId:beer.result.beerId,count:2,liters:20,expires:'2099-01-01'},user,at).state;
 const pick=plan({_id:'D1',id:'plan-D1',slotId:'D1',nextBeerId:beer.result.beerId,boardSelection:true});
 s.mountArrangements=[{slotId:'D1',nextBeerId:beer.result.beerId,liters:20,version:1,supplyKind:null,kegId:null,boardSelection:true,explicitSelection:true}];
 const staff={...user,permissions:['tap.mount','tap.finish'] as typeof allPermissions};
 const mountRight=(state:Store,id:string,sessionId='')=>command(state,'boardReserveMount',{boardSlot:'D1',kegId:id,sessionId,boardWaitingId:'',tap:12,soldOutConfirmed:!!sessionId,connectionConfirmed:true},staff,at).state;
 const first=mountRight(s,'K-000001');
 assert.equal(current(first,'K-000001')?.slot,'D1');
 const next=mountRight(first,'K-000002',first.sessions[0].id);
 const backing=dbFor([pick]);await reconcileSuccession(backing.db,{} as any,next,first.sessions,first.kegs);
 assert.equal(pick.history.at(-1).action,'mounted');assert.equal(pick.history.at(-1).kegId,'K-000002');
 assert.equal(pick.nextBeerId,'');assert.equal(pick.boardSelection,undefined);
 assert.equal(current(next,'K-000002')?.tap,12);
});

test('omitting the tap keeps paused bindings occupied and preserves same-beer and explicit-tap checks', () => {
 const mounted = mount(fixture(), 'K-000001', 1);
 const paused = command(mounted, 'pause', {
  kegId: 'K-000001', sessionId: mounted.sessions[0].id, reason: '清洁暂停'
 }, user, at).state;
 const input = {kegId: 'K-000003', connectionConfirmed: true};
 assert.throws(() => command(paused, 'mount', {...input, tap: 0}, user, at), /酒头/);
 assert.throws(() => command(paused, 'mount', {...input, tap: 1}, user, at), /酒头已被占用/);
 assert.throws(() => command(paused, 'mount', {...input, kegId: 'K-000002'}, user, at), /同款酒/);
 const after = command(paused, 'mount', input, user, at).state;
 assert.equal(current(after, 'K-000001')?.paused, true);
 const tap = current(after, 'K-000003')!.tap;
 assert.equal(tap, 2);
 assert.equal(current(after, 'K-000003')?.slot, '');
});

test('omitting the tap uses the last free binding then rejects another keg without changing inventory', () => {
 let store = initial(user.id, at);
 for (let tap = 1; tap <= 20; tap++) {
  if (tap === 11) continue;
  const received = command(store, 'receive', {
   name: '满位测试 ' + tap, brewery: '测试', count: 1, liters: 20, expires: '2099-01-01'
  }, user, at);
  store = mount(received.state, received.result.ids[0], tap);
 }
 function receiveAndMount(state: Store, beerId: string) {
  const received = command(state, 'receive', {beerId, count: 1, liters: 20, expires: '2099-01-01'}, user, at);
  return {state: received.state, input: {kegId: received.result.ids[0], connectionConfirmed: true}};
 }
 const last = receiveAndMount(store, 'fixed-normal');
 const full = command(last.state, 'mount', last.input, user, at).state;
 assert.equal(current(full, last.input.kegId)?.tap, 11);
 const extra = receiveAndMount(full, 'fixed-chat');
 const before = structuredClone(extra.state);
 assert.throws(() => command(extra.state, 'mount', extra.input, user, at), /酒头/);
 assert.deepEqual(extra.state, before);
});

const nextShanghaiDay = '2026-11-06T17:15:00.000Z';
const liveInput = {kegId: 'K-000001', tap: 7, connectionConfirmed: true, liveMount: true};
const tapStaff = {id: 'tap-staff', name: '上枪店员', permissions: ['tap.mount'] as typeof allPermissions};
const closeDay = (state: Store) => command(state, 'close', {}, user, at).state;

test('live mounting uses server time after close and the open business day across midnight', () => {
 const open = fixture();
 const closed = closeDay(open);
 const cases = [
  {state: open, now: nextShanghaiDay, expectedDay: '2026-11-06'},
  {state: closed, now: at, expectedDay: '2026-11-06'},
  {state: closed, now: nextShanghaiDay, expectedDay: '2026-11-07'},
 ];
 for (const {state, now, expectedDay} of cases) {
  const next = command(state, 'mount', liveInput, tapStaff, now).state;
  const event = next.events.at(-1)!;
  assert.equal(event.type, 'mount');
  assert.equal(event.day, expectedDay);
  assert.equal(event.occurredAt, now);
  assert.equal(event.recordedAt, now);
  assert.equal(event.reason, '');
  assert.equal(current(next, liveInput.kegId)?.start, now);
  assert.ok(!current(next, liveInput.kegId)?.historical);
  assert.deepEqual(next.reports, state.reports);
  assert.deepEqual(next.closedDays, state.closedDays);
  assert.equal(next.businessDay, state.businessDay);
 }
});

test('a closed-day live reserve replacement records the confirmed finish and mount together', () => {
 const assigned = command(fixture(), 'assign', {kegId: 'K-000001', slot: 'A1'}, user, at).state;
 const closed = closeDay(mount(assigned, 'K-000001', 7));
 const old = current(closed, 'K-000001')!;
 const input = {
  liveMount: true, boardSlot: 'A1', kegId: 'K-000002', sessionId: old.id, boardWaitingId: '',
  soldOutConfirmed: true, connectionConfirmed: true, assignForBoard: true
 };
 const staff = {...tapStaff, permissions: ['tap.mount', 'tap.finish', 'inventory.assign'] as typeof allPermissions};
 assert.throws(() => command(closed, 'boardReserveMount', input, {...staff, permissions: ['tap.mount', 'inventory.assign']}, nextShanghaiDay), /权限/);
 assert.throws(() => command(closed, 'boardReserveMount', {...input, connectionConfirmed: false}, staff, nextShanghaiDay), /酒桶和销售位/);
 assert.equal(current(closed, 'K-000001')?.id, old.id);
 const next = command(closed, 'boardReserveMount', input, staff, nextShanghaiDay).state;
 const events = next.events.slice(closed.events.length);
 assert.deepEqual(events.map(e => [e.type, e.day, e.occurredAt, e.recordedAt]), [
  ['finish', '2026-11-07', nextShanghaiDay, nextShanghaiDay],
  ['mount', '2026-11-07', nextShanghaiDay, nextShanghaiDay],
 ]);
 assert.equal(next.sessions.find(row => row.id === old.id)?.end, nextShanghaiDay);
 assert.equal(current(next, input.kegId)?.tap, old.tap);
 assert.deepEqual(next.reports, closed.reports);
});

test('explicit historical mounting, unmarked mounting, and standalone finish retain correction checks', () => {
 const closed = closeDay(fixture());
 const historical = {...liveInput, occurredAt: at, businessDay: closed.businessDay};
 assert.throws(() => command(closed, 'mount', historical, tapStaff, nextShanghaiDay), /权限/);
 assert.throws(() => command(closed, 'mount', historical, user, nextShanghaiDay), /补录原因/);
 const recorded = command(closed, 'mount', {...historical, correctionReason: '补记已核对的上枪'}, user, nextShanghaiDay).state;
 assert.equal(current(recorded, liveInput.kegId)?.historical, true);
 const log = recorded.events.at(-1)!;
 assert.deepEqual([log.day, log.occurredAt, log.recordedAt, log.reason], [closed.businessDay, at, nextShanghaiDay, '补记已核对的上枪']);
 const unmarked = {kegId: liveInput.kegId, tap: 7, connectionConfirmed: true};
 assert.throws(() => command(closed, 'mount', unmarked, tapStaff, nextShanghaiDay), /权限/);
 assert.throws(() => command(closed, 'mount', unmarked, user, nextShanghaiDay), /补录原因/);
 const standalone = {kegId: liveInput.kegId, sessionId: current(recorded, liveInput.kegId)!.id, liveMount: true};
 assert.throws(() => command(recorded, 'finish', standalone, {...tapStaff, permissions: ['tap.finish']}, nextShanghaiDay), /权限/);
 assert.throws(() => command(recorded, 'finish', standalone, user, nextShanghaiDay), /补录原因/);
});

test('board actions keep automatic and legacy binding numbers out of location records', () => {
 const assigned=command(fixture(),'assign',{kegId:'K-000001',slot:'A1'},user,at).state;
 const mounted=command(assigned,'mount',{kegId:'K-000001',connectionConfirmed:true},user,at).state;
 const original=mounted.sessions[0];
 assert.equal(original.tapSource,'automatic');
 assert.match(mounted.events.at(-1)!.summary,/销售位 A1.*K-000001/);
 assert.doesNotMatch(mounted.events.at(-1)!.summary,/酒头/);
 for(const source of ['automatic',undefined,'specified'] as const){
  const state=structuredClone(mounted);
  state.sessions[0].tapSource=source;
  const swapped=command(state,'boardReserveMount',{boardSlot:'A1',sessionId:original.id,kegId:'K-000002',boardWaitingId:'',soldOutConfirmed:true,connectionConfirmed:true,assignForBoard:true},user,at).state;
  const next=current(swapped,'K-000002')!;
  assert.equal(next.tap,original.tap);
  assert.equal(next.tapSource,source??'unknown');
  assert.equal(swapped.events.at(-1)!.summary.includes('指定酒头'),source==='specified');
  const counted=command(swapped,'countStart',{},user,at).state;
  const expected=counted.counts[0].expected.find(row=>row.id===next.kegId)!;
  assert.equal(expected.tap,source==='specified'?next.tap:null);
  const seen=command(counted,'countScan',{kegId:next.kegId,countId:counted.counts[0].id,tap:20},user,at);
  assert.equal(seen.result.message.includes('位置差异'),source==='specified');
 }
});

test('optional physical numbers do not block a later verified physical number or a corrected assignment',()=>{
 const auto=command(fixture(),'mount',{kegId:'K-000001',connectionConfirmed:true},user,at).state;
 const first=auto.sessions[0];
 const paused=command(auto,'pause',{kegId:first.kegId,sessionId:first.id,reason:'核对'},user,at).state;
 const explicit=mount(paused,'K-000003',first.tap);
 assert.equal(explicit.sessions[0].paused,true);
 assert.equal(explicit.sessions[0].tapSource,'automatic');
 assert.equal(explicit.sessions[1].tapSource,'specified');
 assert.notEqual(explicit.sessions[0].tap,explicit.sessions[1].tap);
 const edit=(s:Store,index:number,physicalTap:unknown)=>command(s,'kegEdit',{
   kegId:s.sessions[index].kegId,sessionId:s.sessions[index].id,physicalTap,reason:'现场核对'
 },user,at).state;
 assert.throws(()=>edit(explicit,0,first.tap),/酒头已被占用/);
 const automatic=edit(explicit,1,'');
 const reassigned=edit(automatic,0,first.tap);
 assert.equal(reassigned.sessions[0].tap,first.tap);
 assert.equal(reassigned.sessions[0].tapSource,'specified');
 assert.equal(reassigned.sessions[1].tapSource,'automatic');
 assert.equal(reassigned.sessions[0].paused,true);
 assert.throws(()=>edit(reassigned,1,first.tap),/占用/);
 for(const bad of [0,21,{},true,'3.9'])assert.throws(()=>edit(reassigned,1,bad),/酒头/);
 const legacy=structuredClone(paused);delete legacy.sessions[0].tapSource;
 assert.throws(()=>mount(legacy,'K-000003',first.tap),/占用/);
 assert.equal(first.tap,1);
});

test('audited shelf life, manual price and mount-time edits preserve missing values and reject stale or unauthorized commands',()=>{
 const mounted=mount(fixture(),'K-000001',5),id=mounted.sessions[0].id;
 const edited=(p:Record<string,unknown>,permissions=allPermissions)=>command(mounted,'kegEdit',{
  kegId:'K-000001',sessionId:id,reason:'核对标签',...p
 },{...user,permissions},at).state;
 const start='2026-11-06T07:00:00.000Z';
 const corrected=edited({produced:'2026-11-01',shelfLifeDays:'30',mountedAt:start,purchasePrice:'222.55'});
 assert.equal(corrected.kegs[0].expires,'2026-12-01');
 assert.equal(corrected.kegs[0].firstAt,start);
 assert.equal(corrected.sessions[0].start,start);
 assert.equal(corrected.kegs[0].purchasePrice,'222.55');
 assert.doesNotMatch(corrected.events.at(-1)!.summary,/222.55/);
 assert.equal(corrected.events.at(-1)!.reason,'核对标签');
 assert.equal(mounted.kegs[0].firstAt,at);
 assert.equal(edited({produced:'',shelfLifeDays:'',expires:''}).kegs[0].expires,'');
 assert.equal(edited({produced:'2026-11-01',shelfLifeDays:5}).kegs[0].expires,'2026-11-06');
 assert.throws(()=>edited({produced:'2026-11-01',shelfLifeDays:4}),/过期/);
 assert.throws(()=>edited({produced:'2026-11-01',shelfLifeDays:5,expires:'2026-12-11'}),/不符/);
 for(const invalid of [0,-1,0.5,'abc',true,999999999999])assert.throws(()=>edited({shelfLifeDays:invalid}),/保质期/);
 for(const p of [{physicalTap:7},{mountedAt:start},{firstAt:start},{purchasePrice:'10'}])
  assert.throws(()=>edited(p,['inventory.dates']),/权限/);
 assert.throws(()=>edited({sessionId:'stale',mountedAt:start}),/绑定/);
 assert.throws(()=>edited({mountedAt:'2099-01-01T00:00:00.000Z'}),/晚于现在/);
 assert.throws(()=>edited({mountedAt:'2026-02-30T00:00:00.000Z'}),/不正确/);
});

test('temporary remount allows independent corrections without overlapping previous sessions',()=>{
 const first=mount(fixture(),'K-000001',5),kegId=first.sessions[0].kegId;
 const off=command(first,'temporary',{sessionId:first.sessions[0].id,kegId,reason:'清洗'},user,'2026-11-06T09:00:00.000Z').state;
 const mounted=command(off,'mount',{kegId,connectionConfirmed:true},user,'2026-11-06T10:00:00.000Z').state;
 const edit=(mountedAt:string)=>command(mounted,'kegEdit',{kegId,sessionId:mounted.sessions[1].id,mountedAt,reason:'核对时钟'},user,'2026-11-06T11:00:00.000Z').state;
 const corrected=edit('2026-11-06T09:30:00.000Z');
 assert.equal(corrected.kegs[0].firstAt,at);
 assert.equal(corrected.sessions[1].start,'2026-11-06T09:30:00.000Z');
 assert.throws(()=>edit('2026-11-06T08:30:00.000Z'),/上一段/);
});

test('corrected start cannot orphan a pause, resume or in-session assignment on first or later mounts',()=>{
 const kegId='K-000001',first=mount(fixture(),kegId,5);
 const later=(minute:number)=>new Date(Date.parse(at)+minute*60_000).toISOString();
 const undo=(s:Store, p:Record<string,unknown>)=>command(s,'kegEdit',{kegId,reason:'核对时间',...p},user,later(60)).state;
 const sessionId=first.sessions[0].id;
 const paused=command(first,'pause',{kegId,sessionId,reason:'管路清洗'},user,later(10)).state;
 assert.throws(()=>undo(paused,{sessionId,mountedAt:later(11)}),/暂停/);
 assert.throws(()=>undo(paused,{firstAt:later(11)}),/暂停/);
 assert.equal(undo(paused,{sessionId,mountedAt:later(10)}).sessions[0].paused,true);
 const resumed=command(paused,'resume',{kegId,sessionId},user,later(12)).state;
 const off=command(resumed,'temporary',{kegId,sessionId,reason:'暂存'},user,later(15)).state;
 assert.throws(()=>undo(off,{firstAt:later(13)}),/暂停/);
 const second=command(off,'mount',{kegId,connectionConfirmed:true},user,later(20)).state;
 const next=second.sessions[1].id;
 const assigned=command(second,'assign',{kegId,slot:'A1'},user,later(30)).state;
 assert.throws(()=>undo(assigned,{sessionId:next,mountedAt:later(31)}),/销售位安排/);
 assert.equal(undo(assigned,{sessionId:next,mountedAt:later(25)}).sessions[1].start,later(25));
 assert.equal(assigned.sessions[1].start,later(20));
 const early=command(fixture(),'assign',{kegId,slot:'A1'},user,at).state;
 const preassigned=mount(early,kegId,5);
 assert.equal(undo(preassigned,{firstAt:later(5)}).sessions[0].start,later(5));
});
