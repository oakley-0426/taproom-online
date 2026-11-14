import {purchaseCorrection,purchaseCorrectionKeys} from './purchase-correction';
import {reserveProviderWork,ProviderBudgetError} from './provider-budget';
import {createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {actor,sameOrigin} from './auth';
import {requireOrderPermissions,requirePermissions,PermissionError,type AuthorizedActor} from './authorization';
import {can,requiredCommandPermissions,type Permission} from './permissions';
import {command,dayOf,type Store} from './domain';
import {readStore,readStoreWithRelated} from '../db/store';
import {visibleSupplier} from './visibility';
import {ASSISTANT_STORE_COMMANDS,assistantToolDefinitions,parseAssistantIntent,resolveAssistantIntent,type AssistantIntent,type AssistantToolResolution,type AssistantReceiptReview} from './system-assistant-tools';
import {parseTapAudioPayload,parseTapImagePayload,createTapTencentRuntime,TAP_CONTROL_REQUEST_BYTES} from './tap-control-tencent-runtime';
import {transcribeTapAudio,recognizeTapImage,tapImageReviewText,TapRecognitionError,type TapTranscriptionAdapter,type TapImageAdapter} from './tap-control-recognition';
import {prepareAssistantReceipt,type ReceiptDraft,type ReceiptPreparation,type ReceiptSelection,type ReceiptChoice} from './system-assistant-receipt';
import {receiptClarificationMemory,singleReceiptOperationMemory} from './assistant-receipt-continuity';
import {isSystemAssistantModelReason,sanitizeSystemAssistantDiagnostic} from './system-assistant-diagnostics';
import {systemAssistantBusinessContext,type AssistantBusinessAction,type AssistantBusinessConfirmation} from './system-assistant-business';
import type {SystemAssistantBusinessContext} from './system-assistant-tencent';
import {isAssistantLifecycleTool,assistantWorkOrders,assistantLifecycleReadPermissions,assistantLifecycleCommandPermissions,type AssistantLifecycleData,type AssistantLifecycleReview,type AssistantPosterPreparation} from './system-assistant-lifecycle';
import {saveLifecycle,saveLifecycleBatch,stageLifecycleAsset,discardLifecycleAssets,type StagedLifecycleAsset} from './lifecycle-db';
import {getDb} from '../scripts/mongo.mjs';
import {purchaseOrders} from './purchase-orders';
import {createPurchaseOrder,orderWritePermissions} from './purchase-orders-db';
import {purchaseDocumentPreviewIntent,parseReviewedPurchaseDocument,PurchaseDocumentError,type ReviewedPurchaseDocumentSource} from './purchase-document';
import {prepareReviewedPurchaseOrder,createReviewedPurchaseOrder,reviewedPurchasePermissions,readReviewedPurchaseSource,type ReviewedPurchaseOrderPayload} from './purchase-document-order-db';
import {emitObservation} from './operations-observation-server';
import {validateTencentAsrWav} from './tap-control-tencent-asr';

export class SystemAssistantError extends Error {constructor(message:string,public status=400,public reasonCode?:string){super(message);this.name='SystemAssistantError';}}
const observationProviderError=(error:unknown,request:Request)=>request.signal.aborted?'cancelled':error instanceof TapRecognitionError&&error.code==='timeout'?'timeout':error instanceof TapRecognitionError&&error.code==='invalid_input'?'input_error':'provider_error';
type StoreCommand={type:string;payload:Record<string,unknown>};
type Confirmation={kind:'physical_connection';kegId:string}|{kind:'receipt'}|{kind:'purchase_payment_fact';purchaseId:string;paymentStatus:'paid'|'unpaid'};
type Target=unknown;
export type SystemAssistantProposal={id:string;tool:string;summary:string;impact:string[];target?:Target;command:StoreCommand;lifecycle?:AssistantLifecycleReview;posterPreparation?:AssistantPosterPreparation;confirmation?:Confirmation;receiptReview?:AssistantReceiptReview;actions?:AssistantBusinessAction[];confirmations?:AssistantBusinessConfirmation[];revision:number;expiresAt:number;token:string};
type ProposalDetails=Omit<SystemAssistantProposal,'token'>;
type Claims={version:1;binding:string;intent:AssistantIntent;proposal:ProposalDetails};
export type SystemAssistantModelStatus={configured:boolean;provider?:string;model?:string;message?:string};
export type SystemAssistantConversationContext={turns:string[];draft?:ReceiptDraft;questions?:string[]};
export type SystemAssistantAdapter=(input:{text:string;tools:ReturnType<typeof assistantToolDefinitions>;signal?:AbortSignal;conversation?:SystemAssistantConversationContext;businessContext?:SystemAssistantBusinessContext})=>Promise<{intent:unknown;provider:string;model?:string;requestId?:string;diagnostic?:unknown}>;
export type SystemAssistantDependencies={recognize?:SystemAssistantAdapter;modelStatus?:()=>SystemAssistantModelStatus;audio?:()=>TapTranscriptionAdapter|undefined;image?:()=>TapImageAdapter|undefined;now?:()=>number};
export const systemAssistantProposalLifetimeMs=5*60*1000;
export const systemAssistantConversationLifetimeMs=10*60*1000;
type ConversationChoice=ReceiptChoice&{id:string};
type ConversationClaims={kind:'conversation';version:1;binding:string;revision:number;issuedAt:number;expiresAt:number;turns:string[];draft?:ReceiptDraft;questions:string[];summary:string;choices?:ConversationChoice[];selection?:ReceiptSelection;receipt?:ReceiptPreparation['receipt'];receiptScope?:'purchase-only'};
const keySymbol=Symbol.for('taproom-operations.system-assistant-signing-key.v1');
const processKeys=globalThis as unknown as Record<symbol,Buffer>;
const signingKey=processKeys[keySymbol]??=randomBytes(32);
const mac=(purpose:string,value:string)=>createHmac('sha256',signingKey).update(purpose+'\0'+value).digest('base64url');
const binding=(user:AuthorizedActor)=>mac('actor',JSON.stringify([user.id,user.authSessionId||'',user.permissionVersion,user.passwordVersion,user.templateId,[...user.permissions].sort(),user.orderPreparationGrants||[]]));
export const sameSystemAssistantActor=(left:AuthorizedActor,right:AuthorizedActor)=>binding(left)===binding(right);
export const systemAssistantIdempotencyKey=(id:string)=>`system-assistant:${id}`;
const mutationTypes=new Set<string>(ASSISTANT_STORE_COMMANDS);
// A registry change cannot accidentally turn these controlled screens into executable model tools.
const forbiddenMutationTypes=new Set(['dispose','delete','employee','grant','revoke','password','reset','demo','close','open','history']);

function checkConversationTurns(turns:unknown):asserts turns is string[]{
 if(!Array.isArray(turns)||!turns.length||turns.length>6||turns.some(text=>typeof text!=='string'||!text.trim()||text.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))||turns.reduce((sum,text)=>sum+text.length,0)>6000)throw new SystemAssistantError('对话已达长度或轮数上限，请开始一个新需求',400,'CONVERSATION_LIMIT');
}
function verifyConversation(token:unknown,user:AuthorizedActor,now:number):ConversationClaims{
 if(typeof token!=='string'||!token.length||token.length>48000)throw new SystemAssistantError('对话草稿凭据无效，请开始新需求',409,'CONVERSATION_INVALID');
 const parts=token.split('.');if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0])||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]))throw new SystemAssistantError('对话草稿凭据无效，请开始新需求',409,'CONVERSATION_INVALID');
 const expected=Buffer.from(mac('conversation',parts[0])),actual=Buffer.from(parts[1]);if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new SystemAssistantError('对话草稿内容已变化，请开始新需求',409,'CONVERSATION_INVALID');
 let claims:ConversationClaims;try{claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}catch{throw new SystemAssistantError('对话草稿凭据无效',409,'CONVERSATION_INVALID');}
 if(claims?.kind!=='conversation'||claims.version!==1||typeof claims.binding!=='string'||!Number.isSafeInteger(claims.revision)||claims.revision<0||!Number.isFinite(claims.issuedAt)||!Number.isFinite(claims.expiresAt)||claims.expiresAt-claims.issuedAt!==systemAssistantConversationLifetimeMs||!Array.isArray(claims.questions)||claims.questions.some(question=>typeof question!=='string')||typeof claims.summary!=='string')throw new SystemAssistantError('对话草稿凭据无效',409,'CONVERSATION_INVALID');
 checkConversationTurns(claims.turns);
 if(claims.choices!==undefined&&(!Array.isArray(claims.choices)||claims.choices.length>12||claims.choices.some(choice=>!choice||typeof choice.id!=='string'||typeof choice.label!=='string'||typeof choice.text!=='string'||choice.text.length>2000)))throw new SystemAssistantError('对话候选凭据无效',409,'CONVERSATION_INVALID');
 if(claims.receiptScope!==undefined&&claims.receiptScope!=='purchase-only')throw new SystemAssistantError('收货草稿范围无效，请开始新需求',409,'CONVERSATION_INVALID');
 if(claims.binding!==binding(user))throw new SystemAssistantError('账号、会话或权限已变化，请开始新需求',409,'CONVERSATION_ACTOR_CHANGED');
 if(claims.expiresAt<=now)throw new SystemAssistantError('对话草稿已过期，请开始新需求',409,'CONVERSATION_EXPIRED');
 return claims;
}
function conversationResult(user:AuthorizedActor,revision:number,turns:string[],draft:ReceiptDraft|undefined,questions:string[],summary:string,choices:ReceiptChoice[]|undefined,prior:ConversationClaims|undefined,now:number,receipt?:ReceiptPreparation['receipt'],selection?:ReceiptSelection,receiptScope?:'purchase-only'){
 checkConversationTurns(turns);
 const issuedAt=prior?.issuedAt??now,expiresAt=prior?.expiresAt??now+systemAssistantConversationLifetimeMs;
 if(expiresAt<=now)throw new SystemAssistantError('对话草稿已过期，请开始新需求',409,'CONVERSATION_EXPIRED');
 const signedChoices=choices?.map(choice=>({id:randomUUID(),label:choice.label,text:choice.text,selection:choice.selection}));
 const claims:ConversationClaims={kind:'conversation',version:1,binding:binding(user),revision,issuedAt,expiresAt,turns:[...turns],...(draft?{draft:structuredClone(draft)}:{}),questions:[...questions],summary,...(signedChoices?.length?{choices:signedChoices}:{}),...(selection?{selection}:{}),...(receipt?{receipt}:{}),...((receiptScope??prior?.receiptScope)?{receiptScope:receiptScope??prior?.receiptScope}:{})};
 const encoded=Buffer.from(JSON.stringify(claims)).toString('base64url');if(encoded.length>47000)throw new SystemAssistantError('对话草稿过长，请开始新需求',400,'CONVERSATION_LIMIT');
 return {token:encoded+'.'+mac('conversation',encoded),summary,questions:[...questions],...(signedChoices?.length?{choices:signedChoices.map(({id,label,text})=>({id,label,text}))}:{}),...(receipt?{receipt}:{}),expiresAt};
}

