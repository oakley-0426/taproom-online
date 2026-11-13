/** Shared audit fields. The domain validates time, business day and closed-day authorization. */
export type PurchaseCorrection={occurredAt?:string;businessDay?:string;correctionReason?:string};
export const purchaseCorrectionKeys=['occurredAt','businessDay','correctionReason'] as const;
export function purchaseCorrection(value:Record<string,unknown>):PurchaseCorrection{
 const result:PurchaseCorrection={};
 for(const key of purchaseCorrectionKeys){const text=value[key];if(text===undefined||text==='')continue;if(typeof text!=='string'||text.length>(key==='correctionReason'?500:60)||/[\u0000-\u001f\u007f]/.test(text))throw Error('补录资料格式错误');result[key]=text.trim();}
 return result;
}
