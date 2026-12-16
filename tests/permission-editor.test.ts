import assert from 'node:assert/strict';
import {allPermissions,builtInTemplates,effectivePermissions,type Permission} from '../lib/permissions';
import {employeeEditRestriction,employeeManagementRestriction,inheritPermission,invalidPermissionGrants,overrideChanges,permissionChanges,permissionGrantRestriction,permissionGroups,permissionSource,setPermissionChecked} from '../lib/permission-editor';

const grouped=permissionGroups.flatMap(group=>group.permissions);
assert.equal(new Set(grouped).size,allPermissions.length,'no permission appears in more than one business group');
assert.deepEqual([...grouped].sort(),[...allPermissions].sort(),'the full sheet includes granted and ungranted permissions');
assert(permissionGroups.every(group=>group.permissions.length>0));

const base:Permission[]=['inventory.view','tap.mount'];
const original={allow:['inventory.receive','beer.view'] as Permission[],deny:['tap.mount','purchase.pay'] as Permission[]};
assert.equal(permissionSource(base,original,'tap.mount'),'个人明确禁止');
assert.equal(permissionSource(base,{allow:['tap.mount'],deny:['tap.mount']},'tap.mount'),'个人明确禁止','deny still wins over redundant personal allow');
assert.equal(permissionSource(base,original,'inventory.view'),'岗位授予');
assert.equal(permissionSource(base,original,'inventory.receive'),'个人允许');
assert.equal(permissionSource(base,original,'day.open'),'岗位未授予');

let next=setPermissionChecked(base,original,'day.open',true);
assert(effectivePermissions(base,next.allow,next.deny).includes('day.open'),'checking an ungranted permission adds a personal grant');
assert.deepEqual(next.deny,original.deny,'granting another item must not discard explicit denies');
next=setPermissionChecked(base,original,'inventory.view',false);
assert(next.deny.includes('inventory.view'),'unchecking a role grant becomes an explicit deny');
assert(!effectivePermissions(base,next.allow,next.deny).includes('inventory.view'));
next=setPermissionChecked(base,original,'inventory.receive',false);
assert(!next.allow.includes('inventory.receive'),'unchecking an extra grant removes the allow');
assert(!next.deny.includes('inventory.receive'),'removing an extra grant does not invent a future deny');
next=setPermissionChecked(base,original,'tap.mount',true);
assert(!next.deny.includes('tap.mount'),'checking a denied role permission restores role inheritance');
assert(!next.allow.includes('tap.mount'));
next=inheritPermission(original,'tap.mount');
assert(effectivePermissions(base,next.allow,next.deny).includes('tap.mount'));
assert(next.deny.includes('purchase.pay'),'explicit reset affects only the selected permission');
assert.deepEqual(original,{allow:['inventory.receive','beer.view'],deny:['tap.mount','purchase.pay']},'draft edits do not mutate the original employee or role');

for(const permission of allPermissions){
 for(const checked of [true,false]){
  const changed=setPermissionChecked(base,original,permission,checked),before=effectivePermissions(base,original.allow,original.deny),after=effectivePermissions(base,changed.allow,changed.deny);
  assert.equal(after.includes(permission),checked);
  assert.deepEqual(after.filter(p=>p!==permission),before.filter(p=>p!==permission),`editing ${permission} preserves every unrelated effective permission`);
  assert.deepEqual(changed.allow.filter(p=>p!==permission),original.allow.filter(p=>p!==permission));
  assert.deepEqual(changed.deny.filter(p=>p!==permission),original.deny.filter(p=>p!==permission));
 }
}
assert.deepEqual(permissionChanges(['inventory.view','tap.mount'],['inventory.view','day.open']),{added:['day.open'],removed:['tap.mount']});
assert.deepEqual(overrideChanges({allow:['inventory.view'],deny:[]},{allow:[],deny:[]}),['inventory.view'],'review includes a source-only change even when effective access is unchanged');

const owner={id:'owner',isOwner:true,permissions:[...allPermissions]};
const manager={id:'manager',isOwner:false,permissions:['employee.view','employee.create','employee.grant','employee.reset','employee.disable','inventory.view'] as Permission[]};
const employee={id:'worker',templateId:'staff',permissions:['inventory.view'] as Permission[]};
assert.equal(employeeEditRestriction(owner,employee),null);
assert.equal(employeeEditRestriction({...manager,permissions:['employee.view']},employee),'仅可查看，未获员工授权修改权限');
assert.equal(employeeEditRestriction({...owner,mustChangePassword:true},employee),'仅可查看，未获员工授权修改权限');
assert.match(employeeEditRestriction(owner,{...employee,id:'owner'})!,/修改自己/);
assert.match(employeeEditRestriction(owner,{...employee,isOwner:true})!,/所有者受保护/);
assert.equal(employeeEditRestriction(manager,employee),null);
assert.match(employeeManagementRestriction(manager,{...employee,permissions:['purchase.pay']})!,/授权范围/);
assert.match(employeeManagementRestriction(manager,{...employee,templateId:'manager'})!,/管理店长/);
assert.match(employeeManagementRestriction(manager,{...employee,templateId:'legacy-admin'})!,/管理店长/);
assert.equal(permissionGrantRestriction(manager,'staff','inventory.view'),null);
for(const p of allPermissions.filter(p=>p.startsWith('employee.')||p==='template.edit'))assert.equal(permissionGrantRestriction(manager,'staff',p),'超出你的可授权范围');
assert.equal(permissionGrantRestriction(owner,'readonly','inventory.receive'),'只读岗位不可授予操作权限');
assert.equal(permissionGrantRestriction(owner,'readonly','inventory.view'),null);
assert.equal(permissionGrantRestriction(owner,'readonly','model.call'),null);
assert.equal(permissionGrantRestriction(manager,'readonly','model.call'),'超出你的可授权范围');
assert.deepEqual(invalidPermissionGrants(owner,'readonly',[],{allow:['inventory.view','inventory.receive'],deny:[]}),['inventory.receive']);
assert.deepEqual(invalidPermissionGrants(manager,'staff',builtInTemplates.staff.permissions,{allow:[],deny:[]}),allPermissions.filter(p=>builtInTemplates.staff.permissions.includes(p)&&p!=='inventory.view'));
assert.equal(invalidPermissionGrants(manager,'staff',builtInTemplates.staff.permissions,{allow:[],deny:builtInTemplates.staff.permissions.filter(p=>p!=='inventory.view')}).length,0);
console.log(`PASS: ${allPermissions.length}-permission grouped coverage, checkbox inheritance and deny preservation, source review, readonly and manager scope gates.`);
