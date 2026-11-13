import assert from 'node:assert/strict';
import {test} from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {initial,command,current,isAvailableReserve,reserves} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {parseAssistantIntent,resolveAssistantIntent} from '../lib/system-assistant-tools';
import {recognizeTapText} from '../lib/tap-control-recognition';
import {buildTapControlProposal,verifyTapProposal,executableTapCommand} from '../lib/tap-control';
import {assistantTapFallback} from '../lib/assistant-tap-fallback';
import {preparationArrival} from '../lib/preparation-arrival';
import {catalogInventoryPurchaseLine} from '../lib/catalog-inventory';
import PreparationArrival from '../app/preparation/preparation-arrival';
import type {AuthorizedActor} from '../lib/authorization';
import type {Purchase} from '../lib/procurement';

const now='2026-11-03T04:00:00.000Z',today='2026-11-03',clock=Date.parse(now);
const user:AuthorizedActor={id:'synthetic-v099',name:'合成店员',username:'synthetic-v099',role:'admin',templateId:'owner',isOwner:true,permissions:allPermissions,passwordVersion:0,permissionVersion:0,mustChangePassword:false,authSessionId:'synthetic-v099-session'};
const stock=()=>command(initial(user.id,now),'receive',{beerId:'fixed-normal',count:1,liters:20,slot:'A1'},user,now).state;

test('optional unknown expiry works through reserve selection, assistant preview, physical mount and audited correction',()=>{
 let state=stock();assert.equal(isAvailableReserve(state.kegs[0],today),true);assert.equal(reserves(state,'A1',today).length,1);
 const preview=resolveAssistantIntent(parseAssistantIntent({tool:'plan_operations',args:{operations:[{action:'mount',beer:'正常人',tap:8}]}}),{state,permissions:allPermissions,now:clock});
 assert.equal(preview.status,'ready',JSON.stringify(preview));if(preview.status!=='ready')throw Error('Expected ready');assert.equal(preview.confirmations?.[0].kegId,state.kegs[0].id);assert.equal(state.kegs[0].expires,'');
 assert.throws(()=>command(state,'mount',{kegId:state.kegs[0].id,tap:8,scannedCode:state.kegs[0].id},user,now),/实际接桶/);
 state=command(state,'mount',{kegId:state.kegs[0].id,tap:8,scannedCode:state.kegs[0].id,connectionConfirmed:true},user,now).state;
 const firstAt=state.kegs[0].firstAt;state=command(state,'kegEdit',{kegId:state.kegs[0].id,produced:'',expires:'',reason:'合成重新核对批次'},user,now).state;
 assert.equal(state.kegs[0].expires,'');assert.equal(state.kegs[0].firstAt,firstAt);assert.equal(current(state,state.kegs[0].id)?.tap,8);assert.equal(state.events.at(-1)?.reason,'合成重新核对批次');
 const expired=stock();expired.kegs[0].expires='2026-11-02';assert.equal(isAvailableReserve(expired.kegs[0],today),false);assert.throws(()=>command(expired,'mount',{kegId:expired.kegs[0].id,tap:8,scannedCode:expired.kegs[0].id,connectionConfirmed:true},user,now),/超过到期/);
});

test('four exact operations keep the original signed token, physical checks and distinct inventory outcomes',async()=>{
 for(const action of ['finish','temporary','abnormal'] as const){
  let state=stock();const raw=await recognizeTapText('将 K-000001 上枪到 8 号酒头');assert(raw.intent);
  const mount=buildTapControlProposal(state,1,user,raw.intent,clock).proposal!;const projected=assistantTapFallback(mount);assert.equal(projected.token,mount.token);assert.equal(projected.confirmation?.kegId,'K-000001');assert.equal(projected.tapRule,true);
  const claims=verifyTapProposal(projected.token,user);assert.throws(()=>executableTapCommand(claims,{confirmed:true}),/实际接桶/);
  const executable=executableTapCommand(claims,{confirmed:true,connectionConfirmed:true});assert(!Object.hasOwn(executable.payload,'scannedCode'));state=command(state,executable.type,executable.payload,user,now).state;
  const text={finish:'售罄下枪',temporary:'临时下枪',abnormal:'异常下枪'}[action],unmount=await recognizeTapText(`8号酒头${text}，原因：合成核对`);assert(unmount.intent);
  const proposal=buildTapControlProposal(state,2,user,unmount.intent,clock).proposal!,view=assistantTapFallback(proposal);assert.equal(view.token,proposal.token);assert.equal(view.confirmation,undefined);
  const end=executableTapCommand(verifyTapProposal(view.token,user),{confirmed:true});state=command(state,end.type,end.payload,user,now).state;
  assert.equal(state.kegs[0].status,{finish:'empty',temporary:'partial',abnormal:'hold'}[action]);assert.equal(state.sessions[0].endKind,action);assert.equal(state.kegs[0].firstAt,now);
 }
});

