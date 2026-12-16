import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Db,MongoClient} from 'mongodb';

assert(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname));
const database='taproom_report_delivery_'+randomUUID().replaceAll('-','');
process.env.MONGODB_DB=database;
const {getDb,getClient}=await import('../scripts/mongo.mjs');
const {initializeStore,readStore}=await import('../db/store');
const {createSession,cookieName}=await import('../lib/auth');
const {GET,POST}=await import('../app/api/store/route');
const {deliverNextDailyReport,listDailyReportDeliveries,retryDailyReportDelivery}=await import('../lib/daily-report-delivery');
const db:Db=await getDb(),client:MongoClient=await getClient();
const cfg=db.collection<{_id:string;enabled:boolean;chatId:string;version:number}>('daily_report_settings');
const queue=db.collection<{_id:string;status:string;createdAt:Date;firstAttemptAt:Date;dueAt:Date}>('daily_report_deliveries');
const restore=db.collection<{_id:string;status:string;verifiedAt?:Date}>('restore_status');
const chatId='oc_00000000000000000000000000000001';
let cookie='';
async function call(type:string,payload:object,key=randomUUID(),revision?:number){
  const response=await POST(new Request('http://localhost/api/store',{method:'POST',
    headers:{origin:'http://localhost',cookie,'Idempotency-Key':key},
    body:JSON.stringify({type,payload,revision:revision??(await readStore('admin')).revision})}));
  const body=await response.json();
  assert.equal(response.status,200,body.message);
  return body.result;
}
const messages:Array<{chat:string;image:Buffer;uuid:string}>=[];
const send=async(chat:string,image:Buffer,uuid:string)=>{messages.push({chat,image,uuid});};
try{
  await initializeStore();
  await db.collection('users').insertOne({_id:'admin' as any,username:'synthetic-owner',role:'admin',passwordVersion:0});
  cookie=cookieName+'='+await createSession('admin');
  const {businessDay:day}= (await readStore('admin')).state;
  const reopen=()=>call('reopen',{day,confirmed:true});
  const reclose=async()=>{await reopen();return (await call('close',{day,confirmed:true})).reportId as string;};
  const retry=(id:string)=>client.withSession(session=>session.withTransaction(()=>retryDailyReportDelivery(db,session,id)));

  const initialRevision=(await readStore('admin')).revision;
  const unconfirmed=await POST(new Request('http://localhost/api/store',{method:'POST',
    headers:{origin:'http://localhost',cookie,'Idempotency-Key':randomUUID()},
    body:JSON.stringify({type:'close',payload:{day},revision:initialRevision})}));
  assert.equal(unconfirmed.status,400);
  assert(!(await readStore('admin')).state.closedDays.includes(day));
  await call('close',{day,confirmed:true});
  assert.equal(await queue.countDocuments(),0,'an unconfigured close saves its report');
  await cfg.insertOne({_id:'feishu',enabled:true,chatId,version:1});
  await reopen();
  const key=randomUUID(),revision=(await readStore('admin')).revision;
  const {reportId}=await call('close',{day,confirmed:true},key,revision);
  assert.equal((await call('close',{day,confirmed:true},key,revision)).reportId,reportId);
  const original=(await readStore('admin')).state.reports.find(row=>row.id===reportId)!;
  assert(original.salesSnapshot);
  await reopen();
  const updated=await call('close',{day,regenerate:true,reason:'合成更新'});
  const state=(await readStore('admin')).state;
  assert(!state.closedDays.includes(day),'更新后重新读取仍是营业中');
  assert.deepEqual(state.reports.find(row=>row.id===reportId),original);
  assert(state.reports.find(row=>row.id===updated.reportId)?.text.includes('合成更新'));
  assert.equal(await queue.countDocuments(),1,'更新不会产生通知');
  const legacy=state.reports[0];
  const amountText='• 采购分次付款 · 样例 · 本次87.32元，累计123.45元';
  await db.collection('daily_reports').updateOne({_id:legacy.id as never},{$set:{text:legacy.text+'\n'+amountText},$unset:{publicText:''}});
  await db.collection('daily_reports').updateOne({_id:updated.reportId as never},{$set:{text:state.reports.at(-1)!.text+'\n'+amountText}});
  await db.collection('users').insertOne({_id:'clerk' as never,username:'synthetic-clerk',role:'staff',deny:['purchase.view'],allow:['report.view'],passwordVersion:0});
  const clerkCookie=cookieName+'='+await createSession('clerk');
  async function reportTexts(auth:string){
    const result=await GET(new Request('http://localhost/api/store',{headers:{cookie:auth}}));
    assert.equal(result.status,200);
    return (await result.json()).state.reports.map((row:{text:string})=>row.text);
  }
  const adminTexts=await reportTexts(cookie),clerkTexts=await reportTexts(clerkCookie);
  assert.equal(adminTexts.filter((text:string)=>text.includes('87.32')).length,2);
  assert.equal(clerkTexts.length,state.reports.length);
  assert(clerkTexts.every((text:string)=>!text.includes('87.32')&&!text.includes('123.45')));
  await call('close',{day,confirmed:true}); // Restore the closed state for subsequent reclose cases.
  await queue.deleteOne({_id:(await readStore('admin')).state.reports.at(-1)!.id});
  assert.equal(await queue.countDocuments(),1);
  assert.deepEqual((await Promise.all([deliverNextDailyReport(db,send),deliverNextDailyReport(db,send)])).sort(),[false,true]);
  assert.equal(messages.length,1);
  assert.equal(messages[0].image.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(messages[0].chat,chatId);
  assert.equal((await listDailyReportDeliveries(db))[0].status,'sent');
  assert.equal(await retry(reportId),false);

  const refused=await reclose();
  await deliverNextDailyReport(db,async()=>{throw Object.assign(Error('应用未获得发消息权限'),{deliveryUnknown:false});});
  assert.equal((await listDailyReportDeliveries(db))[0].canRetry,true);
  assert.equal(await retry(refused),true);
  assert.equal(await retry(refused),false);
  await deliverNextDailyReport(db,send);
  assert.equal((await listDailyReportDeliveries(db))[0].status,'sent');

  const interrupted=await reclose();
  const now=new Date(), attempted:string[]=[];
  await deliverNextDailyReport(db,async(_chat,_text,uuid)=>{attempted.push(uuid);throw Error('synthetic response lost');},now);
  await deliverNextDailyReport(db,async(_chat,_text,uuid)=>{attempted.push(uuid);},new Date(now.getTime()+60000));
  assert.equal(attempted.length,2);
  assert.equal(attempted[0],attempted[1]);
  assert.equal((await queue.findOne({_id:interrupted}))?.status,'sent');

  const expired=await reclose();
  await queue.updateOne({_id:expired},{$set:{status:'sending',firstAttemptAt:new Date(Date.now()-3600000),dueAt:new Date(0)}});
  const never=async()=>{throw new assert.AssertionError({message:'unexpected send'});};
  await deliverNextDailyReport(db,never);
  assert.equal((await queue.findOne({_id:expired}))?.status,'uncertain');
  assert.equal(await retry(expired),false);

  const changed=await reclose();
  await cfg.updateOne({_id:'feishu'},{$inc:{version:2}});
  await deliverNextDailyReport(db,never);
  assert.equal((await queue.findOne({_id:changed}))?.status,'failed');
  assert.equal(await retry(changed),false);
  const restored=await reclose();
  await restore.insertOne({_id:'main',status:'preparing'});
  assert.equal(await deliverNextDailyReport(db,never),false);
  assert.equal((await queue.findOne({_id:restored}))?.status,'pending');
  await restore.updateOne({_id:'main'},{$set:{status:'verified',verifiedAt:new Date()}});
  assert.equal(await deliverNextDailyReport(db,never),false);
  assert.equal((await queue.findOne({_id:restored}))?.status,'uncertain');
  assert.equal(await retry(restored),false);
  console.log('日报关店事务、幂等回放、补录、恢复营业、并发领取、失败重试、未知收件、群变更与备份恢复回归通过');
}finally{
  assert.equal(db.databaseName,database);
  await db.dropDatabase();
  await client.close();
}
