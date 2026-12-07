/** Shared permission vocabulary. No database or server-only imports: also used by the UI. */
export const permissionLabels = {
 'board.operate':'酒板日常管理','prep.order':'已有订单酒款准备',
 'inventory.view':'库存查看', 'inventory.receive':'酒桶入库', 'inventory.print':'打印桶码', 'inventory.assign':'销售位分配', 'inventory.dates':'批次日期更正',
 'tap.mount':'上枪','tap.finish':'售罄下枪','tap.pause':'暂停与恢复','tap.temporary':'临时下枪','tap.abnormal':'异常下枪',
 'exception.hold':'标记异常待处理','exception.discard':'报废','exception.return':'退货',
 'count.participate':'参与盘点','count.end':'结束盘点','day.close':'结束营业日','day.open':'开始营业日','report.view':'日报查看','report.update':'更新日报','history.write':'历史补录',
 'beer.receive-create':'入库时新建酒款（兼容授权）','beer.view':'酒款查看','beer.edit':'酒款维护','beer.image':'共享图片维护','beer.label':'酒标回存',
 'supplier.view':'供应商查看','supplier.contacts':'供应商联系方式','supplier.edit':'供应商维护',
 'purchase.view':'采购查看','purchase.manage':'订单删除与恢复','purchase.edit':'采购登记与物流维护','purchase.pay':'采购付款状态','purchase.receive':'采购实际收货',
 'catalog.view':'资料工作表查看','catalog.edit':'资料工作表维护','files.read':'资料原件及内容','files.write':'资料上传及索引','search.web':'联网搜索','model.call':'模型调用',
 'employee.view':'员工查看','employee.create':'员工创建','employee.disable':'员工停用与撤销会话','employee.reset':'员工密码重置','employee.grant':'员工授权修改','employee.managers':'管理店长','feedback.handle':'开发人员处理双端反馈','template.edit':'编辑岗位模板','demo.load':'演示数据'
} as const;
export type Permission = keyof typeof permissionLabels;
export const readonlyGrantablePermissions:readonly Permission[]=['inventory.view','beer.view','supplier.view','supplier.contacts','purchase.view','catalog.view','report.view','files.read','model.call'];
export const beerMaintenancePermissions:readonly Permission[]=['catalog.edit','beer.edit','beer.image','beer.label','beer.receive-create'];
export function roleAllowsPermission(templateId:string, permission:Permission){
 return templateId==='developer'||templateId==='owner'||templateId==='manager'||!beerMaintenancePermissions.includes(permission);
}
export const allPermissions = Object.keys(permissionLabels) as Permission[];
const legacyStaff:Permission[]=['inventory.view','inventory.print','tap.mount','tap.finish','tap.pause','tap.temporary','tap.abnormal','count.participate','beer.view'];
export const staffOperationPermissions=['board.operate','prep.order'] as const satisfies readonly Permission[];
export const staffOperationsPolicyVersion=1;
const management=allPermissions.filter(p=>p.startsWith('employee.')||p==='template.edit');
export const builtInTemplates:Record<string,{name:string;permissions:Permission[];protected?:boolean}>={
 developer:{name:'开发人员',permissions:allPermissions,protected:true},
 owner:{name:'老板',permissions:allPermissions,protected:true},
 'legacy-owner':{name:'兼容所有者（旧角色冲突，须核查）',protected:true,permissions:allPermissions.filter(p=>!p.startsWith('purchase.')&&!management.includes(p)&&!['supplier.edit','files.write','feedback.handle',...staffOperationPermissions].includes(p))},
 manager:{name:'店长',permissions:allPermissions.filter(p=>!management.includes(p)&&!['demo.load','feedback.handle',...staffOperationPermissions].includes(p))},
 staff:{name:'店员',permissions:[...legacyStaff,...staffOperationPermissions]},
 readonly:{name:'只读（需单独授权查看模块）',permissions:[]},
 // These are exact pre-migration grants, not the defaults for new employees.
 'legacy-staff':{name:'兼容旧店员',protected:true,permissions:[...legacyStaff,'inventory.receive','beer.receive-create','beer.image','count.end','report.view','supplier.view','supplier.contacts','catalog.view','files.read','model.call']},
 'legacy-admin':{name:'兼容旧管理员（非所有者）',protected:true,permissions:[...legacyStaff,'inventory.receive','beer.receive-create','beer.image','count.end','report.view','supplier.view','supplier.contacts','catalog.view','files.read','model.call','supplier.edit','files.write','employee.view','employee.create','employee.reset']}
};
type SavedPermissionTemplate={permissions?:readonly string[];staffOperationsPolicyVersion?:number};
/** Introduce the new staff grants to old saved templates once, without replacing customized grants. */
export function permissionTemplateBase(id:string,saved?:SavedPermissionTemplate|null):readonly string[]{
 const base=saved?.permissions??builtInTemplates[id]?.permissions??[];
 return id==='staff'&&(saved?.staffOperationsPolicyVersion??0)<staffOperationsPolicyVersion?[...new Set([...base,...staffOperationPermissions])]:base;
}
export type OrderPreparationGrant='beer.edit'|'catalog.edit';
export type PermissionSubject={orderPreparationGrants?:readonly OrderPreparationGrant[];permissions:readonly string[];mustChangePassword?:boolean;isOwner?:boolean;isDeveloper?:boolean};
/** Account classification is authoritative; old grants/support flags never grant developer access. */
export const isDeveloper=(user:PermissionSubject|null|undefined)=>!!user&&user.isDeveloper===true&&!user.mustChangePassword;
export const hasAdministratorAccess=(user:PermissionSubject|null|undefined)=>!!user&&!user.mustChangePassword&&(user.isOwner===true||user.isDeveloper===true);
/** Legacy preparation grants apply only to the order's own snapshot or poster. */
export function canPrepareOrder(user:PermissionSubject|null|undefined,permission:Permission){
 return can(user,permission)||!!user&&!user.mustChangePassword&&(permission==='beer.edit'||permission==='catalog.edit')&&user.orderPreparationGrants?.includes(permission)===true;
}
export function can(user:PermissionSubject|null|undefined,permission:Permission){return !!user&&!user.mustChangePassword&&user.permissions.includes(permission);}
export function canOperateSalesSlots(user:PermissionSubject|null|undefined){return can(user,'inventory.assign')||can(user,'board.operate');}
export function effectivePermissions(base:readonly string[],allow:readonly string[]=[],deny:readonly string[]=[]):Permission[]{const grant=new Set([...base,...allow]),blocked=new Set(deny);return allPermissions.filter(p=>grant.has(p)&&!blocked.has(p));}
export function permissionList(value:unknown):Permission[]{if(!Array.isArray(value)||value.some(p=>typeof p!=='string'||!Object.hasOwn(permissionLabels,p)))throw Error('权限列表无效');return [...new Set(value)] as Permission[];}
// Only the server may supply a parent command for the finish leg of a reserve swap.
export function isLiveMount(type:string,p:any,parentCommand?:'boardReserveMount'){
 return p.liveMount===true && !p.occurredAt && !p.businessDay && !p.correctionReason
  && (type==='mount'||type==='boardReserveMount'||type==='finish'&&parentCommand==='boardReserveMount');
}
export function requiresClosedDayCorrection(type:string,p:any,parentCommand?:'boardReserveMount'){
 return !isLiveMount(type,p,parentCommand) && !['close','open','reopen','print','countStart','countScan','countEnd','demo','beerImage','beerLabel'].includes(type);
}
export function requiredCommandPermissions(type:string,p:any,s:{closedDays:string[];businessDay:string;beers?:{id:string;imageUrl?:string;catalog?:Record<string,string>}[]},user?:PermissionSubject,parentCommand?:'boardReserveMount'):Permission[]{
 if(type==='assistantBatch'){
  if(!p||!Array.isArray(p.commands)||!p.commands.length||p.commands.length>24||p.commands.some((item:any)=>!item||!['receive','purchaseReceive','assign','mount','finish'].includes(item.type)||!item.payload||typeof item.payload!=='object'||Array.isArray(item.payload)))throw Error('助手批次动作无效');
  return [...new Set<Permission>((p.commands as {type:string;payload:Record<string,unknown>}[]).flatMap(item=>requiredCommandPermissions(item.type,item.payload,s,user)))];
 }
 const assignPermission=can(user,'board.operate')&&!can(user,'inventory.assign')?'board.operate':'inventory.assign';
 const mapping:Record<string,Permission[]>={sourceAdjust:['inventory.view','history.write',p.mode==='void'?'exception.discard':'inventory.receive'],receive:['inventory.receive'],print:['inventory.print'],assign:[assignPermission],kegEdit:['inventory.dates'],mount:['tap.mount'],boardReserveMount:['tap.mount'],finish:['tap.finish'],pause:['tap.pause'],resume:['tap.pause'],temporary:['tap.temporary'],abnormal:['tap.abnormal'],inventoryHold:['exception.hold'],dispose:[p.destination==='returned'?'exception.return':'exception.discard'],countStart:['count.participate'],countScan:['count.participate'],countEnd:['count.end'],close:[p.regenerate?'report.update':'day.close'],open:['day.open'],reopen:['day.open'],beerSave:['beer.edit'],beerProfileUpdate:['beer.view','beer.edit'],beerImage:['beer.image'],beerLabel:['beer.label'],demo:['demo.load']};
 const procurement:Record<string,Permission[]>={purchaseCreate:['purchase.view','purchase.edit','supplier.view','beer.view'],purchaseUpdate:['purchase.view','purchase.edit','supplier.view','beer.view'],purchasePayment:['purchase.view','purchase.pay'],purchasePaymentRecord:['purchase.view','purchase.pay'],purchaseReceive:['purchase.view','purchase.receive','inventory.receive']};
 const needed=mapping[type]||procurement[type];if(!needed)throw Error('不支持的操作');const result=[...needed];
 if(['purchaseCreate','purchaseUpdate'].includes(type)){if(p.newBeer)result.push('beer.edit');if(p.newSupplier)result.push('supplier.edit');}
 if(type==='kegEdit'){
  if(p.firstAt!==undefined||p.mountedAt!==undefined)result.push('history.write');
  if(p.physicalTap!==undefined)result.push('inventory.assign');
  if(p.purchasePrice!==undefined)result.push('purchase.view','purchase.edit');
 }
 if(type==='purchaseCreate'&&p.paymentStatus==='paid')result.push('purchase.pay');
 if(type==='boardReserveMount'&&p.sessionId)result.push('tap.finish');
 if((type==='mount'||type==='boardReserveMount')&&p.assignForBoard===true)result.push(assignPermission);
 if(type==='purchaseReceive'&&p.slot)result.push('inventory.assign');
 if(type==='close'){if(!s.closedDays.includes(p.day||s.businessDay))result.push('day.close');if(p.day&&p.day<s.businessDay)result.push('history.write');}
 if(type==='receive'){if(!p.beerId)result.push(can(user,'beer.receive-create')?'beer.receive-create':'beer.edit');if(p.imageUrl!==undefined)result.push('beer.image');if(p.slot)result.push('inventory.assign');}
 if(type==='beerSave'){const old=s.beers?.find(b=>b.id===p.id);if(p.imageUrl!==undefined&&p.imageUrl!==old?.imageUrl||p.catalog&&['6','7','8'].some(k=>(p.catalog[k]||'')!==(old?.catalog?.[k]||'')))result.push('beer.image');}
 if(p.occurredAt||s.closedDays.includes(s.businessDay)&&requiresClosedDayCorrection(type,p,parentCommand))result.push('history.write');
 return [...new Set(result)];
}
