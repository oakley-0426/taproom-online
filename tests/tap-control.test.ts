import assert from 'node:assert/strict';
import {command,initial,type Store} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import type {AuthorizedActor} from '../lib/authorization';
import {buildTapControlProposal,executableTapCommand,proposalLifetimeMs,requireTapControlAccess,sameTapControlActor,tapControlIdempotencyKey,validateTapControlStoreCommand,validateTapRecognition,verifyTapProposal,type TapProposal} from '../lib/tap-control';

const now=Date.parse('2026-10-17T10:00:00.000Z'),iso=new Date(now).toISOString();
const user:AuthorizedActor={id:'boss',name:'测试店长',username:'boss',role:'admin',templateId:'owner',permissions:[...allPermissions],permissionVersion:3,passwordVersion:2,mustChangePassword:false,isOwner:true,authSessionId:'PRIVATE_SESSION_DIGEST'};
function fixture(){
 let state=initial(user.id,iso);
 for(const expires of ['2027-01-01','2028-01-01'])state=command(state,'receive',{beerId:'fixed-normal',count:1,liters:20,produced:'2026-01-01',arrived:'2026-10-01',expires,slot:'A1'},user,iso).state;
 return state;
}
const prepare=(state:Store,intent:unknown,revision=8,time=now)=>buildTapControlProposal(state,revision,user,intent,time);
const mount=(state=fixture())=>prepare(state,{action:'mount',kegId:'K-000001',tap:1}).proposal!;
function executable(proposal:TapProposal){return executableTapCommand(verifyTapProposal(proposal.token,user),{confirmed:true,connectionConfirmed:true});}

