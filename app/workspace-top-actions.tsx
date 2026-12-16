'use client';
import {useEffect,useRef,useState} from 'react';
import {LayoutDashboard,Mic,RefreshCw} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {can,type PermissionSubject} from '@/lib/permissions';
import {canNavigateTo,canOpenManagementHub,type SystemPage} from '@/lib/system-navigation';
import {FeedbackNotificationEntry} from './feedback-panel';
import WorkspaceAccountMenu from './workspace-account-menu';
import './workspace-top-actions.css';
export type WorkspaceIdentity=PermissionSubject&{id:string;name:string;role?:string;templateId?:string;avatarVersion?:number};
/** One action order and feedback notification source across the staff workspace. */
export default function WorkspaceTopActions({user,page,busy=false,assistantPending=0,onVoice,onRefresh,onLogout}:{user:WorkspaceIdentity;page:SystemPage;busy?:boolean;assistantPending?:number;onVoice?:()=>void;onLogout:()=>void;onRefresh:()=>void|Promise<void>}){
 const actions=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const toolbar=actions.current,entry=toolbar?.querySelector<HTMLElement>('.feedback-entry');
  if(!toolbar||!entry||typeof IntersectionObserver==='undefined')return;
  // Keep the movable feedback button while scrolled away and inside business dialogs.
  const observer=new IntersectionObserver(([result])=>{
    toolbar.toggleAttribute('data-feedback-visible',result.isIntersecting&&result.intersectionRatio>=0.85);
  },{threshold:[0,0.85]});
  observer.observe(entry);
  return()=>{observer.disconnect();toolbar.removeAttribute('data-feedback-visible');};
 },[user.id,user.mustChangePassword]);
 const [refreshing,setRefreshing]=useState(false),[refreshError,setRefreshError]=useState('');const refreshLock=useRef(false);
 async function refresh(){if(refreshLock.current||busy)return;refreshLock.current=true;setRefreshing(true);setRefreshError('');try{
   // Child modules refresh independently. The parent read is awaited exactly once.
   window.dispatchEvent(new CustomEvent('taproom:refresh',{detail:{source:'workspace-toolbar'}}));
   await onRefresh();
  }catch(error){setRefreshError(error instanceof Error?error.message:'刷新未完成，请重试；当前输入已保留。');}finally{refreshLock.current=false;setRefreshing(false);}}
 const voiceEnabled=!!onVoice&&can(user,'model.call');
 const voiceLabel=voiceEnabled?'打开语音录入':'打开工作台';
 const voiceText=voiceLabel+(assistantPending?` · 待核实 ${assistantPending}`:'');
 const role=user.isDeveloper?'开发人员':user.role==='admin'?'管理员':
   user.templateId==='manager'?'店长':user.templateId==='readonly'?'只读岗位':'店员';
 return <div ref={actions} className="top-actions workspace-top-actions" role="group" aria-label="工作区通用操作">
  {page!=='system-management'&&canOpenManagementHub(user)&&<Button asChild variant="outline" className="system-management-entry"><a href="/system-management" aria-label="系统管理" aria-current={['system-management','team','suppliers'].includes(page)?'page':undefined}>系统管理</a></Button>}
  {canNavigateTo(user,'tap-control')&&(voiceEnabled||!['tap-control','account','team'].includes(page))&&(onVoice?<Button variant="outline" disabled={busy} onClick={onVoice} data-voice-entry aria-label={voiceText}>{voiceEnabled?<Mic size={17} aria-hidden="true"/>:<LayoutDashboard size={17} aria-hidden="true"/>}<span>{voiceText}</span></Button>:<Button asChild variant="outline"><a href="/tap-control" data-voice-entry aria-label={voiceText}><LayoutDashboard size={17} aria-hidden="true"/><span>{voiceText}</span></a></Button>)}
  {!user.mustChangePassword&&<FeedbackNotificationEntry key={user.id+':'+user.permissions.join(',')} userId={user.id} passive onOpen={()=>window.dispatchEvent(new Event('taproom:feedback-open'))}/>}
  {page!=='board-overview'&&<Button variant="ghost" disabled={busy||refreshing} onClick={()=>void refresh()} aria-busy={refreshing} aria-label="刷新数据" title="刷新本页数据"><RefreshCw size={17} aria-hidden="true" className={refreshing?'workspace-refreshing':undefined}/><span className="workspace-refresh-label">{refreshing?'正在刷新…':'刷新'}</span></Button>}
  <WorkspaceAccountMenu key={user.id} user={user} role={role} current={page==='account'} onLogout={onLogout}/>
  {refreshError&&<span className="workspace-refresh-error" role="alert">{refreshError}</span>}
 </div>;
}
