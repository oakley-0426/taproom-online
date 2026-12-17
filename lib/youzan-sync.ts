import {attachOrderOperators} from './youzan-operators';
import {randomUUID} from 'node:crypto';
import type {ClientSession, Db} from 'mongodb';
import {authorizedTransaction, PermissionError, type AuthorizedActor} from './authorization';
import {reportYouzanFailure,fetchYouzanPaidOrders, isYouzanConfigured, type YouzanOrder} from './youzan-client';
import {fixedYouzanWindow,outsideYouzanWindow,YOUZAN_WINDOW_POLICY} from './store-business-hours';
import {syncYouzanSalesDay} from './youzan-sales-sync';
import {getClient} from '../scripts/mongo.mjs';

const OFFSET = 8 * 3_600_000;
const shanghai = (ms: number) => new Date(ms + OFFSET).toISOString().slice(0,19).replace('T',' ');
const midnight = (day: string) => Date.parse(day + 'T00:00:00+08:00');

export class SyncProblem extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function validReportDay(day: string, now = Date.now()) {
  const time = midnight(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(time) &&
    shanghai(time).slice(0,10) === day && day <= shanghai(now).slice(0,10);
}
export const paymentWindow=fixedYouzanWindow;
type Window = {start:string;end:string;basis:string;phase:'upcoming'|'open'|'closed';policy:string};
type Header = {_id:string;shopId:string;syncedAt:string;orderCount:number;paymentFen:number;recentWindow:boolean;window:Window;reportEnd:string};
type Row = {_id:string;day:string;order:YouzanOrder};
type Lock = {_id:string;owner:string;until:Date};

export async function youzanReportWindow(_db:Db,day:string,now:number) {return paymentWindow(day,now);}
export async function readYouzanDay(db:Db,day:string,canViewEmployees=false) {
  const configured=await isYouzanConfigured();
  const session=(await getClient()).startSession();
  try {
    return await session.withTransaction(async()=>{
      const header=await db.collection<Header>('youzan_report_days').findOne({_id:day},{session});
      const current=paymentWindow(day);
      if(!header || header.window?.policy!==YOUZAN_WINDOW_POLICY)
        return {day,configured,window:current,report:null,...(header?{legacyWindow:{start:header.window?.start,end:header.window?.end,syncedAt:header.syncedAt}}:{})};
      const rows=await db.collection<Row>('youzan_report_orders').find({_id:{$gte:day+'/',$lt:day+'0'}},{session}).sort({'order.paidAt':-1,_id:1}).toArray();
      const {syncedAt,orderCount,paymentFen,recentWindow,window}=header;
      const outside=await db.collection<OutsideHeader>('youzan_report_days').findOne({_id:'offhours/'+day},{session});
      const outsideHours=outside?{start:outside.start,end:outside.end,orderCount:outside.orderCount,paymentFen:outside.paymentFen}:undefined;
      const orders=rows.map(row=>row.order);
      const visible=canViewEmployees&&orders.length?await attachOrderOperators(db,session,orders):orders;
      return {day,configured,window:{...window,phase:current.phase,basis:current.basis},report:{syncedAt,orderCount,paymentFen,recentWindow,outsideHours,orders:visible}};
    },{readConcern:{level:'snapshot'}});
  } finally {await session.endSession();}
}
export async function syncYouzanDay(db:Db,day:string,user?:AuthorizedActor) {
  if(!validReportDay(day)) throw new SyncProblem(400,'请选择有效且已开始的日期。');
  if(!await isYouzanConfigured()) throw new SyncProblem(409,'尚未配置有赞，请管理员先运行有赞订单配置工具。');
  const locks=db.collection<Lock>('youzan_sync_locks');
  const now=Date.now(), owner=randomUUID();
  try {
    await locks.updateOne({_id:day,until:{$lte:new Date(now)}},{$set:{owner,until:new Date(now+15*60_000)}},{upsert:true});
  } catch(error) {
    if ((error as {code?:number}).code===11000) throw new SyncProblem(409,'该营业日正在同步，请稍后重新读取。');
    throw error;
  }
  try {
    const window=await youzanReportWindow(db,day,now);
    // Reporting sources commit independently. A closed daytime snapshot can be reused for automatic ticks.
    let offhours:'ok'|'failed'='ok';
    try {await syncOffHours(db,day,now,user);} catch(error) {
      if(error instanceof PermissionError) throw error;
      reportYouzanFailure('offhours',error);
      offhours='failed';
    }
    if(window.phase==='upcoming') return {orders:'upcoming',refunds:'upcoming',offhours} as const;
    const result=await fetchYouzanPaidOrders({start:window.start,end:window.end,now:new Date(now)});
    const orders=result.orders;
    const paymentFen=orders.reduce((sum,order)=>sum+order.paymentFen,0);
    if (!Number.isSafeInteger(paymentFen)) throw new SyncProblem(502,'付款合计超出可用范围。');
    const header:Header={_id:day,shopId:result.shopId,syncedAt:new Date().toISOString(),orderCount:orders.length,
      paymentFen,window,reportEnd:window.end,recentWindow:result.recentWindow};
    const write=async(database:Db,session:ClientSession)=>{
      const fence=await locks.deleteOne({_id:day,owner},{session});
      if(!fence.deletedCount) throw new SyncProblem(409,'同步已被新的任务接管，请刷新。');
      const collection=database.collection<Row>('youzan_report_orders');
      await collection.deleteMany({_id:{$gte:day+'/',$lt:day+'0'}},{session});
      if(orders.length) await collection.insertMany(orders.map(order=>({_id:day+'/'+order.tid,day,order})),{session});
      await database.collection<Header>('youzan_report_days').replaceOne({_id:day},header,{upsert:true,session});
    };
    if(user) await authorizedTransaction(user,['report.view','report.update'],'youzan.orders.sync',day,{count:orders.length},write);
    else {
      const session=(await getClient()).startSession();
      try {await session.withTransaction(()=>write(db,session));} finally {await session.endSession();}
    }
    // Transactions use the actual capture time, while active reads stop before the provider indexing lag.
    const cutoff=paymentWindow(day,now-60_000);
    const salesWindow=!user && window.phase==='open' && cutoff.phase==='open'?cutoff:window;
    return {...await syncYouzanSalesDay(db,day,salesWindow,new Date(now),user),offhours};
  } finally {await locks.deleteOne({_id:day,owner});}
}

type OutsideHeader={_id:string;start:string;end:string;orderCount:number;paymentFen:number;syncedAt:string};
async function syncOffHours(db:Db,day:string,now:number,user?:AuthorizedActor) {
  const window=outsideYouzanWindow(day,now);
  if(!window.started) return;
  const key='offhours/'+day, headers=db.collection<OutsideHeader>('youzan_report_days');
  const prior=await headers.findOne({_id:key});
  if(!user && prior?.end===window.end && Date.parse(prior.syncedAt)>=Date.parse(window.end.replace(' ','T')+'+08:00')+30_000) return;
  const {orders}=await fetchYouzanPaidOrders({start:window.start,end:window.end,now:new Date(now)});
  const paymentFen=orders.reduce((sum,order)=>sum+order.paymentFen,0);
  if(!Number.isSafeInteger(paymentFen)) throw new SyncProblem(502,'营业外付款合计超出可用范围。');
  const syncedAt=new Date(now).toISOString();
  const write=async(database:Db,session:ClientSession)=>{
    const head=database.collection<OutsideHeader>('youzan_report_days');
    const existing=await head.findOne({_id:key},{session});
    if(existing && existing.syncedAt>syncedAt) return;
    const rows=database.collection<Row>('youzan_report_orders');
    await rows.deleteMany({day:key},{session});
    if(orders.length) await rows.insertMany(orders.map(order=>({_id:key+'/'+order.tid,day:key,order})),{session});
    await head.replaceOne({_id:key},{start:window.start,end:window.end,orderCount:orders.length,paymentFen,syncedAt},{upsert:true,session});
  };
  if(user) await authorizedTransaction(user,['report.view','report.update'],'youzan.offhours.sync',day,{count:orders.length},write);
  else {
    const session=(await getClient()).startSession();
    try {await session.withTransaction(()=>write(db,session));} finally {await session.endSession();}
  }
}
export async function readYouzanOffHours(db:Db,day:string,canViewEmployees=false) {
  const key='offhours/'+day,window=outsideYouzanWindow(day);
  const session=(await getClient()).startSession();
  try {return await session.withTransaction(async()=>{
    const head=await db.collection<OutsideHeader>('youzan_report_days').findOne({_id:key},{session});
    if(!head)return {day,start:window.start,end:window.end,report:null};
    const rows=await db.collection<Row>('youzan_report_orders').find({day:key},{session}).sort({'order.paidAt':-1,_id:1}).toArray();
    const orders=rows.map(r=>r.order);
    return {day,start:head.start,end:head.end,report:{syncedAt:head.syncedAt,orderCount:head.orderCount,paymentFen:head.paymentFen,
      orders:canViewEmployees?await attachOrderOperators(db,session,orders):orders}};
  },{readConcern:{level:'snapshot'}});} finally {await session.endSession();}
}
