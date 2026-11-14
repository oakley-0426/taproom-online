'use client';
import {useEffect,useRef,useState} from 'react';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {can,isDeveloper,type PermissionSubject} from '@/lib/permissions';
import {beerOperatingRole,operatingRoles,type Beer,type Store} from '@/lib/domain';
import {beerAbvIssue} from '@/lib/beer-information';
import type {ClassificationOption} from '@/lib/catalog-classifications';
import PreparationClassificationField from '../preparation/preparation-classification-field';
import {useUnsavedChanges,confirmDiscardChanges} from '../use-unsaved-changes';

type Target={beerId:string;name:string;liters:number};
type Identity=PermissionSubject&{id:string};
type Snapshot={state:Pick<Store,'beers'|'businessDay'|'closedDays'>;me:Identity;revision:number};
const fields=(beer:Beer)=>({style:beer.style||'待分类',styleLabel:beer.styleLabel||'',operatingRole:String(beerOperatingRole(beer)),brewery:beer.brewery||'',abv:beer.abv||'',origin:beer.origin||'未知',originLabel:beer.originLabel||''});
type Fields=ReturnType<typeof fields>;
const keys: (keyof Fields)[]=['style','styleLabel','operatingRole','brewery','abv','origin','originLabel'];
const draftKey=(me:string,id:string)=>'taproom:monthly-beer:v1:'+encodeURIComponent(me)+':'+encodeURIComponent(id);
function changed(a:Fields,b:Fields){
  const patch:Partial<Fields>={};
  for(const k of keys)if(a[k]!==b[k])patch[k]=b[k];
  for(const [base,label] of [['style','styleLabel'],['origin','originLabel']] as const)if(base in patch||label in patch){patch[base]=b[base];patch[label]=b[label];}
  return patch;
}
async function read<T,>(url:string,signal?:AbortSignal):Promise<T>{
  const res=await fetch(url,{cache:'no-store',signal});const data=await res.json();
  if(!res.ok)throw Error(data.message||'资料读取失败，请重试。');return data;
}
type Loaded={base:Fields;me:Identity;revision:number;closed:boolean};
export default function BeerMaintenance({target,onClose,onSaved,trigger}:{target:Target;onClose:()=>void;onSaved:()=>void;trigger:HTMLElement|null}){
  const [source,load]=useState<Loaded|null>(null),[form,edit]=useState<Fields|null>(null),[attempt,retry]=useState(0);
  const [options,setOptions]=useState<ClassificationOption[]>([]),[catalog,setCatalog]=useState<'loading'|'ready'|'error'>('loading'),[catalogTry,retryCatalog]=useState(0);
  const [error,fail]=useState(''),[busy,setBusy]=useState(false),[optionBusy,setOptionBusy]=useState(false),[reason,setReason]=useState('');
  const [draftNote,setDraftNote]=useState(''),[conflict,setConflict]=useState(false);
  const pending=useRef<{key:string;body:string}|null>(null),lock=useRef(false),alive=useRef(true);
  const submitted=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    const ctrl=new AbortController();load(null);edit(null);fail('');setConflict(false);setDraftNote('');setReason('');pending.current=null;
    read<Snapshot>('/api/store',ctrl.signal).then(({state,me,revision})=>{
      if(ctrl.signal.aborted)return;
      if(!isDeveloper(me)||!can(me,'beer.view'))throw Error('当前账号没有查看酒款资料的权限。');
      const beer=state.beers.find(b=>b.id===target.beerId);
      if(!beer)throw Error('这款酒的主档已不存在，请关闭窗口并刷新月报。');
      const base=fields(beer);let value={...base};
      try{
        const draft=JSON.parse(sessionStorage.getItem(draftKey(me.id,target.beerId))||'null');
        if(draft&&keys.every(k=>typeof draft.base?.[k]==='string'&&typeof draft.form?.[k]==='string')){
          const patch=changed(draft.base,draft.form);
          const overlaps:string[]=[];
          const groups:{label:string;fields:(keyof Fields)[]}[]=[
            {label:'酒型',fields:['style','styleLabel']},{label:'产地',fields:['origin','originLabel']},
            {label:'经营角色',fields:['operatingRole']},{label:'酒厂',fields:['brewery']},{label:'酒精度',fields:['abv']}
          ];
          for(const group of groups){
            if(!group.fields.some(k=>k in patch))continue;
            if(group.fields.every(k=>draft.form[k]===base[k]))continue;
            if(group.fields.some(k=>draft.base[k]!==base[k])){
              const show=(data:Fields)=>group.fields.map(k=>data[k]).filter(Boolean).join(' · ')||'未填写';
              overlaps.push(group.label+'：系统为「'+show(base)+'」，原填写为「'+show(draft.form)+'」');
            }else for(const k of group.fields)value[k]=draft.form[k];
          }
          setReason(typeof draft.reason==='string'?draft.reason:'');
          setDraftNote(overlaps.length?'以下项目已有更新，请核对后重新选择；其他填写已保留。'+overlaps.join('；'):'已核对最新资料，并恢复本页的填写内容。');
        }
      }catch{setDraftNote('本机草稿不可用，已载入系统资料。');}
      load({base,me,revision,closed:state.closedDays.includes(state.businessDay)});edit(value);
    }).catch(e=>{if(!ctrl.signal.aborted)fail(e instanceof TypeError?'无法连接服务器，请检查网络后重试。':e.message);});
    return()=>ctrl.abort();
  },[target.beerId,attempt]);
  const me=source?.me;
  useEffect(()=>{
    if(!me)return;
    const ctrl=new AbortController();setCatalog('loading');
    if(!can(me,'catalog.view')){setOptions([]);setCatalog('ready');return;}
    read<{classifications:ClassificationOption[]}>('/api/catalog',ctrl.signal).then(d=>{if(!ctrl.signal.aborted){setOptions(d.classifications);setCatalog('ready');}}).catch(()=>{if(!ctrl.signal.aborted)setCatalog('error');});
    return()=>ctrl.abort();
  },[me,catalogTry]);
  const dirty=!!(form&&source&&(keys.some(k=>source.base[k]!==form[k])||reason)),working=busy||optionBusy;
  useUnsavedChanges(dirty,working,'酒款资料');
  useEffect(()=>{
    if(!source||!form||submitted.current)return;
    try{
      const key=draftKey(source.me.id,target.beerId);
      if(dirty)sessionStorage.setItem(key,JSON.stringify({base:source.base,form,reason}));else sessionStorage.removeItem(key);
    }catch{setDraftNote('浏览器不能暂存草稿，请在关闭窗口前保存。');}
  },[source,form,target.beerId,dirty,reason]);
  function forget(){
    if(source)try{sessionStorage.removeItem(draftKey(source.me.id,target.beerId));}catch{/* storage may be disabled */}
  }
  function close(){if(working||dirty&&!confirmDiscardChanges('酒款资料'))return;forget();onClose();}
  const writable=!!source&&can(me,'beer.edit')&&(!source.closed||can(me,'history.write'));
  async function save(){
    if(lock.current||!source||!form||!writable||working||conflict)return;
    const patch=changed(source.base,form);
    if(!Object.keys(patch).length)return;
    if('abv' in patch){const message=beerAbvIssue(patch.abv,{required:true});if(message){fail(message);return;}}
    if('brewery' in patch&&!form.brewery.trim()){fail('请输入酒厂名称。');return;}
    if(source.closed&&!reason.trim()){fail('请填写营业结束后的补录原因。');return;}
    const body=JSON.stringify({type:'beerProfileUpdate',revision:source.revision,payload:{beerId:target.beerId,...patch,...(source.closed?{correctionReason:reason.trim()}:{})}});
    if(pending.current?.body!==body)pending.current={body,key:crypto.randomUUID()};
    lock.current=true;setBusy(true);fail('');
    try{
      const response=await fetch('/api/store',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key,'X-Board-User-Id':source.me.id},body});
      const data=await response.json();if(!alive.current)return;
      if(!response.ok){
        if(response.status===409){setConflict(true);throw Error('系统资料已更新。重新核对后可继续保存。');}
        throw Error(data.message||'保存失败，填写内容已保留。');
      }
      submitted.current=true;forget();onSaved();
    }catch(e){if(alive.current)fail(e instanceof TypeError?'未能确认保存结果。请检查网络后重试。':e instanceof Error?e.message:'保存失败，请重试。');}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  const missing=form?[...(!form.style||form.style==='待分类'?['酒型']:[]),...(!form.operatingRole?['经营角色']:[]),...(!form.brewery.trim()||/^(未知|待补充|待核对)$/.test(form.brewery)?['酒厂']:[]),...(!form.abv.trim()?['酒精度']:[]),...(form.origin==='未知'?['产地']:[])]:[];
  const classification=(kind:'style'|'origin')=>form&&<PreparationClassificationField kind={kind} base={form[kind]} label={form[kind==='style'?'styleLabel':'originLabel']} options={options} ready={catalog==='ready'} readError={catalog==='error'?'分类目录读取失败。':''} issue="" canAdd={writable&&can(me,'catalog.view')&&can(me,'catalog.edit')} disabled={!writable||working||conflict} onChange={p=>edit({...form,...p})} onAdded={o=>setOptions(v=>[...v.filter(x=>x.kind!==o.kind||x.name!==o.name),o])} onBusy={setOptionBusy}/>;
  return <Dialog open onOpenChange={v=>{if(!v)close();}}><DialogContent className="mr-maintenance" onCloseAutoFocus={e=>{e.preventDefault();if(trigger?.isConnected)trigger.focus({preventScroll:true});else document.getElementById('mr-beers-heading')?.focus({preventScroll:true});}}>
    <DialogHeader><DialogTitle>维护酒款资料</DialogTitle><DialogDescription>{target.name} · {target.liters} L</DialogDescription></DialogHeader>
    {!source&&!error&&<p role="status">正在读取酒款资料…</p>}
    {source&&form&&<>
      <div className="mr-pending" aria-live="polite"><strong>{missing.length?'待补充：'+missing.join('、'):'月报所需资料已齐全'}</strong><p>可先保存已核实的项目。酒型与经营角色会同步到酒款主档，并用于月报统计。</p></div>
      {draftNote&&<p role="status">{draftNote}</p>}
      {!writable&&<p role="status">{source.closed&&can(me,'beer.edit')?'营业日已结束，当前账号没有补录权限。':'当前账号仅可查看酒款资料。'}</p>}
      <fieldset disabled={!writable||working||conflict} className="mr-fields">
        {classification('style')}
        <label>经营角色<select value={form.operatingRole} onChange={e=>edit({...form,operatingRole:e.target.value})}><option value="">未标注</option>{operatingRoles.map(r=><option key={r}>{r}</option>)}</select></label>
        <label>酒厂<input value={form.brewery} maxLength={120} onChange={e=>edit({...form,brewery:e.target.value})}/></label>
        <label>酒精度（%）<input type="text" inputMode="decimal" placeholder="0–100" value={form.abv} onChange={e=>edit({...form,abv:e.target.value})}/></label>
        {classification('origin')}
        {source.closed&&writable&&<label>补录原因<input value={reason} maxLength={300} onChange={e=>setReason(e.target.value)}/></label>}
      </fieldset>
      {catalog==='error'&&<Button variant="outline" onClick={()=>retryCatalog(i=>i+1)}>重新读取分类目录</Button>}
    </>}
    {error&&<p role="alert" className="error-box">{error}</p>}
    <div className="mr-maintenance-actions"><Button variant="outline" disabled={working} onClick={close}>{writable?'取消':'关闭窗口'}</Button>
      {!source&&error&&<Button onClick={()=>retry(i=>i+1)}>重试</Button>}
      {conflict?<Button onClick={()=>retry(i=>i+1)}>载入最新资料</Button>:writable&&<Button disabled={!form||!source||!keys.some(k=>source.base[k]!==form[k])||working} onClick={()=>void save()}>{busy?'正在保存…':'保存资料'}</Button>}
    </div>
  </DialogContent></Dialog>;
}
