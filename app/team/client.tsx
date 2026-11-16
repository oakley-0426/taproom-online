'use client';
import {hasAdministratorAccess} from '@/lib/permissions';
import SystemPageFrame from '../system-page-frame';
import FeishuIdentityPanel from './feishu-identity-panel';
import {confirmDiscardChanges,useUnsavedChanges} from '../use-unsaved-changes';
import {useEffect,useRef,useState} from 'react';
import {permissionLabels,allPermissions,effectivePermissions,can,type Permission} from '@/lib/permissions';
import {employeeEditRestriction,employeeManagementRestriction,inheritPermission,invalidPermissionGrants,overrideChanges,permissionChanges,permissionGrantRestriction,permissionGroups,permissionSource,setPermissionChecked} from '@/lib/permission-editor';
import {BrandLogo} from '../brand';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import styles from './team.module.css';

const teamDescription='每人使用独立登录名，初始密码须先修改。开发人员固定具有全部管理员能力；其他岗位的个人禁止优先。';
export default function Team({embedded=false}:{embedded?:boolean}){
 const [data,D]=useState<any>(null),[error,E]=useState(''),[busy,B]=useState(false),[selected,S]=useState(''),[name,N]=useState(''),[username,U]=useState(''),[password,P]=useState(''),[template,T]=useState('staff'),[allow,A]=useState<Permission[]>([]),[deny,X]=useState<Permission[]>([]),[review,R]=useState(false),[editing,Editing]=useState(false),[templateEdit,TE]=useState(''),[templateGrants,TG]=useState<Permission[]>([]);
 const working=useRef(false),readSequence=useRef(0),identity=useRef(''),employeeBaseline=useRef(''),templateBaseline=useRef(''),employeeVersion=useRef<number|undefined>(undefined),templateVersion=useRef(0);
 const employeeSignature=JSON.stringify([name,username,template,[...allow].sort(),[...deny].sort()]);
 const employeeDirty=!!password||editing&&employeeSignature!==employeeBaseline.current,templateDirty=!!templateEdit&&JSON.stringify([...templateGrants].sort())!==templateBaseline.current;
 useUnsavedChanges(employeeDirty||templateDirty,busy,'员工或岗位资料');
 function populate(u:any,keepPassword=false){employeeVersion.current=u?.permissionVersion;const nextName=u?.name||'',nextUsername=u?.username||'',nextTemplate=u?.templateId||'staff',nextAllow=u?.allow||[],nextDeny=u?.deny||[];employeeBaseline.current=JSON.stringify([nextName,nextUsername,nextTemplate,[...nextAllow].sort(),[...nextDeny].sort()]);S(u?.id||'');N(nextName);U(nextUsername);if(!keepPassword)P('');T(nextTemplate);A(nextAllow);X(nextDeny);R(false);}
 function populateTemplate(id:string,fresh=data){const saved=fresh?.templates.find((t:any)=>t.id===id),permissions=saved?.permissions||[];templateVersion.current=saved?.version||0;templateBaseline.current=JSON.stringify([...permissions].sort());TE(id);TG(permissions);}
 async function load(){const ticket=++readSequence.current,r=await fetch('/api/team',{cache:'no-store'}),d=await r.json();if(ticket!==readSequence.current)return null;if(!r.ok){if(r.status===401||r.status===403){identity.current='';populate(null);Editing(false);populateTemplate('');D(null);}throw Error(d.message);}
  const nextIdentity=JSON.stringify([d.me.id,d.me.isOwner,d.me.isDeveloper,!!d.me.mustChangePassword,[...d.me.permissions].sort()]);
  if(identity.current&&identity.current!==nextIdentity){populate(null);Editing(false);populateTemplate('');E('账号或权限已变化，请重新选择员工或岗位模板。');}
  identity.current=nextIdentity;D(d);return d;
 }
 useEffect(()=>{void load().catch(e=>E(e.message));const refresh=()=>{if(!working.current&&!document.hidden)void load().catch(e=>E(e.message));};const timer=setInterval(refresh,12000);window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:identity-refresh',refresh);document.addEventListener('visibilitychange',refresh);return()=>{++readSequence.current;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:identity-refresh',refresh);document.removeEventListener('visibilitychange',refresh);};},[]);
 function select(id:string){if(working.current||employeeDirty&&!confirmDiscardChanges('当前员工资料'))return;populate(data.users.find((u:any)=>u.id===id));Editing(!id);E('');}
 function cancelEmployee(){if(working.current||employeeDirty&&!confirmDiscardChanges('当前员工资料'))return;populate(data.users.find((u:any)=>u.id===selected));Editing(false);E('');}
 function startEditing(){if(working.current)return;populate(data.users.find((u:any)=>u.id===selected),true);Editing(true);}
 function selectTemplate(id:string){if(working.current||templateDirty&&!confirmDiscardChanges('当前岗位模板'))return;populateTemplate(id);E('');}
 async function save(payload:any,method='PATCH'){
  if(working.current)return;working.current=true;B(true);E('');
  try{
   const r=await fetch('/api/team',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),d=await r.json();if(!r.ok)throw Error(d.message);
   if(payload.action==='reset')P('');const fresh=await load();
   if(!fresh)return;
   if(payload.action==='grant'){populate(fresh.users.find((u:any)=>u.id===(d.id||selected)),!!selected);Editing(false);}
   if(payload.action==='template')populateTemplate(payload.templateId,fresh);
   if(['reset','disable','revoke'].includes(payload.action)&&payload.userId===selected&&payload.version===employeeVersion.current)employeeVersion.current=fresh.users.find((u:any)=>u.id===selected)?.permissionVersion;
  }catch(e){E((e as Error).message);}finally{working.current=false;B(false);}
 }
 const target=data?.users.find((u:any)=>u.id===selected),role=data?.templates.find((t:any)=>t.id===template),base:Permission[]=role?.permissions||[],overrides={allow,deny},effective=target&&!editing?target.permissions:effectivePermissions(base,allow,deny),before:Permission[]=target?.permissions||[];
 const editRestriction=data?employeeEditRestriction(data.me,target):null,editable=!!data&&editing&&!editRestriction&&!busy;
 const managementRestriction=target&&data?employeeManagementRestriction(data.me,target):null;
 const invalidGrants=data?invalidPermissionGrants(data.me,template,base,overrides):[];
 const roleRestriction=['developer','manager'].includes(template)&&(!hasAdministratorAccess(data?.me)||!can(data?.me,'employee.managers'))?'仅完整管理员可设置此分类':role?.protected&&template!=='developer'?'此岗位受保护，请明确选择普通岗位后再保存':null;
 const differences=permissionChanges(before,effective),changedOverrides=overrideChanges({allow:target?.allow||[],deny:target?.deny||[]},overrides),oldBase:Permission[]=data?.templates.find((t:any)=>t.id===target?.templateId)?.permissions||[];
 function check(permission:Permission,checked:boolean){const next=setPermissionChecked(base,overrides,permission,checked);A(next.allow);X(next.deny);R(false);}
 function inherit(permission:Permission){const next=inheritPermission(overrides,permission);A(next.allow);X(next.deny);R(false);}
 useEffect(()=>{if(editing&&editRestriction){populate(target);Editing(false);}},[editing,editRestriction,target]);
 const showSheet=!!target||editing;
 const content=<section className={`team-page ${styles.page}`}>
  <BrandLogo/><a href="/">← 返回系统</a>{embedded&&<><h2>员工与岗位权限</h2><p>{teamDescription}</p></>}
  {error&&<div className="error-box" role="alert"><p>{error}</p>{!data&&<Button type="button" variant="outline" disabled={busy} onClick={()=>{E('');void load().catch(e=>E(e.message));}}>重新读取员工资料</Button>}</div>}
  {!data&&!error&&<p role="status">正在读取员工资料…</p>}
  {data&&<>
   <h2>员工列表</h2><p className={styles.scrollHint}>可横向滚动查看最近登录；点选员工可查看完整权限单。</p>
   <div className={styles.tableScroll} role="region" aria-label="员工列表，可横向滚动" tabIndex={0}><table className={styles.table}>
    <thead><tr>{['姓名','登录名','岗位','状态','最近登录','有效权限'].map(x=><th scope="col" key={x}>{x}</th>)}</tr></thead>
    <tbody>{data.users.map((u:any)=><tr key={u.id} aria-selected={selected===u.id}>
     <td><button type="button" disabled={busy} onClick={()=>select(u.id)}>{u.name}{u.isOwner?'（所有者）':''}</button></td><td>{u.username}</td>
     <td>{data.templates.find((t:any)=>t.id===u.templateId)?.name||u.templateId}</td><td>{u.disabled?'已停用':'启用'}{u.mustChangePassword?' / 待改密':''}</td>
     <td>{u.lastLoginAt?new Date(u.lastLoginAt).toLocaleString():'尚未登录'}</td><td><button type="button" className={styles.permissionLink} disabled={busy} onClick={()=>select(u.id)} aria-label={`查看${u.name}完整权限单`}>{u.permissions.length} / {allPermissions.length} 项<span>查看权限单</span></button></td>
    </tr>)}</tbody>
   </table></div>
   {can(data.me,'employee.create')&&<Button type="button" disabled={busy} onClick={()=>select('')}>新建员工</Button>}
   {!showSheet&&<p>点选员工姓名，查看已授权、未授权及权限来源。</p>}
   {showSheet&&<section className={styles.employeeDetail} aria-label="员工完整权限单">
    <div className={styles.detailHeading}><h2>{target?`${target.name} · 完整权限单`:'创建员工'}</h2>{target&&!editing&&!editRestriction&&<Button type="button" onClick={startEditing}>修改员工权限</Button>}{editing&&<Button type="button" variant="outline" disabled={busy} onClick={cancelEmployee}>{target?'取消修改':'取消新建'}</Button>}</div>
    {editRestriction&&<p className={styles.notice}>{editRestriction}</p>}
    {!editing&&target&&!editRestriction&&<p>当前为查看模式，点击“修改员工权限”后可勾选调整。</p>}
    <form className={`form-stack ${styles.employeeForm}`} onSubmit={e=>{
     e.preventDefault();if(!editable||roleRestriction||invalidGrants.length)return;
     if(!review){R(true);return;}
     void save({action:'grant',userId:selected,version:employeeVersion.current,name,username,password,templateId:template,allow,deny},selected?'PATCH':'POST');
    }}>
     <fieldset className={styles.identityFields} disabled={!editable}>
      <label>姓名<Input required maxLength={80} value={name} onChange={e=>{N(e.target.value);R(false);}}/></label>
      <label>登录名<Input required disabled={!!selected} minLength={3} maxLength={60} value={username} onChange={e=>{U(e.target.value);R(false);}}/></label>
      {!selected&&<label>初始密码<Input type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={password} onChange={e=>{P(e.target.value);R(false);}}/></label>}
      <label>账号分类与岗位<select value={template} onChange={e=>{T(e.target.value);if(e.target.value==='developer'){A([]);X([]);}R(false);}}>{data.templates.filter((t:any)=>!t.protected||t.id==='developer'&&hasAdministratorAccess(data.me)||t.id===template).map((t:any)=><option key={t.id} value={t.id} disabled={!!t.protected&&t.id!=='developer'||['developer','manager'].includes(t.id)&&(!hasAdministratorAccess(data.me)||!can(data.me,'employee.managers'))}>{t.name}</option>)}</select></label>
     </fieldset>
     <div className={styles.sheetSummary}><strong>完整清单 {allPermissions.length} 项</strong><span>已授权 {effective.length} · 未授权 {allPermissions.length-effective.length}</span></div>
     <p className={styles.sheetHelp}>{template==='developer'?'开发人员固定拥有完整管理员能力及双端反馈处理权。需要撤销时，请改为其他岗位。':<>勾选表示有效授权，取消岗位已授予项会记为个人明确禁止；取消个人额外授权会移除该项允许。未改动的个人覆盖保持原样。“恢复岗位继承”仅清除该项个人覆盖，个人明确禁止始终优先。</>}</p>
     {editing&&<p className={styles.sheetHelp}>开发人员固定具有全部管理员能力，并可处理双端全部反馈；其他岗位保留个人权限覆盖。</p>}
     <div className={styles.permissionGroups}>{permissionGroups.map(group=>{
      const count=group.permissions.filter(p=>effective.includes(p)).length;
      return <details key={group.id} className={styles.permissionGroup} open>
       <summary><strong>{group.name}</strong><span>已授权 {count} / {group.permissions.length}</span></summary>
       <div className={styles.permissionRows}>{group.permissions.map(p=>{
        const granted=effective.includes(p),restriction=permissionGrantRestriction(data.me,template,p),hasOverride=allow.includes(p)||deny.includes(p),source=permissionSource(base,overrides,p);
        return <div key={p} className={styles.permissionRow} data-permission={p}>
         <label className={styles.permissionLabel}><input type="checkbox" aria-label={permissionLabels[p]} checked={granted} disabled={!editable||template==='developer'||!granted&&!!restriction} onChange={e=>check(p,e.target.checked)}/><span><strong>{permissionLabels[p]}</strong><span className={styles.permissionMeta}><span className={granted?styles.granted:styles.notGranted}>{granted?'已授权':'未授权'}</span><span>{source}</span></span>{editing&&restriction&&<small className={styles.restriction}>{restriction}{granted?'，可取消此项':''}</small>}</span></label>
         {hasOverride&&<button type="button" className={styles.inheritButton} disabled={!editable||base.includes(p)&&!!restriction} onClick={()=>inherit(p)} aria-label={`${permissionLabels[p]}恢复岗位继承`}>恢复岗位继承</button>}
        </div>;
       })}</div>
      </details>;
     })}</div>
     {editing&&(roleRestriction||invalidGrants.length>0)&&<p className={styles.notice} role="alert">{roleRestriction||`以下权限不能按当前岗位和授权范围保存，请取消勾选：${invalidGrants.map(p=>permissionLabels[p]).join('、')}`}</p>}
     {review&&<section className={styles.review} role="status"><h3>保存前权限差异</h3><p>新增：{differences.added.map(p=>permissionLabels[p]).join('、')||'无'}</p><p>撤销：{differences.removed.map(p=>permissionLabels[p]).join('、')||'无'}</p><p>姓名：{target?.name||'新员工'} → {name}；岗位：{data.templates.find((t:any)=>t.id===target?.templateId)?.name||'新员工'} → {role?.name}</p>{changedOverrides.length>0&&<details><summary>个人覆盖变化 {changedOverrides.length} 项</summary><ul>{changedOverrides.map(p=><li key={p}>{permissionLabels[p]}：{permissionSource(oldBase,{allow:target?.allow||[],deny:target?.deny||[]},p)} → {permissionSource(base,overrides,p)}</li>)}</ul></details>}<p>仅保存当前员工；岗位模板和其他员工不会改变。权限保存后下一次请求生效，进行中的操作在提交前再次验证。</p></section>}
     {editing&&<div className={styles.saveBar}><Button disabled={!editable||!!roleRestriction||invalidGrants.length>0}>{review?'确认保存':'查看差异'}</Button><span>{review?'请核对以上差异后保存':'先查看新增与撤销，再确认保存'}</span></div>}
    </form>
   </section>}
   {target&&!managementRestriction&&(can(data.me,'employee.disable')||can(data.me,'employee.reset'))&&<section className={`form-stack ${styles.accountActions}`}><h3>账号操作</h3>
    {can(data.me,'employee.disable')&&<><Button disabled={busy} onClick={()=>save({action:'disable',userId:selected,version:target.permissionVersion,disabled:!target.disabled})}>{target.disabled?'启用员工':'停用并退出所有设备'}</Button><Button disabled={busy} onClick={()=>save({action:'revoke',userId:selected,version:target.permissionVersion})}>退出所有已登录设备</Button></>}
    {can(data.me,'employee.reset')&&<form onSubmit={e=>{e.preventDefault();void save({action:'reset',userId:selected,version:target.permissionVersion,password});}}><label>新初始密码<Input type="password" required minLength={10} maxLength={128} autoComplete="new-password" value={password} onChange={e=>P(e.target.value)}/></label><Button disabled={busy}>重置密码并退出所有设备</Button></form>}
   </section>}
   {hasAdministratorAccess(data.me)&&can(data.me,'template.edit')&&<section className={styles.templateEditor}><h2>可编辑岗位模板</h2><p>修改模板会立即影响所有引用该岗位的员工；个人禁止继续优先。</p><label>选择岗位模板<select disabled={busy} value={templateEdit} onChange={e=>selectTemplate(e.target.value)}><option value="">选择模板</option>{data.templates.filter((t:any)=>!t.protected).map((t:any)=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    {templateEdit&&<><div className={styles.permissionGroups}>{permissionGroups.map(group=><details key={group.id} className={styles.permissionGroup} open><summary>{group.name}</summary><div className={styles.permissionRows}>{group.permissions.map(p=><label key={p} className={styles.templatePermission}><input type="checkbox" checked={templateGrants.includes(p)} disabled={busy||!!permissionGrantRestriction(data.me,templateEdit,p)&&!templateGrants.includes(p)} onChange={e=>TG(e.target.checked?[...templateGrants,p]:templateGrants.filter(x=>x!==p))}/>{permissionLabels[p]}</label>)}</div></details>)}</div><p>新增：{templateGrants.filter(p=>!data.templates.find((t:any)=>t.id===templateEdit).permissions.includes(p)).map(p=>permissionLabels[p]).join('、')||'无'}</p><p>撤销：{data.templates.find((t:any)=>t.id===templateEdit).permissions.filter((p:Permission)=>!templateGrants.includes(p)).map((p:Permission)=>permissionLabels[p]).join('、')||'无'}</p><Button disabled={busy} onClick={()=>save({action:'template',templateId:templateEdit,permissions:templateGrants,version:templateVersion.current,staffOperationsPolicyVersion:data.templates.find((t:any)=>t.id===templateEdit)?.staffOperationsPolicyVersion})}>保存上述模板差异</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>selectTemplate('')}>取消模板修改</Button></>}
   </section>}
   {hasAdministratorAccess(data.me)&&can(data.me,'employee.grant')&&<FeishuIdentityPanel identity={identity.current} disabled={busy||employeeDirty||templateDirty}/>}
   <h2>最近变更记录</h2>{data.changes.map((c:any)=><details key={c._id}><summary>{new Date(c.at).toLocaleString()} · {c.actorName} · {c.action} · {c.target}</summary><pre className={styles.audit}>{JSON.stringify(c.changes,null,2)}</pre></details>)}
  </>}
 </section>;
 return embedded?content:<SystemPageFrame page="team" title="员工与岗位权限" description={teamDescription}>{content}</SystemPageFrame>;
}
