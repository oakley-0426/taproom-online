import {createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {command,dayOf,firstAvailableTap,mountArrangement,mountReservePriority,reserves,statusNames,type Store} from './domain';
import {requirePermissions,type AuthorizedActor} from './authorization';
import {can,requiredCommandPermissions,type Permission} from './permissions';
import {validateTapIntent,type TapIntent,type RecognitionResult} from './tap-control-recognition';

export type TapAction='mount'|'finish'|'temporary'|'abnormal';
export type TapProposal={
 token:string;id:string;action:TapAction;label:string;kegId:string;beerId:string;beerName:string;
 tap:number;slot:string;currentStatus:string;nextStatus:string;reason:string;impact:string[];
 automaticTap?:boolean;revision:number;expiresAt:number;
};
type ProposalDetails=Omit<TapProposal,'token'>;
type CommandPayload={kegId:string;reason:string;tap?:number;automaticTap?:boolean;sessionId?:string};
type Claims={version:1;binding:string;proposal:ProposalDetails;payload:CommandPayload};
export class TapControlError extends Error {constructor(message:string,public status=400){super(message);}}

// Process-local signing material is deliberately unrelated to application credentials.
// A restart invalidates outstanding confirmations and requires a fresh preview.
const signingKeySymbol=Symbol.for('taproom-operations.tap-control-signing-key.v1');
const processKeys=globalThis as unknown as Record<symbol,Buffer>;
const signingKey=processKeys[signingKeySymbol]??=randomBytes(32);
export const proposalLifetimeMs=5*60*1000;
const actions:TapAction[]=['mount','finish','temporary','abnormal'];
const labels:Record<TapAction,string>={mount:'上枪',finish:'售罄下枪',temporary:'临时下枪',abnormal:'异常下枪'};
const nextStatuses:Record<TapAction,string>={mount:'active',finish:'empty',temporary:'partial',abnormal:'hold'};
const normalize=(value:string)=>value.normalize('NFKC').trim().toLocaleLowerCase('zh-CN');
const mac=(purpose:string,value:string)=>createHmac('sha256',signingKey).update(purpose+'\0'+value).digest('base64url');
const binding=(user:AuthorizedActor)=>mac('actor',JSON.stringify([user.id,user.authSessionId||'',user.permissionVersion,user.passwordVersion,user.templateId,[...user.permissions].sort()]));
export const sameTapControlActor=(left:AuthorizedActor,right:AuthorizedActor)=>binding(left)===binding(right);
export const tapControlIdempotencyKey=(id:string)=>`tap-control:${id}`;

export function requireTapControlAccess(user:AuthorizedActor){
 requirePermissions(user,['inventory.view']);
 if(!actions.some(action=>can(user,`tap.${action}` as Permission)))throw new TapControlError('未获上下枪操作权限',403);
}

/** Adapters are an untrusted boundary, even when an implementation returns typed data. */
export function validateTapRecognition(value:unknown):RecognitionResult{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new TapControlError('识别服务返回格式异常',503);
 const data=value as Record<string,unknown>;
 if(Object.keys(data).some(key=>!['intent','questions','provider'].includes(key))||
  typeof data.provider!=='string'||!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(data.provider)||
  !Array.isArray(data.questions)||data.questions.length>6||data.questions.some(q=>typeof q!=='string'||!q.trim()||q.length>400||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(q)))throw new TapControlError('识别服务返回格式异常',503);
 let intent:TapIntent|undefined;
 try{intent=data.intent===undefined?undefined:validateTapIntent(data.intent);}catch{throw new TapControlError('识别服务返回的操作无效，请重新描述',503);}
 return {intent,questions:data.questions as string[],provider:data.provider};
}

export function signTapProposal(proposal:ProposalDetails,payload:CommandPayload,user:AuthorizedActor):TapProposal{
 const claims:Claims={version:1,binding:binding(user),proposal,payload};
 const encoded=Buffer.from(JSON.stringify(claims)).toString('base64url');
 return {...proposal,token:encoded+'.'+mac('proposal',encoded)};
}

/** Expiry is checked by the API after checking the existing store idempotency record. */
export function verifyTapProposal(token:unknown,user:AuthorizedActor):Claims{
 if(typeof token!=='string'||token.length>16000)throw new TapControlError('确认凭据无效，请重新识别');
 const parts=token.split('.');
 if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0])||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]))throw new TapControlError('确认凭据无效，请重新识别');
 const expected=Buffer.from(mac('proposal',parts[0])),actual=Buffer.from(parts[1]);
 if(!timingSafeEqual(expected,actual))throw new TapControlError('确认内容已变化，请重新识别');
 let claims:Claims;
 try{claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}catch{throw new TapControlError('确认凭据无效，请重新识别');}
 if(claims?.version!==1||typeof claims.binding!=='string'||!claims.proposal||!claims.payload||
  !actions.includes(claims.proposal.action)||!Number.isInteger(claims.proposal.revision)||
  !Number.isFinite(claims.proposal.expiresAt)||claims.proposal.kegId!==claims.payload.kegId)throw new TapControlError('确认凭据无效，请重新识别');
 if(claims.binding!==binding(user))throw new TapControlError('账号、会话或权限已变化，请重新识别并确认',409);
 return claims;
}

