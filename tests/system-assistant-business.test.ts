import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initial,command,current,type Store} from '../lib/domain';
import {allPermissions,requiredCommandPermissions} from '../lib/permissions';
import {parseAssistantIntent,resolveAssistantIntent,type AssistantContext} from '../lib/system-assistant-tools';
import {systemAssistantBusinessContext} from '../lib/system-assistant-business';
import {buildSystemAssistantPreview,systemAssistantIdempotencyKey,validateSystemAssistantStoreCommand} from '../lib/system-assistant';
import type {AuthorizedActor} from '../lib/authorization';
const now='2026-10-19T08:00:00.000Z',clock=Date.parse(now),user:AuthorizedActor={id:'synthetic-owner',name:'合成所有者',username:'synthetic-owner',role:'admin',isOwner:true,templateId:'owner',permissions:allPermissions,passwordVersion:0,permissionVersion:0,mustChangePassword:false,authSessionId:'synthetic-session'};
function fixture():AssistantContext{
 let state=initial(user.id,now);
 for(const [beerId,count,slot] of [['fixed-normal',2,'A1'],['fixed-chat',2,'A2'],['fixed-east',1,'A3']] as const)state=command(state,'receive',{beerId,count,slot,liters:20,expires:'2099-01-01'},user,now).state;
 return {state,permissions:allPermissions,now:clock};
}
const plan=(operations:unknown[],context=fixture())=>resolveAssistantIntent(parseAssistantIntent({tool:'plan_operations',args:{operations}}),context);
function ready(operations:unknown[],context=fixture()){
 const result=plan(operations,context);assert.equal(result.status,'ready',JSON.stringify(result));if(result.status!=='ready'||!result.command)throw Error('expected ready plan');
 const executable=structuredClone(result.command);for(const item of executable.payload.commands as {type:string;payload:Record<string,unknown>}[]){if(item.type==='mount')Object.assign(item.payload,{connectionConfirmed:true});if(item.type==='purchaseReceive')item.payload.confirmed=true;}
 return {result,executable};
}
test('closed batch schema preserves incomplete actions and rejects nested authority or unsupported actions',()=>{
 const incomplete=parseAssistantIntent({tool:'plan_operations',args:{operations:[{action:'mount'},{action:'receive'}]}});assert.equal((incomplete.args.operations as unknown[]).length,2);
 for(const operations of [[],Array.from({length:9},()=>({action:'finish',tap:1})),[{action:'dispose'}],[{action:'mount',tap:1,confirmed:true}],[{action:'receive',count:NaN}],[{action:'replace',execute:true}]])assert.throws(()=>parseAssistantIntent({tool:'plan_operations',args:{operations}}));
 const context=fixture(),before=structuredClone(context.state),missing=plan([{action:'mount'},{action:'receive',beer:'正常人'}],context);assert.equal(missing.status,'needs_clarification');if(missing.status==='needs_clarification'){assert.equal(missing.questions.length,2);assert.match(missing.questions[0],/酒头|酒款/);assert.match(missing.questions[1],/多少桶.*多少升/);}assert.deepEqual(context.state,before);
});
test('FEFO selects an exact available keg without asking for known beer, slot or quantity; physical confirmation remains separate',()=>{
 const context=fixture();context.state.kegs[0].expires='2099-02-01';const {result,executable}=ready([{action:'mount',tap:1,beer:'正常人'}],context);
 assert.equal(result.confirmations![0].kegId,'K-000002');assert.equal(result.actions![0].target.count,1);assert.match(result.actions![0].summary,/正常人.*K-000002/);assert.equal(current(command(context.state,executable.type,executable.payload,user,now).state,'K-000002')?.tap,1);
 assert.equal(context.state.sessions.length,0);
});
test('cross-beer replace and same-beer replacement keep original domain binding and firstAt semantics',()=>{
 const context=fixture();context.state=command(context.state,'mount',{kegId:'K-000001',tap:2,scannedCode:'K-000001',connectionConfirmed:true},user,now).state;
 for(const beer of ['聊天记录',undefined]){
  const {result,executable}=ready([{action:'replace',tap:2,...(beer?{beer}:{sameBeer:true})}],context),next=command(context.state,executable.type,executable.payload,user,now).state;
  assert.equal(next.kegs[0].status,'empty');assert.equal(next.sessions.filter(item=>!item.end).length,1);assert.equal(next.sessions.find(item=>!item.end)!.tap,2);assert.equal(next.kegs.find(item=>item.status==='active')!.beerId,beer?'fixed-chat':'fixed-normal');assert.match(result.actions![0].impact.join(''),/先将 K-000001/);
 }
});
test('known pending order provides specification but never invents actual quantity; whole-order receipt needs explicit user evidence',()=>{
 const context=fixture();context.state=command(context.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'synthetic',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:3,liters:30,logistics:'transit'},user,now).state;
 const missing=plan([{action:'receive',beer:'跳东湖'}],context);assert.equal(missing.status,'needs_clarification');if(missing.status==='needs_clarification'){assert.match(missing.questions.join(''),/实际收到多少桶/);assert.doesNotMatch(missing.questions.join(''),/多少升/);}
 const dishonest=plan([{action:'receive',beer:'跳东湖',count:3}],{...context,turns:['订单订了3桶跳东湖']});assert.equal(dishonest.status,'needs_clarification');
 const {result,executable}=ready([{action:'receive',beer:'跳东湖',wholeOrder:true}],{...context,turns:['跳东湖这笔整单全到了']});assert.equal(result.actions![0].receiptReview!.actualCount,3);assert.equal(result.actions![0].receiptReview!.liters,30);
 const next=command(context.state,executable.type,executable.payload,user,now).state;assert.equal(next.purchases[0].receiptIds.length,3);assert.equal(next.purchases[0].logistics,'arrived');assert.equal(next.purchases[0].paymentStatus,'unpaid');
});
test('receive then unarranged mount uses deterministic new keg ID without inventing a sales position',()=>{
 const context=fixture();context.state.kegs=context.state.kegs.filter(item=>item.beerId!=='fixed-east');context.state.events=context.state.events.filter(item=>!item.kegId||context.state.kegs.some(keg=>keg.id===item.kegId));
 const {result,executable}=ready([{action:'receive',beer:'跳东湖',count:1,liters:20,expires:'2099-01-01'},{action:'mount',tap:3,beer:'跳东湖'}],{...context,turns:['跳东湖到货1桶，每桶20升，到期2099-01-01，接3号']});
 const commands=executable.payload.commands as {type:string;payload:Record<string,unknown>}[];assert.deepEqual(commands.map(item=>item.type),['receive','mount']);assert.equal(commands[1].payload.kegId,'K-000006');assert.equal(result.confirmations![0].kegId,'K-000006');
 const next=command(context.state,executable.type,executable.payload,user,now).state;assert.equal(next.kegs.find(item=>item.id==='K-000006')!.slot,'');assert.equal(current(next,'K-000006')?.tap,3);
});
test('later failures are all-or-nothing, repeated taps and missing dynamic permissions cannot bypass the original domain',()=>{
 const context=fixture(),before=structuredClone(context.state),bad=plan([{action:'mount',tap:1,beer:'正常人'},{action:'mount',tap:2,beer:'正常人'}],context);assert.equal(bad.status,'needs_clarification');assert.deepEqual(context.state,before);
 assert.throws(()=>command(context.state,'assistantBatch',{commands:[{type:'receive',payload:{beerId:'fixed-normal',count:1,liters:20}},{type:'mount',payload:{kegId:'missing',tap:9}}]},user,now),/找到/);assert.deepEqual(context.state,before);
 assert.throws(()=>plan([{action:'finish',tap:1}],{...context,permissions:['inventory.view']}),/权限/);
 assert.throws(()=>requiredCommandPermissions('assistantBatch',{commands:[{type:'assistantBatch',payload:{commands:[]}}]},context.state),/无效/);
 const repeat=plan([{action:'mount',tap:1,beer:'正常人'},{action:'finish',tap:1}],context);assert.equal(repeat.status,'needs_clarification');
});
test('batch signature authorizes exact commands and exact per-action physical checks',()=>{
 const context=fixture(),preview=buildSystemAssistantPreview(context.state,7,user,{tool:'plan_operations',args:{operations:[{action:'mount',tap:1,beer:'正常人'},{action:'mount',tap:2,beer:'聊天记录'}]}},[],clock);assert(preview.proposal);const proposal=preview.proposal!,payload=structuredClone(proposal.command.payload);
 for(const item of payload.commands as {type:string;payload:Record<string,unknown>}[])if(item.type==='mount')Object.assign(item.payload,{connectionConfirmed:true});
 assert((payload.commands as {payload:Record<string,unknown>}[]).every(item=>!Object.hasOwn(item.payload,'scannedCode')),'physical confirmation does not fabricate barcode evidence');
 const input={type:'assistantBatch',payload,revision:7,idempotencyKey:systemAssistantIdempotencyKey(proposal.id)};validateSystemAssistantStoreCommand(proposal.token,user,input,clock);
 const bad=structuredClone(input);(bad.payload.commands as {payload:Record<string,unknown>}[])[0].payload.tap=20;assert.throws(()=>validateSystemAssistantStoreCommand(proposal.token,user,bad,clock),/不一致/);
 const unchecked=structuredClone(input);delete (unchecked.payload.commands as {payload:Record<string,unknown>}[])[0].payload.connectionConfirmed;assert.throws(()=>validateSystemAssistantStoreCommand(proposal.token,user,unchecked,clock),/确认/);
 assert.throws(()=>validateSystemAssistantStoreCommand(proposal.token,{...user,permissionVersion:1},input,clock),/已变化/);
});
test('provider facts stay minimal, authorized, bounded and free from prices, secrets and processed records',()=>{
 const context=fixture();context.state.beers[0].catalog={'11':'SECRET_PRICE','27':'SECRET_FILE'};context.state.processed=[{key:'SECRET_KEY',hash:'SECRET_HASH',result:'SECRET_RESULT'}];
 const visible=systemAssistantBusinessContext(context.state,9,allPermissions,'正常人');assert.equal(visible.revision,9);assert.equal(visible.taps.length,20);assert.equal(visible.stock[0].available,2);assert(!JSON.stringify(visible).includes('SECRET'));
 const hidden=systemAssistantBusinessContext(context.state,9,[]);assert.deepEqual(hidden,{revision:9,beers:[],taps:[],stock:[],purchases:[]});
});
test('multi-beer receipt evidence binds each count, capacity and whole-order fact to its own beer',()=>{
 const context=fixture(),turns=['正常人到了2桶，每桶20升，聊天记录到了3桶，每桶30升'];
 const correct=plan([{action:'receive',beer:'正常人',count:2,liters:20},{action:'receive',beer:'聊天记录',count:3,liters:30}],{...context,turns});assert.equal(correct.status,'ready',JSON.stringify(correct));
 for(const operations of [[{action:'receive',beer:'正常人',count:3,liters:20},{action:'receive',beer:'聊天记录',count:2,liters:30}],[{action:'receive',beer:'正常人',count:2,liters:30},{action:'receive',beer:'聊天记录',count:3,liters:20}]])assert.equal(plan(operations,{...context,turns}).status,'needs_clarification');
 assert.equal(plan([{action:'receive',beer:'正常人',count:2,liters:20}],{...context,turns:['正常人到了2桶']}).status,'needs_clarification','model cannot invent a missing direct capacity');
 assert.equal(plan([{action:'receive',beer:'正常人',count:2,liters:20}],{...context,turns:['正常人到了2桶，每桶20升','更正本次实收3桶']}).status,'needs_clarification','latest correction supersedes the old quantity');
 let state=context.state;for(const beerId of ['fixed-normal','fixed-chat'])state=command(state,'purchaseCreate',{beerId,supplierId:'synthetic',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:3,liters:30,logistics:'transit'},user,now).state;
 const mistaken=plan([{action:'receive',beer:'正常人',wholeOrder:true},{action:'receive',beer:'聊天记录',wholeOrder:true}],{...context,state,turns:['正常人这单全部到齐，聊天记录只到1桶']});assert.equal(mistaken.status,'needs_clarification');
});
test('receipt optional fields need user or order evidence and every effective batch field appears in confirmation',()=>{
 const context=fixture(),before=structuredClone(context.state),unfounded=plan([{action:'receive',beer:'马傲五星拉格',count:1,liters:20,expires:'2099-01-01',purchasePrice:'650'},{action:'mount',beer:'马傲五星拉格',tap:7}],{...context,turns:['马傲五星拉格实际到了1桶，每桶20升，然后7号上枪']});
 assert.equal(unfounded.status,'needs_clarification','invented expiry and cost must not authorize receive then mount');if(unfounded.status==='needs_clarification')assert.match(unfounded.questions.join(''),/到期.*实付价/);assert.deepEqual(context.state,before);
 const facts={produced:'2026-09-01',expires:'2099-01-01',arrived:'2026-10-19',batch:'V08-1',purchasePrice:'650'},confirmed=ready([{action:'receive',beer:'马傲五星拉格',count:1,liters:20,...facts},{action:'mount',beer:'马傲五星拉格',tap:7}],{...context,turns:['马傲五星拉格实际到了1桶，每桶20升，生产2026年9月1日，到期2099年1月1日，今天到货，批次V08-1，进货价650元，然后7号上枪']});
 const impact=confirmed.result.actions![0].impact.join(' ');for(const expected of Object.values(facts))assert(impact.includes(expected),expected+' must appear before confirmation');const next=command(context.state,confirmed.executable.type,confirmed.executable.payload,user,now).state,received=next.kegs.find(item=>item.id==='K-000006')!;for(const [key,value] of Object.entries(facts))assert.equal((received as any)[key],value);
 context.state=command(context.state,'purchaseCreate',{beerId:'fixed-east',supplierId:'synthetic',supplierName:'合成供方',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:2,liters:30,logistics:'transit',...facts,arrived:'2026-10-18'},user,now).state;
 const inherited=ready([{action:'receive',beer:'跳东湖',wholeOrder:true}],{...context,turns:['跳东湖整单已到齐']}),shown=inherited.result.actions![0].impact.join(' ');for(const expected of ['2026-09-01','2099-01-01','2026-10-18','V08-1','650'])assert(shown.includes(expected),'inherited '+expected+' must be visible');
 const unknown=ready([{action:'receive',beer:'正常人',count:1,liters:20}],{...fixture(),turns:['正常人实际到了1桶，每桶20升']});assert.match(unknown.result.actions![0].impact.join(' '),/生产日期：未填写.*到期日期：未知.*到货日期：未填写.*批次：未填写.*实付价：未填写/);
});

