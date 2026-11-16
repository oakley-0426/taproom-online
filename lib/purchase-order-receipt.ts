/** The preparation entry only advances after a complete creation receipt. */
export type PurchaseOrderReceipt={orderId:string;purchaseIds:string[];revision:number};
export function purchaseOrderReceipt(data:unknown,lineCount:number):PurchaseOrderReceipt {
 const body=data as {result?:{orderId?:unknown;purchaseIds?:unknown};revision?:unknown}|null;
 const result=body?.result,ids=result?.purchaseIds;
 if(typeof result?.orderId!=='string'||!result.orderId.trim()||
    !Array.isArray(ids)||ids.length!==lineCount||!ids.length||
    ids.some(id=>typeof id!=='string'||!id.trim())||new Set(ids).size!==ids.length||
    typeof body?.revision!=='number'||!Number.isSafeInteger(body.revision)||body.revision<0)
  throw Error('未取得完整保存回执，请重试并核对原提交。');
 return {orderId:result.orderId,purchaseIds:[...ids],revision:body.revision};
}