export function buildTapControlProposal(state:Store,revision:number,user:AuthorizedActor,rawIntent:unknown,now=Date.now()):{questions:string[];proposal?:TapProposal}{
 const intent=validateTapIntent(rawIntent);
 requirePermissions(user,['inventory.view',`tap.${intent.action}` as Permission]);
 const questions:string[]=[];
 if(intent.action!=='mount'&&!intent.reason?.trim())questions.push('请补充本次下枪原因，再重新识别。');
 if(!intent.kegId&&!intent.beerName&&(intent.action==='mount'||intent.tap===undefined))questions.push('请提供完整桶号；下枪也可提供当前酒头号。');
 if(questions.length)return {questions};

 let candidates=state.kegs;
 if(intent.kegId)candidates=candidates.filter(k=>k.id===intent.kegId);
 if(intent.beerName)candidates=candidates.filter(k=>normalize(state.beers.find(b=>b.id===k.beerId)?.name||'')===normalize(intent.beerName!));
 if(intent.action!=='mount'&&intent.tap!==undefined){
  const live=state.sessions.filter(s=>!s.end&&s.tapSource==='specified'&&s.tap===intent.tap);
  candidates=candidates.filter(k=>live.some(s=>s.kegId===k.id));
 }
 if(candidates.length!==1)return {questions:[candidates.length?'匹配到多个实物酒桶，请提供完整桶号后重新识别。':'没有找到符合全部描述的酒桶或当前绑定，请核对完整桶号、酒名及酒头。']};
 const keg=candidates[0],beer=state.beers.find(b=>b.id===keg.beerId)!;
 const session=state.sessions.find(s=>!s.end&&s.kegId===keg.id);
 const tap=intent.action==='mount'?(intent.tap??firstAvailableTap(state)):session?.tap;
 if(tap===undefined)return {questions:[intent.action==='mount'?'所有酒头均已占用，请先核对现场绑定。':'该酒桶当前没有上枪绑定，请核对桶号或酒头。']};
 const payload:CommandPayload={kegId:keg.id,reason:intent.reason?.trim()||'',...(intent.action==='mount'?{tap,...(intent.tap===undefined?{automaticTap:true}:{})}:{sessionId:session!.id})};
 requirePermissions(user,requiredCommandPermissions(intent.action,payload,state,user));
 // The domain command clones its input. These confirmations exist only in a dry
 // validation call; the signed payload never contains physical confirmation.
 try{command(state,intent.action,intent.action==='mount'?{...payload,connectionConfirmed:true}:payload,user,new Date(now).toISOString());}
 catch(error){return {questions:[error instanceof Error?error.message:'当前业务状态不允许该操作，请核对后重新识别。']};}
 const arrangedSlot=intent.action==='mount'?mountArrangement(state,keg).slot:keg.slot;
 const automaticTap=intent.action==='mount' ? intent.tap===undefined : session?.tapSource!=='specified';
 const position=arrangedSlot?'销售位 '+arrangedSlot:'待安排销售位';
 const impact=[automaticTap?position:`酒头 ${String(tap).padStart(2,'0')} · ${position}`,`${keg.id}：${statusNames[keg.status]} → ${statusNames[nextStatuses[intent.action]]}`];
 if(intent.action==='mount'){
  impact.push('建立此桶与酒头的有效绑定；首次上枪时间沿用原业务规则。','执行前必须人工核对桶号，并确认实际接桶与管路处理。');
  const prior=mountReservePriority(state,keg,dayOf(new Date(now).toISOString()),arrangedSlot);
  if(prior?.expires&&keg.expires&&prior.expires<keg.expires)impact.push(`跳过较早到期桶 ${prior.id}（${prior.expires}），本次选择 ${keg.id}（${keg.expires}）；原因：${payload.reason}`);
 }
 else impact.push('结束此桶当前的酒头绑定，释放酒头及销售位。',intent.action==='temporary'?'余酒返回冷库，余量记为未知。':intent.action==='abnormal'?'停止售卖，进入异常待处理；后续处置另走原业务流程。':'此桶记录为已售罄。');
 // Business-date-sensitive validations must be previewed again after midnight
 // in the same UTC+8 calendar used by the existing domain rules.
 const expiresAt=Math.min(now+proposalLifetimeMs,Date.parse(dayOf(new Date(now).toISOString())+'T16:00:00.000Z'));
 return {questions:[],proposal:signTapProposal({id:randomUUID(),action:intent.action,label:labels[intent.action],kegId:keg.id,beerId:beer.id,beerName:beer.name,tap,...(automaticTap?{automaticTap:true}:{}),slot:arrangedSlot,currentStatus:statusNames[keg.status]+(session?.paused?'（暂停）':''),nextStatus:statusNames[nextStatuses[intent.action]],reason:payload.reason,impact,revision,expiresAt},payload,user)};
}

