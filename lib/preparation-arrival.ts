import {purchaseReceiptProgress,type Purchase} from './procurement';
import type {CatalogInventoryLine} from './catalog-inventory';

export type PreparationArrivalProjection=Pick<CatalogInventoryLine,'purchaseId'|'ordered'|'received'|'canceled'|'outstanding'|'needsReview'|'reason'>;
/** Use the authorized exact-purchase receipt and explicit cancellation snapshot.
 * Cancellation closes a delivery obligation; it never becomes a physical receipt. */
export function preparationArrival(purchase:Pick<Purchase,'count'|'receiptIds'>&{id?:string},projection?:PreparationArrivalProjection){
 const local=purchaseReceiptProgress(purchase),fact=projection&&projection.purchaseId===purchase.id?projection:undefined;
 const ordered=fact?.ordered??local.ordered,received=fact?.received??local.received,canceled=fact?.canceled??0,remaining=fact?.outstanding??local.remaining,needsReview=fact?.needsReview??false;
 const status=needsReview?'review':remaining>0?(received>0?'partial':'waiting'):canceled>0?(received>0?'completed':'cancelled'):'received';
 const title=status==='review'?'到货数量待核对':status==='completed'?'本单已完成收货与取消处理':status==='cancelled'?'本单已全部取消':status==='received'?'已全部实收入库':status==='partial'?'已部分实收入库':canceled>0?'部分订购已取消，剩余待到货':'等待实际到货';
 return {ordered,received,canceled,remaining,needsReview,reason:fact?.reason||'',status,title};
}
