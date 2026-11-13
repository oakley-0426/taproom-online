import type {Db} from 'mongodb';
import {readBoundedJson,RequestInputError} from '@/lib/request-security';
import {actor,sameOrigin} from '@/lib/auth';
import {authorizedTransaction,PermissionError} from '@/lib/authorization';
import {can,hasAdministratorAccess} from '@/lib/permissions';
import {listDailyReportChats} from '@/lib/daily-report-feishu-client';
import {listDailyReportDeliveries,retryDailyReportDelivery} from '@/lib/daily-report-delivery';
import {getDb} from '@/scripts/mongo.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type Settings={_id:string;enabled:boolean;chatId:string;version:number};
const initial:Settings={_id:'feishu',enabled:false,chatId:'',version:0};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
class Conflict extends Error {}
function failure(error:unknown){
  if(error instanceof RequestInputError)return reply({message:error.message},error.status);
  if(error instanceof PermissionError)return reply({message:error.message},403);
  if(error instanceof Conflict || (error as {code?:number})?.code===11000)return reply({message:'记录已更新，请重新读取后核对'},409);
  return reply({message:'暂时无法处理群通知，请稍后重试'},503);
}

export async function GET(request:Request){
  try{
    const user=await actor(request);
    if(!user)return reply({message:'请先登录'},401);
    if(!can(user,'report.view'))throw new PermissionError();
    const mode=new URL(request.url).searchParams;
    const admin=hasAdministratorAccess(user);
    let result:unknown;
    if(mode.get('view')==='chats'){
      if(!admin)throw new PermissionError();
      const token=mode.get('pageToken')||'';
      if(token.length>4096)return reply({message:'分页参数无效'},400);
      try{result=await listDailyReportChats(token||undefined);}
      catch{return reply({message:'未能读取群列表。请检查飞书应用的群列表权限，或手动填写群 ID。'},502);}
    }else{
      const db:Db=await getDb();
      if(mode.get('view')==='deliveries')result={deliveries:await listDailyReportDeliveries(db)};
      else {
        const settings=await db.collection<Settings>('daily_report_settings').findOne({_id:'feishu'})??initial;
        result={enabled:settings.enabled,...(admin?{chatId:settings.chatId,version:settings.version}:{}),admin};
      }
    }
    const fresh=await actor(request);
    if(!fresh||fresh.authSessionId!==user.authSessionId||fresh.permissionVersion!==user.permissionVersion||!can(fresh,'report.view')||hasAdministratorAccess(fresh)!==admin)throw new PermissionError('登录或权限已变化，请重新读取');
    return reply(result);
  }catch(error){return failure(error);}
}

export async function POST(request:Request){
  try{
    const user=await actor(request);
    if(!user)return reply({message:'请先登录'},401);
    if(!sameOrigin(request)||!can(user,'report.view')||!hasAdministratorAccess(user))throw new PermissionError();
    const body=await readBoundedJson(request,2000);
    if(!body||body.userId!==user.id)return reply({message:'登录账号已变化，请刷新页面'},403);
    if(body.action==='retry'){
      const {reportId}=body;
      if(typeof reportId!=='string'||!reportId.length||reportId.length>120)return reply({message:'日报编号无效'},400);
      await authorizedTransaction(user,['report.view'],'dailyReport.delivery.retry',reportId,{},async(db,session,fresh)=>{
        if(!hasAdministratorAccess(fresh))throw new PermissionError();
        if(!await retryDailyReportDelivery(db,session,reportId))throw new Conflict();
      });
      return reply({message:'已重新加入发送队列'});
    }
    const {enabled,version}=body, chatId=typeof body.chatId==='string'?body.chatId.trim():'';
    if(body.action!=='save'||typeof enabled!=='boolean'||typeof body.chatId!=='string'||typeof version!=='number'||!Number.isSafeInteger(version)||version<0||
      ((chatId||enabled)&&!/^oc_[A-Za-z0-9_-]{1,120}$/.test(chatId)))return reply({message:'请填写有效的飞书群 ID（oc_ 开头）并核对设置'},400);
    const savedVersion=await authorizedTransaction(user,['report.view'],'dailyReport.settings','feishu',{enabled},async(db,session,fresh)=>{
      if(!hasAdministratorAccess(fresh))throw new PermissionError();
      const settings=db.collection<Settings>('daily_report_settings');
      const prior=await settings.findOne({_id:'feishu'},{session})??initial;
      if(prior.version!==version)throw new Conflict();
      if(prior.enabled===enabled&&prior.chatId===chatId)return version;
      const saved=await settings.updateOne({_id:'feishu',version},{$set:{enabled,chatId},$inc:{version:1}},{session,upsert:version===0});
      if(!saved.matchedCount&&!saved.upsertedCount)throw new Conflict();
      return version+1;
    });
    return reply({enabled,chatId,version:savedVersion,admin:true});
  }catch(error){return failure(error);}
}
