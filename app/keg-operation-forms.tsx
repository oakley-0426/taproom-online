'use client';
import {useEffect,useRef,useState,useMemo} from 'react';
import {expiryFromDays} from '@/lib/keg-batch';
import {KegPurchaseInfo} from './boards/keg-card';
import './boards/keg-card.css';
import {beerMasterHref} from '@/lib/beer-master-link';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Printer,ScanLine} from 'lucide-react';
import {BeerArtwork} from './brand';
import {boardRotation} from '@/lib/board-rotation';
import {kegLocationLabel,kegMissingFirstMountLabel,kegStatusTone,kegMountBlockers} from '@/lib/keg-presentation';
import {current,dayOf,firstAvailableTap,isAvailableReserve,mountArrangement,boardMountTarget,boardReserveTarget,mountReservePriority,statusNames,type Store,type Keg} from '@/lib/domain';
import {requiredCommandPermissions,type Permission} from '@/lib/permissions';
export const fmt=(x:string|null)=>x?new Date(x).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'尚未上枪';
export const age=(x:string|null)=>{if(!x)return '';const h=Math.max(0,Math.floor((Date.now()-Date.parse(x))/3600000));return `${Math.floor(h/24)}天${h%24}小时`;};

export function KegPrintSheets({state,labels}:{state:Store;labels:{id:string;url:string}[]}){
 return <div className="print-sheets">{labels.map(label=>{
  const keg=state.kegs.find(keg=>keg.id===label.id);
  if(!keg)return null;
  const beer=state.beers.find(beer=>beer.id===keg.beerId);
  return <div className="print-label" key={label.id}><h2>{beer?.name||'酒款待核对'}</h2><div><img src={label.url} alt={'桶码 '+label.id}/><section><strong>{label.id}</strong><p>{keg.liters} L</p><b>到期 {keg.expires||'未填写'}</b><p>生产 {keg.produced||'未填写'}</p></section></div></div>;
 })}</div>;
}
export async function kegLabels(ids:string[]){
 const QR=(await import('qrcode')).default;
 return Promise.all(ids.map(async id=>({id,url:await QR.toDataURL(`${location.origin}/?keg=${encodeURIComponent(id)}`,{width:240,margin:3,errorCorrectionLevel:'M'})})));
}
export function isKegOperation(type:string){return ['mount','detail','labels','kegEdit','finish','temporary','abnormal','pause','resume','dispose','inventoryHold'].includes(type);}
export function ScanInput({label,onValue,formMode=false,onSubmit}:any){const [code,setCode]=useState(''),[camera,setCamera]=useState(false),[err,setErr]=useState(''),[tap,setTap]=useState('');const video=useRef<HTMLVideoElement>(null);function accept(raw:string){let id=raw.trim();if(id.startsWith('http')){try{const u=new URL(id);if(u.origin!==location.origin)throw Error();id=u.searchParams.get('keg')||'';}catch{setErr('不是本系统的二维码');return;}}if(!/^K-\d{6}$/.test(id)){setErr('请使用本系统桶码，如 K-000001');return;}setErr('');setCode(id);onValue(id);setCamera(false);}
 useEffect(()=>{if(!camera)return;let stream:MediaStream|undefined,stop=false,frame:number;async function start(){try{const jsQR=(await import('jsqr')).default;stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});if(stop){stream.getTracks().forEach(x=>x.stop());return;}if(!video.current)return;video.current.srcObject=stream;await video.current.play();const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true})!;const scan=()=>{if(stop)return;if(video.current?.readyState===4){canvas.width=video.current.videoWidth;canvas.height=video.current.videoHeight;ctx.drawImage(video.current,0,0);const im=ctx.getImageData(0,0,canvas.width,canvas.height),qr=jsQR(im.data,im.width,im.height);if(qr){accept(qr.data);return;}}frame=requestAnimationFrame(scan);};scan();}catch{setErr('无法打开相机，请授权或手动输入桶号');setCamera(false);}}start();return()=>{stop=true;cancelAnimationFrame(frame);stream?.getTracks().forEach(x=>x.stop());};},[camera]);
 return <div className="scan-block"><label>{label}<div className="row"><Input value={code} placeholder="K-000001" onChange={e=>{setCode(e.target.value);onValue(e.target.value.trim());}}/><Button type="button" variant="outline" onClick={()=>setCamera(!camera)}><ScanLine/>{camera?'关闭':'相机扫码'}</Button></div></label>{camera&&<video ref={video} playsInline muted className="scan-video"/>}{err&&<p role="alert" className="error-text">{err}</p>}{formMode&&<><label>实物所在位置<select value={tap} onChange={e=>setTap(e.target.value)}><option value="">冷库</option>{Array.from({length:20},(_,i)=><option key={i} value={i+1}>{i+1}号酒头</option>)}</select></label><Button type="button" disabled={!code} onClick={()=>onSubmit(code,tap)}>记录实物核对</Button></>}</div>;
}

