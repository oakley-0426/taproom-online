import {can,type PermissionSubject} from './permissions';
import type {PurchaseOrderGroup} from './purchase-orders';
export const orderManagementPermissions=['purchase.view','beer.view','supplier.view','purchase.manage'] as const;
export function canManagePurchaseOrders(user:PermissionSubject|null|undefined){
 return !!user&&orderManagementPermissions.every(permission=>can(user,permission));
}
export type ManagedPurchaseOrder=PurchaseOrderGroup&{
 supplierNames:string[];blockers:string[];createdAt:string;deletedAt?:string;deletedBy?:string;reason?:string;
};
export type OrderManagementResponse={revision:number;orders:ManagedPurchaseOrder[];trash:ManagedPurchaseOrder[]};
