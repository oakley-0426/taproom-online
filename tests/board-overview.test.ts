import assert from 'node:assert/strict';
import {command,current,initial} from '../lib/domain';
import {checkedPlanInput,type SuccessionPlan} from '../lib/succession';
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
assert.equal(resident.live[0].fixedBeer?.id,fixed);
assert.deepEqual(resident.live[0].reserveIds,['K-000002','K-000003']);
assert.equal(resident.live[0].readySelection,true,'An explicit selection is backed by eligible stock');
assert.equal(boardOverview(state,[],[],day).boards[0].live[0].readySelection,false,'A fixed default is not a saved selection');
assert.equal(resident.live[0].nextName,'正常人');
assert.equal(resident.live[0].nextStatus,'待准备');
assert.equal(resident.live[1].nextName,'聊天记录');
assert.equal(resident.live[1].nextStatus,'待订货');
assert.equal(resident.live[3].fixedBeer,null);
assert.equal(resident.live[3].nextName,'');
assert.equal(resident.live[3].nextStatus,'待选款');
const withArtwork=structuredClone(state);
withArtwork.beers[0].imageUrl='/private/label';
assert.equal(boardOverview(withArtwork,[],[],day).boards[0].live[0].fixedBeer?.imageUrl,undefined);
assert.equal(boardOverview(withArtwork,[],[],day,{canViewImages:true}).boards[0].live[0].fixedBeer?.imageUrl,'/private/label');
assert.deepEqual(resident.stock[0].kegs.map(keg=>keg.id),['K-000002','K-000003','K-000004']);
assert.equal(resident.stock[0].selectedAt,at);
assert.deepEqual(resident.stock[0].selectedBy,['A1']);
assert.equal(resident.ordered[0].outstanding,2);
assert.equal(resident.ordered[0].transit,1);
assert.equal(resident.ordered[0].reserved,1);
assert.equal(resident.ordered[0].lines[0].purchaseId,purchase.id);
assert.deepEqual(boardOverview(state,[first],[source],day).boards[0].ordered,[]);
assertBoardSelection(input,state,[],day);
assert.throws(()=>assertBoardSelection({...input,slotId:'C5'},state,[],day),/同板/);
assert.throws(()=>checkedPlanInput({...input,slotId:'A4'},state,[],day,true),/人工/);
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
run('close',{regenerate:true,reason:'补充核查'});
assert.deepEqual(state.reports[0],report);
assert.match(state.reports[1].text,/补充核查/);
console.log('PASS board permissions, 20 slots, concurrent stock and orders, partial receipts, cancellation order, candidate restrictions and immutable daily reports.');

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
 function receiveBoardBeer(name:string,board:'special'|'resident'){
  change('beerSave',{name,brewery:'Fixture',style:'金色艾尔',origin:'中国',abv:'5',tags:[],board});
  const id=store.beers.at(-1)!.id;
  change('receive',{beerId:id,count:1,liters:20,arrived:day,expires:'2027-01-01'});
  return id;
 }
 const available=receiveBoardBeer('D 板金色艾尔','special');
 const closed=receiveBoardBeer('D 板到期批次','special');
 const other=receiveBoardBeer('A 板库存','resident');
 store.kegs.find(k=>k.beerId===closed)!.expires='2026-10-01';
 const board=boardOverview(store,[],[],day).boards[3],d1=board.live[0];
 const options=boardPickOptions(d1,board.stock,day);
 assert.deepEqual(options.map(item=>item.id),[available,closed]);
 assert.equal(options[0].disabled,false);
 assert.match(options[0].label,/在库 1 桶/);
 assert.equal(options[1].disabled,true);
 assert.match(options[1].label,/已过期/);
 assert(!options.some(item=>item.id===other));
 const pick={...input,slotId:'D1',nextBeerId:available};
 assertBoardSelection(pick,store,[],day);
 assert.equal(checkedPlanInput(pick,store,[],day,true).boardSelection,true);
 assert.throws(()=>checkedPlanInput({...pick,source:undefined},store,[],day,true),/销售位/);
}
