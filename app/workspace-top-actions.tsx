'use client';
import {useRef,useState} from 'react';
import {Mic,RefreshCw} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {PermissionSubject} from '@/lib/permissions';
import {canNavigateTo,canOpenManagementHub,type SystemPage} from '@/lib/system-navigation';
import {FeedbackNotificationEntry} from './feedback-panel';
import WorkspaceAccountMenu from './workspace-account-menu';
import './workspace-top-actions.css';
export type WorkspaceIdentity=PermissionSubject&{id:string;name:string;role?:string;avatarVersion?:number};
/** One action order and feedback notification source across the staff workspace. */
export default function WorkspaceTopActions({user,page,busy=false,assistantPending=0,onVoice,onRefresh,onLogout}:{user:WorkspaceIdentity;page:SystemPage;busy?:boolean;assistantPending?:number;onVoice?:()=>void;onLogout:()=>void;onRefresh:()=>void|Promise<void>}){
 const [refreshing,setRefreshing]=useState(false),[refreshError,setRefreshError]=useState('');const refreshLock=useRef(false);
 async function refresh(){if(refreshLock.current||busy)return;refreshLock.current=true;setRefreshing(true);setRefreshError('');try{await onRefresh();}catch(error){setRefreshError(error instanceof Error?error.message:'刷新未完成，请重试；当前输入已保留。');}finally{refreshLock.current=false;setRefreshing(false);}}
 const voiceText='语音办理'+(assistantPending?` · 待核实${assistantPending}`:''),role=user.isDeveloper?'开发人员':user.role==='admin'?'管理员':'店员';
 return <div className="top-actions workspace-top-actions" role="group" aria-label="工作区通用操作">
  {canOpenManagementHub(user)&&<Button asChild variant="outline" className="system-management-entry"><a href="/system-management" aria-label="系统管理" aria-current={['system-management','team','suppliers'].includes(page)?'page':undefined}>系统管理</a></Button>}
  {canNavigateTo(user,'tap-control')&&(onVoice?<Button variant="outline" disabled={busy} onClick={onVoice} aria-label="语音办理" aria-current={page==='tap-control'?'page':undefined}><Mic size={17} aria-hidden="true"/><span>{voiceText}</span></Button>:<Button asChild variant="outline"><a href="/tap-control" aria-label="语音办理" aria-current={page==='tap-control'?'page':undefined}><Mic size={17} aria-hidden="true"/><span>{voiceText}</span></a></Button>)}
  {!user.mustChangePassword&&<FeedbackNotificationEntry key={user.id+':'+user.permissions.join(',')} userId={user.id} passive onOpen={()=>window.dispatchEvent(new Event('taproom:feedback-open'))}/>}
  <Button variant="ghost" disabled={busy||refreshing} onClick={()=>void refresh()} aria-busy={refreshing} aria-label="刷新数据" title="刷新本页数据，保留当前编辑"><RefreshCw size={17} aria-hidden="true" className={refreshing?'workspace-refreshing':undefined}/><span className="workspace-refresh-label">{refreshing?'正在刷新…':'刷新'}</span></Button>
  <WorkspaceAccountMenu key={user.id} user={user} role={role} current={page==='account'} onLogout={onLogout}/>
  {refreshError&&<span className="workspace-refresh-error" role="alert">{refreshError}</span>}
 </div>;
}
