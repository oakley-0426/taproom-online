import {allPermissions, readonlyGrantablePermissions, roleAllowsPermission, can, effectivePermissions, hasAdministratorAccess, type Permission, type PermissionSubject} from './permissions';

/** One place for the complete permission sheet, independent of the selected role. */
const groupDefinitions = [
  {id:'inventory', name:'实物库存', prefixes:['inventory.']},
  {id:'tap', name:'上下枪', prefixes:['tap.','board.']},
  {id:'exception', name:'异常处理', prefixes:['exception.']},
  {id:'count', name:'盘点', prefixes:['count.']},
  {id:'day', name:'营业日与日报', prefixes:['day.','report.','history.']},
  {id:'beer', name:'酒款与图片', prefixes:['beer.','prep.']},
  {id:'supplier', name:'供应商', prefixes:['supplier.']},
  {id:'purchase', name:'采购与收货', prefixes:['purchase.']},
  {id:'catalog', name:'资料与模型', prefixes:['catalog.','files.','search.','model.']},
  {id:'employee', name:'员工与岗位', prefixes:['employee.','template.']},
  {id:'other', name:'反馈与演示', prefixes:['feedback.','demo.']},
] as const;
export const permissionGroups = groupDefinitions.map(group=>({
  id:group.id, name:group.name,
  permissions:allPermissions.filter(permission=>group.prefixes.some(prefix=>permission.startsWith(prefix))),
}));

export type PermissionOverrides={allow:Permission[];deny:Permission[]};

/** Edit only the touched permission. Existing overrides on every other item survive. */
export function setPermissionChecked(base:readonly Permission[], overrides:PermissionOverrides, permission:Permission, checked:boolean):PermissionOverrides {
  const allow=overrides.allow.filter(p=>p!==permission);
  const deny=overrides.deny.filter(p=>p!==permission);
  if(checked){if(!base.includes(permission))allow.push(permission);}
  else if(base.includes(permission)||overrides.deny.includes(permission))deny.push(permission);
  return {allow,deny};
}

export function inheritPermission(overrides:PermissionOverrides, permission:Permission):PermissionOverrides {
  return {allow:overrides.allow.filter(p=>p!==permission),deny:overrides.deny.filter(p=>p!==permission)};
}

export function permissionSource(base:readonly Permission[], overrides:PermissionOverrides, permission:Permission){
  if(overrides.deny.includes(permission))return '个人明确禁止';
  if(overrides.allow.includes(permission))return '个人允许';
  return base.includes(permission)?'岗位授予':'岗位未授予';
}

export function permissionChanges(before:readonly Permission[], after:readonly Permission[]){
  return {added:allPermissions.filter(p=>after.includes(p)&&!before.includes(p)),removed:allPermissions.filter(p=>before.includes(p)&&!after.includes(p))};
}

export function overrideChanges(before:PermissionOverrides, after:PermissionOverrides){
  return allPermissions.filter(p=>before.allow.includes(p)!==after.allow.includes(p)||before.deny.includes(p)!==after.deny.includes(p));
}

type EmployeeManager=PermissionSubject&{id:string;isOwner?:boolean};
type EmployeeTarget={id:string;isOwner?:boolean;templateId:string;permissions:readonly Permission[]};

/** UI hints only. The existing API still validates the fresh actor in its transaction. */
export function employeeManagementRestriction(actor:EmployeeManager, target:EmployeeTarget){
  if(target.isOwner)return '所有者受保护，请在“我的账号”修改密码。这里不提供所有者交接。';
  if(target.id===actor.id)return '不能通过员工管理修改自己';
  const senior=['manager','legacy-admin','developer'].includes(target.templateId);
  if(senior&&!can(actor,'employee.managers'))return '未获管理店长授权';
  if(!hasAdministratorAccess(actor)&&(senior||target.permissions.some(p=>!actor.permissions.includes(p)||p.startsWith('employee.')||p==='template.edit')))return '只能管理授权范围内的普通员工';
  return null;
}

export function employeeEditRestriction(actor:EmployeeManager, target?:EmployeeTarget){
  if(!can(actor,target?'employee.grant':'employee.create'))return target?'仅可查看，未获员工授权修改权限':'未获员工创建权限';
  return target?employeeManagementRestriction(actor,target):null;
}

export function permissionGrantRestriction(actor:EmployeeManager, templateId:string, permission:Permission){
  if(templateId==='readonly'&&!readonlyGrantablePermissions.includes(permission))return '只读岗位不可授予操作权限';
  if(!roleAllowsPermission(templateId,permission))return '仅店主、店长和开发人员可以维护酒款资料';
  if(!hasAdministratorAccess(actor)&&(!actor.permissions.includes(permission)||permission.startsWith('employee.')||permission==='template.edit'))return '超出你的可授权范围';
  return null;
}

export function invalidPermissionGrants(actor:EmployeeManager, templateId:string, base:readonly Permission[], overrides:PermissionOverrides){
  return effectivePermissions(base,overrides.allow,overrides.deny).filter(p=>permissionGrantRestriction(actor,templateId,p));
}
