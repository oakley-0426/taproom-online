import type {BaseLine} from './order-base-edit';
import {command,type Store} from './domain';
import type {AuthorizedActor} from './authorization';
import type {PurchaseOrderGroup} from './purchase-orders';

type Target={orderId:string;revision:number;actorId:string};
export type OrderReceipt=Target&{action:'receive';mode:'all'|'selected';purchaseIds:string[];arrived?:string;correctionReason?:string};
export type LineUpdate=Target&{action:'editLine';line:Omit<BaseLine,'remove'>};
export type OrderAction=OrderReceipt|LineUpdate;
const exact=(value:unknown,fields:string[])=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>fields.includes(k));
const id=(v:unknown)=>typeof v==='string'&&!!v.trim()&&v.length<=220;
export function validOrderAction(input:OrderAction){
 const common=['action','orderId','revision','actorId'];
 if(!input||!id(input.orderId)||!id(input.actorId)||!Number.isSafeInteger(input.revision)||input.revision<0)return false;
 if(input.action==='receive'){
  const {purchaseIds,mode,correctionReason}=input;
  return exact(input,[...common,'mode','purchaseIds','correctionReason','arrived'])&&(mode==='all'||mode==='selected')&&
   (input.arrived===undefined||typeof input.arrived==='string'&&(input.arrived===''||/^\d{4}-\d{2}-\d{2}$/.test(input.arrived)))&&
   Array.isArray(purchaseIds)&&purchaseIds.length>0&&purchaseIds.length<=100&&purchaseIds.every(id)&&new Set(purchaseIds).size===purchaseIds.length&&
   (correctionReason===undefined||typeof correctionReason==='string'&&!!correctionReason.trim()&&correctionReason.length<=500);
 }
 if(input.action!=='editLine'||!exact(input,[...common,'line'])||!exact(input.line,['purchaseId','beerId','count','liters','lineAmountCents']))return false;
 const {purchaseId,beerId,count,liters,lineAmountCents}=input.line;
 return id(purchaseId)&&id(beerId)&&Number.isSafeInteger(count)&&count>=1&&count<=100&&Number.isFinite(liters)&&liters>0&&liters<=1000&&
   (lineAmountCents===null||Number.isSafeInteger(lineAmountCents)&&lineAmountCents>0&&lineAmountCents<=9999999999);
}

/** Only the order revision and the selected line identities come from the UI.
 * The domain computes every remaining quantity and allocates physical IDs.
 * No part of the batch is persisted until all lines have succeeded. */
export function receiveOrder(state:Store,group:PurchaseOrderGroup,input:OrderReceipt,user:AuthorizedActor,at:string){
 const pending=group.lines.filter(line=>line.remaining>0);
 const selected=pending.filter(line=>input.purchaseIds.includes(line.purchaseId));
 if(input.orderId!==group.id||!selected.length||selected.length!==input.purchaseIds.length||input.mode==='all'&&selected.length!==pending.length)
  throw Error('本单待收明细已变化，请重新核对。');
 if(selected.some(line=>!line.beerId))throw Error('有待收明细尚未关联酒款，请先关联或只勾选已关联的款。');
 const ids:string[]=[],receipts:{purchaseId:string;count:number;ids:string[]}[]=[];
 let next=state;
 for(const line of selected){
  const payload={purchaseId:line.purchaseId,confirmed:true,arrived:input.arrived,correctionReason:input.correctionReason};
  const outcome=command(next,'purchaseReceive',payload,user,at);
  const result=outcome.result;
  if(result.actualCount!==line.remaining||result.ids.length!==line.remaining)throw Error('收货进度已变化，请刷新。');
  next=outcome.state;
  receipts.push({purchaseId:line.purchaseId,count:result.actualCount,ids:result.ids});
  ids.push(...result.ids);
 }
 return {next,result:{orderId:group.id,ids,receipts,message:'已入库 '+receipts.length+' 款，共 '+ids.length+' 桶'}};
}
