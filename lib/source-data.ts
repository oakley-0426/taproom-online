import type {Keg, Store} from './domain';
import {boardRotation} from './board-rotation';
import {can,hasAdministratorAccess,type PermissionSubject} from './permissions';

export type SourceUser=PermissionSubject & {id:string;templateId?:string};
export function canManageSource(user:(PermissionSubject&{templateId?:string}) | undefined){
 return !!user&&user.templateId!=='legacy-owner'&&!user.mustChangePassword&&(hasAdministratorAccess(user)||user.templateId==='manager');
}
export function canAdjustSource(user:SourceUser | undefined,remove:boolean){
 return canManageSource(user)&&can(user,'inventory.view')&&can(user,'history.write')&&can(user,remove?'exception.discard':'inventory.receive');
}
export function protectedBoardKegs(s:Store,today:string){
 const protectedIds=new Set<string>();
 for(const row of boardRotation(s,s.mountArrangements||[],today).values()){
  if(row.waiting)protectedIds.add(row.waiting.id);
  if(row.reserve)protectedIds.add(row.reserve.id);
 }
 return protectedIds;
}
// Correction of a duplicate manual receipt is distinct from a sale, disposal or cancellation of a purchase.
export function correctableReceipt(s:Store,keg:Keg,protectedIds:ReadonlySet<string>){
 return !protectedIds.has(keg.id)&&keg.status==='ready'&&!keg.purchaseId&&!keg.openingInventory&&!keg.slot&&!keg.firstAt&&
  s.events.some(e=>e.kegId===keg.id&&e.type==='receive')&&
  !s.sessions.some(r=>r.kegId===keg.id||r.successorKegId===keg.id)&&
  !s.mountArrangements?.some(p=>p.kegId===keg.id||p.shipmentKegIds?.includes(keg.id));
}