type ModalProps={actions?:(submit:React.ReactNode)=>React.ReactNode;allowed:(p:Permission)=>boolean;modal:any;s:Store;admin:boolean;busy:boolean;act:(type:string,p?:any)=>Promise<any>;show:(type:string,p?:any)=>void;print:(ids:string[])=>Promise<void>;labels:{id:string;url:string}[];onReceivePurchase?:(id:string)=>void;onDirty?:()=>void};

function plainAction(submit:React.ReactNode){return submit;}
export function KegOperationBody(props:ModalProps){
 const {modal:m,s,admin,allowed,busy,act,show,print,labels,actions=plainAction}=props;
 const [p,P]=useState<any>({day:s.businessDay,destination:'discarded'});
 const put=(key:string,value:any)=>P((old:any)=>({...old,[key]:value}));
 const k=s.kegs.find(keg=>keg.id===m.id),b=k&&s.beers.find(beer=>beer.id===k.beerId),session=k&&current(s,k.id);
 const canAssign=allowed('inventory.assign')||allowed('board.operate');
 const mountBlockers=k?kegMountBlockers(s,k,dayOf(new Date().toISOString()),allowed('tap.mount')):[];
 if(m.boardSession&&(!session||session.id!==m.boardSession||session.slot!==m.boardSlot))return <p role="alert">原酒桶绑定已变化，请重新核对酒板。</p>;
 if(m.type==='mount')return <Mount {...props}/>;
 if(m.type==='detail'&&k&&b)return <><div className="detail-hero"><BeerArtwork beer={b} className="detail-art"/><div className="keg-detail-statuses"><span className={'pill '+(session?.paused?'neutral':kegStatusTone(k.status))}>{session?(session.paused?'暂停供应':'供应中'):k.status==='partial'?'余酒待售':k.status==='ready'?'在库待售':statusNames[k.status]}</span></div><h2>{b.name}</h2><p>{b.brewery} · {b.styleLabel||b.style} · {b.originLabel||b.origin}</p><strong>{k.id} · {k.liters} L</strong>
  {m.boardSlot&&allowed('beer.view')&&<Button asChild variant="outline" className="mt-3"><a href={beerMasterHref(b.id,allowed('catalog.view'))}>查看酒款主档</a></Button>}
 </div>
 {session?<div className="keg-detail-actions keg-detail-live-actions">
  <section className="keg-detail-action-section" aria-label="下枪"><h3>下枪</h3><div className="action-grid keg-detail-takedown-grid">
   <Button disabled={!allowed('tap.finish')} onClick={()=>show('finish',{id:k.id})}>售罄下枪</Button>
   <Button variant="outline" disabled={!allowed('tap.temporary')} onClick={()=>show('temporary',{id:k.id})}>临时下枪（可再售）</Button>
   <Button variant="outline" disabled={!allowed('tap.abnormal')} onClick={()=>show('abnormal',{id:k.id})}>异常下枪（停售）</Button>
  </div></section>
  <section className="keg-detail-action-section" aria-label="供应操作"><h3>供应操作</h3><div className="action-grid">
   <Button variant="outline" disabled={!allowed('tap.pause')} onClick={()=>show(session.paused?'resume':'pause',{id:k.id})}>{session.paused?'恢复供应':'暂停酒枪'}</Button>
   {!session.slot&&canAssign&&<Button variant="outline" onClick={()=>show('assign',{id:k.id})}>补充销售位安排</Button>}
  </div></section>
 </div>:['ready','partial'].includes(k.status)&&<section className="keg-detail-action-section" aria-label="常用操作"><h3>常用操作</h3><div className="action-grid">
  <Button disabled={mountBlockers.length>0} aria-describedby={mountBlockers.length?`mount-blockers-${k.id}`:undefined} onClick={()=>show('mount',{id:k.id})}>核对并上枪</Button>
  {canAssign&&(allowed('inventory.assign')||k.status==='ready')&&<Button variant="outline" disabled={!isAvailableReserve(k,dayOf(new Date().toISOString()))} onClick={()=>show('assign',{id:k.id})}>分配销售位</Button>}
 </div>{mountBlockers.length>0&&<div id={`mount-blockers-${k.id}`} className="info-box" role="status"><strong>上枪前请先处理</strong><ul>{mountBlockers.map(reason=><li key={reason}>{reason}</li>)}</ul></div>}</section>}
 <div className="detail-grid"><div>{['empty','discarded','returned','voided'].includes(k.status)?'原销售位':'销售位'}<b>{k.slot||'待安排销售位'}</b></div><div>位置 / 记录<b>{kegLocationLabel(k,session)}</b></div><div>首次上枪<b>{k.firstAt?new Date(k.firstAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'}):kegMissingFirstMountLabel(s,k)}</b></div><div>距首次上枪<b>{age(k.firstAt)||'—'}</b></div><div>生产日期<b>{k.produced||'未填写'}</b></div><div>到期日期<b>{k.expires||'未填写'}</b></div><div>到货日期<b>{k.arrived||'未填写'}</b></div></div><KegPurchaseInfo s={s} k={k} allowed={allowed}/>
 {k.status==='partial'&&<p>人工估计余量：{k.remaining}。再次上枪延续首次时间。</p>}
 <div className="keg-detail-actions">
  {!session&&((['ready','partial'].includes(k.status)&&allowed('exception.hold'))||(k.status==='hold'&&(allowed('exception.discard')||allowed('exception.return'))))&&<section className="keg-detail-action-section" aria-label="异常处理"><h3>异常处理</h3><div className="action-grid">
   {['ready','partial'].includes(k.status)?<Button variant="outline" disabled={!allowed('exception.hold')} onClick={()=>show('inventoryHold',{id:k.id})}>标记异常待处理</Button>:<Button variant="outline" onClick={()=>show('dispose',{id:k.id})}>报废 / 退货处理</Button>}
  </div></section>}
  <section className="keg-detail-action-section" aria-label="资料与标签"><h3>资料与标签</h3><div className="action-grid">{allowed('inventory.dates')&&<Button variant="outline" onClick={()=>show('kegEdit',{id:k.id})}>编辑批次资料</Button>}<Button variant="outline" disabled={busy||!allowed('inventory.print')} onClick={()=>print([k.id])}><Printer/>打印桶码标签</Button></div></section>
 </div><details className="history-item"><summary>查看此桶操作记录</summary>{s.events.filter(e=>e.kegId===k.id).reverse().map(e=><p key={e.id}>{fmt(e.occurredAt)} · {e.summary}<small>{e.actor}{e.reason?' · '+e.reason:''}</small></p>)}</details></>;
 if(m.type==='kegEdit'&&k){
  const produced=p.produced??k.produced,days=p.shelfLifeDays??k.shelfLifeDays??'';
  const computed=expiryFromDays(produced,Number(days));
  const local=(raw?:string|null)=>raw&&Number.isFinite(Date.parse(raw))?new Date(Date.parse(raw)+8*3600000).toISOString().slice(0,16):'';
  const physical=session?.tapSource==='specified'?String(session.tap):'';
  const canCorrect=admin&&s.sessions.some(x=>x.kegId===k.id);
  const changed=(value:string|undefined,original:string)=>value!==undefined&&value!==original;
  return <form className="form-stack jb-edit" onSubmit={e=>{
   e.preventDefault();
   const fields:Record<string,unknown>={kegId:k.id,produced,expires:computed||(p.expires??k.expires),arrived:p.arrived??k.arrived,reason:p.reason};
   for(const key of ['occurredAt','businessDay','correctionReason'])if(p[key]!==undefined)fields[key]=p[key];
   if(changed(p.shelfLifeDays,String(k.shelfLifeDays??'')))fields.shelfLifeDays=days;
   if(changed(p.purchasePrice,k.purchasePrice??''))fields.purchasePrice=p.purchasePrice;
   if(session)fields.sessionId=session.id;
   if(changed(p.physicalTap,physical))fields.physicalTap=p.physicalTap;
   if(p.firstAt&&changed(p.firstAt,local(k.firstAt)))fields.firstAt=new Date(p.firstAt+':00+08:00').toISOString();
   if(p.mountedAt&&changed(p.mountedAt,local(session?.start)))fields.mountedAt=new Date(p.mountedAt+':00+08:00').toISOString();
   void act('kegEdit',fields);
  }}>
   <p>{b?.name} · {k.id} · {k.liters} L</p>
   <div className="jb-edit-grid">
    <label>生产日期（选填）<Input type="date" value={produced} onChange={e=>put('produced',e.target.value)}/></label>
    <label>保质期（天）<Input type="number" min="1" step="1" value={days} onChange={e=>put('shelfLifeDays',e.target.value)}/></label>
    <label>到期日期{computed?'（自动计算）':'（选填）'}<Input type="date" readOnly={!!computed} value={computed||(p.expires??k.expires)} onChange={e=>put('expires',e.target.value)}/></label>
    <label>实际到货日期（选填）<Input type="date" value={p.arrived??k.arrived} onChange={e=>put('arrived',e.target.value)}/></label>
    {session&&allowed('inventory.assign')&&<label>物理酒头（选填）<select value={p.physicalTap??physical} onChange={e=>put('physicalTap',e.target.value)}><option value="">未设置</option>{Array.from({length:20},(_,i)=><option key={i} value={i+1}>{i+1} 号</option>)}</select></label>}
    {!k.purchaseId&&allowed('purchase.edit')&&allowed('purchase.view')&&<label>采购单价（元/桶）<Input inputMode="decimal" value={p.purchasePrice??k.purchasePrice??''} onChange={e=>put('purchasePrice',e.target.value)}/></label>}
   </div>
   {canCorrect&&<><h3>上枪时间 · 北京时间</h3><div className="jb-edit-grid">
    <label>首次上枪时间<Input type="datetime-local" value={p.firstAt??local(k.firstAt)} onChange={e=>put('firstAt',e.target.value)}/></label>
    {session&&<label>本次上枪时间<Input type="datetime-local" value={p.mountedAt??local(session.start)} onChange={e=>put('mountedAt',e.target.value)}/></label>}
   </div></>}
   <label>更正原因<Input required maxLength={500} value={p.reason||''} onChange={e=>put('reason',e.target.value)}/></label>
   <Correction s={s} admin={admin} p={p} put={put}/>{actions(<Button disabled={busy}>保存批次资料</Button>)}
  </form>;
 }
 if(m.type==='labels')return <><p>已准备 {labels.length} 张标签。请在打印窗口选择纸张与打印机，完成后核对实际尺寸。</p><div className="label-preview">{labels.map(l=>{const x=s.kegs.find(k=>k.id===l.id)!;return <div key={l.id}><img src={l.url} alt={l.id}/><b>{s.beers.find(b=>b.id===x.beerId)?.name}</b><strong>{l.id} · {x.liters} L</strong><small>生产 {x.produced||'未填写'} · 到期 {x.expires||'未填写'}</small></div>;})}</div><Button onClick={()=>window.print()}><Printer/>打开系统打印窗口</Button></>;
 const descriptions:any={finish:'确认此桶已经售罄。下枪后可以选择新桶上枪。',temporary:'酒桶状态正常、可再次售卖，暂时返回冷库。首次上枪时间不会重置。',abnormal:'此桶出现异常，立即停止售卖。下枪后进入异常待处理，不能重新上枪。',pause:'酒枪暂停使用，保留当前酒桶绑定与首次上枪时间。',resume:'确认酒枪已可正常使用，恢复供应。',dispose:'酒桶已进入异常待处理，管理员确认最终处理方式。',inventoryHold:'确认此备用桶已过期、破损或不能继续售卖。将转入异常待处理，保留桶号和操作历史，再明确选择报废或退货；不会自动减少实物库存。'};
 if(k&&descriptions[m.type])return <form className="form-stack" onSubmit={async e=>{e.preventDefault();const r=await act(m.type,{...p,kegId:k.id,sessionId:session?.id});if(r&&m.type==='finish'&&!m.boardSlot)show('mount',{tap:session?.tap,renewalSessionId:session?.id});}}><p>{descriptions[m.type]}</p><div className="info-box">{b?.name} · {k.id}{session?` · ${session.slot?'销售位 '+session.slot:'待安排销售位'}`:''}</div>{m.type==='dispose'&&<label>处理方式<select value={p.destination} onChange={e=>put('destination',e.target.value)}><option disabled={!allowed('exception.discard')} value="discarded">报废</option><option disabled={!allowed('exception.return')} value="returned">退货</option></select></label>}{!['finish','resume'].includes(m.type)&&<label>原因<Input required maxLength={500} value={p.reason||''} onChange={e=>put('reason',e.target.value)}/></label>}{m.type==='temporary'&&<label>估计剩余升数（可不填）<Input type="number" min="0" max={k.liters} step="0.1" value={p.remaining||''} onChange={e=>put('remaining',e.target.value)}/></label>}<Correction s={s} admin={admin} p={p} put={put}/>{actions(<Button disabled={busy||requiredCommandPermissions(m.type,p,s).some(permission=>!allowed(permission))}>{({finish:'确认售罄下枪',temporary:'确认临时下枪',abnormal:'确认异常下枪',pause:'确认暂停',resume:'确认恢复供应',inventoryHold:'确认标记异常',dispose:p.destination==='returned'?'确认退货':'确认报废'} as Record<string,string>)[m.type]}</Button>)}</form>;
 return null;
}
export function Correction({s,admin,p,put}:any){if(!admin)return null;const closed=s.closedDays.includes(s.businessDay);return <details className="correction" open={closed||undefined}><summary>{closed?'营业已结束，请填写补录原因':'补录先前操作（可选）'}</summary><label>实际操作时间<Input type="datetime-local" value={p.localTime||''} onChange={e=>{put('localTime',e.target.value);put('occurredAt',e.target.value?new Date(e.target.value).toISOString():'');put('businessDay',p.businessDay||s.businessDay);}}/></label>{p.localTime&&<label>归属营业日<Input type="date" required value={p.businessDay||s.businessDay} onChange={e=>put('businessDay',e.target.value)}/></label>}<label>补录原因<Input required={closed||!!p.localTime} value={p.correctionReason||''} onChange={e=>put('correctionReason',e.target.value)}/></label></details>;}
function Mount({s,modal:m,allowed,busy,act,actions=plainAction}:ModalProps){
 const [p,P]=useState<any>({kegId:m.id||'',scannedCode:'',...(m.renewalSessionId?{renewalSessionId:m.renewalSessionId}:{})});
 const put=(key:string,value:any)=>P((old:any)=>({...old,[key]:value}));
 const [confirmedChange,setConfirmedChange]=useState('');
 const today=dayOf(new Date().toISOString());
 const waiting=useMemo(()=>m.boardSlot?boardRotation(s,s.mountArrangements||[],today).get(m.boardSlot)?.waiting?.id||'':'',[s,today,m.boardSlot]);
 const reserveCheck=useMemo(()=>{
  if(!m.reserve)return {target:null,issue:''};
  try{return {target:boardReserveTarget(s,m.boardSlot,m.id,m.expectedSession,m.waitingKegId,today),issue:''};}
  catch(error){return {target:null,issue:error instanceof Error?error.message:'备桶已变化，请重新核对'};}
 },[s,m.reserve,m.boardSlot,m.id,m.expectedSession,m.waitingKegId,today]);
 const outgoing=reserveCheck.target?.current;
 const tap:number|undefined=outgoing?.tap ?? m.tap ?? (p.physicalTap?Number(p.physicalTap):firstAvailableTap(s));
 const tapOccupied=!outgoing && tap!==undefined && s.sessions.some(session=>!session.end && session.tap===tap&&session.tapSource!=='automatic');
 const resolveForMount=(keg:Keg)=>{
  if(m.reserve){if(!reserveCheck.target)throw Error(reserveCheck.issue);return reserveCheck.target;}
  if(m.boardSlot)return boardMountTarget(s,keg,m.boardSlot,m.id||'',today,waiting);
  const resolved=mountArrangement(s,keg,p.renewalSessionId?{sessionId:p.renewalSessionId,tap:Number(m.tap)}:undefined);
  return {...resolved,assign:false};
 };
 const available=s.kegs.filter(keg=>{
  if(m.boardSlot&&m.id&&keg.id!==m.id)return false;
  if(!isAvailableReserve(keg,today)||!m.reserve&&kegMountBlockers(s,keg,today,allowed('tap.mount')).length)return false;
  try{return !resolveForMount(keg).assign||allowed('inventory.assign')||allowed('board.operate');}catch{return false;}
 }).sort((a,b)=>(a.expires||'9999').localeCompare(b.expires||'9999')||a.id.localeCompare(b.id));
 const k=available.find(keg=>keg.id===p.kegId),resolved=k?resolveForMount(k):null;
 const prior=k&&resolved&&mountReservePriority(s,k,today,resolved.slot);
 const changeKey=k&&resolved?JSON.stringify([k.id,resolved.slot,resolved.assign,outgoing?.id||null,m.tap||p.physicalTap||null]):'';
 const connectionConfirmed=!!changeKey&&confirmedChange===changeKey&&tap!==undefined&&!tapOccupied;
 const beerName=s.beers.find(beer=>beer.id===k?.beerId)?.name||'酒款待核对';
 const outgoingName=outgoing&&s.beers.find(beer=>beer.id===s.kegs.find(keg=>keg.id===outgoing.kegId)?.beerId)?.name;
 return <form className="form-stack" onSubmit={e=>{
  e.preventDefault();if(!k||!resolved||!connectionConfirmed)return;
  act(m.reserve?'boardReserveMount':'mount',{...p,liveMount:true,connectionConfirmed,...(m.tap||p.physicalTap?{tap:m.tap||Number(p.physicalTap)}:{}),...(m.reserve?{sessionId:m.expectedSession}:{}),...(m.boardSlot?{boardSlot:m.boardSlot,boardWaitingId:m.reserve?m.waitingKegId:m.id||'',assignForBoard:resolved.assign}:{}),...(!p.scannedCode?{scannedCode:undefined}:{})});
 }}>
 {!outgoing&&!m.tap&&<details><summary>物理酒头（选填）</summary><label>酒头编号<select value={p.physicalTap||''} onChange={e=>{put('physicalTap',e.target.value);setConfirmedChange('')}}><option value="">未设置</option>{Array.from({length:20},(_,i)=><option key={i} value={i+1}>{i+1} 号</option>)}</select></label></details>}
 {reserveCheck.issue&&<p role="alert">{reserveCheck.issue}</p>}
 <label>选择酒桶（按到期日期排序）<select required disabled={!!m.reserve} value={p.kegId} onChange={e=>{put('kegId',e.target.value);put('scannedCode','');setConfirmedChange('');put('reason','');}}><option value="">选择可用备用桶</option>{available.map(k=><option key={k.id} value={k.id}>{resolveForMount(k).slot||'待安排销售位'} · {s.beers.find(b=>b.id===k.beerId)?.name} · {k.id}{k.expires?' · 到期 '+k.expires:''}</option>)}</select></label>{!available.length&&<p className="info-box">{m.boardSlot?'本销售位暂无符合上枪条件的实桶，请核对库存、已有安排与分配权限。':'目前没有可上枪的备用桶。请核对库存、已有绑定或接续安排冲突；没有销售位安排的合法酒桶也可上枪。'}</p>}{k&&resolved&&<section className="info-box" aria-label="上枪后的酒板" aria-live="polite">
  <strong>{resolved.slot?`上枪后 · 酒板 ${resolved.slot} 在售`:'上枪后 · 待安排销售位'}</strong>
  {outgoing&&<p>原桶售罄：{outgoingName} · {outgoing.kegId}</p>}
  <p>{outgoing?'接替酒桶：':''}{beerName} · {k.id} · {k.liters} L</p>
  {!resolved.slot&&<p>此桶暂不显示在酒板销售位上，可稍后补位。</p>}
  {k.expires&&<p>到期 {k.expires}</p>}
  {k.firstAt&&<p>首次上枪 {fmt(k.firstAt)}，距今 {age(k.firstAt)}</p>}
 </section>}<details><summary>扫码辅助核对（选填）</summary><ScanInput key={p.kegId} label="扫描实际酒桶标签" onValue={(v:string)=>put('scannedCode',v)}/>{p.scannedCode&&p.scannedCode!==p.kegId&&<p role="alert">扫描桶号与所选酒桶不一致，请重新核对。</p>}</details>{prior&&k&&prior.expires<k.expires&&<label>推荐先用 {prior.id}（到期 {prior.expires}），跳过原因<Input required value={p.reason||''} onChange={e=>put('reason',e.target.value)}/></label>}{tap===undefined?<p role="alert">已有 20 桶在枪，请先下枪再办理。</p>:tapOccupied?<p role="alert">当前绑定已变化，请关闭后重新核对。</p>:null}
 <label className="checkline"><input required type="checkbox" disabled={!changeKey||tap===undefined||tapOccupied} checked={connectionConfirmed} onChange={e=>setConfirmedChange(e.target.checked?changeKey:'')}/>已核对酒桶与酒板，确认上枪</label>{outgoing&&<label className="checkline"><input required type="checkbox" checked={!!p.soldOutConfirmed} onChange={e=>put('soldOutConfirmed',e.target.checked)}/>确认原桶已售罄</label>}{actions(<Button disabled={busy||!!outgoing&&(!p.soldOutConfirmed||!allowed('tap.finish'))||!allowed('tap.mount')||!k||!isAvailableReserve(k,dayOf(new Date().toISOString()))||!!p.scannedCode&&p.scannedCode!==k.id||!connectionConfirmed}>{outgoing?'确认售罄并换桶':'确认上枪'}</Button>)}</form>;}
