'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {publishStoreRefresh,subscribeStoreRefresh} from '@/lib/store-refresh';
import {useUnsavedChanges} from './use-unsaved-changes';
import styles from './supplier-order-link.module.css';
type Pending={key:string;body:any};
type Draft={query:string;selected:string;selectedHash:string;mode:'existing'|'new';name:string;brewery:string;deferred:boolean;initializedNew:boolean;pending:Pending|null};
const empty=():Draft=>({query:'',selected:'',selectedHash:'',mode:'existing',name:'',brewery:'',deferred:false,initializedNew:false,pending:null});
/** An ordered line owns its recoverable creation and explicit identity association. */
export default function SupplierOrderLink({purchaseId,canCreateBeer}:{purchaseId:string;canCreateBeer:boolean}){
 const [data,setData]=useState<any>(null),[draft,setDraft]=useState<Draft>(empty),[agreed,setAgreed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[storageIssue,setStorageIssue]=useState('');
 const current=useRef<Draft>(empty()),storageKey=useRef(''),read=useRef(0),generation=useRef(0),lock=useRef(false);
 useUnsavedChanges(!!storageIssue&&(!!draft.selected||!!draft.name||!!draft.query),busy||!!draft.pending,'供应商酒款关联');
 function update(patch:Partial<Draft>){const next={...current.current,...patch};current.current=next;setDraft(next);if(storageKey.current)try{sessionStorage.setItem(storageKey.current,JSON.stringify(next));setStorageIssue('');}catch{setStorageIssue('当前浏览器无法保存关联草稿，请保留此页面直至办理完成。');}return next;}
 async function load(){const ticket=++read.current,scope=generation.current;try{
  const response=await fetch('/api/supplier-submissions/preparation?includeCompleted=true&purchaseId='+encodeURIComponent(purchaseId),{cache:'no-store'}),next=await response.json();
  if(ticket!==read.current||scope!==generation.current)return;if(!response.ok)throw Error(next.message||'候选读取失败');
  const key='taproom:order-link:v1:'+next.draftScope+':'+purchaseId;
  if(storageKey.current!==key){storageKey.current=key;try{const raw=sessionStorage.getItem(key),saved=raw?JSON.parse(raw):null;if(saved&&typeof saved.query==='string'&&typeof saved.name==='string'&&typeof saved.selected==='string')update({...empty(),...saved});}catch{setStorageIssue('关联草稿暂时无法恢复，请核对当前保存状态。');}}
  if(!canCreateBeer&&current.current.pending?.body.action==='create_beer'){
   update({pending:null,mode:'existing'});setNotice('当前账号可关联已有酒款，新增资料请交由店长或开发人员处理。');
  }
  const task=next.tasks?.find((value:any)=>value.purchaseId===purchaseId);
  if(task?.createdBeerId&&!current.current.selected&&!current.current.pending){const created=next.beers.find((value:any)=>value.id===task.createdBeerId);if(created)update({selected:created.id,selectedHash:created.hash,mode:'existing'});}
  const chosen=next.beers.find((value:any)=>value.id===current.current.selected);
  if(current.current.selected&&!chosen&&!current.current.pending){setAgreed(false);update({selected:'',selectedHash:''});setNotice('原候选已不可用，订单与新增输入已保留，请重新选择。');}
  else if(chosen&&current.current.selectedHash!==chosen.hash&&!current.current.pending){const changed=!!current.current.selectedHash;setAgreed(false);update({selectedHash:chosen.hash});if(changed)setNotice('所选主档已更新，请重新对照身份、版本及规格。');}
  setData(next);setError('');
 }catch(failure){if(ticket===read.current&&scope===generation.current)setError((failure as Error).message);}}
 useEffect(()=>{
  generation.current++;storageKey.current='';current.current=empty();setDraft(empty());setData(null);setAgreed(false);setError('');setNotice('');setStorageIssue('');let ended=false;
  const refresh=()=>{if(!ended&&!lock.current&&document.visibilityState==='visible')void load();},end=()=>{ended=true;generation.current++;read.current++;if(storageKey.current)try{sessionStorage.removeItem(storageKey.current);}catch{}storageKey.current='';current.current=empty();setDraft(empty());setData(null);setAgreed(false);};
  refresh();const unsub=subscribeStoreRefresh(refresh),timer=window.setInterval(refresh,15000);
  for(const event of ['focus','pageshow','taproom:refresh'])window.addEventListener(event,refresh);document.addEventListener('visibilitychange',refresh);window.addEventListener('taproom:account-ended',end);
  return()=>{generation.current++;read.current++;unsub();window.clearInterval(timer);for(const event of ['focus','pageshow','taproom:refresh'])window.removeEventListener(event,refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('taproom:account-ended',end);};
 },[purchaseId,canCreateBeer]);
 const task=data?.tasks?.find((value:any)=>value.purchaseId===purchaseId),beer=data?.beers?.find((value:any)=>value.id===draft.selected),linkedBeer=data?.beers?.find((value:any)=>value.id===task?.beerId),disabled=busy||!!draft.pending;
 async function mutate(action:'link'|'create_beer'){
  if(lock.current||action==='create_beer'&&!canCreateBeer||!current.current.pending&&(!task||task.beerId||action==='link'&&(!beer||!agreed)||action==='create_beer'&&(!draft.name.trim()||!agreed)))return;
  lock.current=true;setBusy(true);setError('');const scope=generation.current;
  const request=current.current.pending||{key:crypto.randomUUID(),body:{action,id:task.id,version:task.version,revision:data.revision,confirmed:true,...(action==='link'?{beerId:beer.id,beerSnapshotHash:beer.hash}:{newBeer:{name:draft.name,brewery:draft.brewery},linkAfterCreate:true})}};update({pending:request});
  try{
   const response=await fetch('/api/supplier-submissions/preparation',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':request.key},body:JSON.stringify(request.body)}),result=await response.json();if(scope!==generation.current)return;
   if(!response.ok){if(response.status<500){update({pending:null});setAgreed(false);await load();}throw Error(result.message||'保存回执未确认，请保留原操作重试');}
   update({pending:null,...(request.body.action==='create_beer'?{selected:result.beerId,selectedHash:'',mode:'existing' as const}:{selected:'',selectedHash:'',query:'',name:'',brewery:''})});setAgreed(false);setNotice(result.message);await load();
   publishStoreRefresh({scope:'purchase',purchaseId,beerId:result.beerId,revision:result.revision});window.dispatchEvent(new Event('taproom:refresh'));
  }catch(failure){if(scope===generation.current)setError((failure as Error).message);}finally{lock.current=false;if(scope===generation.current)setBusy(false);}
 }
 const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase(),query=normalize(draft.query),candidates=(data?.beers||[]).filter((value:any)=>query?[value.name,value.brewery,value.englishName,value.id].some(text=>text&&normalize(text).includes(query)):task&&[value.name,value.englishName].some((name:string)=>name&&normalize(name)===normalize(task.fields.beerName||'')||name&&normalize(name)===normalize(task.fields.englishName||''))&&(!task.fields.brewery||normalize(value.brewery)===normalize(task.fields.brewery)));
 function select(value:any){update({selected:value.id,selectedHash:value.hash});setAgreed(false);setNotice('');}
 return <section className={'panel supplier-info-card '+styles.panel} aria-label="关联订购酒款">
  <header><div><small>订购已保存 · 第 2 步</small><h3>{task?.beerId?'酒款身份已关联':'选择酒款，继续资料准备'}</h3></div><Button variant="ghost" disabled={busy} onClick={()=>void load()}>刷新候选</Button></header>
  <p>确认订购 → 核对来源与酒款身份 → 继续资料准备</p>
  {error&&<p className="error-box" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{storageIssue&&<p role="alert">{storageIssue}</p>}{!data&&<p role="status">正在读取最新候选…</p>}
  {draft.pending&&<div className={styles.recovery} role="status"><p>上次{draft.pending.body.action==='create_beer'?'新增':'关联'}的保存回执尚未确认，原输入与请求已保留。</p><Button disabled={busy||draft.pending.body.action==='create_beer'&&!canCreateBeer} onClick={()=>void mutate(draft.pending!.body.action)}>{busy?'正在核对…':'重试并核对原保存'}</Button></div>}
  {data&&!task&&<p>本款准备任务暂不可用，请刷新候选核对。原订单及当前输入已保留。</p>}
  {task?.beerId?<><p>已关联：<b>{linkedBeer?.name||task.beer?.name||task.beerId}</b> · {linkedBeer?.brewery||task.beer?.brewery||'酒厂待核实'}</p><a className={styles.continue} href={'/preparation?purchaseId='+encodeURIComponent(purchaseId)}>继续本款资料准备 →</a><p>后续资料、定价与海报按原步骤办理，订购快照和实收记录保留。</p></>:task&&<>
   <dl className={styles.source}><div><dt>本款订购</dt><dd>{task.fields.beerName}</dd></div><div><dt>酒厂／品牌</dt><dd>{task.fields.brewery||'未提供'}</dd></div><div><dt>来源版本</dt><dd>{task.fields.productVersion||'未提供'}</dd></div><div><dt>订购规格</dt><dd>{task.fields.packageSpec||'未提供'} · {task.fields.liters||'待核对'} L</dd></div></dl>
   {draft.deferred?<div><p>已暂缓本款关联，选择与输入保留在当前标签页，可随时返回继续。</p><Button disabled={disabled} onClick={()=>update({deferred:false})}>恢复本款关联</Button></div>:<>
    <div className={styles.tabs} aria-label="酒款处理方式"><Button variant={!canCreateBeer||draft.mode==='existing'?'default':'outline'} disabled={disabled} onClick={()=>{update({mode:'existing'});setAgreed(false);}}>选择已有酒款</Button>{canCreateBeer&&<Button variant={draft.mode==='new'?'default':'outline'} disabled={disabled||!!task.createdBeerId} onClick={()=>{update({mode:'new',initializedNew:true,name:draft.initializedNew?draft.name:task.fields.beerName||'',brewery:draft.initializedNew?draft.brewery:task.fields.brewery||''});setAgreed(false);}}>＋ 新增酒款</Button>}</div>
    {canCreateBeer&&draft.mode==='new'?<div className={styles.create}>
     <h4>新增本款草稿主档</h4><label>新增酒款名称<Input aria-label="关联新增酒款名称" value={draft.name} maxLength={240} disabled={disabled} onChange={event=>update({name:event.target.value})}/></label><label>酒厂／品牌（选填）<Input aria-label="关联新增酒厂" value={draft.brewery} maxLength={120} disabled={disabled} onChange={event=>update({brewery:event.target.value})}/></label>
     <p>自动带入本款供应商介绍、英文名、风格、产地、ABV 与 IBU；来源图片及报价保留在本款准备页。核对身份后，一次完成新增与关联；完整资料仍待正式确认，不增加库存。</p><label className="checkline"><input type="checkbox" checked={agreed} disabled={disabled} onChange={event=>setAgreed(event.target.checked)}/>已核对来源酒款、版本及规格，确认新增并关联本款</label><div className={styles.actions}><Button disabled={disabled||!draft.name.trim()||!agreed} onClick={()=>void mutate('create_beer')}>{busy?'正在新增…':'新增并关联，继续准备'}</Button><Button variant="outline" disabled={disabled} onClick={()=>update({mode:'existing'})}>取消新增，保留输入</Button></div>{!draft.name.trim()&&<small>请先填写酒款名称。</small>}
    </div>:<>
     <label>搜索共享酒款<Input value={draft.query} disabled={disabled} onChange={event=>update({query:event.target.value})} placeholder="输入酒名、酒厂或主档 ID"/></label><p>{query?'搜索结果':'同身份名称推荐'} · {candidates.length} 款；推荐需人工核对。</p>
     {!candidates.length&&<p>{task.createdBeerId||!canCreateBeer?'暂无匹配酒款，可更换关键词选择其他已有酒款。':'暂无匹配酒款，可更换关键词，或选择上方“新增酒款”。'}</p>}{task.createdBeerId&&!data.beers.some((value:any)=>value.id===task.createdBeerId)&&<p role="status">前次新增主档已不可用，请在<a href="/beers" target="_blank" rel="noreferrer">酒款主档</a>核对恢复，或选择其他已有酒款；原订购与输入保留。</p>}
     <div className={styles.candidates}>{candidates.map((value:any)=><button type="button" key={value.id} disabled={disabled} aria-pressed={draft.selected===value.id} onClick={()=>select(value)}><b>{value.name}</b><span>{value.brewery} · {value.style} · ABV {value.abv||'待核实'}</span><small>{value.id}</small></button>)}</div>
     {beer&&<div className={styles.chosen}><h4>核对所选主档</h4><p><b>{beer.name}</b> · {beer.brewery} · {beer.englishName||'英文名未填写'}</p><small>主档 ID：{beer.id}</small><p>请与上方来源版本及规格逐项对照；主档未记录的版本、规格不能视为一致。关联仅确定身份，资料内容继续人工核对。</p></div>}
     <label className="checkline"><input type="checkbox" checked={agreed} disabled={disabled||!beer} onChange={event=>setAgreed(event.target.checked)}/>已核对所选酒款身份、版本及规格</label>
     <p className={styles.help}>{!beer?'先选择已有酒款或新增酒款，再核对关联。':!agreed?'请完成身份、版本及规格核对后勾选确认。':'已选定并核对，确认后继续本款资料准备。'}</p>
     <Button disabled={disabled||!beer||!agreed} onClick={()=>void mutate('link')}>{busy?'正在关联…':'确认并继续资料准备'}</Button>
    </>}
    <div className={styles.secondary}><Button variant="ghost" disabled={disabled} onClick={()=>update({deferred:true})}>稍后处理，保留进度</Button>{draft.selected&&<Button variant="ghost" disabled={disabled} onClick={()=>{update({selected:'',selectedHash:''});setAgreed(false);}}>清空当前选择</Button>}<small>选择与新增输入在当前账号、当前标签页恢复；刷新后需重新勾选核对。</small></div>
   </>}
  </>}
 </section>;
}
