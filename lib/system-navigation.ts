import {can, hasAdministratorAccess, isDeveloper, type Permission, type PermissionSubject} from './permissions';

/** Navigation only; every existing API retains its own authorization checks. */
export const workspaceViews = ['procurement','tap-control','catalog','posters','taps','boards','stock','count','reports','suppliers','beers','pricing','feedback','orders','order-calendar'] as const;
export type WorkspaceView = typeof workspaceViews[number];
export type SystemPage = WorkspaceView|'overview'|'board-overview'|'succession'|'preparation'|'team'|'account'|'system-management'|'developer-feedback'|'counter-orders'|'monthly-report';
export const systemNavigationGroups = [
  {id:'main',label:'门店工作区'},
  {id:'operations',label:'运营记录'},
  {id:'reference',label:'资料与设置'},
  {id:'tools',label:'独立工具'},
  {id:'support',label:'支持与账户'},
] as const;
type NavigationGroup = typeof systemNavigationGroups[number]['id'];
type NavigationEntry = {id:SystemPage;label:string;href:string;group:NavigationGroup;permission?:Permission;parent?:SystemPage};
export const preparationReadPermissions:readonly Permission[]=['purchase.view','beer.view','catalog.view','supplier.view'];
export const systemManagementReadPermissions:readonly Permission[]=['inventory.view','beer.view','purchase.view','supplier.view','employee.view'];
export const systemNavigation:readonly NavigationEntry[] = [
  {id:'overview',label:'经营概况',href:'/overview',group:'main'},
  {id:'tap-control',label:'语音工作台',href:'/tap-control',group:'main'},
  {id:'orders',label:'订购单',href:'/orders',group:'main',permission:'purchase.view'},
  {id:'order-calendar',label:'订购日历',href:'/order-calendar',group:'main',permission:'purchase.view'},
  {id:'preparation',label:'酒款准备',href:'/preparation',group:'main',permission:'purchase.view'},
  {id:'board-overview',label:'酒板概况',href:'/boards',group:'main',permission:'inventory.view'},
  {id:'counter-orders',label:'点单',href:'/counter-orders',group:'main'},
  {id:'beers',label:'酒款资料库',href:'/?view=beers',group:'reference',permission:'beer.view'},
  {id:'stock',label:'总库存',href:'/?view=stock',group:'reference',permission:'inventory.view'},
  {id:'taps',label:'酒头与在售',href:'/?view=taps',group:'operations',permission:'inventory.view'},
  {id:'procurement',label:'准备与到货总览',href:'/procurement',group:'operations',permission:'purchase.view',parent:'orders'},
  {id:'catalog',label:'批量资料维护',href:'/catalog',group:'operations',permission:'catalog.view',parent:'beers'},
  {id:'boards',label:'销售位视图',href:'/?view=boards',group:'operations',permission:'inventory.view',parent:'taps'},
  {id:'count',label:'周盘点',href:'/?view=count',group:'operations',permission:'inventory.view'},
  {id:'reports',label:'营业日报',href:'/?view=reports',group:'main',permission:'report.view'},
  {id:'monthly-report',label:'经营月报',href:'/monthly-report',group:'main'},
  {id:'suppliers',label:'供应商',href:'/?view=suppliers',group:'reference',permission:'supplier.view'},
  {id:'team',label:'员工与权限',href:'/team',group:'reference',permission:'employee.view'},
  {id:'system-management',label:'系统管理',href:'/system-management',group:'reference'},
  {id:'pricing',label:'临时算价',href:'/pricing',group:'tools',permission:'beer.view'},
  {id:'posters',label:'独立海报编辑',href:'/posters',group:'tools',permission:'beer.view'},
  {id:'developer-feedback',label:'开发者工单',href:'/developer-feedback',group:'support'},
  {id:'feedback',label:'问题反馈',href:'/feedback',group:'support'},
  {id:'account',label:'我的账号',href:'/account',group:'support'},
];

export function canNavigateTo(user:(PermissionSubject&{isOwner?:boolean;isDeveloper?:boolean;feedbackSupportLead?:boolean})|null|undefined,page:SystemPage) {
  if(!user)return false;
  if(page==='account')return true;
  if(user.mustChangePassword)return false;
  if(page==='overview')return hasAdministratorAccess(user)&&(['report.view','purchase.view','inventory.view','beer.view'] as const).every(permission=>can(user,permission));
  if(page==='system-management')return (user.isOwner===true||user.isDeveloper===true)&&systemManagementReadPermissions.every(permission=>can(user,permission));
  if(page==='counter-orders'||page==='monthly-report')return isDeveloper(user);
  if(page==='feedback')return true;
  if(page==='developer-feedback')return user.isDeveloper===true;
  if(page==='tap-control')return (['inventory.view','purchase.view','beer.view','supplier.view','catalog.view','report.view','employee.view','model.call'] as const).some(permission=>can(user,permission));
  if(page==='board-overview')return can(user,'inventory.view')&&can(user,'beer.view');
  if(page==='succession')return can(user,'inventory.view')&&can(user,'beer.view');
  if(page==='order-calendar')return (['purchase.view','beer.view','supplier.view'] as const).every(permission=>can(user,permission));
  if(page==='preparation')return can(user,'prep.order')||preparationReadPermissions.every(permission=>can(user,permission));
  const permission=systemNavigation.find(entry=>entry.id===page)?.permission;
  return !!permission&&can(user,permission);
}

/** Child pages share their business entry without losing their existing URL. */
export function navigationParent(page:SystemPage):SystemPage {
  return systemNavigation.find(entry=>entry.id===page)?.parent||page;
}

export function primaryNavigation(user:PermissionSubject|null|undefined) {
  return systemNavigation.filter(entry=>entry.group==='main'&&canNavigateTo(user,entry.id)&&(!entry.parent||!canNavigateTo(user,entry.parent)));
}

export function preparationHref(purchaseId:string,beerId:string,planId?:string) {
  const query=new URLSearchParams({purchaseId,beerId});if(planId)query.set('planId',planId);
  return '/preparation?'+query.toString();
}

/** Old purchase-only bookmarks reached the former combined stock page. */
export function compatibleWorkspaceView(user:PermissionSubject|null|undefined,view:WorkspaceView):WorkspaceView {
  return view==='stock'&&!!user&&!can(user,'inventory.view')&&can(user,'purchase.view')?'procurement':view;
}

/** Entry hub only. Child APIs and the owner-only analytics gate retain their own grants. */
export function canOpenManagementHub(user:(PermissionSubject&{isOwner?:boolean;isDeveloper?:boolean;feedbackSupportLead?:boolean})|null|undefined){return !!user&&!user.mustChangePassword&&(user.isOwner===true||user.isDeveloper===true||can(user,'supplier.view')||can(user,'employee.view')||canNavigateTo(user,'system-management'));}
