import {randomUUID} from 'node:crypto';
import type {Db} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import {readFeishuApprovalConfig} from './feishu-approval-client';
import {feishuApprovalPermissions,refreshArchivedPayment} from './feishu-approval-db';
import type {FeishuApprovalSource} from './feishu-approval-store-types';
import {requirePermissions,resolveUser} from './authorization';

const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function paymentCommentSlot(now:Date){
  const {year,month,day,hour,minute}=Object.fromEntries(calendar.formatToParts(now).map(part=>[part.type,part.value]));
  return (hour==='18'||hour==='22')&&minute==='00'?`${year}-${month}-${day}T${hour}:00+08:00`:null;
}
type Batch={_id:string;slot:string;runId:string;leaseUntil:Date;status:'running'|'completed'|'partial';cursor:string;scanned:number;failures:number;finishedAt?:Date};
const leaseMs=180000;
export async function runPaymentCommentSlot(now=new Date(),refresh=refreshArchivedPayment,config=readFeishuApprovalConfig().config){
  if(!config)return;
  const db:Db=await getDb(),runs=db.collection<Batch>('feishu_payment_comment_schedule'),id='payment-comments';
  const previous=await runs.findOne({_id:id});
  const due=paymentCommentSlot(now);
  const recover=previous?.status==='running'&&previous.leaseUntil<=now;
  if(!due&&!recover||previous?.slot===due&&!recover)return;
  const slot=due||previous!.slot,runId=randomUUID();
  const continuing=previous?.slot===slot;
  const batch:Batch={_id:id,slot,runId,leaseUntil:new Date(now.getTime()+leaseMs),status:'running',cursor:continuing?previous.cursor:'',scanned:continuing?previous.scanned:0,failures:continuing?previous.failures:0};
  if(previous){
    const claimed=await runs.replaceOne({_id:id,runId:previous.runId,slot:previous.slot,leaseUntil:previous.leaseUntil},batch);
    if(!claimed.modifiedCount)return;
  }else{
    try{await runs.insertOne(batch);}catch(error){if((error as {code?:number}).code===11000)return;throw error;}
  }
  const owned={_id:id,runId};
  try{
    const meta=await db.collection('store_meta').findOne({_id:'main' as any},{projection:{owner:1}});
    const owner=meta&&await db.collection('users').findOne({_id:meta.owner,disabled:{$ne:true}});
    if(!owner)throw new Error('门店后台运行账号不可用');
    const user=await resolveUser(db,owner);requirePermissions(user,feishuApprovalPermissions);
    const sources=db.collection<FeishuApprovalSource>('feishu_approval_sources');
    for(;;){
      const source=await sources.findOne({_id:{$gt:batch.cursor},kind:'payment',tenantKey:config.tenantKey,approvalCode:config.paymentApprovalCode},{sort:{_id:1}});
      if(!source)break;
      const renewed=await runs.updateOne(owned,{$set:{leaseUntil:new Date(Date.now()+leaseMs)}});
      if(!renewed.matchedCount)return;
      try{await refresh(user,source,config);}catch{batch.failures++;}
      batch.cursor=source._id;batch.scanned++;
      const saved=await runs.updateOne(owned,{$set:{cursor:batch.cursor,scanned:batch.scanned,failures:batch.failures}});
      if(!saved.matchedCount)return;
    }
    const status=batch.failures?'partial':'completed';
    await runs.updateOne(owned,{$set:{status,finishedAt:new Date()}});
    console.info('付款审批评论补抓',slot,status,batch.scanned,batch.failures);
    return {slot,status,scanned:batch.scanned,failures:batch.failures};
  }catch(error){
    await runs.updateOne(owned,{$set:{status:'partial',finishedAt:new Date()},$inc:{failures:1}});
    throw error;
  }
}
let started=false;
export function startPaymentCommentWorker(){
  if(started||process.env.APP_DEPLOYMENT_ENV!=='test'||!process.env.MONGODB_URI||!readFeishuApprovalConfig().config)return;
  started=true;
  let running=false;
  const tick=async()=>{
    if(running)return;
    running=true;
    try{await runPaymentCommentSlot();}catch{console.error('付款审批评论后台补抓失败，请核对测试站飞书配置和运行记录');}finally{running=false;}
  };
  void tick();
  const schedule=()=>{
    const timer=setTimeout(()=>{void tick();schedule();},60000-Date.now()%60000+200);
    timer.unref();
  };
  schedule();
}
