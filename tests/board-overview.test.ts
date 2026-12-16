import assert from 'node:assert/strict';
import {command,current,initial} from '../lib/domain';
import {dailyBoardSnapshot,dailyBoardText,presentDailyReport} from '../lib/daily-board-report';
import {checkedPlanInput,type SuccessionPlan} from '../lib/succession';
import {expiryNotice} from '../lib/board-expiry';
import {mountElapsedLabel} from '../app/boards/board-mount-time';
import {boardPickOptions} from '../lib/board-pick-options';
import {assertBoardSelection,boardOverview} from '../lib/board-overview';

const at='2026-11-10T03:00:00.000Z',day='2026-11-10',actor={id:'owner',name:'Owner'};
let state=initial(actor.id,at);
const run=(action:string,payload:Record<string,unknown>)=>{state=command(state,action,payload,actor,at).state;};
const fixed='fixed-normal';
run('receive',{beerId:fixed,produced:'2026-11-01',expires:'2027-01-01',arrived:day,count:3,liters:20,slot:'A1'});
run('mount',{kegId:'K-000001',tap:1,scannedCode:'K-000001',connectionConfirmed:true});
run('pause',{kegId:'K-000001',sessionId:current(state,'K-000001')!.id,reason:'维护'});
run('purchaseCreate',{beerId:fixed,supplierId:'supplier',supplierName:'示例',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'reserved',count:3,liters:20,purchasePrice:''});
const purchase=state.purchases[0];
run('purchaseReceive',{purchaseId:purchase.id,count:1,confirmed:true});
const source={_id:'source',realm:'supplier',supplierId:'supplier',items:[{id:'line',status:'confirmed',purchaseId:purchase.id}],shipments:[{id:'batch',items:[{itemId:'line',count:2}],shippedOn:day}]};
const input={source:'board',action:'save',slotId:'A1',version:0,revision:1,nextBeerId:fixed,expectedOn:'',liters:null,preparationDays:null,supply:null,confirmed:true,ruleConfirmed:false};
const plan=(slotId:string,beerId:string,selectedAt:string):SuccessionPlan=>({_id:slotId,id:slotId,slotId,nextBeerId:beerId,version:1,history:[{action:'save',at:selectedAt,after:{nextBeerId:beerId}}],expectedOn:'',liters:null,preparationDays:null,supply:null,reviewReason:'',mutations:[],createdBy:'owner',createdAt:selectedAt,updatedBy:'owner',updatedAt:selectedAt});
const first=plan('A1',fixed,at);
first.history.push({action:'save',at:'2026-11-10T04:00:00Z',after:{nextBeerId:fixed}});
const boards=boardOverview(state,[first],[source],day,{canViewPurchases:true});
assert.deepEqual(boards.boards.map(board=>board.live.length),[5,5,5,5]);
const resident=boards.boards[0];
assert.equal(resident.live[0].current?.paused,true);
assert.equal(resident.live[0].current?.liters,20);
assert.equal(resident.live[0].current?.expires,'2027-01-01');
assert.equal(resident.live[0].current?.tap,1);
assert.equal(resident.live[0].reserve?.liters,20);
assert.equal(resident.live[0].reserve?.expires,'2027-01-01');
const unnumbered=structuredClone(state);
unnumbered.sessions[0].tapSource='automatic';
assert.equal(boardOverview(unnumbered,[first],[],day).boards[0].live[0].current?.tap,null,'Never show an internal capacity key as a physical number');
assert.equal(resident.live[0].current?.beer?.id,fixed);
assert.deepEqual(resident.live[0].reserveIds,['K-000002','K-000003']);
assert.equal(resident.live[0].readySelection,true,'An explicit selection is backed by eligible stock');
assert.equal(boardOverview(state,[],[],day).boards[0].live[0].readySelection,false,'A fixed default is not a saved selection');
assert.equal(resident.live[0].nextName,'正常人');
assert.equal(resident.live[0].nextStatus,'待准备');
assert.equal(resident.live[1].nextName,'');
assert.equal(resident.live[1].nextStatus,'待选款');
assert.equal(resident.live[3].nextName,'');
assert.equal(resident.live[3].nextStatus,'待选款');
const withArtwork=structuredClone(state);
withArtwork.beers[0].imageUrl='/private/label';
assert.equal(boardOverview(withArtwork,[],[],day).boards[0].live[0].current?.beer?.imageUrl,undefined);
assert.equal(boardOverview(withArtwork,[],[],day,{canViewImages:true}).boards[0].live[0].current?.beer?.imageUrl,'/private/label');
assert.deepEqual(resident.stock[0].kegs.map(keg=>keg.id),['K-000002','K-000003','K-000004']);
assert.equal(resident.stock[0].selectedAt,at);
assert.deepEqual(resident.stock[0].selectedBy,['A1']);
assert.equal(resident.ordered[0].outstanding,2);
assert.equal(resident.ordered[0].transit,1);
assert.equal(resident.ordered[0].reserved,1);
assert.equal(resident.ordered[0].lines[0].purchaseId,purchase.id);
assert.deepEqual(boardOverview(state,[first],[source],day).boards[0].ordered,[]);
assertBoardSelection(input,state,[],day);
assert.doesNotThrow(()=>assertBoardSelection({...input,slotId:'C5'},state,[],day));
assert.equal(checkedPlanInput({...input,slotId:'A4'},state,[],day,true).nextBeerId,fixed);
const lost=structuredClone(state);
lost.kegs.filter(keg=>keg.status==='ready').forEach(keg=>{keg.expires='2026-11-01';});
assert.throws(()=>assertBoardSelection(input,lost,[],day),/实物/);
assert.deepEqual(boardOverview(lost,[first],[],day).boards[0].live[0].reserveIds,[]);
assert.match(boardOverview(lost,[first],[],day).boards[0].live[0].plan!.review,/待核对/);
assert.equal(boardOverview(lost,[first],[],day).boards[0].live[0].readySelection,false);
{
 // Exercise the same slot with a matching and a different explicitly assigned reserve.
 const slotId='A4',assignedId='K-000002';
 const assigned=command(state,'assign',{kegId:assignedId,slot:slotId,ruleConfirmed:true},actor,at).state;
 const selection=plan(slotId,'fixed-chat',at);
 const withStock=command(assigned,'receive',{beerId:'fixed-chat',count:1,liters:20,arrived:day},actor,at).state;
 const inventory=structuredClone(withStock.kegs);
 const matching=boardOverview(withStock,[plan(slotId,fixed,at)],[],day).boards[0].live[3];
 assert(matching.readySelection);
 assert.deepEqual(matching.reserveIds,[assignedId]);
 const different=boardOverview(withStock,[selection],[],day).boards[0].live[3];
 assert(different.readySelection);
 assert.equal(different.nextName,'聊天记录');
 assert.deepEqual(different.reserveIds,[assignedId],'A next beer does not reassign any keg');
 assert.deepEqual(withStock.kegs,inventory);
 const unavailable=boardOverview(assigned,[selection],[],day).boards[0].live[3];
 assert.equal(unavailable.readySelection,false,'A different assigned beer cannot cover the selection');
 assert.deepEqual(unavailable.reserveIds,[assignedId]);
 const otherKeg=withStock.kegs.find(keg=>keg.beerId==='fixed-chat')!;
 const elsewhere=command(withStock,'assign',{kegId:otherKeg.id,slot:'A5',ruleConfirmed:true},actor,at).state;
 const claimed=boardOverview(elsewhere,[selection],[],day).boards[0].live[3];
 assert.equal(claimed.readySelection,false,'A reserve assigned to a different slot cannot back this one');
 assert(!claimed.candidates.some(candidate=>candidate.beer.id==='fixed-chat'));
 assert.throws(()=>assertBoardSelection({...input,slotId,nextBeerId:'fixed-chat'},elsewhere,[],day),/实物/);
}
const other=plan('A4',fixed,'2026-11-10T05:00:00Z');
first.history.push({action:'cancel',at:'2026-11-10T06:00:00Z',after:{nextBeerId:fixed}});
assert.deepEqual(boardOverview(state,[first,other],[],day).boards[0].stock[0].selectedBy,['A4']);
assert.equal(boardOverview(state,[first],[],day).boards[0].live[0].readySelection,false,'Cancel clears the backed selection even on a fixed slot');
run('finish',{kegId:'K-000001',sessionId:current(state,'K-000001')!.id});
const before=structuredClone(state);
run('close',{});
const report=state.reports[0],snapshot=report.boardSnapshot!;
assert.equal(snapshot.boards.length,4);
assert.equal(snapshot.boards[0].consumption.length,1);
assert.match(report.text,/正常人 · K-000001/);
assert.deepEqual(state.purchases,before.purchases);
assert.deepEqual(state.kegs,before.kegs);
for(const board of snapshot.boards) {
 assert.ok(report.text.includes('【'+board.name+'】'));
 for(const line of [...board.consumption,...board.purchasing])assert.ok(report.text.includes(line));
}
// An older report may mention the same beer in an actual sale and in a former slot label.
const legacy=structuredClone(snapshot);
legacy.boards[0].name='常驻与传统';
legacy.boards[0].purchasing=['A1 正常人：缺1桶备用，待核对在库、接续与未收订单'];
const narrative='现场记录：A1 正常人';
const archived={...report,boardSnapshot:legacy,text:narrative+'\n'+dailyBoardText(legacy).join('\n')};
const presented=presentDailyReport(archived);
assert.equal(presented.boardSnapshot.boards[0].name,'A板');
assert.deepEqual(presented.boardSnapshot.boards[0].purchasing,['A1：缺1桶备用，待核对在库、接续与未收订单']);
assert.deepEqual(presented.boardSnapshot.boards[0].consumption,legacy.boards[0].consumption);
assert.ok(presented.text.startsWith(narrative));
assert.ok(presented.text.includes('正常人 · K-000001'));
assert.equal(archived.boardSnapshot.boards[0].name,'常驻与传统');
run('close',{regenerate:true,reason:'补充核查'});
assert.deepEqual(state.reports[0],report);
assert.match(state.reports[1].text,/补充核查/);
console.log('PASS board permissions, 20 slots, concurrent stock and orders, partial receipts, cancellation order, candidate restrictions and immutable daily reports.');

