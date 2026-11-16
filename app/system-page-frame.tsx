'use client';

import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {type PermissionSubject} from '@/lib/permissions';
import {canNavigateTo,canOpenManagementHub} from '@/lib/system-navigation';
import SystemSidebar from './system-sidebar';
import WorkspaceTopActions from './workspace-top-actions';
import WorkspaceHeading from './workspace-heading';
import SessionGate,{sessionReadError,type SessionGateState} from './session-gate';
import OperationsObservationProvider from './operations-observation-provider';

export type SystemPageIdentity=PermissionSubject&{id:string;name:string;role?:string;isOwner?:boolean;isDeveloper?:boolean;feedbackSupportLead?:boolean};

/** Standalone account/team forms share navigation and the existing account session. */
export default function SystemPageFrame({page,title,description,children,renderAuthenticated}:{title:string;description?:string;page:'board-overview'|'account'|'team'|'succession'|'preparation'|'suppliers'|'system-management'|'developer-feedback'|'counter-orders'|'monthly-report';children?:ReactNode;renderAuthenticated?:(user:SystemPageIdentity)=>ReactNode}) {
  const [user,setUser]=useState<SystemPageIdentity|null>(null),[sessionGate,setSessionGate]=useState<SessionGateState>('checking'),[error,setError]=useState(''),[ended,setEnded]=useState(false);
  const request=useRef<AbortController|null>(null),sequence=useRef(0),stopped=useRef(false),identityId=useRef<string|null>(null);
  const refresh=useCallback(async()=>{
    if(stopped.current) return;
    request.current?.abort(); const controller=new AbortController(); request.current=controller; const ticket=++sequence.current;
    try {
      const response=await fetch('/api/account',{cache:'no-store',signal:controller.signal});
      if(controller.signal.aborted||ticket!==sequence.current||stopped.current) return;
      if(response.status===401) {
        setUser(null);setSessionGate('anonymous');setError('');
        window.dispatchEvent(new CustomEvent('taproom:feedback-context',{detail:{userId:null,page}}));
        return;
      }
      const data=await response.json();
      if(controller.signal.aborted||ticket!==sequence.current||stopped.current) return;
      if(!response.ok) throw Error(data.message||'无法读取当前账号');
      if(!data.user?.id||!Array.isArray(data.user.permissions)) throw Error('账号状态无效，请刷新重试');
      if(identityId.current&&identityId.current!==data.user.id) {setUser(null);setSessionGate('checking');window.location.reload();return;}
      if(data.user.mustChangePassword&&page!=='account') {setUser(null);setSessionGate('checking');window.location.href='/account';return;}
      identityId.current=data.user.id;
      setUser(data.user);setError('');
    } catch(cause) {
      if(!controller.signal.aborted&&ticket===sequence.current){
        if(page==='monthly-report'||page==='counter-orders')setUser(null);
        setError(sessionReadError(cause));
        setSessionGate(previous=>previous==='anonymous'?previous:'error');
      }
    } finally {if(request.current===controller)request.current=null;}
  },[page]);
  useEffect(()=>{
    stopped.current=false;void refresh();
    const visible=()=>{if(!document.hidden&&!request.current)void refresh();};
    const accountEnded=()=>{stopped.current=true;request.current?.abort();++sequence.current;setEnded(true);window.dispatchEvent(new CustomEvent('taproom:feedback-context',{detail:{userId:null,page}}));};
    const timer=setInterval(visible,12000);
    window.addEventListener('focus',visible);window.addEventListener('taproom:refresh',visible);document.addEventListener('visibilitychange',visible);window.addEventListener('taproom:account-ended',accountEnded);
    return()=>{stopped.current=true;request.current?.abort();++sequence.current;clearInterval(timer);window.removeEventListener('focus',visible);window.removeEventListener('taproom:refresh',visible);document.removeEventListener('visibilitychange',visible);window.removeEventListener('taproom:account-ended',accountEnded);};
  },[page,refresh]);
  async function logout(){
    if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true}))) return;
    stopped.current=true;request.current?.abort();++sequence.current;setUser(null);setSessionGate('signing-out');setError('');
    window.dispatchEvent(new CustomEvent('taproom:feedback-context',{detail:{userId:null,page}}));
    try{
      const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});
      if(!response.ok&&response.status!==401)throw Error();
      setSessionGate('anonymous');
    }catch{
      setError('退出登录未能确认，请检查连接后重试。');setSessionGate('logout-error');
    }
  }
  if(!user&&!ended) return <SessionGate state={sessionGate} error={error} onLogin={()=>{setSessionGate('checking');window.location.reload();}} onRetry={()=>{
    if(sessionGate==='logout-error')void logout();
    else{setSessionGate('checking');void refresh();}
  }}/>;
  if(ended&&page==='account')return <main className="gate"><h1>密码已修改</h1><p role="status">密码已修改，请使用新密码登录。</p><a href="/" className="login">返回登录</a></main>;
  return <div className={ended?'system-account-ended':'shell'}>{user&&!ended&&<OperationsObservationProvider identity={JSON.stringify([user.id,[...user.permissions].sort()])} page={page}/>}{user&&!ended&&<SystemSidebar user={user} current={page} onLogout={()=>void logout()}/>}<div className={ended?undefined:'workspace'} data-workspace-page={page}>{error&&<p role="alert" className="error-box">{error}</p>}<header className="management-global-topbar workspace-toolbar"><WorkspaceHeading title={title} description={description}/>{user&&!ended&&<WorkspaceTopActions user={user} onLogout={logout} page={page} onRefresh={()=>{window.dispatchEvent(new Event('taproom:refresh'));return refresh();}}/>}</header><div key={user?.id}>{!ended&&user&&page!=='account'&&!(page==='system-management'?canOpenManagementHub(user):canNavigateTo(user,page))?<main className="team-page"><p role="alert" className="error-box">当前账号没有此模块的查看权限，请选择已授权的系统入口。</p></main>:!ended?(user&&renderAuthenticated?renderAuthenticated(user):children):null}</div></div></div>;
}