test('mount preview recommends free taps and gives a later explicit choice priority',()=>{
 const context=fixture();
 const {result,executable}=ready([{action:'mount',beer:'正常人'},{action:'mount',tap:1,beer:'聊天记录'},{action:'mount',beer:'跳东湖'}],context);
 assert.deepEqual(result.actions!.map(action=>action.target.tap),[undefined,1,undefined]);
 assert.deepEqual(result.confirmations!.map(check=>check.automaticTap===true),[true,false,true]);
 for(const index of [0,2]) {
  const target=result.actions![index].target;
  for(const fields of [target,target.before,target.after]) assert(!Object.hasOwn(fields as object,'tap'));
 }
 const receipt=command(context.state,executable.type,executable.payload,user,now).result;
 assert.deepEqual(receipt.actions.map((action:{target:unknown})=>action.target),result.actions!.map(action=>action.target));
 assert.match(result.actions![0].summary,/销售位.*上枪/);assert.doesNotMatch(result.actions![0].summary,/号酒头/);
 assert.doesNotMatch(result.actions![1].summary,/推荐/);
 assert.equal(context.state.sessions.length,0);
 const next=command(context.state,executable.type,executable.payload,user,now).state;
 assert.deepEqual(next.sessions.map(session=>session.tap).sort(),[1,2,3]);
});

test('paused taps remain occupied and an exhausted board cannot produce a mount preview',()=>{
 const context=fixture();
 context.state=command(context.state,'mount',{kegId:'K-000001',tap:1,connectionConfirmed:true},user,now).state;
 const binding=current(context.state,'K-000001')!;
 context.state=command(context.state,'pause',{kegId:'K-000001',sessionId:binding.id,reason:'管路核对'},user,now).state;
 const {result}=ready([{action:'mount',beer:'聊天记录'}],context);
 assert.equal(result.actions![0].target.tap,undefined);assert.equal(result.confirmations![0].automaticTap,true);
 const explicit=plan([{action:'mount',tap:1,beer:'聊天记录'}],context);
 assert.equal(explicit.status,'needs_clarification');
 context.state.sessions=Array.from({length:20},(_,index)=>({...binding,id:'occupied-'+index,tap:index+1}));
 const full=plan([{action:'mount',beer:'聊天记录'}],context);
 assert.equal(full.status,'needs_clarification');
 if(full.status==='needs_clarification')assert.match(full.questions.join(''),/没有.*空闲酒头/);
 for(const action of ['finish','replace'])assert.equal(plan([{action,beer:'聊天记录'}],fixture()).status,'needs_clarification');
});