/** A purchase-link session cannot silently become an unrelated direct intake. */
function scopedReceipt(prepared:ReceiptPreparation,scope?:'purchase-only'):ReceiptPreparation{
 if(!scope)return prepared;
 if(prepared.draft.source!=='purchase')throw new SystemAssistantError('当前为关联采购收货，请选择已有未收齐采购；其他入库请开始新需求');
 return {...prepared,...(prepared.choices?{choices:prepared.choices.filter(choice=>choice.selection.source==='purchase'&&!!choice.selection.purchaseId)}:{})};
}

function mutationAllowed(type:string){if(['lifecycle','lifecycleBatch','purchaseOrder'].includes(type))return;if(!mutationTypes.has(type)||forbiddenMutationTypes.has(type))throw new SystemAssistantError('该操作须在原受控页面完成，助手不能直接执行',403);}
function checkedCommand(resolution:AssistantToolResolution):StoreCommand {
 if(resolution.status!=='ready'||!resolution.command)throw new SystemAssistantError('尚未形成可执行的单一操作');
 const result=resolution.command;mutationAllowed(result.type);
 if(!result.payload||typeof result.payload!=='object'||Array.isArray(result.payload))throw new SystemAssistantError('操作参数无效');
 const normalized=structuredClone(result);
 // The original store endpoint canonicalizes these two server labels. Sign the
 // same canonical fields up front so the transaction guard stays exact.
 if(normalized.type==='beerSave')for(const field of ['styleLabel','originLabel']){const label=normalized.payload[field];if(label!==undefined&&typeof label!=='string')throw new SystemAssistantError('酒款分类名称格式无效');normalized.payload[field]=(label as string|undefined)?.trim()||'';}
 return normalized;
}
function executableCommand(proposal:ProposalDetails,input:Record<string,unknown>):StoreCommand {
 if(input.confirmed!==true)throw new SystemAssistantError('请核对具体对象、操作与影响，再明确确认');
 const result=structuredClone(proposal.command);mutationAllowed(result.type);
 if(proposal.confirmation?.kind==='purchase_payment_fact'){if(input.actualFactConfirmed!==true)throw new SystemAssistantError('请独立核对实际付款事实；审批通过不能代替实际已付确认');result.payload.actualFactConfirmed=true;}
 if(result.type==='lifecycle'&&result.payload.action==='archive-poster'&&input.templateConfirmed!==true)throw new SystemAssistantError('请核对海报成图、模板和实际杯型后明确确认');
 if(result.type==='assistantBatch'){
  if(Object.hasOwn(input,'scannedCode')||Object.hasOwn(input,'connectionConfirmed'))throw new SystemAssistantError('请分别核对本批次每个上枪动作的桶号');
  const confirmations=proposal.confirmations||[],supplied=input.confirmations??[];
  if(!Array.isArray(supplied)||supplied.length!==confirmations.length)throw new SystemAssistantError('请逐项完成本批次实际接桶核验');
  const used=new Set<string>(),commands=result.payload.commands as StoreCommand[];
  for(const item of supplied){
   if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(key=>!['actionId','scannedCode','connectionConfirmed'].includes(key))||typeof item.actionId!=='string'||used.has(item.actionId))throw new SystemAssistantError('批次接桶核验内容无效');
   used.add(item.actionId);const expected=confirmations.find(confirmation=>confirmation.actionId===item.actionId);
   if(!expected||item.scannedCode!==undefined&&item.scannedCode!==expected.kegId)throw new SystemAssistantError('辅助核对的桶号与该动作预览不一致');
   if(item.connectionConfirmed!==true)throw new SystemAssistantError(expected.automaticTap?'请逐项核对酒桶和酒板安排':'请逐项确认实际接桶与管路处理');
   const target=commands[expected.commandIndex];if(!target||target.type!=='mount'||target.payload.kegId!==expected.kegId)throw new SystemAssistantError('批次接桶预览无效，请重新生成',409);
   Object.assign(target.payload,{...(item.scannedCode!==undefined?{scannedCode:item.scannedCode}:{}),connectionConfirmed:true});
  }
  for(const item of commands){mutationAllowed(item.type);if(item.type==='purchaseReceive')item.payload.confirmed=true;}
  return result;
 }
 if(Object.hasOwn(input,'confirmations'))throw new SystemAssistantError('该单项操作不接受批次确认字段');
 if(proposal.confirmation?.kind==='physical_connection'){
  if(input.scannedCode!==undefined&&input.scannedCode!==proposal.confirmation.kegId)throw new SystemAssistantError('辅助核对的桶号与预览不一致');
  if(input.connectionConfirmed!==true)throw new SystemAssistantError(result.payload.automaticTap===true?'请先核对酒桶和酒板安排':'请确认实际接桶与管路处理');
  Object.assign(result.payload,{...(input.scannedCode!==undefined?{scannedCode:input.scannedCode}:{}),connectionConfirmed:true});
 }else if(Object.hasOwn(input,'scannedCode')||Object.hasOwn(input,'connectionConfirmed'))throw new SystemAssistantError('该操作不接受额外物理确认字段');
 if(proposal.confirmation?.kind==='receipt')result.payload.confirmed=true;
 return result;
}
function signProposal(details:ProposalDetails,intent:AssistantIntent,user:AuthorizedActor):SystemAssistantProposal {
 const encoded=Buffer.from(JSON.stringify({version:1,binding:binding(user),intent,proposal:details} satisfies Claims)).toString('base64url');
 if(encoded.length>700000)throw new SystemAssistantError('操作预览过大，请在原业务页面核对');
 return {...details,token:encoded+'.'+mac('proposal',encoded)};
}
export function verifySystemAssistantProposal(token:unknown,user:AuthorizedActor,now=Date.now(),allowExpired=false):Claims {
 if(typeof token!=='string'||token.length>710000)throw new SystemAssistantError('确认凭据无效，请重新生成预览');
 const parts=token.split('.');
 if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0])||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]))throw new SystemAssistantError('确认凭据无效，请重新生成预览');
 const actual=Buffer.from(parts[1]),expected=Buffer.from(mac('proposal',parts[0]));
 if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new SystemAssistantError('确认内容已变化，请重新生成预览',409);
 let claims:Claims;try{claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}catch{throw new SystemAssistantError('确认凭据无效');}
 if(claims?.version!==1||typeof claims.binding!=='string'||!claims.proposal||!Number.isSafeInteger(claims.proposal.revision)||claims.proposal.revision<0||!Number.isFinite(claims.proposal.expiresAt)||typeof claims.proposal.id!=='string'||!claims.proposal.command)throw new SystemAssistantError('确认凭据无效');
 if(claims.intent?.tool==='review_purchase_document'){
  parseReviewedPurchaseDocument(claims.intent.args);if(claims.proposal.command.type!=='purchaseOrder'||!claims.proposal.command.payload.documentReview)throw new SystemAssistantError('订购核对签名无效');
 }else parseAssistantIntent(claims.intent);
 mutationAllowed(claims.proposal.command.type);
 if(claims.proposal.command.type==='assistantBatch')requiredCommandPermissions('assistantBatch',claims.proposal.command.payload,{businessDay:'',closedDays:[]});
 if(claims.binding!==binding(user))throw new SystemAssistantError('账号、会话或权限已变化，请重新核对预览',409);
 if(!allowExpired&&claims.proposal.expiresAt<=now)throw new SystemAssistantError('确认已过期，请重新生成预览',409);
 return claims;
}
/** Optional guard in the existing store executor, including its transaction authorization fence. */
export function validateSystemAssistantStoreCommand(token:string,user:AuthorizedActor,input:{type:string;payload:Record<string,unknown>;revision:number;idempotencyKey:string},now=Date.now()){
 const claims=verifySystemAssistantProposal(token,user,now),proposal=claims.proposal;
 if(proposal.revision!==input.revision||input.idempotencyKey!==systemAssistantIdempotencyKey(proposal.id))throw new SystemAssistantError('执行版本与已确认预览不一致',409);
 const batchCommands=input.type==='assistantBatch'&&Array.isArray(input.payload.commands)?input.payload.commands as StoreCommand[]:[];
 const expected=executableCommand(proposal,{confirmed:true,...(proposal.confirmation?.kind==='purchase_payment_fact'?{actualFactConfirmed:input.payload.actualFactConfirmed}:{}),...(proposal.command.type==='assistantBatch'?{confirmations:(proposal.confirmations||[]).map(item=>({actionId:item.actionId,scannedCode:batchCommands[item.commandIndex]?.payload?.scannedCode,connectionConfirmed:batchCommands[item.commandIndex]?.payload?.connectionConfirmed}))}:{}),...(proposal.confirmation?.kind==='physical_connection'?{scannedCode:input.payload.scannedCode,connectionConfirmed:input.payload.connectionConfirmed}:{})});
 if(input.type!==expected.type||!isDeepStrictEqual(input.payload,expected.payload))throw new SystemAssistantError('执行内容与已确认预览不一致',409);
}
export type SystemAssistantPreview={questions:string[];proposal?:SystemAssistantProposal;summary?:string;query?:{result:unknown};navigation?:{href:string;label:string};impact?:string[]};
function buildReviewedPurchaseDocumentPreview(snap:Awaited<ReturnType<typeof context>>,user:AuthorizedActor,input:unknown,now:number):SystemAssistantPreview{
 const review=parseReviewedPurchaseDocument(input),prepared=prepareReviewedPurchaseOrder(user,review,snap.state,snap.related.suppliers,snap.related.source),intent={tool:'review_purchase_document',args:review};
 const details:ProposalDetails={id:randomUUID(),tool:'create_purchase_order',summary:prepared.summary,impact:prepared.impact,command:prepared.command,actions:prepared.actions,revision:snap.revision,expiresAt:now+systemAssistantProposalLifetimeMs};
 return {questions:[],proposal:signProposal(details,intent,user)};
}
export function buildSystemAssistantPreview(state:Store,revision:number,user:AuthorizedActor,rawIntent:unknown,suppliers:unknown[]=[],now=Date.now(),turns?:string[],lifecycle?:AssistantLifecycleData):SystemAssistantPreview{
 const intent=parseAssistantIntent(rawIntent),resolution=resolveAssistantIntent(intent,{state,permissions:user.permissions,orderPreparationGrants:user.orderPreparationGrants,suppliers,now,...(turns?{turns}:{}),...(lifecycle?{lifecycle}:{})} as Parameters<typeof resolveAssistantIntent>[1]);
 if(resolution.status!=='ready')return {questions:resolution.questions};
 (isAssistantLifecycleTool(intent.tool)?requireOrderPermissions:requirePermissions)(user,resolution.requiredPermissions as Permission[]);
 if(intent.tool==='plan_lifecycle_lines'){
  const raw=resolution.query!.result as {kind:string;lines:any[]};const lines=raw.lines.map(line=>{const {intent:child,resolution:row,...publicLine}=line;if(!child||row?.status!=='ready')return publicLine;const preview=buildSystemAssistantPreview(state,revision,user,child,suppliers,now,turns,{...lifecycle!,selectedPurchaseId:undefined,posterBaseline:undefined});return {...publicLine,...preview};});
  const executable=lines.filter(line=>line.status!=='skipped'),canBatch=executable.length>1&&executable.every(line=>line.status==='ready'&&line.proposal?.command.type==='lifecycle'&&['save-pricing','confirm-beer'].includes(line.proposal.command.payload.action))&&new Set(executable.map(line=>line.proposal.lifecycle.purchaseId)).size===executable.length;
  const batchProposal=canBatch?signProposal({id:randomUUID(),tool:intent.tool,summary:`逐款核对后整批保存${executable.length}款准备记录`,impact:['每款参数独立，任一款版本、权限或字段冲突则整批回滚。','海报仍需逐款成图预览确认，不包含在此批次。'],revision,expiresAt:now+systemAssistantProposalLifetimeMs,command:{type:'lifecycleBatch',payload:{items:executable.map(line=>({intent:parseAssistantIntent({tool:line.proposal.tool,args:{...raw.lines.find(row=>row.index===line.index).intent.args,purchase:line.proposal.lifecycle.purchaseId}}),payload:line.proposal.command.payload}))}},actions:executable.map((line,index)=>({id:`lifecycle-line-${line.index}`,index:index+1,tool:line.proposal.tool,summary:line.proposal.summary,impact:line.proposal.impact,lifecycle:line.proposal.lifecycle,target:{...line.proposal.lifecycle,...line.proposal.command.payload},commandIndexes:[index]})),lifecycle:{action:'batch',purchaseId:executable.map(line=>line.proposal.lifecycle.purchaseId).join(','),beerId:executable.map(line=>line.proposal.lifecycle.beerId).join(',')}},intent,user):undefined;
  return {questions:[],summary:resolution.summary,query:{result:{kind:raw.kind,lines,...(batchProposal?{batchProposal}:{})}}};
 }
 if(!resolution.command)return {questions:[],...(resolution.query?{query:resolution.query}:{}),...(resolution.navigation?{navigation:resolution.navigation}:{}),summary:resolution.summary,impact:resolution.impact};
 const storeCommand=checkedCommand(resolution),confirmation=resolution.confirmation as Confirmation|undefined;
 const details:ProposalDetails={id:randomUUID(),tool:intent.tool,summary:resolution.summary,impact:resolution.impact,...('target' in resolution?{target:resolution.target}:{}),command:storeCommand,...(resolution.lifecycle?{lifecycle:resolution.lifecycle}:{}),...(resolution.posterPreparation?{posterPreparation:resolution.posterPreparation}:{}),...(confirmation?{confirmation}:{}),...(resolution.receiptReview?{receiptReview:resolution.receiptReview}:{}),...(resolution.actions?{actions:resolution.actions}:{}),...(resolution.confirmations?{confirmations:resolution.confirmations}:{}),revision,expiresAt:Math.min(now+systemAssistantProposalLifetimeMs,Date.parse(dayOf(new Date(now).toISOString())+'T16:00:00.000Z'))};
 if(storeCommand.type==='purchaseOrder'){requirePermissions(user,orderWritePermissions);return {questions:[],proposal:signProposal(details,intent,user)};}
 if(storeCommand.type==='lifecycle'){requireOrderPermissions(user,assistantLifecycleCommandPermissions(storeCommand.payload));const signedIntent={...intent,args:{...intent.args,purchase:resolution.lifecycle!.purchaseId,...(resolution.lifecycle!.planId?{plan:resolution.lifecycle!.planId}:{}),...(resolution.posterPreparation?{template:resolution.posterPreparation.template.id}:{})}};return {questions:[],proposal:signProposal(details,signedIntent,user)};}
 const dry=executableCommand(details,{confirmed:true,...(confirmation?.kind==='purchase_payment_fact'?{actualFactConfirmed:true}:{}),...(storeCommand.type==='assistantBatch'?{confirmations:(details.confirmations||[]).map(item=>({actionId:item.actionId,connectionConfirmed:true}))}:{}),...(confirmation?.kind==='physical_connection'?{connectionConfirmed:true}:{})});
 requirePermissions(user,requiredCommandPermissions(dry.type,dry.payload,state,user));
 try{command(state,dry.type,dry.payload,user,new Date(now).toISOString());}catch(error){return {questions:[error instanceof Error?error.message:'当前状态不允许该操作，请核对后重试']};}
 return {questions:[],proposal:signProposal(details,intent,user)};
}
async function currentActor(request:Request,prior?:AuthorizedActor){
 const user=await actor(request);if(!user)throw new SystemAssistantError('登录已失效，请重新登录',401);
 if(user.mustChangePassword)throw new PermissionError('请先修改初始密码');
 if(prior&&!sameSystemAssistantActor(prior,user))throw new SystemAssistantError('账号、会话或权限已变化，请重新识别',409);
 return user;
}
async function committedActor(request:Request,user:AuthorizedActor){try{return await currentActor(request,user);}catch{throw new SystemAssistantError('操作已完成；当前账号或权限已变化，请核对原执行回执，不能新建重复操作',409,'EXECUTION_OUTCOME_UNKNOWN');}}
function matchAccount(request:Request,user:AuthorizedActor,required=false){const id=request.headers.get('X-System-Assistant-User-Id');if(required&&!id||id&&id!==user.id)throw new SystemAssistantError('当前账号已变化，请重新载入助手',409);}
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
function errorResponse(error:unknown){
 if(error instanceof ProviderBudgetError)return response({message:error.message},429);
 if(error instanceof PermissionError)return response({message:error.message},403);
 if(error instanceof PurchaseDocumentError)return response({message:error.message},400);
 if(error instanceof SystemAssistantError)return response({message:error.message,...(error.reasonCode?{reasonCode:error.reasonCode}:{}),...(error.reasonCode==='EXECUTION_OUTCOME_UNKNOWN'?{outcomeUnknown:true}:{})},error.status);
 if(error instanceof TapRecognitionError)return response({message:error.message},error.code==='invalid_input'?400:503);
 if(error instanceof Error&&error.constructor.name==='LifecycleConflict')return response({message:error.message},409);
 if(error instanceof Error&&error.constructor.name==='PurchaseOrderConflict')return response({message:error.message},409);
 if(error instanceof Error&&error.name==='PricingError')return response({message:error.message},400);
 if(error instanceof Error&&error.name==='AbortError')return response({message:'识别已取消，未执行任何操作'},499);
 // Tool validation messages are controlled local errors; provider/driver internals are never returned.
 if(error instanceof Error&&error.name==='AssistantToolError')return response({message:error.message},(error as Error&{code?:string}).code==='FORBIDDEN'?403:400);
 if(error instanceof Error&&error.name==='SystemAssistantModelError'){
  const reasonCode=Object.getOwnPropertyDescriptor(error,'reasonCode')?.value;
  const diagnostic=sanitizeSystemAssistantDiagnostic(Object.getOwnPropertyDescriptor(error,'diagnostic')?.value);
  return response({message:error.message,...(isSystemAssistantModelReason(reasonCode)?{reasonCode}:{}),...(diagnostic?{diagnostic}:{})},Number((error as Error&{status?:number}).status)||503);
 }
 return response({message:'助手暂不可用，请稍后重新核对'},503);
}

