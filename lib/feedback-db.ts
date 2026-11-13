import {createHash} from 'node:crypto';
import {Binary,type ClientSession,type Db} from 'mongodb';
import {getClient,getDb} from '../scripts/mongo.mjs';
import {authorizeCommit,audit,PermissionError,resolveUser,type AuthorizedActor} from './authorization';
import {isDeveloper} from './permissions';
import {automaticGuidance,assertFeedbackText,feedbackPage,type FeedbackGuidance} from './feedback';
import {APP_VERSION} from './version';

export type FeedbackStatus='pending'|'processing'|'retest'|'resolved';
export type FeedbackScreenshot={data:Buffer;mimeType:'image/png';sha256:string};
export type FeedbackInput={what:string;actual:string;page:string;screenshot?:FeedbackScreenshot};
export class FeedbackApiError extends Error {constructor(public status:number,message:string){super(message);}}
type FeedbackDocument={_id:string;requestId:string;reporterId:string;reporterName:string;handlerUserIds:string[];what:string;actual:string;page:string;appVersion:string;status:FeedbackStatus;version:number;creationHash:string;hasScreenshot:boolean;createdAt:Date;updatedAt:Date};
type ReplyDocument={_id:string;feedbackId:string;kind:'automatic'|'human'|'status';text:string;actorId:string|null;actorName:string;createdAt:Date;guidance?:FeedbackGuidance;requestHash?:string;resultVersion?:number};
type NotificationDocument={_id:string;feedbackId:string;recipientId:string;requestId:string;kind:string;createdAt:Date;readAt:Date|null};
export const feedbackCollections={feedback:'employee_feedback',replies:'employee_feedback_replies',attachments:'employee_feedback_attachments',notifications:'employee_feedback_notifications'} as const;
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const feedbackId=(id:string)=>{if(!/^[a-f0-9]{64}$/.test(id))throw new FeedbackApiError(404,'反馈不存在');return id;};
function active(user:AuthorizedActor){if(user.mustChangePassword)throw new PermissionError('请先修改初始密码');}
export function feedbackRequestKey(value:string|null){if(!value||!value.trim()||value.length>120)throw new FeedbackApiError(400,'请提供有效的请求标识');return value;}
export function configuredFeedbackHandlers(){return [...new Set((process.env.FEEDBACK_HANDLER_USER_IDS||'').split(',').map(x=>x.trim()).filter(Boolean))].slice(0,30);}
export const feedbackSupportLead=(user:AuthorizedActor)=>isDeveloper(user);
function handler(user:AuthorizedActor,doc:FeedbackDocument){return isDeveloper(user);}
function readable(user:AuthorizedActor,doc:FeedbackDocument){return doc.reporterId===user.id||handler(user,doc);}
function requireReadable(user:AuthorizedActor,doc:FeedbackDocument|null):asserts doc is FeedbackDocument {active(user);if(!doc||!readable(user,doc))throw new FeedbackApiError(404,'反馈不存在');}
function visibleFeedback(doc:FeedbackDocument,user:AuthorizedActor,legal:string[]){const handlerCount=doc.handlerUserIds.filter(id=>legal.includes(id)).length;return {id:doc._id,requestId:doc.requestId,what:doc.what,actual:doc.actual,page:doc.page,appVersion:doc.appVersion,status:doc.status,version:doc.version,hasScreenshot:doc.hasScreenshot,createdAt:doc.createdAt.toISOString(),updatedAt:doc.updatedAt.toISOString(),reporterName:doc.reporterName,handlerCount,awaitingAssignment:handlerCount===0,source:(doc as any).source?{realm:(doc as any).source.realm,page:(doc as any).source.page}:null,isMine:doc.reporterId===user.id,canHandle:handler(user,doc),canAssign:feedbackSupportLead(user),assignedHandlerIds:doc.handlerUserIds.filter(id=>legal.includes(id)),canRetest:false,canDispatch:isDeveloper(user)&&doc.status!=='resolved'};}
const visibleReply=(reply:ReplyDocument)=>({id:reply._id,kind:reply.kind,text:reply.text,actorName:reply.actorName,createdAt:reply.createdAt.toISOString(),...(reply.guidance?{guidance:reply.guidance}:{})});
async function detail(db:Db,doc:FeedbackDocument,user:AuthorizedActor,session?:ClientSession){
 const replies=await db.collection<ReplyDocument>(feedbackCollections.replies).find({feedbackId:doc._id},{session}).sort({createdAt:1,_id:1}).toArray();
 return {feedback:visibleFeedback(doc,user,await legalFeedbackHandlers(db,session)),replies:replies.map(visibleReply),me:{id:user.id}};
}
async function transaction<T>(user:AuthorizedActor,work:(db:Db,session:ClientSession,fresh:AuthorizedActor)=>Promise<T>){
 active(user);const db=await getDb(),session=(await getClient()).startSession();
 try{return (await session.withTransaction(async()=>{const fresh=await authorizeCommit(db,session,user,[]);active(fresh);return work(db,session,fresh);},{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}}))!;}finally{await session.endSession();}
}
/** Every active developer receives both portals' feedback, independent of assignment. */
export async function legalFeedbackHandlers(db:Db,session?:ClientSession){
 const accounts=await db.collection('users').find({accountType:'developer',disabled:{$ne:true},mustChangePassword:{$ne:true},realm:{$ne:'supplier'},role:{$ne:'supplier'}},{session,projection:{_id:1}}).toArray();
 return accounts.map(account=>String(account._id));
}
export const legalFeedbackLeads=legalFeedbackHandlers;
export async function currentFeedbackRecipients(db:Db,_doc:{handlerUserIds:string[]},session?:ClientSession){return legalFeedbackHandlers(db,session);}
export async function listFeedbackWorkspace(user:AuthorizedActor,options:{search?:string;status?:string;source?:string;page?:number;unassigned?:boolean}={}){
 active(user);const db:Db=await getDb(),lead=feedbackSupportLead(user),legal=await legalFeedbackHandlers(db),leads=await legalFeedbackLeads(db);
 if(!lead||!legal.includes(user.id))throw new PermissionError('此工作台仅向开发人员开放');
 const page=Math.max(1,Number.isSafeInteger(options.page)?options.page!:1),clauses:any[]=[];

 if(options.status){if(!['pending','processing','retest','resolved'].includes(options.status))throw new FeedbackApiError(400,'工单状态无效');clauses.push({status:options.status});}
 if(options.source==='supplier')clauses.push({'source.realm':'supplier'});else if(options.source==='store')clauses.push({'source.realm':{$ne:'supplier'}});else if(options.source)throw new FeedbackApiError(400,'来源无效');
 if(options.unassigned)clauses.push({handlerUserIds:{$nin:legal}});
 const search=(options.search||'').trim();if(search.length>120)throw new FeedbackApiError(400,'搜索内容过长');
 if(search){const escaped=search.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');clauses.push({$or:['requestId','what','actual','reporterName'].map(field=>({[field]:{$regex:escaped,$options:'i'}}))});}
 const query=clauses.length?{$and:clauses}:{},collection=db.collection<FeedbackDocument>(feedbackCollections.feedback),total=await collection.countDocuments(query),docs=await collection.find(query).sort({updatedAt:-1,_id:1}).skip((page-1)*30).limit(30).toArray();
 const accounts=lead&&legal.length?await db.collection('users').find({_id:{$in:legal as any}},{projection:{_id:1,displayName:1,username:1}}).toArray():[];
 return {feedbacks:docs.filter(doc=>readable(user,doc)).map(doc=>visibleFeedback(doc,user,legal)),total,page,pageSize:30,support:{isLead:lead,leadConfigured:leads.length>0,handlers:accounts.map(account=>({id:String(account._id),name:account.displayName||account.username}))},me:{id:user.id,canHandle:true}};
}
async function notify(db:Db,session:ClientSession,doc:FeedbackDocument,recipients:string[],kind:string,eventId:string,at:Date){
 recipients=[...recipients,...await legalFeedbackLeads(db,session)];
 for(const recipientId of [...new Set(recipients)].filter(id=>!id.startsWith('supplier:')))await db.collection<NotificationDocument>(feedbackCollections.notifications).insertOne({_id:hash(`${eventId}:${recipientId}`),feedbackId:doc._id,requestId:doc.requestId,recipientId,kind,createdAt:at,readAt:null},{session});
}
function normalizedInput(input:FeedbackInput):FeedbackInput {
 if(typeof input.what!=='string'||typeof input.actual!=='string'||!input.what.trim()||!input.actual.trim()||input.what.length>1000||input.actual.length>1000)throw new FeedbackApiError(400,'请分别简述操作和问题，每项不超过1000字');
 if(typeof input.page!=='string'||input.page.length>1000)throw new FeedbackApiError(400,'请选择发生问题的板块');
 assertFeedbackText(input.what);assertFeedbackText(input.actual);
 if(input.screenshot&&(!input.screenshot.data.length||input.screenshot.data.length>5*1024*1024||input.screenshot.mimeType!=='image/png'||hash(input.screenshot.data)!==input.screenshot.sha256))throw new FeedbackApiError(400,'截图无效或超过5MB');
 return {...input,what:input.what.trim(),actual:input.actual.trim(),page:feedbackPage(input.page)};
}
const fallbackGuidance:FeedbackGuidance={matched:false,ruleId:'manual-review',text:'自动建议：暂时无法确认适用的使用方法，已保留反馈，请等待人工处理。请勿重复执行业务操作。',source:null};

/** The pure guidance dependency is injectable only in local tests, never through HTTP input. */
export async function createFeedback(user:AuthorizedActor,input:FeedbackInput,key:string,dependencies:{guidance?:typeof automaticGuidance}={}){
 const prepared=normalizedInput(input);feedbackRequestKey(key);active(user);
 const id=hash(`feedback:${user.id}:${key}`),creationHash=hash(JSON.stringify({what:prepared.what,actual:prepared.actual,page:prepared.page,screenshot:prepared.screenshot?.sha256||null}));
 let guidance:FeedbackGuidance;
 try{guidance=(dependencies.guidance||automaticGuidance)(prepared.what,prepared.actual,prepared.page);if(!guidance||typeof guidance.text!=='string')throw Error('Invalid guidance');}catch{guidance=fallbackGuidance;}
 // One local deterministic ID and transaction make concurrent retries share the
 // feedback, its screenshot, first reply and every recipient notification.
 for(let attempt=0;attempt<3;attempt++)try{
  return await transaction(user,async(db,session,fresh)=>{
   const existing=await db.collection<FeedbackDocument>(feedbackCollections.feedback).findOne({_id:id},{session});
   if(existing){if(existing.creationHash!==creationHash)throw new FeedbackApiError(409,'同一请求标识不能提交不同内容');return {...await detail(db,existing,fresh,session),replayed:true};}
   const at=new Date(),handlerUserIds=await legalFeedbackHandlers(db,session);
   const doc:FeedbackDocument={_id:id,requestId:'FB-'+id.slice(0,16).toUpperCase(),reporterId:fresh.id,reporterName:fresh.name,handlerUserIds,what:prepared.what,actual:prepared.actual,page:prepared.page,appVersion:APP_VERSION,status:'pending',version:1,creationHash,hasScreenshot:!!prepared.screenshot,createdAt:at,updatedAt:at};
   await db.collection<FeedbackDocument>(feedbackCollections.feedback).insertOne(doc,{session});
   if(prepared.screenshot)await db.collection(feedbackCollections.attachments).insertOne({_id:id as any,feedbackId:id,data:new Binary(prepared.screenshot.data),mimeType:'image/png',sha256:prepared.screenshot.sha256,createdAt:at},{session});
   await db.collection<ReplyDocument>(feedbackCollections.replies).insertOne({_id:hash(id+':automatic'),feedbackId:id,kind:'automatic',text:guidance.text,actorId:null,actorName:'自动使用建议',createdAt:at,guidance},{session});
   await notify(db,session,doc,handlerUserIds,'submitted',id+':submitted',at);
   await audit(db,session,fresh,'feedback.submit',id,{status:'pending',hasScreenshot:doc.hasScreenshot,handlerCount:handlerUserIds.length,guidanceRule:guidance.ruleId});
   return {...await detail(db,doc,fresh,session),replayed:false};
  });
 }catch(error:any){if(error?.code===11000&&attempt<2)continue;throw error;}
 throw new FeedbackApiError(503,'提交暂不可用，请保留输入后重试');
}

export async function listFeedback(user:AuthorizedActor){
 active(user);const db:Db=await getDb(),canHandle=isDeveloper(user);
 const query=canHandle?{}:{reporterId:user.id};
 const docs=await db.collection<FeedbackDocument>(feedbackCollections.feedback).find(query).sort({updatedAt:-1,_id:1}).limit(200).toArray();
 const legal=await legalFeedbackHandlers(db);return {feedbacks:docs.filter(doc=>readable(user,doc)).map(doc=>visibleFeedback(doc,user,legal)),me:{id:user.id,canHandle}};
}
export async function verifyFeedbackVisibility(user:AuthorizedActor,ids:string[]){
 const db:Db=await getDb(),docs=ids.length?await db.collection<FeedbackDocument>(feedbackCollections.feedback).find({_id:{$in:ids}}).toArray():[];
 if(docs.length!==new Set(ids).size||docs.some(doc=>!readable(user,doc)))throw new PermissionError('工单分派或读取权限已变化，请刷新后重试');
}
export async function getFeedback(user:AuthorizedActor,id:string){
 active(user);const db:Db=await getDb(),doc=await db.collection<FeedbackDocument>(feedbackCollections.feedback).findOne({_id:feedbackId(id)});requireReadable(user,doc);return detail(db,doc,user);
}

export type FeedbackChange={action:'reply'|'status'|'retest'|'dispatch'|'assign'|'claim';text?:string;status?:FeedbackStatus;version:number;handlerUserId?:string|null};
export async function changeFeedback(user:AuthorizedActor,id:string,input:FeedbackChange,key:string){
 feedbackId(id);feedbackRequestKey(key);active(user);
 if(!input||!['reply','status','retest','dispatch','assign','claim'].includes(input.action)||!Number.isSafeInteger(input.version)||input.version<1||input.text!==undefined&&(typeof input.text!=='string'||input.text.length>2000))throw new FeedbackApiError(400,'回复或版本格式错误');
 const text=(input.text||'').trim();
 assertFeedbackText(text);
 if(input.action==='reply'&&!text)throw new FeedbackApiError(400,'请填写回复内容');
 const eventId=hash(`feedback-change:${user.id}:${id}:${key}`),requestHash=hash(JSON.stringify({action:input.action,text,status:input.status||null,version:input.version,handlerUserId:input.handlerUserId??null}));
 for(let attempt=0;attempt<3;attempt++)try{
  return await transaction(user,async(db,session,fresh)=>{
   const collection=db.collection<FeedbackDocument>(feedbackCollections.feedback),doc=await collection.findOne({_id:id},{session});requireReadable(fresh,doc);
   const own=doc.reporterId===fresh.id,handling=handler(fresh,doc);
   if(!handling)throw new PermissionError('仅开发人员可以回复或处理反馈');
   const replay=await db.collection<ReplyDocument>(feedbackCollections.replies).findOne({_id:eventId},{session});
   if(replay){if(replay.requestHash!==requestHash)throw new FeedbackApiError(409,'同一请求标识不能提交不同内容');return {...await detail(db,doc,fresh,session),replayed:true};}
   if(doc.version!==input.version)throw new FeedbackApiError(409,'反馈已有新进展，请刷新核对后重试');
   if(doc.status==='resolved'&&!['assign','claim'].includes(input.action))throw new FeedbackApiError(409,'该反馈已解决，请核对记录；新问题请另行提交');
   const at=new Date();let nextStatus:FeedbackStatus=doc.status,eventText=text;
   if(input.action==='assign'||input.action==='claim'){
    const target=input.action==='claim'?fresh.id:input.handlerUserId;
    if(target!==null&&typeof target!=='string')throw new FeedbackApiError(400,'请选择处理人或未分派');
    const legal=await legalFeedbackHandlers(db,session);
    if(target&&target!==fresh.id&&!legal.includes(target))throw new FeedbackApiError(409,'目标处理人资格已变化，请刷新核对');
    if(target){const account=await db.collection('users').findOne({_id:target as any,disabled:{$ne:true}},{session});if(!account||account.mustChangePassword)throw new FeedbackApiError(409,'目标处理人已不可用');const targetActor=await resolveUser(db,account,session);if(!isDeveloper(targetActor))throw new FeedbackApiError(409,'目标处理人已撤权');await authorizeCommit(db,session,targetActor,[]);}
    const previous=[...doc.handlerUserIds];doc.handlerUserIds=target?[target]:[];
    eventText=target?'支持负责人已'+(previous.length?'转派':'分派')+'工单给 '+(target===fresh.id?fresh.name:(await db.collection('users').findOne({_id:target as any},{session,projection:{username:1,displayName:1}}))?.displayName||target)+'。':'支持负责人已将工单移回未分派队列。';
    await notify(db,session,doc,[...doc.handlerUserIds,doc.reporterId],'assigned',eventId,at);
   }else if(input.action==='retest'){
    if(doc.status!=='retest'||!['resolved','processing'].includes(input.status||''))throw new FeedbackApiError(409,'仅待复测反馈可以确认解决或继续处理');
    nextStatus=input.status!;eventText=text||(nextStatus==='resolved'?'员工复测确认：已解决。':'员工复测确认：问题仍在，继续处理。');
   }else if(input.action==='dispatch'){
    const recipients=await currentFeedbackRecipients(db,doc,session);
    eventText=recipients.length?'员工重新通知已授权处理人员。':'员工请求重新通知；当前尚未配置有效处理人员，反馈已保留。';
    await notify(db,session,doc,recipients,'dispatched',eventId,at);
   }else {
    if(input.status!==undefined&&!['processing','retest','resolved'].includes(input.status))throw new FeedbackApiError(400,'请选择有效处理状态');
    if(input.action==='status'&&!input.status)throw new FeedbackApiError(400,'请选择处理状态');
    nextStatus=input.status||(handling&&doc.status==='pending'?'processing':doc.status);
    eventText=text||(nextStatus==='retest'?'开发人员已更新为待复测。':nextStatus==='resolved'?'开发人员已确认处理完成并结案。':'开发人员已开始处理。');
   }
   const before=doc.status;doc.status=nextStatus;doc.updatedAt=at;doc.version++;
   const saved=await collection.replaceOne({_id:id,version:input.version},doc,{session});if(!saved.matchedCount)throw new FeedbackApiError(409,'反馈已有新进展，请刷新核对后重试');
   await db.collection<ReplyDocument>(feedbackCollections.replies).insertOne({_id:eventId,feedbackId:id,kind:input.action==='reply'?'human':'status',text:eventText,actorId:fresh.id,actorName:fresh.name,createdAt:at,requestHash,resultVersion:doc.version},{session});
   if(!['dispatch','assign','claim'].includes(input.action)){
    const legal=own?await legalFeedbackHandlers(db,session):[];
    await notify(db,session,doc,own?doc.handlerUserIds.filter(recipient=>legal.includes(recipient)):[doc.reporterId],input.action,eventId,at);
   }
   await audit(db,session,fresh,'feedback.'+input.action,id,{before,after:doc.status,version:doc.version,replyId:eventId,handlerCount:doc.handlerUserIds.length});
   return {...await detail(db,doc,fresh,session),replayed:false};
  });
 }catch(error:any){if(error?.code===11000&&attempt<2)continue;throw error;}
 throw new FeedbackApiError(503,'更新暂不可用，请稍后重试');
}

export async function feedbackScreenshot(user:AuthorizedActor,id:string){
 feedbackId(id);return transaction(user,async(db,session,fresh)=>{
  const doc=await db.collection<FeedbackDocument>(feedbackCollections.feedback).findOne({_id:id},{session});requireReadable(fresh,doc);
  const image=await db.collection(feedbackCollections.attachments).findOne({_id:id as any,feedbackId:id},{session});
  if(!image||!doc.hasScreenshot||image.mimeType!=='image/png'||!(image.data instanceof Binary))throw new FeedbackApiError(404,'截图不存在');
  const bytes=Buffer.from(image.data.value());if(bytes.length>5*1024*1024||hash(bytes)!==image.sha256)throw new FeedbackApiError(503,'截图校验失败，请联系处理人员');
  await audit(db,session,fresh,'feedback.screenshot.read',id,{hasScreenshot:true});return bytes;
 });
}

async function notificationState(db:Db,user:AuthorizedActor,session?:ClientSession){
 active(user);const all=await db.collection<NotificationDocument>(feedbackCollections.notifications).find({recipientId:user.id},{session}).sort({createdAt:-1,_id:1}).toArray();
 const ids=[...new Set(all.map(n=>n.feedbackId))],docs=ids.length?await db.collection<FeedbackDocument>(feedbackCollections.feedback).find({_id:{$in:ids}},{session}).toArray():[],byId=new Map(docs.map(doc=>[doc._id,doc]));
 const allowed=all.filter(n=>{const doc=byId.get(n.feedbackId);return !!doc&&readable(user,doc);});
 const ordered=[...allowed.filter(n=>!n.readAt),...allowed.filter(n=>n.readAt)];
 return {notifications:ordered.slice(0,100).map(n=>({id:n._id,feedbackId:n.feedbackId,requestId:n.requestId,kind:n.kind,createdAt:n.createdAt.toISOString(),readAt:n.readAt?.toISOString()||null})),unreadCount:allowed.filter(n=>!n.readAt).length,me:{id:user.id}};
}
export async function listFeedbackNotifications(user:AuthorizedActor){return notificationState(await getDb(),user);}
export async function markFeedbackNotificationsRead(user:AuthorizedActor,ids:string[]){
 if(!Array.isArray(ids)||ids.length>100||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))throw new FeedbackApiError(400,'通知标识无效');
 return transaction(user,async(db,session,fresh)=>{
  const unique=[...new Set(ids)],selected=unique.length?await db.collection<NotificationDocument>(feedbackCollections.notifications).find({_id:{$in:unique},recipientId:fresh.id},{session}).toArray():[];
  if(selected.length!==unique.length)throw new FeedbackApiError(404,'通知不存在');
  const threads=selected.length?await db.collection<FeedbackDocument>(feedbackCollections.feedback).find({_id:{$in:[...new Set(selected.map(n=>n.feedbackId))]}},{session}).toArray():[],allowed=new Set(threads.filter(doc=>readable(fresh,doc)).map(doc=>doc._id));
  if(selected.some(n=>!allowed.has(n.feedbackId)))throw new FeedbackApiError(404,'通知不存在');
  const result=unique.length?await db.collection<NotificationDocument>(feedbackCollections.notifications).updateMany({_id:{$in:unique},recipientId:fresh.id,readAt:null},{$set:{readAt:new Date()}},{session}):null;
  if(result?.modifiedCount)await audit(db,session,fresh,'feedback.notifications.read',fresh.id,{ids:unique,count:result.modifiedCount});
  return notificationState(db,fresh,session);
 });
}
