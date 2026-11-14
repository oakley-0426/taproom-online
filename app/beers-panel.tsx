"use client";
import {useEffect,useRef,useState} from 'react';
import BeerImageUpload from './beer-image-upload';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {beerOperatingRole,isOperatingRole,operatingRoles,styles,type Beer,type Store} from '@/lib/domain';
import {beerAbvIssue} from '@/lib/beer-information';
import {beerInformationForm,beerInformationSave,decodeBeerInformationDraft,encodeBeerInformationDraft,type BeerInformationDraft,type BeerInformationForm} from '@/lib/beer-information-draft';
import {classificationBasePatch,origins} from '@/lib/catalog-classifications';
import {BeerArtwork} from './brand';
import {confirmDiscardChanges,useUnsavedChanges} from './use-unsaved-changes';
import {catalogValues} from '@/lib/catalog';
import {purchaseReceiptProgress} from '@/lib/procurement';
import './beers.css';
import SupplierLibraryBrowser from './supplier-library-browser';

type BeerForm=BeerInformationForm;
const blank:BeerForm={imageUrl:'',id:'',name:'',brewery:'',style:'待分类',origin:'未知',abv:'',tags:[]};

export default function BeersPanel({userId,initialBeerId,s,admin,busy,act,imageAllowed=admin,onPrice,onOpenCatalog,stockAllowed=false,purchaseAllowed=false,supplierCatalogAllowed=false}:{supplierCatalogAllowed?:boolean;userId?:string;initialBeerId?:string;stockAllowed?:boolean;purchaseAllowed?:boolean;onPrice?:(beerId?:string)=>void;onOpenCatalog?:()=>void;imageAllowed?:boolean;s:Store;admin:boolean;busy:boolean;act:(type:string,p:any)=>Promise<any>}){
 const [source,Source]=useState('store');
 const [query,Q]=useState(''),[form,F]=useState<BeerForm>({...blank}),[baseline,B]=useState(JSON.stringify(blank)),[editing,E]=useState(false),[uploading,U]=useState(false),[imageError,IE]=useState('');
 const [draftReady,DR]=useState(false),[recovery,RC]=useState<BeerInformationDraft|null>(null),[draftError,DE]=useState('');
 const unreadableDraft=useRef(false);
 const draftKey=userId?'taproom:beer-information:v1:'+encodeURIComponent(userId)+':'+encodeURIComponent(initialBeerId||'all'):'';
 const dirty=editing&&JSON.stringify(form)!==baseline;
 const draftLive=useRef({editing,dirty,form,baseline,recovery,draftReady});draftLive.current={editing,dirty,form,baseline,recovery,draftReady};
 function flushDraft(){const current=draftLive.current;if(!draftKey||!current.draftReady||current.recovery||unreadableDraft.current)return;try{if(current.editing&&current.dirty)sessionStorage.setItem(draftKey,encodeBeerInformationDraft(userId!,current.form,current.baseline));else sessionStorage.removeItem(draftKey);DE('');}catch{DE('浏览器暂不能保存本机资料草稿，当前输入仍在，请及时保存。');}}
 useEffect(()=>{if(!draftKey||!admin){DR(true);return;}try{const raw=sessionStorage.getItem(draftKey);if(raw){const candidate=decodeBeerInformationDraft(raw,userId!);if(candidate)RC(candidate);else{unreadableDraft.current=true;DE('原资料草稿无法读取，已保留原记录。本次输入暂不写入该记录，请及时保存。');}}}catch{DE('浏览器暂不能读取资料草稿。');}DR(true);},[draftKey,admin]);
 useEffect(()=>{flushDraft();},[form,baseline,editing,recovery,draftReady]);
 useEffect(()=>{const persist=()=>flushDraft();window.addEventListener('pagehide',persist);window.addEventListener('beforeunload',persist);return()=>{persist();window.removeEventListener('pagehide',persist);window.removeEventListener('beforeunload',persist);};},[draftKey]);
 useUnsavedChanges(dirty,busy||uploading,'酒款资料');
 const mayDiscard=()=>!busy&&!uploading&&(!dirty||confirmDiscardChanges('酒款资料'));
 const edit=(beer?:Beer)=>{if(!mayDiscard())return;const next:BeerForm=beer?beerInformationForm(beer):beerInformationForm({...blank,tags:[]});F(next);B(JSON.stringify(next));IE('');E(true);if(beer)window.scrollTo({top:0,behavior:'smooth'});};
 const masterCard=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(initialBeerId&&window.location.hash==='#beer-master'){
   masterCard.current?.focus({preventScroll:true});
   masterCard.current?.scrollIntoView({block:'start'});
  }
 },[initialBeerId]);
 const shownBeers=s.beers.filter(b=>(!initialBeerId||b.id===initialBeerId)&&`${b.name} ${b.catalog?.['5']||''} ${b.brewery} ${b.breweryEnglishName||''} ${b.style} ${b.styleLabel||''} ${b.originLabel||''} ${beerOperatingRole(b)} ${b.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
 return <section className="beer-library">
  {supplierCatalogAllowed&&<div className="beer-library-source-tabs" role="group" aria-label="酒款资料来源"><Button aria-pressed={source==='store'} variant={source==='store'?'default':'outline'} onClick={()=>{if(mayDiscard())Source('store');}}>门店主档</Button><Button aria-pressed={source==='supplier'} variant={source==='supplier'?'default':'outline'} onClick={()=>{if(mayDiscard()){E(false);Source('supplier');}}}>供应商酒库</Button></div>}{source==='supplier'?<SupplierLibraryBrowser/>:<>
  <p className="beer-master-note">酒款数据库保存共享资料。订单成本、供应商、本单杯型与海报方案分别保留；实际酒头与销售位绑定须通过原业务办理。</p>
  <div className="supplier-actions beer-library-toolbar"><Input aria-label="搜索酒款资料" placeholder="搜索酒名、酒厂、酒型或标签" value={query} onChange={e=>Q(e.target.value)}/>{onPrice&&<Button variant="outline" disabled={busy||uploading} onClick={()=>onPrice()}>临时价格试算</Button>}{admin&&!initialBeerId&&<Button disabled={busy||uploading} onClick={()=>edit()}>新增酒款</Button>}{onOpenCatalog&&<Button variant="outline" onClick={onOpenCatalog}>批量资料维护 · 完整工作表</Button>}</div>
  <p className="muted" style={{margin:'14px 0'}}>共 {s.beers.length} 款 · 新增酒款不增加库存。</p>
  {recovery&&<div className="notice" role="status"><p>找到本账号尚未保存的酒款资料草稿：{recovery.form.name||'新酒款'}。恢复后仍须核对并保存。</p><Button type="button" disabled={busy||uploading} onClick={()=>{if(!mayDiscard())return;F(recovery.form);B(recovery.baseline);E(true);RC(null);IE('');}}>恢复资料草稿</Button><Button type="button" variant="outline" disabled={busy||uploading} onClick={()=>{try{sessionStorage.removeItem(draftKey);RC(null);}catch{DE('草稿暂时无法清除，请检查浏览器存储。');}}}>丢弃资料草稿</Button></div>}
  {draftError&&<p role="alert">{draftError}</p>}
  {editing&&<form className="supplier-form form-stack" onSubmit={async e=>{e.preventDefault();const issue=beerAbvIssue(form.abv,{required:true});if(issue){IE(issue);return;}if(form.id){const latest=s.beers.find(b=>b.id===form.id);if(!latest||JSON.stringify(beerInformationForm(latest))!==baseline){IE('此酒款资料已被更新，输入已保留。请先复制待保留内容，再点“编辑资料”载入最新资料后重新填写。');return;}}const r=await act('beerSave',beerInformationSave(form,baseline));if(r)E(false);}}>
   <h2>{form.id?'编辑酒款':'新增酒款'}{dirty&&<small className="muted"> · 尚未保存</small>}</h2>
   <div className="supplier-fields">
    {(['name','brewery','abv'] as const).map(key=><label key={key}>{key==='name'?'酒名 *':key==='brewery'?'酒厂 *':'酒精度 ABV（%） *'}<Input required onInvalid={()=>{if(key==='abv')IE(beerAbvIssue(form.abv,{required:true}));}} disabled={busy||uploading} maxLength={500} type={key==='abv'?'number':'text'} min={0} max={key==='abv'?100:undefined} step="any" value={form[key]} onChange={e=>{F({...form,[key]:e.target.value});if(key==='abv')IE('');}}/>{key==='abv'&&!form.abv.trim()&&<small>请填写酒精度；合法0与未知不同。未完成输入保留为本机草稿。</small>}</label>)}
    <label>英文酒名<Input disabled={busy||uploading} maxLength={500} value={form.catalog?.['5']||''} onChange={e=>F({...form,catalog:{...form.catalog,'5':e.target.value}})}/></label>
    <label>英文酒厂／品牌<Input disabled={busy||uploading} maxLength={500} value={form.breweryEnglishName||''} onChange={e=>F({...form,breweryEnglishName:e.target.value})}/></label>
    <label>酒型<select disabled={busy||uploading} value={form.style} onChange={e=>F({...form,...classificationBasePatch('style',e.target.value)})}>{styles.map(x=><option key={x}>{x}</option>)}</select>{form.styleLabel&&<small>详细分类：{form.styleLabel}；改基础酒型会清除该标签。</small>}</label>
    <label>经营角色<select disabled={busy||uploading} value={beerOperatingRole(form)} onChange={e=>{const role=e.currentTarget.value;if(isOperatingRole(role))F({...form,operatingRole:role});}}><option value="">未标注</option>{operatingRoles.map(role=><option key={role}>{role}</option>)}</select></label>
    <label>产地分类<select disabled={busy||uploading} value={form.origin} onChange={e=>F({...form,...classificationBasePatch('origin',e.target.value)})}>{origins.map(x=><option key={x}>{x}</option>)}</select>{form.originLabel&&<small>详细产地：{form.originLabel}；改基础产地会清除该标签。</small>}</label>
   </div>
   <label>酒体图（JPG / PNG / WebP，最多20MB）<Input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading||busy} onChange={async e=>{const file=e.target.files?.[0];e.currentTarget.value='';if(!file)return;U(true);IE('');try{const body=new FormData();body.append('image',file);const r=await fetch('/api/beer-images',{method:'POST',body});const d=await r.json();if(!r.ok)throw Error(d.message);F(f=>({...f,imageUrl:d.imageUrl}));}catch(e){IE((e as Error).message);}finally{U(false);}}}/></label>
   {uploading&&<p role="status">正在上传图片…</p>}{imageError&&<p role="alert" className="error-box">{imageError}</p>}
   {form.imageUrl&&<div className="supplier-actions"><BeerArtwork beer={form}/><Button type="button" variant="outline" disabled={busy||uploading} onClick={()=>F({...form,imageUrl:''})}>移除自选图片</Button></div>}
   <p className="muted">上传后请保存酒款。英文名称和 Untappd 评分可在“批量资料维护”使用现有搜索并核对采用；海报酒标单独维护。</p>
   <fieldset disabled={busy||uploading}><legend>门店风味标签（与酒型分开）</legend><div className="supplier-beers">{['果泥','酸','偏酸','偏甜'].map(x=><label key={x}><input type="checkbox" checked={form.tags.includes(x)} onChange={e=>F({...form,tags:e.target.checked?[...form.tags,x]:form.tags.filter(t=>t!==x)})}/>{x}</label>)}</div></fieldset>
   <div className="supplier-actions"><Button disabled={busy||uploading}>保存酒款</Button><Button type="button" variant="outline" disabled={busy||uploading} onClick={()=>{if(mayDiscard())E(false);}}>取消</Button></div>
  </form>}
  <div className="supplier-grid">{shownBeers.map(b=><article className="supplier-card scroll-mt-16" key={b.id} id={initialBeerId?'beer-master':undefined} tabIndex={initialBeerId?-1:undefined} ref={initialBeerId?masterCard:undefined}>
   <div className="supplier-actions"><div><h2>{b.name}</h2><p>{b.brewery}{b.breweryEnglishName&&<> · {b.breweryEnglishName}</>}</p></div><BeerArtwork beer={b} fallback/></div>
   <p>{b.styleLabel||b.style} · {b.originLabel||b.origin} · ABV {b.abv?b.abv+'%':'待补充'}</p>{(b.styleLabel||b.originLabel)&&<p className="muted">酒款基础分类：{b.style} · {b.origin}</p>}
   <p className="muted">经营角色 · {beerOperatingRole(b)||'未标注'}</p>
   {!!b.tags.length&&<section className="beer-card-section" aria-label="风味标签"><h3>风味</h3><div className="card-tags">{b.tags.map(t=><span key={t}>{t}</span>)}</div></section>}
   {b.catalog?.['6']&&<a className="beer-library-label" href={b.catalog['6']} target="_blank" rel="noopener noreferrer"><img src={b.catalog['6']} alt={b.name+'酒标'} width={64} height={64} style={{objectFit:'contain'}}/><span>查看酒标原图</span></a>}
   {b.catalog&&<div className="muted">{b.catalog['5']&&<p>{b.catalog['5']}</p>}{b.catalog['2']&&<p>{b.catalog['2']}</p>}{b.catalog['3']&&<p>Untappd 评分：{b.catalog['3']} <small>（来源待核对，请在资料工作表核实）</small></p>}{b.catalog['10']&&<p>资料杯型标签：{b.catalog['10']}（本单方案另行确认）</p>}</div>}
   <BeerFlowSummary s={s} beerId={b.id} stockAllowed={stockAllowed} purchaseAllowed={purchaseAllowed}/>
   {imageAllowed&&<section className="beer-card-section" aria-label="更换酒体图"><h3>酒体图</h3><BeerImageUpload value={b.catalog?.['7']??b.imageUrl??''} label="罐瓶实拍图" disabled={busy||uploading} onBusy={U} onChange={async url=>{const result=await act('beerImage',{beerId:b.id,imageUrl:url});if(!result)throw Error('图片已上传，酒款资料尚未确认保存。请核对提示后重试。');}}/><p className="muted">上传后直接保存；海报酒标在酒款资料工作表维护。</p></section>}
   {admin&&<Button variant="outline" disabled={busy||uploading} onClick={()=>edit(b)}>编辑资料</Button>}
   {onPrice&&<Button variant="outline" disabled={busy||uploading} onClick={()=>onPrice(b.id)}>临时试算此酒价格</Button>}
  </article>)}</div>
  {!shownBeers.length&&<div className="empty-state beer-library-empty" role="status"><h2>未找到匹配的酒款</h2>{query?<><p>请更换关键词或清除搜索。</p><Button variant="outline" onClick={()=>Q('')}>清除搜索</Button></>:<p>请刷新后核对酒款资料。</p>}</div>}
 </>}
 </section>;
}
function BeerFlowSummary({s,beerId,stockAllowed,purchaseAllowed}:{s:Store;beerId:string;stockAllowed:boolean;purchaseAllowed:boolean}){
 const values=stockAllowed?catalogValues({id:'summary:'+beerId,version:0,beerId,values:Array(30).fill('')},s,[],[]):null;
 const purchases=purchaseAllowed?(s.purchases||[]).filter(item=>item.beerId===beerId):[];
 if(!values&&!purchaseAllowed)return null;
 return <section className="beer-card-section" aria-label="店内与店外库存汇总"><h3>库存</h3><div className="card-tags">{values&&<span>店内实物 {values[29]} 桶 · 整桶 {values[28]} 桶</span>}{purchaseAllowed&&<><span>店外预定 {purchases.filter(item=>item.logistics==='reserved').reduce((sum,item)=>sum+purchaseReceiptProgress(item).remaining,0)} 桶</span><span>店外在途 {purchases.filter(item=>item.logistics==='transit').reduce((sum,item)=>sum+purchaseReceiptProgress(item).remaining,0)} 桶</span></>}</div></section>;
}
