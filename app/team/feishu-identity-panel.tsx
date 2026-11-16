'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {uniqueFeishuCandidate,type FeishuIdentityWorkspace} from '@/lib/feishu-identity-matching';
import {confirmDiscardChanges,useUnsavedChanges} from '../use-unsaved-changes';
import styles from './feishu-identity.module.css';

type Change={action:'bind'|'unbind';userId:string;openId?:string;version:number;confirmed:true;appFingerprint:string};
export default function FeishuIdentityPanel({identity,disabled=false}:{identity:string;disabled?:boolean}){
 const [data,setData]=useState<FeishuIdentityWorkspace|null>(null),[selected,setSelected]=useState(''),[person,setPerson]=useState(''),[search,setSearch]=useState(''),[confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[pending,setPending]=useState<Change|null>(null);
 const generation=useRef(0),working=useRef(false),who=useRef(identity),live=useRef(true);
 if(who.current!==identity){who.current=identity;generation.current++;}
 const target=data?.accounts.find(a=>a.id===selected),chosen=data?.people.find(p=>p.openId===person),dirty=!!person||confirmed||!!pending;
 useUnsavedChanges(dirty,busy,'飞书账号关联');
 const current=(ticket:number)=>live.current&&generation.current===ticket;
 async function load(directory=false,check:Change|null=null){
  if(working.current||disabled)return;
  working.current=true;setBusy(true);setError('');const ticket=generation.current;
  try{
   const response=await fetch('/api/team/feishu'+(directory?'?directory=1':''),{cache:'no-store'}),next=await response.json();
   if(!current(ticket))return;
   if(response.status===401||response.status===403){setData(null);setPending(null);setPerson('');setConfirmed(false);window.dispatchEvent(new Event('taproom:identity-refresh'));throw Error(next.message||'当前无维护权限');}
   if(!response.ok||!Array.isArray(next.accounts)||!Array.isArray(next.people))throw Error(next.message||'账号资料读取失败');
   setConfirmed(false);
   setData(old=>directory||!old?next:{...next,people:old.people,directory:old.directory});
   if(check){
    const account=next.accounts.find((a:any)=>a.id===check.userId);
    const saved=account&&(check.action==='unbind'?!account.binding:account.binding?.openId===check.openId&&account.binding?.appFingerprint===check.appFingerprint);
    if(saved){setPending(null);setPerson('');setConfirmed(false);setNotice('已核对保存结果。');}
    else setNotice('尚未核对到本次结果，可重试原操作；不会改为其他人员。');
   }
  }catch(e){if(current(ticket))setError(e instanceof Error?e.message:'读取失败，请重试');}
  finally{if(current(ticket)){working.current=false;setBusy(false);}}
 }
 useEffect(()=>{
  live.current=true;working.current=false;setData(null);setSelected('');setPerson('');setSearch('');setConfirmed(false);setPending(null);setNotice('');setError('');setBusy(false);void load();
  return()=>{live.current=false;generation.current++;};
 },[identity]);
 async function save(change:Change){
  if(working.current||disabled)return;
  working.current=true;setBusy(true);setError('');setNotice('');const ticket=generation.current;
  let uncertain=true;
  try{
   const response=await fetch('/api/team/feishu',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)}),result=await response.json();
   if(!current(ticket))return;
   if(response.status===401||response.status===403){setData(null);setPending(null);setPerson('');setConfirmed(false);window.dispatchEvent(new Event('taproom:identity-refresh'));}
   uncertain=!!result.outcomeUnknown||!!result.committed;
   if(!response.ok)throw Error(result.message||'保存失败');
   setPending(null);setPerson('');setConfirmed(false);setNotice(change.action==='bind'?'飞书账号已关联。':'飞书账号关联已解除。');
   working.current=false;setBusy(false);await load(false,change);
  }catch(e){if(current(ticket)){if(uncertain)setPending(change);else{setPending(null);setConfirmed(false);}setError(e instanceof Error?e.message:'保存结果待核对');}}
  finally{if(current(ticket)){working.current=false;setBusy(false);}}
 }
 function select(value:string){
  if(busy||pending||disabled||dirty&&!confirmDiscardChanges('当前飞书账号关联'))return;
  setSelected(value);setPerson('');setConfirmed(false);setError('');setNotice('');
 }
 const candidate=target&&data&&data.directory.ready?uniqueFeishuCandidate(target,data.accounts,data.people):undefined;
 const filtered=data?.people.filter(p=>(p.name+' '+p.englishName).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))||[];
 const blocked=busy||disabled||!!pending;
 return <section id="feishu-account-binding" className={styles.panel} aria-label="飞书账号关联">
  <div className={styles.heading}><div><h2>飞书账号关联</h2><p>提交付款审批时使用操作员工自己的飞书身份。</p></div><Button type="button" variant="outline" disabled={blocked} onClick={()=>void load(true)}>{busy?'正在处理…':'读取飞书人员'}</Button></div>
  {error&&<p role="alert" className={styles.error}>{error}</p>}{notice&&<p role="status">{notice}</p>}
  {!data&&!busy&&<Button type="button" variant="outline" disabled={disabled} onClick={()=>void load()}>重新读取系统账号</Button>}
  {busy&&!data&&<p role="status">正在读取系统账号…</p>}
  {data&&<>
   <p role="status">{data.directory.message}</p>
   <div className={styles.accounts}>{data.accounts.map(account=><button type="button" key={account.id} disabled={blocked} className={selected===account.id?styles.selected:''} aria-pressed={selected===account.id} onClick={()=>select(account.id)}><strong>{account.name}</strong><span>{account.username}{account.disabled?' · 已停用':''}</span><span>{account.binding?(account.bindingCurrent?'已关联：'+account.binding.name:'原关联所属应用已变化'):'尚未关联'}</span></button>)}</div>
   {target&&<div className={styles.editor}>
    <h3>{target.name}（{target.username}）</h3>
    {target.binding&&<p>当前关联：{target.binding.name}{target.bindingCurrent?'':' · 需要重新关联当前飞书应用'}</p>}
    {target.disabled?<p>该系统账号已停用，只能解除原关联。</p>:<>
     <label>查找飞书人员<Input value={search} disabled={blocked||!data.directory.ready} onChange={e=>setSearch(e.target.value)} placeholder="中文名或英文名"/></label>
     {candidate&&candidate.openId!==target.binding?.openId&&<p>找到姓名一致的候选：{candidate.name}{candidate.englishName?'（'+candidate.englishName+'）':''}。<Button type="button" variant="outline" disabled={blocked} onClick={()=>{setPerson(candidate.openId);setConfirmed(false);}}>选择此人核对</Button></p>}
     <label>关联的飞书人员<select value={person} disabled={blocked||!data.directory.ready} onChange={e=>{setPerson(e.target.value);setConfirmed(false);}}><option value="">请选择并核对本人</option>{(chosen&&!filtered.some(p=>p.openId===chosen.openId)?[chosen,...filtered]:filtered).map(p=><option key={p.openId} value={p.openId} disabled={!p.available}>{p.name}{p.englishName?' / '+p.englishName:''} · 标识尾号 {p.openId.slice(-6)}{p.available?'':'（不可用）'}</option>)}</select></label>
     {data.directory.ready&&!filtered.length&&<p>没有匹配人员，请调整关键词或核对通讯录范围。</p>}
    </>}
    <label className={styles.confirm}><input type="checkbox" disabled={blocked} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>我已核对系统账号与飞书人员，确认本次关联或解除操作。</span></label>
    <div className={styles.actions}>
     <Button type="button" disabled={blocked||!confirmed||!chosen||target.disabled} onClick={()=>void save({action:'bind',userId:target.id,openId:person,version:target.version,confirmed:true,appFingerprint:data.appFingerprint})}>确认关联</Button>
     {target.binding&&<Button type="button" variant="outline" disabled={blocked||!confirmed} onClick={()=>void save({action:'unbind',userId:target.id,version:target.version,confirmed:true,appFingerprint:data.appFingerprint})}>解除关联</Button>}
     <Button type="button" variant="outline" disabled={blocked} onClick={()=>{if(!dirty||confirmDiscardChanges('当前飞书账号关联')){setSelected('');setPerson('');setConfirmed(false);}}}>取消</Button>
    </div>
   </div>}
  </>}
  {pending&&<div className={styles.pending}><p>保存结果尚未确认，请核对原操作后继续。</p><div className={styles.actions}><Button type="button" disabled={busy||disabled} onClick={()=>void load(false,pending)}>核对保存结果</Button><Button type="button" variant="outline" disabled={busy||disabled} onClick={()=>void save(pending)}>重试原操作</Button></div></div>}
 </section>;
}