/** Final files are accepted only for a previously signed, human-reviewed draft. */
export async function executeSystemAssistantPoster(request:Request){
 const staged:StagedLifecycleAsset[]=[];
 try{
  const user=await currentActor(request);matchAccount(request,user,true);if(!sameOrigin(request))throw new SystemAssistantError('来源不匹配',403);
  const limit=172*1024*1024;if(Number(request.headers.get('content-length')||0)>limit)throw new SystemAssistantError('请求过大',413);
  const reader=request.body?.getReader();if(!reader)throw new SystemAssistantError('海报请求为空');const chunks:Uint8Array[]=[];let size=0;
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>limit){await reader.cancel();throw new SystemAssistantError('请求过大',413);}chunks.push(part.value);}
  const form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':request.headers.get('content-type')||''}}).formData();
  if([...form.keys()].some(key=>!['payload','png','psd'].includes(key)))throw new SystemAssistantError('海报桥接不能修改签名内容');
  const raw=form.get('payload');if(typeof raw!=='string'||raw.length>900000)throw new SystemAssistantError('签名海报参数无效');const input=JSON.parse(raw);
  if(!input||input.mode!=='execute'||Object.keys(input).some(key=>!['mode','token','confirmed','templateConfirmed'].includes(key)))throw new SystemAssistantError('海报桥接仅接受签名与人工确认');
  const claims=verifySystemAssistantProposal(input.token,user);if(claims.proposal.command.type!=='lifecycle'||claims.proposal.command.payload.action!=='archive-poster')throw new SystemAssistantError('海报桥接只接受海报归档签名');
  executableCommand(claims.proposal,input);requireOrderPermissions(user,assistantLifecycleCommandPermissions(claims.proposal.command.payload));
  for(const kind of ['png','psd'] as const){const file=form.get(kind);if(file!==null){if(!(file instanceof File))throw new SystemAssistantError('海报文件格式无效');staged.push(await stageLifecycleAsset(await getDb(),kind,file));}}
  return response(await executeLifecycleProposal(request,user,input,Date.now(),staged));
 }catch(error){if(staged.length)await discardLifecycleAssets(staged);return errorResponse(error);}
}
async function readInput(request:Request):Promise<Record<string,unknown>> {
 const media=request.headers.get('X-System-Assistant-Media');if(media!==null&&!['audio','image'].includes(media))throw new SystemAssistantError('媒体类型无效');
 const limit=media==='audio'?TAP_CONTROL_REQUEST_BYTES.audio:media==='image'?TAP_CONTROL_REQUEST_BYTES.image:900000;
 const reader=request.body?.getReader();if(!reader)throw new SystemAssistantError('请求格式错误');
 const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0;
 try{while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>limit){await reader.cancel().catch(()=>{});throw new SystemAssistantError('请求过大',413);}raw+=decoder.decode(item.value,{stream:true});}raw+=decoder.decode();const input=JSON.parse(raw);if(!input||typeof input!=='object'||Array.isArray(input))throw new Error();return input;}catch(error){if(error instanceof SystemAssistantError)throw error;throw new SystemAssistantError('请求格式错误');}finally{reader.releaseLock();}
}
const activeRecognition=new Set<string>(),recognitionRequests=new Map<string,number>();
async function reserveRecognition(userId:string,requestId:string|null,now:number,request:Request){
 if(!requestId||!/^[A-Za-z0-9_-]{8,100}$/.test(requestId))throw new SystemAssistantError('识别请求标识无效');
 for(const [key,expiry] of recognitionRequests)if(expiry<=now)recognitionRequests.delete(key);
 const key=userId+':'+requestId;if(recognitionRequests.has(key)||activeRecognition.has(userId))throw new SystemAssistantError('此识别请求已提交或仍在处理中，请等待结果',409);
 if(recognitionRequests.size>5000)throw new SystemAssistantError('识别请求繁忙，请稍后重试',429);
 recognitionRequests.set(key,now+10*60*1000);activeRecognition.add(userId);
 try{const release=await reserveProviderWork(request,'employee:'+userId);return async()=>{activeRecognition.delete(userId);await release().catch(()=>{});};}catch(error){recognitionRequests.delete(key);activeRecognition.delete(userId);throw error;}
}
async function context(user:AuthorizedActor,source?:ReviewedPurchaseDocumentSource){return readStoreWithRelated(user.id,async(db,session)=>{
 const suppliers=can(user,'supplier.view')?(await db.collection('suppliers').find({},{session}).toArray()).map(supplier=>visibleSupplier(supplier,user)):[];
 const allowed=assistantLifecycleReadPermissions.every(permission=>can(user,permission));
 const plans=allowed?(await db.collection('lifecycle_plans').find({},{session}).toArray()).map(({_id,...plan}:any)=>plan):[];
 const cups=allowed?(await db.collection('catalog_cups').find({},{session}).sort({name:1}).toArray()).map((item:any)=>({id:String(item.id||item._id),name:item.name})):[];
 const imports=allowed?(await db.collection('purchase_import_sources').find({registered:{$ne:null}},{session}).project({_id:1,name:1,registered:1}).toArray()).filter((item:any)=>Array.isArray(item.registered?.purchaseIds)).map((item:any)=>({id:String(item._id),name:item.name,registration:{purchaseIds:item.registered.purchaseIds}})):[];
 return {suppliers,lifecycle:{plans,cups,imports} as AssistantLifecycleData,source:source?await readReviewedPurchaseSource(db,session,source):undefined};
});}
function scopedContext(snap:Awaited<ReturnType<typeof context>>,user:AuthorizedActor){return {state:snap.state,permissions:user.permissions,orderPreparationGrants:user.orderPreparationGrants,suppliers:snap.related.suppliers,lifecycle:snap.related.lifecycle};}
function assistantCompleted(snap:Awaited<ReturnType<typeof context>>,user:AuthorizedActor,proposal:ProposalDetails){const key=systemAssistantIdempotencyKey(proposal.id);return snap.state.processed.find(item=>item.key===(proposal.command.type==='purchaseOrder'?`${user.id}:purchase-order:${key}`:proposal.command.type.startsWith('lifecycle')?`${user.id}:lifecycle:${key}`:`${user.id}:${key}`));}
function checkProposalPermissions(proposal:ProposalDetails,state:Store,user:AuthorizedActor){
 const check=['lifecycle','lifecycleBatch'].includes(proposal.command.type)?requireOrderPermissions:requirePermissions;
 check(user,proposalPermissions(proposal,state,user));
}
function proposalPermissions(proposal:ProposalDetails,state:Store,user:AuthorizedActor){return proposal.command.type==='purchaseOrder'?proposal.command.payload.documentReview?reviewedPurchasePermissions(proposal.command.payload as ReviewedPurchaseOrderPayload):orderWritePermissions:proposal.command.type==='lifecycleBatch'?[...new Set((proposal.command.payload.items as {payload:Record<string,unknown>}[]).flatMap(item=>assistantLifecycleCommandPermissions(item.payload)))]:proposal.command.type==='lifecycle'?assistantLifecycleCommandPermissions(proposal.command.payload):requiredCommandPermissions(proposal.command.type,proposal.command.payload,state,user);}
function lifecycleResponse(saved:any){const plan=saved.plan;return {revision:saved.revision,lifecyclePlan:plan,result:{message:saved.reused?'本次操作先前已完成，已取得原回执':plan.poster?'海报及可恢复版本已归档':plan.beerConfirmation?'同ID酒款资料已确认':'定价与杯型方案已保存',planId:plan.id,purchaseId:plan.purchaseId,beerId:plan.beerId,version:plan.version,...(plan.poster?{archiveId:plan.poster.archiveId,exportVersion:plan.poster.exportVersion}:{}),reused:saved.reused===true}};}
function lifecycleBatchResponse(saved:any,proposal:ProposalDetails){return {revision:saved.revision,lifecyclePlans:saved.plans,result:{message:saved.reused?'整批准备先前已完成，已取得原回执':`已原子保存${saved.plans.length}款准备记录`,reused:saved.reused===true,lines:saved.plans.map((plan:any,index:number)=>({index,purchaseId:plan.purchaseId,beerId:plan.beerId,planId:plan.id,version:plan.version})),actions:(proposal.actions||[]).map((action,index)=>{const plan=saved.plans[index];return {id:action.id,index:action.index,tool:action.tool,summary:action.summary,target:{purchaseId:plan.purchaseId,beerId:plan.beerId,planId:plan.id,version:plan.version},message:plan.beerConfirmation?'同ID酒款资料已确认':'定价与杯型方案已保存'};})}};}
function purchaseOrderResponse(saved:any,proposal:ProposalDetails){return {...saved,result:{...saved.result,actions:(proposal.actions||[]).map((action,index)=>({id:action.id,index:action.index,tool:action.tool,summary:action.summary,target:{...action.target,purchaseId:saved.result.purchaseIds[index]},message:'此款订购明细已保存，尚未增加实物库存；付款单独记录'}))}};}
async function executeLifecycleProposal(request:Request,user:AuthorizedActor,input:Record<string,unknown>,now:number,staged:StagedLifecycleAsset[]=[]){
 const claims=verifySystemAssistantProposal(input.token,user,now),requested=executableCommand(claims.proposal,input);if(!requested.type.startsWith('lifecycle'))throw new SystemAssistantError('此桥接只接受生命周期签名',400);
 const snap=await context(user);checkProposalPermissions(claims.proposal,snap.state,user);
 if(requested.type==='lifecycleBatch'){
  const items=requested.payload.items as {intent:AssistantIntent;payload:Record<string,unknown>}[];
  if(!assistantCompleted(snap,user,claims.proposal)){
   if(snap.revision!==claims.proposal.revision)throw new SystemAssistantError('整批预览版本已变化，请重新核对每款',409);
   for(const item of items){const resolved=resolveAssistantIntent(item.intent,scopedContext(snap,user));if(resolved.status!=='ready'||!resolved.command||resolved.command.type!=='lifecycle'||!isDeepStrictEqual(resolved.command.payload,item.payload))throw new SystemAssistantError('某款工单或参数已变化，整批未执行',409);requireOrderPermissions(user,resolved.requiredPermissions);}
  }
  await currentActor(request,user);request.signal.throwIfAborted();const saved=await saveLifecycleBatch(user,items.map(item=>item.payload),claims.proposal.revision,systemAssistantIdempotencyKey(claims.proposal.id));return {me:await committedActor(request,user),...lifecycleBatchResponse(saved,claims.proposal)};
 }
 if(!assistantCompleted(snap,user,claims.proposal)){
  if(snap.revision!==claims.proposal.revision)throw new SystemAssistantError('业务状态已变化，请刷新原预览后再确认',409);
  const fresh=resolveAssistantIntent(claims.intent,{...scopedContext(snap,user),now,lifecycle:{...snap.related.lifecycle,...(claims.proposal.posterPreparation?{posterBaseline:claims.proposal.posterPreparation}:{})}});
  if(fresh.status!=='ready'||!fresh.command||!isDeepStrictEqual(checkedCommand(fresh),requested))throw new SystemAssistantError('工单、酒款、杯型或海报已变化，请重新核对预览',409);
 }
 await currentActor(request,user);request.signal.throwIfAborted();
 const saved=await saveLifecycle(user,{...requested.payload,revision:claims.proposal.revision},systemAssistantIdempotencyKey(claims.proposal.id),staged),fresh=await committedActor(request,user);
 return {me:fresh,...lifecycleResponse(saved)};
}
/** Inject only provider adapters/time in tests; auth, reads and store transactions remain real. */
export function createSystemAssistantHandlers(dependencies:SystemAssistantDependencies={}){
 const now=dependencies.now??Date.now;
 const model=async()=>await import('./system-assistant-tencent');
 const modelStatus=async()=>dependencies.modelStatus?dependencies.modelStatus():(await model()).systemAssistantModelStatus();
 const audio=()=>dependencies.audio?dependencies.audio():createTapTencentRuntime().audio;
 const imageAvailable=async()=>dependencies.image?!!dependencies.image():(await model()).systemAssistantMediaStatus().image;
 return {
  async GET(request:Request){try{const user=await currentActor(request);matchAccount(request,user);const status=await modelStatus();const media={audio:!!audio(),image:await imageAvailable()};const snap=await context(user);const fresh=await currentActor(request,user),workOrders=assistantWorkOrders(scopedContext(snap,fresh));return response({me:fresh,revision:snap.revision,workOrders,orderGroups:workOrders.length?purchaseOrders(snap.state,{imports:snap.related.lifecycle.imports}):[],capabilities:{text:can(fresh,'model.call')&&status.configured,audio:can(fresh,'model.call')&&media.audio,image:can(fresh,'model.call')&&media.image,model:status},...(orderWritePermissions.every(permission=>can(fresh,permission))?{purchaseOptions:{businessDay:snap.state.businessDay,closedDays:snap.state.closedDays,canCorrect:can(fresh,'history.write'),beers:snap.state.beers.map(beer=>({id:beer.id,name:beer.name,brewery:beer.brewery})),suppliers:snap.related.suppliers.filter(item=>item.status==='active').map(item=>({id:String(item._id??item.id),name:item.name})),canCreateBeer:can(fresh,'beer.edit'),canCreateSupplier:can(fresh,'supplier.edit')}}:{}),tools:assistantToolDefinitions(fresh.permissions,fresh.orderPreparationGrants)});}catch(error){return errorResponse(error);}},
  async POST(request:Request){try{
   const user=await currentActor(request);matchAccount(request,user,true);if(!sameOrigin(request))return response({message:'来源不匹配'},403);
   const input=await readInput(request),media=request.headers.get('X-System-Assistant-Media');
   if(input.mode==='execution_status'){
    if(Object.keys(input).some(key=>!['mode','token'].includes(key)))throw new SystemAssistantError('回执查询只接受原签名');
    const claims=verifySystemAssistantProposal(input.token,user,now(),true),snap=await context(user);checkProposalPermissions(claims.proposal,snap.state,user);
    const found=assistantCompleted(snap,user,claims.proposal),fresh=await currentActor(request,user);return response(found?{status:'completed',safeToRetry:false,me:fresh,...(claims.proposal.command.type==='lifecycleBatch'?lifecycleBatchResponse(found.result,claims.proposal):claims.proposal.command.type==='lifecycle'?lifecycleResponse(found.result):claims.proposal.command.type==='purchaseOrder'?purchaseOrderResponse({revision:snap.revision,result:found.result,reused:true},claims.proposal):{revision:snap.revision,result:found.result})}:{status:'not_recorded',safeToRetry:false,me:fresh,revision:snap.revision,message:'尚未查到回执，不能据此判断在途事务未执行；原签名和对象保留。'});
   }
   if(input.mode==='poster_patch'||input.mode==='refresh_proposal'){
    if(Object.keys(input).some(key=>!['mode','proposalToken','token','patch'].includes(key)))throw new SystemAssistantError('预览修订格式错误');
    const claims=verifySystemAssistantProposal(input.proposalToken??input.token,user,now()),review=claims.intent.tool==='review_purchase_document'?parseReviewedPurchaseDocument(claims.intent.args):undefined,snap=await context(user,review?.source);if(assistantCompleted(snap,user,claims.proposal))throw new SystemAssistantError('此签名已经执行，请查询原回执；未创建重复操作',409);
    let intent=claims.intent;
    if(input.mode==='poster_patch'){
     if(!claims.proposal.posterPreparation||!input.patch||typeof input.patch!=='object'||Array.isArray(input.patch)||Object.keys(input.patch).some(key=>!['templateId','textEdits'].includes(key)))throw new SystemAssistantError('只可修订已签名海报的模板和文字区');
     const patch=input.patch as {templateId?:string;textEdits?:Record<string,string>};intent=parseAssistantIntent({tool:'prepare_poster',args:{plan:claims.proposal.posterPreparation.plan.id,template:patch.templateId||claims.proposal.posterPreparation.template.id,textEdits:patch.textEdits||{}}});
    }else if(claims.proposal.command.type==='lifecycle'&&claims.proposal.lifecycle)intent={...intent,args:{...intent.args,purchase:claims.proposal.lifecycle.purchaseId,...(claims.proposal.lifecycle.planId?{plan:claims.proposal.lifecycle.planId}:{})}};
    const preview=intent.tool==='review_purchase_document'?buildReviewedPurchaseDocumentPreview(snap,user,intent.args,now()):buildSystemAssistantPreview(snap.state,snap.revision,user,intent,snap.related.suppliers,now(),undefined,{...snap.related.lifecycle,...(claims.proposal.posterPreparation?{posterBaseline:claims.proposal.posterPreparation}:{})});const batch=(preview.query?.result as any)?.batchProposal;return response({me:await currentActor(request,user),revision:snap.revision,provider:'server-confirmation',...preview,...(claims.proposal.command.type==='lifecycleBatch'&&batch?{proposal:batch}:{})});
   }
   if(media!==null&&!(media==='audio'&&input.mode==='transcribe'||media==='image'&&input.mode==='image'))throw new SystemAssistantError('媒体类型与操作不匹配');
   if(input.mode==='transcribe'||input.mode==='image'){
    const field=input.mode==='transcribe'?'audio':'image';if(media!==field||Object.keys(input).some(key=>!['mode',field].includes(key)))throw new SystemAssistantError('媒体请求格式错误');
    requirePermissions(user,['model.call']);const adapter=input.mode==='transcribe'?audio():dependencies.image?.();if(input.mode==='transcribe'?!adapter:!await imageAvailable())throw new SystemAssistantError(input.mode==='transcribe'?'语音转写尚未启用，请使用文字输入':'图片理解尚未启用，请使用文字输入',503);
    const payload=input.mode==='transcribe'?parseTapAudioPayload(input.audio):parseTapImagePayload(input.image);requirePermissions(await currentActor(request,user),['model.call']);request.signal.throwIfAborted();
    const release=await reserveRecognition(user.id,request.headers.get('X-System-Assistant-Request-Id'),now(),request);
    try{
     let result:{text:string;provider:string;questions?:string[];reviewSource?:string};
     const observationModule=input.mode==='transcribe'?'voice':'assistant',observationAction=input.mode==='transcribe'?'asr_transcribe':'image_recognize',providerStarted=performance.now();
     const imageModel=input.mode==='image'&&!dependencies.image?(await model()).systemAssistantImageModelStatus().model:null;
     const audioSeconds=input.mode==='transcribe'?validateTencentAsrWav(payload as Parameters<typeof transcribeTapAudio>[0]).durationMs/1000:undefined;
     emitObservation(user,{module:observationModule,type:'request',action:observationAction},request);
     try{
      if(input.mode==='transcribe')result=await transcribeTapAudio(payload as Parameters<typeof transcribeTapAudio>[0],adapter as TapTranscriptionAdapter,{signal:request.signal});
      else if(dependencies.image){const recognized=await recognizeTapImage(payload as Parameters<typeof recognizeTapImage>[0],adapter as TapImageAdapter,{signal:request.signal});result={provider:recognized.provider,questions:recognized.questions,text:tapImageReviewText(recognized),reviewSource:'structured_candidate'};}
      else result=await (await model()).recognizeSystemAssistantImage(payload as Parameters<typeof recognizeTapImage>[0],{signal:request.signal});
     }catch(error){emitObservation(user,{module:observationModule,type:'provider_result',action:observationAction,durationMs:performance.now()-providerStarted,errorCode:observationProviderError(error,request),...(audioSeconds!==undefined?{usage:{audioSeconds}}:{})},request);throw error;}
     emitObservation(user,{module:observationModule,type:'provider_result',action:observationAction,durationMs:performance.now()-providerStarted,provider:result.provider,...(imageModel?{model:imageModel}:input.mode==='transcribe'&&result.provider==='tencent-asr-sentence-v2019-06-14'?{model:'16k_zh'}:{}),...(audioSeconds!==undefined?{usage:{audioSeconds},text:{original:result.text}}:{})},request);
     const fresh=await currentActor(request,user);requirePermissions(fresh,['model.call']);request.signal.throwIfAborted();return response({me:fresh,...result});
    }finally{await release();}
   }
   if(input.mode==='purchase_document_preview'){
    if(media!==null||Object.keys(input).some(key=>!['mode','number','documentKey','lines','source',...purchaseCorrectionKeys].includes(key))||Object.hasOwn(input,'source')&&!Object.hasOwn(input,'documentKey'))throw new SystemAssistantError('订购明细核对格式错误');
    requirePermissions(user,orderWritePermissions);
    const review=Object.hasOwn(input,'documentKey')?parseReviewedPurchaseDocument({number:input.number,documentKey:input.documentKey,lines:input.lines,...purchaseCorrection(input),...(Object.hasOwn(input,'source')?{source:input.source}:{})}):undefined;
    const snap=await context(user,review?.source);
    const preview=review?buildReviewedPurchaseDocumentPreview(snap,user,review,now()):buildSystemAssistantPreview(snap.state,snap.revision,user,purchaseDocumentPreviewIntent({number:input.number,lines:input.lines}),snap.related.suppliers,now());
    const fresh=await currentActor(request,user);requirePermissions(fresh,orderWritePermissions);request.signal.throwIfAborted();
    return response({me:fresh,revision:snap.revision,provider:'server-purchase-review',...preview});
   }
   if(input.mode==='purchase_receipt'){
    if(Object.keys(input).some(key=>!['mode','purchaseId'].includes(key)))throw new SystemAssistantError('关联采购入口只接受可选采购单号，不接受实收数量、字段或客户端候选');
    requirePermissions(user,['purchase.view','purchase.receive','inventory.receive']);request.signal.throwIfAborted();
    if(Object.hasOwn(input,'purchaseId')&&(typeof input.purchaseId!=='string'||!input.purchaseId.trim()||input.purchaseId.length>150||/[\u0000-\u001f\u007f]/.test(input.purchaseId)))throw new SystemAssistantError('采购单号无效');
    const snap=await context(user),purchaseId=typeof input.purchaseId==='string'?input.purchaseId:undefined;
    if(purchaseId&&!snap.state.purchases.some(purchase=>purchase.id===purchaseId))throw new SystemAssistantError('采购单不存在，请核对采购列表',404);
    const turns=['关联采购单收货'],selection:ReceiptSelection|undefined=purchaseId?{turn:0,source:'purchase',purchaseId}:undefined;
    const prepared=scopedReceipt(prepareAssistantReceipt({tool:'prepare_receipt',args:{}},undefined,{state:snap.state,permissions:user.permissions,orderPreparationGrants:user.orderPreparationGrants,suppliers:snap.related.suppliers},{turns,selection}),'purchase-only');
    const fresh=await currentActor(request,user);requirePermissions(fresh,['purchase.view','purchase.receive','inventory.receive']);request.signal.throwIfAborted();
    const conversation=conversationResult(fresh,snap.revision,turns,prepared.draft,prepared.questions,prepared.summary,prepared.choices,undefined,now(),prepared.receipt,selection,'purchase-only');
    return response({me:fresh,revision:snap.revision,provider:'server-confirmation',questions:prepared.questions,conversation});
   }
   if(input.mode==='continue'){
    if(Object.keys(input).some(key=>!['mode','conversationToken','choiceId','fields'].includes(key)))throw new SystemAssistantError('续接请求不能修改草稿、来源或候选');
    const prior=verifyConversation(input.conversationToken,user,now());if(!prior.draft)throw new SystemAssistantError('没有可续接的收货草稿，请重新描述到货',400,'CONVERSATION_INVALID');
    const snap=await context(user);if(prior.revision!==snap.revision)throw new SystemAssistantError('业务状态已变化，请重新核对订购单',409,'CONVERSATION_STALE');
    let selected:ConversationChoice|undefined;
    if(Object.hasOwn(input,'choiceId')){if(typeof input.choiceId!=='string'||!(selected=prior.choices?.find(choice=>choice.id===input.choiceId)))throw new SystemAssistantError('此候选不属于当前签名草稿，请重新选择',400,'CONVERSATION_INVALID');}
    const fields=input.fields===undefined?{}:input.fields;if(!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(key=>!['count','liters'].includes(key)))throw new SystemAssistantError('只可明确补充本次实收数量和每桶容量');
    const supplied=fields as Record<string,unknown>;for(const [key,value] of Object.entries(supplied))if(typeof value!=='number'||!Number.isFinite(value)||(key==='count'?(!Number.isInteger(value)||value<1||value>100):(value<0.01||value>1000)))throw new SystemAssistantError('请填写有效的本次实收数量和每桶容量');
    if(!selected&&!Object.keys(supplied).length)throw new SystemAssistantError('请选择当前候选或补充本次实收信息');
    const text=[...(selected?['已选择候选对象']:[]),...(supplied.count!==undefined?[`本次实际收到${supplied.count}桶`]:[]),...(supplied.liters!==undefined?[`每桶容量${supplied.liters}升`]:[])].filter(Boolean).join('，'),turns=[...prior.turns,text];checkConversationTurns(turns);
    // Signed object selection is separate from evidence: labels/names/text never become quantity or date facts.
    const selection=selected?{...selected.selection,turn:turns.length-1}:prior.selection;
    const prepared=scopedReceipt(prepareAssistantReceipt({tool:'prepare_receipt',args:{}},prior.draft,{state:snap.state,permissions:user.permissions,orderPreparationGrants:user.orderPreparationGrants,suppliers:snap.related.suppliers},{turns,selection}),prior.receiptScope);
    const preview=prepared.intent?buildSystemAssistantPreview(snap.state,snap.revision,user,prepared.intent,snap.related.suppliers,now()):{questions:prepared.questions};
    const fresh=await currentActor(request,user);request.signal.throwIfAborted();
    const conversation=conversationResult(fresh,snap.revision,turns,prepared.draft,preview.questions,prepared.summary,prepared.choices,prior,now(),prepared.receipt,selection);
    return response({me:fresh,revision:snap.revision,provider:'server-confirmation',...preview,conversation});
   }
   if(input.mode==='recognize'){
    if(Object.keys(input).some(key=>!['mode','text','conversationToken','proposalToken','purchaseId'].includes(key))||typeof input.text!=='string'||!input.text.trim()||input.text.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.text))throw new SystemAssistantError('请提供2000字以内的操作描述');
    requirePermissions(user,['model.call']);
    let prior=Object.hasOwn(input,'conversationToken')?verifyConversation(input.conversationToken,user,now()):undefined,turns=[...(prior?.turns||[]),input.text];checkConversationTurns(turns);
    // Resolve an authorized snapshot before sending any text/history to a provider.
    const initialContext=await context(user);if(prior&&prior.revision!==initialContext.revision)throw new SystemAssistantError('业务状态已变化，请重新核对需求',409,'CONVERSATION_STALE');
    if(input.purchaseId!==undefined&&(typeof input.purchaseId!=='string'||!can(user,'purchase.view')||!initialContext.state.purchases.some(item=>item.id===input.purchaseId)))throw new SystemAssistantError('选中的采购明细不存在或无权查看');
    const previousProposal=input.proposalToken!==undefined?verifySystemAssistantProposal(input.proposalToken,user,now()).proposal:undefined;
    const lifecycleContext={...initialContext.related.lifecycle,...(typeof input.purchaseId==='string'?{selectedPurchaseId:input.purchaseId}:{}),...(previousProposal?.posterPreparation?{posterBaseline:previousProposal.posterPreparation}:{})};
    const status=await modelStatus();if(!status.configured)throw new SystemAssistantError(status.message||'系统助手模型尚未配置或授权，请使用原业务页面',503);
    const tools=assistantToolDefinitions(user.permissions,user.orderPreparationGrants);if(!tools.length)throw new PermissionError('当前账号没有可由助手处理的业务权限');
    requirePermissions(await currentActor(request,user),['model.call']);request.signal.throwIfAborted();const release=await reserveRecognition(user.id,request.headers.get('X-System-Assistant-Request-Id'),now(),request);
    try{
     const providerStarted=performance.now();emitObservation(user,{module:'assistant',type:'request',action:'model_recognize'},request);
     let recognized:Awaited<ReturnType<SystemAssistantAdapter>>;
     try{recognized=await (dependencies.recognize??((await model()).recognizeSystemAssistantIntent))({text:input.text,tools,signal:request.signal,businessContext:systemAssistantBusinessContext(initialContext.state,initialContext.revision,user.permissions,turns.join(' '),{...scopedContext(initialContext,user),lifecycle:lifecycleContext}),...(prior?{conversation:{turns:[...prior.turns],...(prior.draft?{draft:structuredClone(prior.draft)}:{}),questions:prior.questions.slice(0,8).map(question=>question.slice(0,300))}}:{})});}
     catch(error){emitObservation(user,{module:'assistant',type:'provider_result',action:'model_recognize',durationMs:performance.now()-providerStarted,errorCode:observationProviderError(error,request)},request);throw error;}
     const fresh=await currentActor(request,user);requirePermissions(fresh,['model.call']);request.signal.throwIfAborted();
     if(!recognized||typeof recognized!=='object'||typeof recognized.provider!=='string'||recognized.provider.length>100)throw new SystemAssistantError('模型返回格式无效，请重新描述',503);
     emitObservation(fresh,{module:'assistant',type:'provider_result',action:'model_recognize',provider:recognized.provider,...(typeof recognized.model==='string'?{model:recognized.model}:{}),durationMs:performance.now()-providerStarted},request);
     const snap=await context(fresh);if(snap.revision!==initialContext.revision)throw new SystemAssistantError('识别期间业务状态已变化，请重新核对需求',409,'CONVERSATION_STALE');
     const rawTool=recognized.intent&&typeof recognized.intent==='object'&&!Array.isArray(recognized.intent)?Object.getOwnPropertyDescriptor(recognized.intent,'tool')?.value:undefined;
     let preview:ReturnType<typeof buildSystemAssistantPreview>,draft:ReceiptDraft|undefined,summary='请补充信息后继续',choices:ReceiptChoice[]|undefined,receipt:ReceiptPreparation['receipt'];
     if(['prepare_receipt','receive_stock','receive_purchase'].includes(rawTool)){
      const receivedIntent=parseAssistantIntent(recognized.intent),args=receivedIntent.args;
      // A source/size clarification belongs to the signed receipt. Only an
      // explicit new task may drop its verified quantity and purchase scope.
      const newTask=/(?:另办|改办|换个任务|换一个任务|切换到|切换至|切回|新任务|新的需求|新需求)/.test(input.text);
      const newTarget=!!prior&&newTask&&(rawTool==='receive_stock'||args.source==='direct'||!!args.purchase&&args.purchase!==(prior.selection?.purchaseId||prior.draft?.purchase)||!!args.beer&&!!prior.draft?.beer&&args.beer!==prior.draft.beer);
      if(newTarget){prior=undefined;turns=[input.text];}
      const prepared=scopedReceipt(prepareAssistantReceipt(recognized.intent,prior?.draft,{state:snap.state,permissions:fresh.permissions,orderPreparationGrants:fresh.orderPreparationGrants,suppliers:snap.related.suppliers,lifecycle:lifecycleContext} as Parameters<typeof prepareAssistantReceipt>[2],{turns,selection:prior?.selection}),prior?.receiptScope);
      draft=prepared.draft;summary=prepared.summary;choices=prepared.choices;receipt=prepared.receipt;
      // A draft is never executable. Only the receipt helper's complete strict intent may preview.
      preview=prepared.intent?buildSystemAssistantPreview(snap.state,snap.revision,fresh,prepared.intent,snap.related.suppliers,now()):{questions:prepared.questions};
     }else{
      preview=buildSystemAssistantPreview(snap.state,snap.revision,fresh,recognized.intent,snap.related.suppliers,now(),turns,lifecycleContext);
      if(rawTool==='plan_operations'){
       if(preview.questions.length)summary=`已保留需求：${turns[0].slice(0,250)}。请集中补充以下信息，整批尚未执行。`;
       else{
        const remembered=singleReceiptOperationMemory(recognized.intent,{...scopedContext(snap,fresh),lifecycle:lifecycleContext},{turns,prior:prior?.draft,selection:prior?.selection});
        const memory=remembered?scopedReceipt({...remembered,questions:[]},prior?.receiptScope):undefined;
        if(memory){draft=memory.draft;receipt=memory.receipt;choices=memory.choices;summary=memory.summary;}
       }
      }
      if(rawTool==='request_clarification'){
       const remembered=receiptClarificationMemory(input.text,turns,{...scopedContext(snap,fresh),lifecycle:lifecycleContext},prior?.draft,prior?.selection);
       const memory=remembered?scopedReceipt({...remembered,questions:[]},prior?.receiptScope):undefined;
       draft=memory?.draft??prior?.draft;receipt=memory?.receipt??prior?.receipt;choices=memory?memory.choices:prior?.choices;summary=memory?.summary||prior?.summary||summary;
      }
     }
     const finalUser=await currentActor(request,fresh);requirePermissions(finalUser,['model.call']);request.signal.throwIfAborted();
     const conversation=draft||preview.questions.length?conversationResult(finalUser,snap.revision,turns,draft,preview.questions,summary,choices,prior,now(),receipt,prior?.selection):undefined;
     const diagnostic=sanitizeSystemAssistantDiagnostic(Object.getOwnPropertyDescriptor(recognized,'diagnostic')?.value);
     emitObservation(finalUser,{module:'assistant',type:'suggestion',action:preview.questions.length?'clarification':'operation_preview',text:{suggestion:preview.proposal?.summary??preview.summary??summary}},request);
     return response({me:finalUser,revision:snap.revision,provider:recognized.provider,...preview,...(conversation?{conversation}:{}),...(diagnostic?{diagnostic}:{})});
    }finally{await release();}
   }
   if(input.mode==='execute'){
    if(Object.keys(input).some(key=>!['mode','token','confirmed','scannedCode','connectionConfirmed','confirmations','templateConfirmed','actualFactConfirmed'].includes(key)))throw new SystemAssistantError('执行请求不能修改预览内容');
    const lifecycleClaims=verifySystemAssistantProposal(input.token,user,now());if(lifecycleClaims.proposal.command.type.startsWith('lifecycle'))return response(await executeLifecycleProposal(request,user,input,now()));
    if(lifecycleClaims.proposal.command.type==='purchaseOrder'){
     const snap=await context(user),requested=executableCommand(lifecycleClaims.proposal,input);checkProposalPermissions(lifecycleClaims.proposal,snap.state,user);
     if(lifecycleClaims.intent.tool==='review_purchase_document'){
      await currentActor(request,user);request.signal.throwIfAborted();const saved=await createReviewedPurchaseOrder(user,lifecycleClaims.intent.args,requested.payload as ReviewedPurchaseOrderPayload,lifecycleClaims.proposal.revision,systemAssistantIdempotencyKey(lifecycleClaims.proposal.id));return response({me:await committedActor(request,user),...purchaseOrderResponse(saved,lifecycleClaims.proposal)});
     }
     if(!assistantCompleted(snap,user,lifecycleClaims.proposal)){if(snap.revision!==lifecycleClaims.proposal.revision)throw new SystemAssistantError('订购单预览版本已变化，请逐款重新核对',409);const resolved=resolveAssistantIntent(lifecycleClaims.intent,scopedContext(snap,user));if(resolved.status!=='ready'||!resolved.command||!isDeepStrictEqual(resolved.command,requested))throw new SystemAssistantError('某款采购对象或供应商已变化，整单未保存',409);}
     await currentActor(request,user);request.signal.throwIfAborted();const saved=await createPurchaseOrder(user,{...requested.payload,revision:lifecycleClaims.proposal.revision,confirmed:true},systemAssistantIdempotencyKey(lifecycleClaims.proposal.id));return response({me:await committedActor(request,user),...purchaseOrderResponse(saved,lifecycleClaims.proposal)});
    }
    const claims=verifySystemAssistantProposal(input.token,user,now()),requested=executableCommand(claims.proposal,input),key=systemAssistantIdempotencyKey(claims.proposal.id),snap=await context(user);
    requirePermissions(user,requiredCommandPermissions(requested.type,requested.payload,snap.state,user));
    const completed=snap.state.processed.some(item=>item.key===`${user.id}:${key}`);
    if(!completed){
     if(snap.revision!==claims.proposal.revision)throw new SystemAssistantError('业务状态已变化，请重新生成预览',409);
     const resolution=resolveAssistantIntent(parseAssistantIntent(claims.intent),{state:snap.state,permissions:user.permissions,orderPreparationGrants:user.orderPreparationGrants,suppliers:snap.related.suppliers,now:now()} as Parameters<typeof resolveAssistantIntent>[1]);
     if(resolution.status!=='ready'||!resolution.command||!isDeepStrictEqual(checkedCommand(resolution),claims.proposal.command)||!isDeepStrictEqual(resolution.confirmation,claims.proposal.confirmation)||!isDeepStrictEqual(resolution.confirmations,claims.proposal.confirmations)||!isDeepStrictEqual(resolution.actions,claims.proposal.actions))throw new SystemAssistantError('操作对象或资料已变化，请重新生成预览',409);
     requirePermissions(user,resolution.requiredPermissions as Permission[]);
    }
    await currentActor(request,user);request.signal.throwIfAborted();const headers=new Headers(request.headers);headers.set('Idempotency-Key',key);headers.set('X-System-Assistant-Confirmation',input.token as string);headers.set('Content-Type','application/json');headers.delete('Content-Length');headers.delete('X-Tap-Control-Confirmation');
    const {POST:execute}=await import('../app/api/store/route');const result=await execute(new Request(new URL('/api/store',request.url),{method:'POST',headers,body:JSON.stringify({...requested,revision:claims.proposal.revision})}));const data=await result.json();
    if(!result.ok)return response({message:data.message||'执行失败，请重新核对'},result.status);
    return response({me:await committedActor(request,user),revision:data.revision,result:data.result});
   }
   throw new SystemAssistantError('不支持的操作模式');
  }catch(error){return errorResponse(error);}}
 };
}
