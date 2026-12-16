'use client';

import {useRef,useState,type FormEvent} from 'react';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import AvatarControl from './avatar-control';
import SystemPageFrame,{type SystemPageIdentity} from '../system-page-frame';

function AccountProfile({user}:{user:SystemPageIdentity}){
 const [current,setCurrent]=useState('');
 const [password,setPassword]=useState('');
 const [confirmation,setConfirmation]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const working=useRef(false);

 async function save(event:FormEvent<HTMLFormElement>){
   event.preventDefault();
   if(working.current)return;
   if(password!==confirmation){setError('两次新密码不一致');return;}
   working.current=true;setBusy(true);setError('');
   try{
     const response=await fetch('/api/account',{
       method:'PATCH',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({currentPassword:current,newPassword:password}),
     });
     const data=await response.json();
     if(!response.ok)throw Error(data.message||'密码修改失败');
     setCurrent('');setPassword('');setConfirmation('');
     window.dispatchEvent(new Event('taproom:account-ended'));
   }catch(cause){
     setError(cause instanceof TypeError?'暂时无法连接，请检查网络。':(cause as Error).message);
   }finally{working.current=false;setBusy(false);}
 }

 return <main className="team-page workspace-profile">
   <header>
     <div><h2>{user.name}</h2><p>登录账号 <strong>{user.username||'暂未取得'}</strong></p></div>
     {!user.mustChangePassword&&<a href="/tap-control">← 返回门店工作台</a>}
   </header>
   {!user.mustChangePassword&&<AvatarControl/>}
   <form className="form-stack" onSubmit={save}>
     <div><h2>修改密码</h2>
       {user.mustChangePassword&&<p role="status">请先修改初始密码，再进入门店。</p>}
       <p>新密码需 10–128 位。修改后需在所有设备重新登录。</p>
     </div>
     <label>当前密码<Input required type="password" autoComplete="current-password" maxLength={128} value={current} onChange={event=>setCurrent(event.target.value)}/></label>
     <label>新密码<Input required type="password" autoComplete="new-password" minLength={10} maxLength={128} value={password} onChange={event=>setPassword(event.target.value)}/></label>
     <label>再次输入新密码<Input required type="password" autoComplete="new-password" minLength={10} maxLength={128} value={confirmation} onChange={event=>setConfirmation(event.target.value)}/></label>
     {error&&<p className="error-box" role="alert">{error}</p>}
     <Button disabled={busy}>{busy?'保存中…':'修改密码'}</Button>
   </form>
 </main>;
}

export default function Account(){
 return <SystemPageFrame page="account" title="我的账号" renderAuthenticated={user=><AccountProfile user={user}/>}/>;
}