{
 const state=fixture(),before=structuredClone(state),proposal=mount(state),claims=verifyTapProposal(proposal.token,user);
 assert.equal(proposal.action,'mount');assert.equal(proposal.kegId,'K-000001');assert.equal(proposal.beerId,'fixed-normal');assert.equal(proposal.tap,1);assert.equal(proposal.slot,'A1');
 assert.equal(proposal.currentStatus,'未开桶');assert.equal(proposal.nextStatus,'上枪中');assert.equal(proposal.revision,8);assert.equal(proposal.expiresAt,now+proposalLifetimeMs);
 assert.equal(claims.payload.kegId,proposal.kegId);assert(!Object.hasOwn(claims.payload,'connectionConfirmed'));assert(!Object.hasOwn(claims.payload,'scannedCode'));
 assert(!Buffer.from(proposal.token.split('.')[0],'base64url').toString().includes(user.authSessionId!));
 assert.deepEqual(state,before,'recognition/dry command cannot mutate inventory, bindings or events');
 assert.throws(()=>executableTapCommand(claims,{confirmed:false}),/明确确认/);
 assert.throws(()=>executableTapCommand(claims,{confirmed:true,scannedCode:'K-000002',connectionConfirmed:true}),/桶号/);
 assert.throws(()=>executableTapCommand(claims,{confirmed:true,scannedCode:proposal.kegId}),/实际接桶/);
 assert(!Object.hasOwn(executable(proposal).payload,'scannedCode'),'visual confirmation must not fabricate a scanned code');
 const input={...executable(proposal),idempotencyKey:tapControlIdempotencyKey(proposal.id)};
 assert.doesNotThrow(()=>validateTapControlStoreCommand(proposal.token,user,input,true,now));
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,user,{...input,idempotencyKey:'different'},true,now),/不一致/);
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,user,{...input,type:'dispose'},true,now),/不一致/);
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,user,{...input,payload:{...input.payload,reason:'changed'}},true,now),/不一致/);
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,user,{...input,payload:{...input.payload,occurredAt:iso}},true,now),/不一致/);
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,user,{...input,revision:9},true,now),/不一致/);
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,user,input,true,proposal.expiresAt),/过期/);
 assert.doesNotThrow(()=>validateTapControlStoreCommand(proposal.token,user,input,false,proposal.expiresAt),'already-completed idempotency retrieval is allowed to revalidate an expired token');
 assert.throws(()=>verifyTapProposal(proposal.token.slice(0,-1)+(proposal.token.at(-1)==='a'?'b':'a'),user),/变化/);
 for(const changed of [{id:'different-account'},{authSessionId:'different-session'},{permissionVersion:4},{passwordVersion:3},{templateId:'manager'},{permissions:user.permissions.filter(p=>p!=='beer.edit')}]){
  assert.throws(()=>verifyTapProposal(proposal.token,{...user,...changed}),/账号、会话或权限/);
  assert.equal(sameTapControlActor(user,{...user,...changed}),false);
 }
 assert.equal(sameTapControlActor(user,{...user,permissions:[...user.permissions].reverse()}),true);
 assert.throws(()=>validateTapControlStoreCommand(proposal.token,{...user,permissions:user.permissions.filter(p=>p!=='inventory.view')},input,true,now),/权限/);
 for(const token of [null,{},'',proposal.token+'.x','.'.repeat(2),'a'.repeat(16001)])assert.throws(()=>verifyTapProposal(token,user));
}
{
 const state=fixture();
 assert(!prepare(state,{action:'mount',beerName:'正常人',tap:1}).proposal,'same beer with multiple physical kegs is ambiguous');
 const recommended=prepare(state,{action:'mount',kegId:'K-000001'}).proposal!;
 assert.equal(recommended.tap,1);
 assert.equal(recommended.automaticTap,true);assert.doesNotMatch(recommended.impact.join(' '),/酒头 01/);assert.match(recommended.impact[0],/销售位/);
 assert.equal(executable(recommended).payload.tap,1);
 assert.throws(()=>executableTapCommand(verifyTapProposal(recommended.token,user),{confirmed:true}),/实际接桶/);
 assert.equal(prepare(state,{action:'mount',kegId:'K-000001',tap:8}).proposal!.tap,8);
 assert(!prepare(state,{action:'mount',kegId:'K-000001',tap:1,beerName:'聊天记录'}).proposal,'conflicting object selectors cannot be ignored');
 assert(!prepare(state,{action:'mount',kegId:'K-999999',tap:1}).proposal);
 const skip=prepare(state,{action:'mount',kegId:'K-000002',tap:1});assert(!skip.proposal);assert(skip.questions.some(q=>q.includes('K-000001')));
 const reason='较早到期桶待复核',skipProposal=prepare(state,{action:'mount',kegId:'K-000002',tap:1,reason}).proposal!;assert.equal(skipProposal.reason,reason);assert(skipProposal.impact.some(line=>line.includes('K-000001')&&line.includes(reason)));
 assert.throws(()=>prepare(state,{action:'dispose',kegId:'K-000001'}),/仅支持/);
 assert.throws(()=>prepare(state,{action:'mount',kegId:'K-000001',tap:1,permission:'admin'}),/仅支持/);
 assert.throws(()=>buildTapControlProposal(state,1,{...user,permissions:['inventory.view','tap.finish']},{action:'mount',kegId:'K-000001',tap:1},now),/权限/);
 assert.throws(()=>requireTapControlAccess({...user,permissions:['inventory.view']}),/上下枪/);
 assert.throws(()=>requireTapControlAccess({...user,mustChangePassword:true}),/初始密码/);
 const midnight=Date.parse('2026-10-17T15:59:30.000Z');assert.equal(prepare(state,{action:'mount',kegId:'K-000001',tap:1},8,midnight).proposal!.expiresAt,Date.parse('2026-10-17T16:00:00.000Z'));
}
{
 const state=fixture(),mounted=command(state,'mount',executable(mount(state)).payload,user,iso).state;
 for(const action of ['finish','temporary','abnormal'] as const){
  assert(!prepare(mounted,{action,kegId:'K-000001'}).proposal,'all down actions require a human-visible reason');
  const proposal=prepare(mounted,{action,tap:1,reason:'现场确认'}).proposal!;
  assert.equal(proposal.kegId,'K-000001');assert.equal(proposal.tap,1);assert.equal(proposal.reason,'现场确认');
  const claims=verifyTapProposal(proposal.token,user),cmd=executableTapCommand(claims,{confirmed:true});
  assert.equal(cmd.payload.sessionId,mounted.sessions[0].id);
  assert.throws(()=>executableTapCommand(claims,{confirmed:true,scannedCode:'K-000001'}),/额外/);
  const result=command(mounted,cmd.type,cmd.payload,user,iso).state;
  assert.equal(result.kegs[0].status,action==='finish'?'empty':action==='temporary'?'partial':'hold');
  assert.equal(result.sessions[0].endKind,action);assert.equal(result.kegs.length,state.kegs.length);assert.equal(result.beers.length,state.beers.length);
 }
 assert(!prepare(mounted,{action:'mount',kegId:'K-000002',tap:2,reason:'测试'}).proposal,'same beer still cannot occupy multiple taps');
 const paused=command(mounted,'pause',{kegId:'K-000001',sessionId:mounted.sessions[0].id,reason:'休息'},user,iso).state;
 assert(prepare(paused,{action:'finish',tap:1,reason:'售完'}).proposal!.currentStatus.includes('暂停'));
 const closed={...state,closedDays:[state.businessDay]};assert(!prepare(closed,{action:'mount',kegId:'K-000001',tap:1}).proposal,'closed day never gains implicit correction authority');
}
{
 assert.equal(validateTapRecognition({intent:{action:'mount',kegId:'K-000001',tap:1},questions:[],provider:'local-rules-v1'}).intent!.action,'mount');
 for(const bad of [null,[],{questions:[],provider:'https://external'},{questions:['x'.repeat(401)],provider:'local'},{questions:[],provider:'local',execute:true},{questions:[],provider:'local',intent:{action:'dispose'}},{questions:[],provider:'local',intent:{action:'mount',tap:1,execute:true}}])assert.throws(()=>validateTapRecognition(bad));
}
console.log('PASS: tap-control exact object previews, immutable dry validation, signed account/session/authorization binding, physical confirmations, deterministic idempotency, transactional preconditions, expiry/date boundary and untrusted adapter validation.');
