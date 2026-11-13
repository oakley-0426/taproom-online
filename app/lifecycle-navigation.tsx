'use client';

import {canNavigateTo,type SystemPage,type WorkspaceView} from '@/lib/system-navigation';
import type {PermissionSubject} from '@/lib/permissions';
import './lifecycle-navigation.css';

/** Tabs retain each existing module, form and permission in its business context. */
export default function LifecycleNavigation({page,user,onNavigate}:{page:SystemPage;user:PermissionSubject;onNavigate:(view:WorkspaceView)=>void}) {
  if(page==='orders'||page==='procurement')return null;
  const section=page==='beers'||page==='catalog'?{label:'酒款数据库',description:'共享酒款资料使用同一酒款 ID；订单成本、准备方案、实际酒桶与历史记录独立保留。',items:[{id:'beers',label:'酒款主档'},{id:'catalog',label:'批量资料维护'}]}:page==='taps'||page==='boards'?{label:'酒头与在售',description:'20 个物理酒头与 20 个销售位分别编号；暂停仍保留当前绑定。',items:[{id:'taps',label:'物理酒头视图'},{id:'boards',label:'销售位视图'}]}:null;
  if(!section)return null;
  return <section className="lifecycle-navigation" aria-label={section.label}><nav aria-label={section.label+'视图'}>{section.items.filter(item=>canNavigateTo(user,item.id as SystemPage)).map(item=><button key={item.id} type="button" aria-current={page===item.id?'page':undefined} onClick={()=>onNavigate(item.id as WorkspaceView)}>{item.label}</button>)}</nav><p>{section.description}</p></section>;
}