test('arrival renders this purchase receipt count at waiting, partial and received stages without altering preparation or other orders',()=>{
 const make=(id:string,receiptIds:string[])=>({id,count:3,receiptIds} as Purchase),other=make('other-order',['K-000010','K-000011','K-000012']),purchase=make('this-order',[]);
 assert.equal(preparationArrival(other).status,'received');assert.equal(preparationArrival(purchase).status,'waiting');
 const before=structuredClone(purchase);let html=renderToStaticMarkup(React.createElement(PreparationArrival,{purchase,permissions:allPermissions}));assert.match(html,/等待实际到货/);assert.match(html,/this-order/);assert.deepEqual(purchase,before);
 purchase.receiptIds=['K-000020'];html=renderToStaticMarkup(React.createElement(PreparationArrival,{purchase,permissions:allPermissions}));assert.match(html,/已部分实收入库/);assert.match(html,/待收 2 桶/);assert.doesNotMatch(html,/等待实际到货/);assert.match(html,/继续核对剩余实收/);
 purchase.receiptIds.push('K-000021','K-000022');html=renderToStaticMarkup(React.createElement(PreparationArrival,{purchase,permissions:allPermissions}));assert.match(html,/已全部实收入库/);assert.doesNotMatch(html,/receivePurchaseId/);assert.match(html,/资料、定价、杯型和海报继续保留/);
});


test('arrival cancellation shares exact-purchase catalog facts and distinguishes closed obligations from real receipts',()=>{
 const purchase={id:'cancel-purchase',beerId:'fixed-normal',supplierId:'cancel-supplier',logistics:'reserved',count:3,receiptIds:['K-1']} as Purchase,other={...purchase,id:'other-purchase',receiptIds:[]};
 const source={_id:'cancel-source',realm:'supplier',supplierId:purchase.supplierId,items:[{id:'cancel-item',purchaseId:purchase.id,status:'confirmed'},{id:'other-item',purchaseId:other.id,status:'confirmed'}],logisticDecisions:[{purchaseId:purchase.id,decision:'cancel',cancelCount:1}]},before=structuredClone({purchase,source});
 const line=catalogInventoryPurchaseLine(purchase,[source]);assert.equal(line.outstanding,1);assert.equal(line.canceled,1);assert.equal(preparationArrival(purchase,line).status,'partial');assert.equal(catalogInventoryPurchaseLine(other,[source]).outstanding,3);
 source.logisticDecisions[0].cancelCount=2;const completed=catalogInventoryPurchaseLine(purchase,[source]);assert.equal(completed.outstanding,0);assert.equal(preparationArrival(purchase,completed).status,'completed');
 let html=renderToStaticMarkup(React.createElement(PreparationArrival,{purchase,permissions:allPermissions,projection:completed}));assert.match(html,/已收 1 桶 · 已取消 2 桶 · 待收 0 桶/);assert.match(html,/收货与取消处理/);assert.doesNotMatch(html,/已全部实收入库|receivePurchaseId/);
 const unreceived={...purchase,receiptIds:[]};source.logisticDecisions[0].cancelCount=3;const cancelled=catalogInventoryPurchaseLine(unreceived,[source]);assert.equal(preparationArrival(unreceived,cancelled).status,'cancelled');html=renderToStaticMarkup(React.createElement(PreparationArrival,{purchase:unreceived,permissions:allPermissions,projection:cancelled}));assert.match(html,/本单已全部取消/);assert.match(html,/已收 0 桶 · 已取消 3 桶 · 待收 0 桶/);assert.doesNotMatch(html,/已全部实收入库|receivePurchaseId/);
 const ambiguous=catalogInventoryPurchaseLine(purchase,[source,{...source,_id:'conflicting-source'}]);assert(ambiguous.needsReview);assert.equal(preparationArrival(purchase,ambiguous).status,'review');assert.equal(preparationArrival(other,completed).remaining,3,'Another purchase projection is never adopted');assert.deepEqual(purchase,before.purchase);
});
