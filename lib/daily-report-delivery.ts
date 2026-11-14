import {randomUUID} from 'node:crypto';
import type {ClientSession, Db} from 'mongodb';
import type {Report} from './domain';
import {getDb} from '../scripts/mongo.mjs';
import {dailyBoardImage} from './daily-board-image';
import {sendDailyReportMessage} from './daily-report-feishu-client';

type Status = 'pending' | 'sending' | 'sent' | 'failed' | 'uncertain';
type Settings = {_id:string; chatId:string; enabled:boolean; version?:number};
type Delivery = {
  _id:string; day:string; version:number; createdAt:Date; chatId:string; settingsVersion:number;
  status:Status; detail:string; uuid:string; dueAt:Date; firstAttemptAt?:Date;
  lease?:string; ambiguous?:boolean; stopped?:boolean;
};
const deliveries=(db:Db)=>db.collection<Delivery>('daily_report_deliveries');
const settings=(db:Db,session?:ClientSession)=>db.collection<Settings>('daily_report_settings').findOne({_id:'feishu'},{session});
const matches=(job:Delivery,config:Settings|null)=>!!config?.enabled && job.chatId===config.chatId && job.settingsVersion===(config.version??0);
const changed='群通知已关闭或接收群设置已变更，本次任务已停止。';
const unknown='飞书收件结果待核对，请查看原群消息。';
const recoveryWindow=4*60_000;
const leaseTime=45_000;

export async function enqueueDailyReportDelivery(db:Db,session:ClientSession,report:Report){
  const config=await settings(db,session);
  if(!config?.enabled||!config.chatId)return;
  const now=new Date();
  await deliveries(db).updateOne({_id:report.id},{$setOnInsert:{
    day:report.day,version:report.version,createdAt:now,chatId:config.chatId,settingsVersion:config.version??0,
    status:'pending',detail:'等待发送',dueAt:now,uuid:randomUUID()
  }},{upsert:true,session});
}

export async function listDailyReportDeliveries(db:Db){
  const [rows,config]=await Promise.all([deliveries(db).find().sort({createdAt:-1}).limit(20).toArray(),settings(db)]);
  return rows.map(job=>{
    const obsolete=(job.status==='failed'||job.status==='pending')&&!matches(job,config);
    return {reportId:job._id,day:job.day,version:job.version,
      status:obsolete?(job.ambiguous?'uncertain':'failed'):job.status,
      detail:obsolete?(job.ambiguous?unknown:changed):job.detail,
      canRetry:job.status==='failed'&&!job.stopped&&!obsolete};
  });
}

export async function retryDailyReportDelivery(db:Db,session:ClientSession,reportId:string){
  const config=await settings(db,session);
  if(!config?.enabled)return false;
  const result=await deliveries(db).updateOne({_id:reportId,status:'failed',stopped:{$ne:true},
    chatId:config.chatId,settingsVersion:config.version??0,ambiguous:{$ne:true}},{
    $set:{status:'pending',dueAt:new Date(),detail:'已安排重试'},$unset:{firstAttemptAt:'',lease:''}
  },{session});
  return result.modifiedCount===1;
}

/** Persist a lease before contacting Feishu. An expired lease may have already delivered. */
export async function deliverNextDailyReport(db:Db,send=sendDailyReportMessage,now=new Date()){
  const queue=deliveries(db);
  const restore=await db.collection<{_id:string;status:string;verifiedAt?:Date}>('restore_status').findOne({_id:'main'});
  if(restore){
    if(restore.status!=='verified'||!(restore.verifiedAt instanceof Date))return false;
    await queue.updateMany({status:{$in:['pending','sending','failed']},createdAt:{$lte:restore.verifiedAt}},{$set:{
      status:'uncertain',detail:'此任务来自已恢复的备份，请在原群核对投递记录。',stopped:true
    },$unset:{lease:''}});
  }
  const lease=randomUUID(),dueAt=new Date(now.getTime()+leaseTime);
  const job=await queue.findOneAndUpdate({status:{$in:['pending','sending']},dueAt:{$lte:now}},
    [{$set:{status:'sending',lease,dueAt,detail:'正在发送',
      firstAttemptAt:{$ifNull:['$firstAttemptAt',now]},
      ambiguous:{$or:[{$eq:['$status','sending']},{$eq:['$ambiguous',true]}]}
    }}],{sort:{dueAt:1},returnDocument:'after'});
  if(!job)return false;
  const owned={_id:job._id,lease};
  const finish=async(status:Status,detail:string,stopped=false)=>{
    await queue.updateOne(owned,{$set:{status,detail,stopped},$unset:{lease:''}});
  };
  if(job.ambiguous && now.getTime()-job.firstAttemptAt!.getTime()>=recoveryWindow){
    await finish('uncertain',unknown,true);
    return true;
  }
  const report=await db.collection<Report & {_id:string}>('daily_reports').findOne({_id:job._id},{projection:{day:1,version:1,text:1,boardSnapshot:1}});
  if(!report?.text){
    await finish(job.ambiguous?'uncertain':'failed',job.ambiguous?unknown:'未找到对应版本的日报正文，请核对营业日报。',true);
    return true;
  }
  if(!matches(job,await settings(db))){
    await finish(job.ambiguous?'uncertain':'failed',job.ambiguous?unknown:changed,true);
    return true;
  }
  let image:Buffer;
  try{image=await dailyBoardImage(report);}
  catch{
    await finish(job.ambiguous?'uncertain':'failed',job.ambiguous?unknown:'无法生成本版酒板截图，请核对日报快照后重试。');
    return true;
  }
  if(!matches(job,await settings(db))){
    await finish(job.ambiguous?'uncertain':'failed',job.ambiguous?unknown:changed,true);
    return true;
  }
  try{
    await send(job.chatId,image,job.uuid);
  }catch(error){
    const provider=error as {deliveryUnknown?:boolean;message?:string}|null;
    if(!job.ambiguous && provider?.deliveryUnknown===false){
      await finish('failed',provider.message||'飞书拒绝发送，请核对群及应用权限。');
    }else if(now.getTime()+leaseTime-job.firstAttemptAt!.getTime()<recoveryWindow){
      await queue.updateOne(owned,{$set:{status:'pending',detail:'正在核对飞书收件结果',ambiguous:true,dueAt},$unset:{lease:''}});
    }else{
      await finish('uncertain',unknown,true);
    }
    return true;
  }
  await finish('sent','飞书已确认收件。');
  return true;
}

let started=false;
export function startDailyReportDeliveryWorker(){
  if(started||!process.env.MONGODB_URI)return;
  started=true;
  let busy=false;
  const tick=async()=>{
    if(busy)return;
    busy=true;
    try{await deliverNextDailyReport(await getDb());}
    catch{console.error('读取或保存营业日报发送状态失败，将继续检查待发任务');}
    finally{busy=false;}
  };
  const interval=setInterval(()=>{void tick();},5000);
  interval.unref();
}
