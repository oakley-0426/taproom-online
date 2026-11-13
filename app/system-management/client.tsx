'use client';

import {useEffect,useRef,useState} from 'react';
import {Activity,BarChart3,FileText,KeyRound,UsersRound} from 'lucide-react';
import SystemPageFrame from '../system-page-frame';
import Team from '../team/client';
import SupplierAccountsClient from '../supplier-accounts/client';
import SupplierSubmissionsClient from '../supplier-submissions/client';
import {can,hasAdministratorAccess} from '@/lib/permissions';
import {canNavigateTo} from '@/lib/system-navigation';
import SuppliersPanel from '../suppliers-panel';
import AnalyticsDashboard from './dashboard';
import OperationsObservationPanel from './operations-observation-panel';
import './management.css';

const tabs=[
 {id:'dashboard',label:'数据看板',icon:BarChart3},
 {id:'observation',label:'使用记录',icon:Activity},
 {id:'master',label:'供应商管理',icon:KeyRound},
 {id:'internal',label:'员工与权限',icon:UsersRound},
 {id:'suppliers',label:'供应商账号',icon:KeyRound},
 {id:'submissions',label:'供应商提交记录',icon:FileText},
] as const;
type Tab=typeof tabs[number]['id'];
const validTab=(value:string|null):Tab=>tabs.some(tab=>tab.id===value)?value as Tab:'dashboard';

export default function SystemManagementClient(){
 const [tab,setTab]=useState<Tab>('dashboard'),[user,setUser]=useState<any>(null),[beers,setBeers]=useState<any[]>([]);
 const visible=tabs.filter(t=>t.id==='observation'?!!user&&!user.mustChangePassword&&(user.isOwner===true||user.isDeveloper===true):t.id==='dashboard'?canNavigateTo(user,'system-management'):t.id==='internal'?can(user,'employee.view'):t.id==='master'?can(user,'supplier.view'):t.id==='suppliers'?hasAdministratorAccess(user):can(user,'supplier.view')&&can(user,'purchase.view'));
 const reads=useRef(0),controller=useRef<AbortController|null>(null),identity=useRef<string|null>(null);
 useEffect(()=>{
  let active=true;
  async function refresh(){
   controller.current?.abort();const request=new AbortController();controller.current=request;const ticket=++reads.current;
   try{
    const response=await fetch('/api/account',{cache:'no-store',signal:request.signal}),account=await response.json();
    if(!active||request.signal.aborted||ticket!==reads.current)return;
    if(!response.ok||!account.user?.id||!Array.isArray(account.user.permissions)){setUser(null);setBeers([]);return;}
    if(identity.current&&identity.current!==account.user.id){setBeers([]);setTab('dashboard');}
    identity.current=account.user.id;setUser(account.user);
    const stateResponse=await fetch('/api/store',{cache:'no-store',signal:request.signal}),store=await stateResponse.json();
    if(!active||request.signal.aborted||ticket!==reads.current)return;
    setBeers(stateResponse.ok?store.state?.beers||[]:[]);
   }catch{/* A transient read failure preserves the current authorized form and its draft; the frame reports its connection error. */}
  }
  const visibleRefresh=()=>{if(!document.hidden)void refresh();};
  const ended=()=>{controller.current?.abort();++reads.current;identity.current=null;setUser(null);setBeers([]);};
  void refresh();const timer=setInterval(visibleRefresh,12000);
  window.addEventListener('focus',visibleRefresh);window.addEventListener('taproom:refresh',visibleRefresh);window.addEventListener('taproom:account-ended',ended);document.addEventListener('visibilitychange',visibleRefresh);
  return()=>{active=false;controller.current?.abort();++reads.current;clearInterval(timer);window.removeEventListener('focus',visibleRefresh);window.removeEventListener('taproom:refresh',visibleRefresh);window.removeEventListener('taproom:account-ended',ended);document.removeEventListener('visibilitychange',visibleRefresh);};
 },[]);
 const visibleKey=visible.map(t=>t.id).join(',');
 useEffect(()=>{if(user&&visible.length&&!visible.some(t=>t.id===tab))setTab(visible[0].id);},[user,tab,visibleKey]);
 useEffect(()=>{setTab(validTab(new URLSearchParams(window.location.search).get('tab')));},[]);
 function select(next:Tab){
  if(!visible.some(t=>t.id===next)||next===tab||!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))return;
  const url=new URL(window.location.href);url.searchParams.set('tab',next);window.history.replaceState(null,'',url);setTab(next);
 }
 return <SystemPageFrame page="system-management" title="系统管理" description="账号、资料与经营数据，在同一个工作区中连接。"><main className="management-page">
  <header className="management-heading"><a className="management-return" href="/">返回门店工作区 ↗</a></header>
  <nav className="management-tabs" aria-label="系统管理模块">{visible.map(({id,label,icon:Icon})=><button type="button" key={id} aria-current={tab===id?'page':undefined} onClick={()=>select(id)}><Icon size={17}/>{label}</button>)}</nav>
  <p><a href="/settlements">供应商付款与月结对账 →</a></p><div className="management-content" key={(user?.id||'')+':'+tab}>
   {tab==='dashboard'&&canNavigateTo(user,'system-management')&&<AnalyticsDashboard/>}
   {tab==='observation'&&visible.some(item=>item.id==='observation')&&<OperationsObservationPanel user={user}/>}
   {tab==='master'&&can(user,'supplier.view')&&<SuppliersPanel beers={beers}/>}
   {tab==='internal'&&can(user,'employee.view')&&<><div className="management-context"><strong>内部账号与岗位</strong><span>创建账号、调整授权、重置初始密码和撤销设备登录。主管理员自己的密码在 <a href="/account">我的账号</a> 修改。</span></div><Team embedded/></>}
   {tab==='suppliers'&&hasAdministratorAccess(user)&&<><div className="management-context"><strong>供应商账号</strong><span>连接固定供应商主档。开通与重置后须首次改密，停用会撤销会话。<a href="/supplier/login" target="_blank" rel="noopener noreferrer">打开供应商登录页 ↗</a></span></div><SupplierAccountsClient embedded/></>}
   {tab==='submissions'&&can(user,'supplier.view')&&can(user,'purchase.view')&&<SupplierSubmissionsClient embedded/>}
  </div>
 </main></SystemPageFrame>;
}