/** All executable fields come from the signature; only physical checks are user input. */
export function executableTapCommand(claims:Claims,input:Record<string,unknown>){
 const {proposal,payload}=claims;
 if(input.confirmed!==true)throw new TapControlError('请先核对具体对象、操作与影响并明确确认');
 if(proposal.action==='mount'){
  if(input.scannedCode!==undefined&&input.scannedCode!==proposal.kegId)throw new TapControlError('辅助核对的桶号与预览不一致');
  if(input.connectionConfirmed!==true)throw new TapControlError('请确认实际接桶与管路处理');
  return {type:proposal.action,payload:{...payload,...(input.scannedCode!==undefined?{scannedCode:input.scannedCode}:{}),connectionConfirmed:true},revision:proposal.revision};
 }
 if(Object.hasOwn(input,'scannedCode')||Object.hasOwn(input,'connectionConfirmed'))throw new TapControlError('该操作不接受额外确认字段');
 return {type:proposal.action,payload:{...payload},revision:proposal.revision};
}

/** Optional signed precondition used only by the existing store executor. */
export function validateTapControlStoreCommand(token:string,user:AuthorizedActor,input:{type:string;payload:Record<string,unknown>;revision:number;idempotencyKey:string},atCommit=false,now=Date.now()){
 requireTapControlAccess(user);
 const claims=verifyTapProposal(token,user);
 if(claims.proposal.action!==input.type||claims.proposal.revision!==input.revision||input.idempotencyKey!==tapControlIdempotencyKey(claims.proposal.id))throw new TapControlError('执行内容与已确认建议不一致，请重新识别',409);
 const expected=executableTapCommand(claims,{confirmed:true,...(claims.proposal.action==='mount'?{scannedCode:input.payload.scannedCode,connectionConfirmed:input.payload.connectionConfirmed}:{})});
 if(!isDeepStrictEqual(expected.payload,input.payload))throw new TapControlError('执行内容与已确认建议不一致，请重新识别',409);
 if(atCommit&&claims.proposal.expiresAt<=now)throw new TapControlError('确认已过期，请重新识别并确认',409);
}
