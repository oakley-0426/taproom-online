'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {BrandLogo} from './brand';
import {useWorkspaceSettings} from './workspace-settings';
import BuildIdentity from './build-identity';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import styles from './login-panel.module.css';

export default function LoginPanel({onSuccess}:{onSuccess:()=>void}){
 const {supplierLogin}=useWorkspaceSettings();
 const [setup,setSetup]=useState(false),[ready,setReady]=useState(false),[checking,setChecking]=useState(true);
 const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[visible,setVisible]=useState(false);
 const [rememberMe,setRememberMe]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),mounted=useRef(true);
 const check=useCallback(async()=>{
  if(lock.current)return;lock.current=true;setChecking(true);setError('');
  try{const response=await fetch('/api/auth',{cache:'no-store'}),data=await response.json();if(!response.ok)throw Error(data.message||'暂时无法读取登录状态，请重试。');if(mounted.current){setSetup(!!data.setup);setReady(true);}}
  catch(failure){if(mounted.current)setError(failure instanceof TypeError?'连接失败，请检查网络后重试。':(failure as Error).message);}
  finally{lock.current=false;if(mounted.current)setChecking(false);}
 },[]);
 useEffect(()=>{mounted.current=true;void check();return()=>{mounted.current=false;};},[check]);
 async function submit(event:React.FormEvent){
  event.preventDefault();if(lock.current||!ready)return;lock.current=true;setBusy(true);setError('');
  try{const response=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:setup?'setup':'login',username,password,rememberMe})}),data=await response.json();if(!response.ok)throw Error(data.message||'登录未完成，请核对后重试。');if(mounted.current)onSuccess();}
  catch(failure){if(mounted.current)setError(failure instanceof TypeError?'连接失败，输入内容仍在本页，请检查网络后重试。':(failure as Error).message);}
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 return <main className={styles.page}>
  <header className={styles.header}><BrandLogo/><span>门店管理<small>TAPROOM OPERATIONS</small></span></header>
  <div className={styles.content}>
   <section className={styles.intro} aria-labelledby="welcome-title"><p className={styles.eyebrow}>GOOD BEER, GOOD COMPANY.</p><h1 id="welcome-title">每一桶好酒，<br/>都井然有序<span>。</span></h1><p>从订购、资料准备到上枪，<br/>让门店的每一步都有据可循。</p><p className={styles.note}>顽啤猴 · 酒桶与酒头管理</p></section>
   <section className={styles.card} aria-labelledby="login-title"><p className={styles.kicker}>STORE SIGN IN</p><h2 id="login-title">{setup?'创建管理员账号':'门店登录'}</h2>{setup&&<p className={styles.description}>首次使用，请设置门店管理员的账号和密码。</p>}
    <form className={styles.form} onSubmit={submit} aria-busy={busy||checking}>
     <label htmlFor="store-username">登录账号<Input id="store-username" name="username" required autoComplete="username" minLength={3} maxLength={60} value={username} disabled={busy} onChange={event=>setUsername(event.target.value)} placeholder="请输入登录账号" aria-describedby={setup?'account-hint':undefined}/></label>
     {setup&&<p id="account-hint" className={styles.hint}>3–60 位，可使用英文、数字或 _.@-</p>}
     <label htmlFor="store-password"><span id="store-password-label">登录密码</span><span className={styles.password}><Input id="store-password" aria-labelledby="store-password-label" name="password" required type={visible?'text':'password'} autoComplete={setup?'new-password':'current-password'} minLength={10} maxLength={128} value={password} disabled={busy} onChange={event=>setPassword(event.target.value)} placeholder={setup?'设置至少 10 位的密码':'请输入登录密码'}/><button type="button" disabled={busy} aria-label={visible?'隐藏登录密码':'显示登录密码'} aria-pressed={visible} onClick={()=>setVisible(value=>!value)}>{visible?'隐藏':'显示'}</button></span></label>
     <div className={styles.remember}>
      <label><input type="checkbox" name="rememberMe" checked={rememberMe} disabled={busy} onChange={event=>setRememberMe(event.target.checked)} aria-describedby="store-session-hint"/>保持登录 30 天</label>
      <p id="store-session-hint">{rememberMe?'共用设备请勿勾选，以免他人使用你的账号。':'默认登录 24 小时。'}</p>
     </div>
     {error&&<p role="alert" className="error-box">{error}</p>}
     {checking&&<p role="status" className={styles.hint}>正在读取登录状态…</p>}
     {!checking&&!ready?<Button type="button" variant="outline" onClick={()=>void check()}>重新连接</Button>:<Button type="submit" disabled={busy||!ready}>{busy?'正在处理…':setup?'创建管理员并继续':'登录并继续'}</Button>}
    </form>
    <div className={styles.help}>{setup&&<strong>妥善保管管理员账号</strong>}<p>{setup?'管理员可以为店员开通独立账号，并设置工作权限。':'首次登录或忘记密码，请联系门店管理员。'}</p>{!setup&&supplierLogin&&<a href="/supplier/login">前往供应商登录 →</a>}</div>
    <BuildIdentity className={styles.build}/>
   </section>
  </div><footer className={styles.footer}>NAUGHTY MONKEY <span>×</span> GOOD BEER, GOOD COMPANY.</footer>
 </main>;
}
