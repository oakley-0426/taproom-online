import {classifySale} from './youzan-product-match';
import {createHash} from 'node:crypto';
import type {ClientSession, Db} from 'mongodb';
import {authorizedTransaction,type AuthorizedActor} from './authorization';
import {mappingDayOrders,itemInMappingDay,mappingOnDay,salesMappingKey,mappingPermissions,type DayOrder,type MappingRecord} from './youzan-sales-mappings';
import type {YouzanRefund, YouzanSalesOrder, YouzanSaleItem} from './youzan-client';
import {SyncProblem,validReportDay} from './youzan-sync';

type Precision='second'|'minute';
type Entry={fingerprint:string;basis:string;recordedBy:string;recordedAt:string};
type TimeEntry=Entry&{orderedAt:string;precision:Precision};
type PourEntry=Entry&{poured:number};
export type LineEvidenceRecord={_id:string;kind:'lineEvidence';orderId:string;oid:string;version:number;time:TimeEntry|null;pour:PourEntry|null};
const digest=(parts:unknown)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const lineEvidenceKey=(tid:string,oid:string)=>digest([tid,oid]);
type Coverage=DayOrder['refundCoverage'];
export function lineEvidenceFingerprint(order:YouzanSalesOrder,item:YouzanSaleItem,refunds:YouzanRefund[],coverage?:Coverage){
  const time=digest([order.shopId,order.tid,item.oid,item.itemId??null,item.skuId??null,item.title,item.skuName??null,
    item.quantity,order.createdAt??null,item.orderedAt??null,item.timePrecision??null]);
  const related=refunds.filter(r=>r.tid===order.tid).map(r=>{
    const own=r.lines.filter(l=>l.oid===item.oid).map(l=>[l.oid,l.refundFen,l.quantity,l.pourEffect]);
    return !r.complete || own.length ? [r.refundId,r.status,r.complete,own] : null;
  }).filter(Boolean).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const pour=digest([time,order.status,order.refundState,related,
    !!coverage?.complete && coverage.orderUpdatedAt===order.updatedAt]);
  return {time,pour,combined:digest([time,pour])};
}
export function currentLineEvidence(record:LineEvidenceRecord|null|undefined,order:YouzanSalesOrder,item:YouzanSaleItem,refunds:YouzanRefund[],coverage?:Coverage){
  if(!record || record._id!=='evidence/'+lineEvidenceKey(order.tid,item.oid))return null;
  const f=lineEvidenceFingerprint(order,item,refunds,coverage);
  const t=record.time?.fingerprint===f.time?record.time:null, p=record.pour?.fingerprint===f.pour?record.pour:null;
  if(!t&&!p)return null;
  return {orderedAt:t?.orderedAt??null,precision:t?.precision??null,poured:p?.poured??null,
    basis:[...new Set([t?.basis,p?.basis].filter(Boolean))].join('；')};
}
const isStamp=(value:unknown):value is string=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value))return false;
  const ms=Date.parse(value.replace(' ','T')+'+08:00');
  return Number.isFinite(ms)&&new Date(ms+28800000).toISOString().slice(0,19).replace('T',' ')===value;
};
type Command={day:string;key:string;version:number;fingerprint:string;orderedAt:string|null;precision:Precision|null;poured:number|null;basis:string;clear:boolean};
export function evidenceCommand(value:unknown):Command{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new SyncProblem(400,'请提交已核实的订单明细。');
  const o=value as Record<string,unknown>,{day,key,version,fingerprint}=o;
  const orderedAt=o.orderedAt??null,precision=o.precision??null,poured=o.poured??null,clear=o.clear===true;
  const basis=typeof o.basis==='string'?o.basis.trim():'';
  if(Object.keys(o).some(k=>!['day','key','version','fingerprint','orderedAt','precision','poured','basis','singleEvent','clear'].includes(k))||
    typeof day!=='string'||!validReportDay(day)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||
    typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint)||typeof version!=='number'||!Number.isSafeInteger(version)||version<0||
    basis.length<2||basis.length>180||/[\u0000-\u001f\u007f]/.test(basis)||
    (orderedAt!==null&&(!isStamp(orderedAt)||!['second','minute'].includes(String(precision))||o.singleEvent!==true||
      precision==='minute'&&!orderedAt.endsWith(':00')))||(orderedAt===null&&precision!==null)||
    (poured!==null&&(typeof poured!=='number'||!Number.isSafeInteger(poured)||poured<0))||
    (clear?(orderedAt!==null||poured!==null):(orderedAt===null&&poured===null)))
    throw new SyncProblem(400,'请提供可核实的时间或杯数和简短依据；记录时间须确认这是一笔点酒。');
  return {day,key,version,fingerprint,orderedAt,precision:precision as Precision|null,poured,basis,clear};
}
async function evidenceRows(db:Db,day:string,session?:ClientSession){
  const {orders,window}=await mappingDayOrders(db,day,session);
  const ids=[...orders.keys()];
  const allRefunds=await db.collection<{kind:string;refund:YouzanRefund}>('youzan_sales_records').find(
    {kind:'refund','refund.tid':{$in:ids}},{projection:{refund:1},session}).toArray();
  const records=await db.collection<LineEvidenceRecord>('youzan_sales_records').find({kind:'lineEvidence',orderId:{$in:ids}},{session}).toArray();
  const byId=new Map(records.map(r=>[r._id,r]));
  const mapIds=new Set<string>();
  for(const {order} of orders.values())for(const item of order.items){
    const key=salesMappingKey(item.itemId,item.skuId);if(key)mapIds.add('mapping/'+key);
  }
  const mappings=await db.collection<MappingRecord>('youzan_sales_records').find({kind:'mapping',_id:{$in:[...mapIds]}},{session}).toArray();
  const byProduct=new Map(mappings.map(m=>[m._id,m]));
  const result=[];
  for(const {order,refundCoverage} of orders.values()){
    const refunds=allRefunds.filter(r=>r.refund.tid===order.tid).map(r=>r.refund);
    for(const item of order.items){
      if(!itemInMappingDay(order,item,window))continue;
      const key=lineEvidenceKey(order.tid,item.oid),record=byId.get('evidence/'+key);
      const mappingKey=!item.skuId&&item.skuName?null:salesMappingKey(item.itemId,item.skuId);
      const mapping=mappingKey?mappingOnDay(byProduct.get('mapping/'+mappingKey),day):null;
      if(classifySale([],item.title,item.skuName??'',mapping).nonDraft)continue;
      const needsTime=!(isStamp(item.orderedAt)&&(item.timePrecision==='second'||item.timePrecision==='minute'));
      const complete=!!refundCoverage?.complete&&refundCoverage.orderUpdatedAt===order.updatedAt;
      const needsPoured=['TRADE_CLOSED','TRADE_CLOSE'].includes(order.status)||
        (order.refundState!==null&&order.refundState!==0&&!complete)||
        refunds.some(r=>r.status==='SUCCESS'&&(!r.complete||r.lines.some(l=>l.oid===item.oid)));
      if(!needsPoured&&!record)continue;
      const fingerprints=lineEvidenceFingerprint(order,item,refunds,refundCoverage);
      const existing=currentLineEvidence(record,order,item,refunds,refundCoverage);
      const view={key,createdAt:order.createdAt??null,paidAt:order.paidAt,orderId:order.tid,lineId:item.oid,title:item.title,sku:item.skuName??'',quantity:item.quantity,
        version:record?.version??0,fingerprint:fingerprints.combined,needsTime,needsPoured,existing,
        stale:!!(record?.time&&record.time.fingerprint!==fingerprints.time||record?.pour&&record.pour.fingerprint!==fingerprints.pour)};
      result.push({record,fingerprints,order,item,view,window});
    }
  }
  return result;
}
export async function readLineEvidence(db:Db,day:string){
  return {day,lines:(await evidenceRows(db,day)).map(r=>r.view)};
}
export async function writeLineEvidence(user:AuthorizedActor,cmd:Command){
  try{
    return await authorizedTransaction(user,mappingPermissions,'youzan.sales.lineEvidence',cmd.key,{day:cmd.day,clear:cmd.clear,hasTime:!!cmd.orderedAt,hasPoured:cmd.poured!==null},async(db,session)=>{
      const row=(await evidenceRows(db,cmd.day,session)).find(r=>r.view.key===cmd.key);
      if(!row||row.view.fingerprint!==cmd.fingerprint||row.view.version!==cmd.version)throw new SyncProblem(409,'订单、退款或核对记录已变化，请刷新后核对。');
      if(cmd.orderedAt){
        const lo=Date.parse(cmd.orderedAt.replace(' ','T')+'+08:00'),hi=lo+(cmd.precision==='minute'?60000:1000);
        const created=row.order.createdAt?Date.parse(row.order.createdAt.replace(' ','T')+'+08:00'):-Infinity;
        const updated=Date.parse(row.order.updatedAt.replace(' ','T')+'+08:00');
        if(!row.view.needsTime||hi<=created||lo>updated+999||lo>Date.now())throw new SyncProblem(400,'核对时间与原订单证据冲突，请检查时区、精度和点酒时刻。');
      }
      if(cmd.poured!==null&&(!row.view.needsPoured||cmd.poured>row.item.quantity))throw new SyncProblem(400,'请核对售后明细和实际出杯数。');
      if(cmd.clear && !row.record)throw new SyncProblem(409,'当前没有可撤销的核对记录。');
      const stamp={basis:cmd.basis,recordedAt:new Date().toISOString(),recordedBy:user.id};
      const record:LineEvidenceRecord={_id:'evidence/'+cmd.key,kind:'lineEvidence',orderId:row.order.tid,oid:row.item.oid,version:cmd.version+1,
        time:cmd.clear?null:cmd.orderedAt&&cmd.precision?{...stamp,orderedAt:cmd.orderedAt,precision:cmd.precision,fingerprint:row.fingerprints.time}:row.record?.time??null,
        pour:cmd.clear?null:cmd.poured!==null?{...stamp,poured:cmd.poured,fingerprint:row.fingerprints.pour}:row.record?.pour??null};
      const col=db.collection<LineEvidenceRecord>('youzan_sales_records');
      if(row.record){
        const saved=await col.replaceOne({_id:record._id,version:cmd.version},record,{session});
        if(saved.matchedCount!==1)throw new SyncProblem(409,'核对记录已变化，请刷新。');
      }else await col.insertOne(record,{session});
      return {day:cmd.day,key:cmd.key,version:record.version};
    });
  }catch(error){
    if((error as {code?:number})?.code===11000)throw new SyncProblem(409,'该明细已有新的核对记录，请刷新。');
    throw error;
  }
}