{
 const seed=initial(actor.id,at);
 const supplied=command(seed,'purchaseCreate',{beerId:fixed,supplierId:'supplier',supplierName:'示例',
  supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',logistics:'transit',count:1,liters:20},actor,at).state;
 const ordered=supplied.purchases[0];
 ordered.booking={expectedArrival:'2026-11-11'} as NonNullable<typeof ordered.booking>;
 supplied.mountArrangements=[{slotId:'A3',nextBeerId:fixed,liters:20,version:1,supplyKind:'purchase',purchaseId:ordered.id,kegId:null}];
 const original=dailyBoardSnapshot(supplied,day,at);
 const gap=original.gaps?.find(row=>row.slot==='A3');
 assert.deepEqual(gap,{slot:'A3',available:0,missing:1,outstanding:1,arrivals:['2026-11-11'],arranged:true});
 assert.match(dailyBoardText(original).join('\n'),/A3：缺1桶备用.*2026-11-11.*跟进到货.*已安排接续/);
 ordered.receiptIds.push('received-next-day');
 assert.equal(dailyBoardSnapshot(supplied,day,at).gaps?.find(row=>row.slot==='A3')?.outstanding,0);
 assert.equal(gap?.outstanding,1);
}

// A sale moves one real keg forward. Editing the following beer cannot change
// the keg already waiting for a physical mount.
{
 let store=initial(actor.id,at);
 const change=(type:string,payload:Record<string,unknown>)=>{store=command(store,type,payload,actor,at).state;};
 const row=(plans:SuccessionPlan[]=[])=>boardOverview(store,plans,[],day).boards[0].live[3];
 const receive=(beerId:string,slot='')=>change('receive',{beerId,count:1,liters:20,arrived:day,slot,ruleConfirmed:true});
 receive('fixed-normal','A4');receive('fixed-chat');receive('fixed-east');
 change('mount',{kegId:'K-000001',tap:1,connectionConfirmed:true});
 const first=plan('A4','fixed-chat',at);
 store.mountArrangements=[{slotId:'A4',nextBeerId:'fixed-chat',liters:null,version:1,supplyKind:null,kegId:null}];
 const before=row([first]);
 assert.equal(before.current?.mountedAt,at);
 assert.equal(before.reserve?.kegId,'K-000002');
 assert.equal(before.waiting,null);
 const sessionId=before.current!.id;
 change('pause',{sessionId,kegId:'K-000001',reason:'清洁'});
 assert.equal(row([first]).waiting,null);
 change('finish',{sessionId,kegId:'K-000001'});
 const sold=row([first]);
 assert.equal(sold.current,null);
 assert.equal(sold.waiting?.kegId,'K-000002');
 assert.equal(sold.waiting?.beer.stockCount,1);
 assert.equal(sold.reserve,null,'a waiting keg cannot also be the backup');
 assert(!sold.candidates.some(candidate=>candidate.beer.id==='fixed-chat'));
 assert.throws(()=>assertBoardSelection({...input,slotId:'A4',nextBeerId:'fixed-chat'},store,[first],day),/实物/);
 const following={...plan('A4','fixed-east',at),version:2};
 store.mountArrangements=[{slotId:'A4',nextBeerId:'fixed-east',liters:null,version:2,supplyKind:null,kegId:null}];
 assert.equal(row([following]).waiting?.kegId,'K-000002');
 assert.equal(row([following]).reserve?.kegId,'K-000003');
 change('mount',{kegId:'K-000002',tap:1,connectionConfirmed:true});
 assert.equal(row([following]).current?.beer?.id,'fixed-chat');
 assert.equal(row([following]).current?.beer?.stockCount,0);
 assert.equal(row([following]).reserve?.kegId,'K-000003');
 change('temporary',{sessionId:row().current!.id,kegId:'K-000002',reason:'暂存'});
 assert.equal(row([following]).waiting,null);
 assert.equal(row([following]).reserve?.kegId,'K-000003');
 const projected=boardOverview(store,[following,plan('A5','fixed-east',at)],[],day);
 const displayed=projected.boards.flatMap(board=>board.live.flatMap(row=>[row.waiting?.kegId,row.reserve?.kegId].filter(Boolean)));
 assert.equal(displayed.length,new Set(displayed).size,'every visible physical keg has one position');
 console.log('PASS sell-out moves the real reserve, waiting and backup are independent, physical inventory and paused/remounted timing.');
}

// Two alternating beers each have fresh physical kegs. The old intent for B is
// spent the moment B moves forward, even if the remaining B stock is abundant.
{
 let rotating=initial(actor.id,at);
 const run=(type:string,payload:Record<string,unknown>)=>{rotating=command(rotating,type,payload,actor,at).state;};
 const slot='A4',a='fixed-normal',b='fixed-chat',selected=plan(slot,b,at);
 const live=()=>boardOverview(rotating,[selected],[],day).boards[0].live[3];
 const mount=(id:string)=>run('mount',{kegId:id,tap:4,connectionConfirmed:true});
 const finish=()=>{const active=live().current!;run('finish',{kegId:active.kegId,sessionId:active.id});};
 run('receive',{beerId:a,count:1,liters:20,arrived:day,slot,ruleConfirmed:true});
 run('receive',{beerId:a,count:1,liters:20,arrived:day});
 run('receive',{beerId:b,count:2,liters:20,arrived:day});
 rotating.mountArrangements=[{slotId:slot,nextBeerId:b,version:1,liters:null,supplyKind:null,kegId:null}];
 mount('K-000001');
 assert.equal(live().reserve?.kegId,'K-000003');
 finish();
 assert.equal(live().waiting?.kegId,'K-000003');
 assert.equal(live().reserve?.kegId,'K-000002');
 mount('K-000003');
 assert.equal(live().reserve?.kegId,'K-000002');
 finish();
 assert.equal(live().waiting?.kegId,'K-000002');
 assert.equal(live().reserve?.kegId,'K-000004');
 mount('K-000002');
 assert.equal(live().reserve?.kegId,'K-000004');
}

{
 let store=initial(actor.id,at);
 function change(action:string,payload:Record<string,unknown>){store=command(store,action,payload,actor,at).state;}
 function receiveBoardBeer(name:string,board:'special'|'resident'|''){
  change('beerSave',{name,brewery:'Fixture',style:'金色艾尔',origin:'中国',abv:'5',tags:[],board});
  const id=store.beers.at(-1)!.id;
  change('receive',{beerId:id,count:1,liters:20,arrived:day,expires:'2027-01-01'});
  return id;
 }
 const available=receiveBoardBeer('D 板金色艾尔','special');
 const closed=receiveBoardBeer('D 板到期批次','special');
 const other=receiveBoardBeer('A 板库存','resident');
 const unclassified=receiveBoardBeer('待归板库存','');
 store.kegs.find(k=>k.beerId===closed)!.expires='2026-10-01';
 const view=boardOverview(store,[],[],day),d1=view.boards[3].live[0];
 const options=boardPickOptions(d1,view,day);
 assert.deepEqual(options.filter(item=>item.badge).map(item=>item.id),[available]);
 assert.equal(options[0].id,available);
 assert.ok(options.findIndex(item=>item.id===closed)>options.findIndex(item=>item.id===other));
 assert.equal(options.find(item=>item.id===unclassified)?.disabled,false);
 const aOptions=boardPickOptions(view.boards[0].live[3],view,day);
 assert.equal(aOptions[0].id,other);
 assert.deepEqual(aOptions.filter(item=>item.badge).map(item=>item.id),[other]);
 assert.equal(options.find(item=>item.id===available)?.disabled,false);
 assert.equal(options.find(item=>item.id===other)?.disabled,false);
 assert.match(options.find(item=>item.id===available)!.label,/在库 1 桶/);
 assert.equal(options.find(item=>item.id===closed)?.disabled,true);
 assert.match(options.find(item=>item.id===closed)!.label,/已过期/);
 const withSaved=(nextBeerId:string)=>boardPickOptions({...d1,plan:{version:1,nextBeerId,nextBeerName:'',expectedOn:'',liters:null,preparationDays:null,selectedAt:at,review:'',supplyLinked:false}},view,day);
 assert.deepEqual(withSaved(other).slice(0,2).map(({id,badge})=>[id,badge]),[[other,'已存备款'],[available,'同酒板']]);
 assert.deepEqual(withSaved(available).filter(item=>item.id===available).map(item=>item.badge),['已存备款 · 同酒板']);
 assert.equal(withSaved(closed)[0].id,closed);
 assert.equal(withSaved(closed)[0].disabled,true);
 const urgent=structuredClone(store);
 urgent.kegs.find(k=>k.beerId===other)!.expires='2026-11-12';
 const due=boardOverview(urgent,[],[],day);
 const ranked=boardPickOptions(due.boards[3].live[0],due,day);
 assert.equal(ranked[0].id,other,'Near-date eligible stock takes precedence over a board match');
 assert.match(ranked[0].badge!,/临近到期/);
 assert.match(ranked[0].label,/2026-11-12/);
 assert.equal(ranked.find(item=>item.id===closed)?.disabled,true);
 const pick={...input,slotId:'D1',nextBeerId:available};
 assertBoardSelection(pick,store,[],day);
 assert.equal(checkedPlanInput(pick,store,[],day,true).boardSelection,true);
 assert.equal(checkedPlanInput({...pick,source:undefined},store,[],day,true).nextBeerId,available);
}

{
 const s=initial(actor.id,at);
 const unknown={...s.beers[0],id:'across-boards',name:'未填归属',board:'' as const,style:'待分类',origin:'未知',tags:[]};
 s.beers.push(unknown);
 const stock=command(s,'receive',{beerId:unknown.id,count:1,liters:20},actor,at).state;
 const overview=boardOverview(stock,[],[],day);
 assert.equal(overview.uncategorized.stock[0].beer.id,unknown.id);
 for(const row of overview.boards.flatMap(group=>group.live)){
  assert.equal(row.reserve,null);
  assert.equal(row.nextName,'');
  assert(row.candidates.some(candidate=>candidate.beer.id===unknown.id));
  assertBoardSelection({...input,slotId:row.slot.id,nextBeerId:unknown.id},stock,[],day);
 }
 const plans=[plan('B3',unknown.id,at)];
 const placed=boardOverview(stock,plans,[],day).boards.flatMap(board=>board.live);
 assert.deepEqual(placed.filter(row=>row.reserve).map(row=>row.slot.id),['B3']);
 assert.throws(()=>assertBoardSelection({...input,slotId:'C4',nextBeerId:unknown.id},stock,plans,day),/占用/);
}

{
 const stocked=command(initial(actor.id,at),'receive',{beerId:fixed,count:2,liters:20,arrived:day},actor,at).state;
 stocked.kegs[0].slot='A1';
 const imported=command(stocked,'mount',{kegId:stocked.kegs[0].id,tap:1,connectionConfirmed:true},actor,at).state;
 const opening=imported.kegs.find(k=>k.status==='ready')!;
 Object.assign(opening,{slot:'',openingInventory:true,openingInventoryAt:'2026-11-13T08:00:00Z'});
 const live=(saved:SuccessionPlan[])=>boardOverview(imported,saved,[],day).boards[0].live[0];
 assert.equal(live([]).reserve,null);
 assert.ok(live([]).candidates.some(row=>row.beer.id===opening.beerId));
 const old=plan('A1',opening.beerId,'2026-11-12T05:00:00Z');
 assert.equal(live([old]).reserve,null);
 assert.equal(live([old]).readySelection,false);
 const next=plan('A1',opening.beerId,'2026-11-13T09:00:00Z');
 assert.equal(live([next]).reserve?.kegId,opening.id);
 const supply={...old,supply:{kind:'keg' as const,kegId:opening.id,adoptPartial:false,reason:''}};
 assert.equal(live([supply]).reserve?.kegId,opening.id);
 opening.slot='A1';
 assert.equal(live([]).reserve?.kegId,opening.id);
}

assert.equal(expiryNotice('',day),'');
assert.equal(expiryNotice('2026-11-09',day),'已过期');
assert.equal(expiryNotice(day,day),'今日到期');
assert.equal(expiryNotice('2026-11-17',day),'临近到期');
assert.equal(expiryNotice('2026-11-18',day),'');
assert.equal(mountElapsedLabel(0),'不足1分钟');
assert.equal(mountElapsedLabel(90*60_000),'1小时30分钟');
assert.equal(mountElapsedLabel(51*3_600_000),'2天 3小时');
assert.equal(mountElapsedLabel(-1),'待核对');
console.log('PASS board scope, optional physical labels, keg dates, priority and elapsed time.');
