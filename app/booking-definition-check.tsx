'use client';
import {useEffect,useRef,useState,type MouseEvent} from 'react';
import {Button} from '@/components/ui/button';
import {permissionLabels,type Permission} from '@/lib/permissions';
import './booking-definition-check.css';

const panelId='feishu-payment-form';
type Definition={
  status?:string;needsApprover?:boolean;
  scopes?:{create:boolean|null;upload:boolean|null};
  capability?:{message:string;ready:boolean;formConfigured?:boolean;applicantMapped?:boolean};
  fields:{name:string;type:string;required:boolean|null;mapped:boolean}[];
};
const scope=(value:boolean|null|undefined)=>value==null?'未返回':value?'已获授权':'未获授权';
const statusNames:Record<string,string>={ACTIVE:'启用',INACTIVE:'停用',DELETED:'已删除',UNKNOWN:'未知'};

function focusDefinitionPanel(){
  const panel=document.getElementById(panelId);
  if(!panel)return;
  for(let parent:HTMLElement|null=panel.parentElement;parent;parent=parent.parentElement){if(parent instanceof HTMLDetailsElement)parent.open=true;}
  panel.scrollIntoView({block:'start',behavior:'instant'});
  panel.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});
}

export function BookingDefinitionAccessNotice({missing}:{missing:Permission[]}){
  const [atLink,setAtLink]=useState(false);
  const card=useRef<HTMLElement>(null);
  useEffect(()=>{
    const locate=()=>setAtLink(window.location.hash==='#'+panelId);
    locate();
    window.addEventListener('hashchange',locate);
    return ()=>window.removeEventListener('hashchange',locate);
  },[]);
  useEffect(()=>{
    if(atLink)card.current?.focus();
  },[atLink]);
  if(!atLink||!missing.length)return null;
  return <section id={panelId} ref={card} tabIndex={-1} className="booking-definition-panel" role="status" aria-label="付款表单核对权限">
    <h3>飞书付款表单配置</h3>
    <p>当前账号缺少{missing.map(key=>'「'+permissionLabels[key]+'」').join('、')}权限。请联系门店管理员，或使用已获授权的账号核对。</p>
  </section>;
}

export function BookingDefinitionLink({onConfigure}:{onConfigure?:()=>boolean}={}){
  function follow(event:MouseEvent<HTMLAnchorElement>){
    if(event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
    if(onConfigure&&!onConfigure()){event.preventDefault();return;}
    // Clicking the same fragment a second time doesn't fire hashchange.
    if(window.location.hash==='#'+panelId){
      event.preventDefault();
      focusDefinitionPanel();
    }
  }
  return <a href={'#'+panelId} className="booking-definition-link" onClick={follow}>核对飞书付款表单</a>;
}

export default function BookingDefinitionCheck({pageAnchor=false}:{pageAnchor?:boolean}){
  const [busy,setBusy]=useState(false),[definition,setDefinition]=useState<Definition|null>(null),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{
    if(!pageAnchor)return;
    let frame=0;
    const locate=()=>{
      cancelAnimationFrame(frame);
      if(window.location.hash==='#'+panelId)frame=requestAnimationFrame(focusDefinitionPanel);
    };
    locate();
    window.addEventListener('hashchange',locate);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener('hashchange',locate);};
  },[pageAnchor]);
  async function inspect(){
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);setDefinition(null);setError('');
    try{
      const res=await fetch('/api/procurement/booking-invoices',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'inspectDefinition'}),signal:controller.signal});
      const data=await res.json();
      if(!res.ok)throw Error(data.message||'读取付款表单失败');
      if(!Array.isArray(data.definition?.fields))throw Error('付款表单响应缺少控件列表，请重新读取');
      setDefinition(data.definition);
    }catch(err){
      if(!controller.signal.aborted)setError(err instanceof Error?err.message:'读取付款表单失败，请重试');
    }finally{
      request.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  return <section id={pageAnchor?panelId:undefined} className="booking-definition-panel" aria-label="飞书付款表单配置">
    <div className="booking-definition-heading"><h3>飞书付款表单配置</h3><Button type="button" variant="outline" aria-disabled={busy} onClick={()=>void inspect()}>{busy?'正在核对…':'只读核对飞书付款表单'}</Button></div>
    {error&&<p role="alert" className="error-box">{error}</p>}
    {definition&&<div className="booking-definition-result" role="status">
      <p>{definition.capability?.message}</p>
      <dl>
        {definition.status&&<div><dt>飞书表单状态</dt><dd>{statusNames[definition.status]||definition.status}</dd></div>}
        <div><dt>发起权限</dt><dd>{scope(definition.scopes?.create)}</dd></div>
        <div><dt>附件权限</dt><dd>{scope(definition.scopes?.upload)}</dd></div>
        {typeof definition.capability?.formConfigured==='boolean'&&<div><dt>本地表单配置</dt><dd>{definition.capability.formConfigured?'已加载':'待配置'}</dd></div>}
        {typeof definition.capability?.applicantMapped==='boolean'&&<div><dt>当前账号发起人</dt><dd>{definition.capability.applicantMapped?'已关联':'待关联'}</dd></div>}
        {typeof definition.needsApprover==='boolean'&&<div><dt>发起时自选审批人</dt><dd>{definition.needsApprover?'需要':'无需'}</dd></div>}
      </dl>
      <h4>表单控件映射</h4>
      {definition.fields.length?<ul>{definition.fields.map((field,index)=><li key={index}><strong>{field.name||'未命名控件'}</strong><span>{field.type} · {field.required==null?'必填状态未返回':field.required?'必填':'选填'} · {field.mapped?'已映射':'待映射'}</span></li>)}</ul>:<p>未返回表单控件</p>}
    </div>}
  </section>;
}
