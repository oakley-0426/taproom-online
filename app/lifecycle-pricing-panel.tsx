'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import LifecycleCupPicker from './lifecycle-cup-picker';
import {resolvePricingCup} from '@/lib/cup-template-link';
import {previewPricing,previewStandardPrices,type StoreCupId} from '@/lib/pricing';
import type {LifecyclePlan} from '@/lib/lifecycle-types';
import type {Permission} from '@/lib/permissions';
import type {Store} from '@/lib/domain';
import {beerAbvIssue} from '@/lib/beer-information';
import {lifecycleHref,useLifecycle} from './lifecycle-client';
import {useUnsavedChanges} from './use-unsaved-changes';
import LowCostPriceEditor,{type StandardManualPrices} from './low-cost-price-editor';
import './lifecycle.css';
import {observe,observationFetch,observationId} from './operations-observation-client';

type Props={orderConfirmAllowed?:boolean;state:Store;revision:number;userId:string;permissions:Permission[];purchaseId:string;beerId:string;onReload:()=>Promise<void>;onOpenBeer:()=>void};
export default function LifecyclePricingPanel({orderConfirmAllowed,state,revision,userId,permissions,purchaseId,beerId,onReload,onOpenBeer}:Props){
 const query=new URLSearchParams({purchaseId,beerId}).toString(),identity=userId+':'+permissions.join(',');
 const {data:loadedData,error:readError,loading,reload}=useLifecycle(query,identity,revision);
 // Keep this source's editor mounted during a refresh; writes wait for a fresh response.
 const retainedData=useRef<{key:string;value:NonNullable<typeof loadedData>}|null>(null),dataKey=identity+':'+query;
 if(loadedData)retainedData.current={key:dataKey,value:loadedData};
 const data=loadedData||(retainedData.current?.key===dataKey?retainedData.current.value:null),readBlocked=loading||!!readError||!loadedData;
 const [selectedCup,setSelectedCup]=useState<StoreCupId|''>(''),[catalogCupId,setCatalogCupId]=useState(''),[adjustment,setAdjustment]=useState<'none'|'85-percent'>('none'),[beerChecked,setBeerChecked]=useState(false),[busy,setBusy]=useState(false),[unknown,setUnknown]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[dirty,setDirty]=useState(false);
 const [manualPrices,setManualPrices]=useState<StandardManualPrices>({}),[priceEditing,setPriceEditing]=useState(false);
 const pending=useRef<{signature:string;key:string}|null>(null),generation=useRef(0),observationTask=useRef('');if(!observationTask.current)observationTask.current=observationId();
 useEffect(()=>{const active=++generation.current;return()=>{if(generation.current===active)generation.current++;};},[identity,purchaseId,beerId]);
 const source=data?.sources.find(item=>item.purchaseId===purchaseId&&item.beerId===beerId),plan=data?.plans.find(item=>item.purchaseId===purchaseId&&item.beerId===beerId),beer=state.beers.find(item=>item.id===beerId);
 const sourceIdentity=source?JSON.stringify([source.purchaseVersion,source.supplierVersion,data?.cups,data?.ruleSet.version]):'';
 const priorSource=useRef('');
 useEffect(()=>{if(!sourceIdentity)return;if(priorSource.current&&priorSource.current!==sourceIdentity){setSelectedCup('');setCatalogCupId('');setManualPrices({});setBeerChecked(false);setNotice('采购、杯型字典或规则已更新，请按最新内容重新核对。');}priorSource.current=sourceIdentity;},[sourceIdentity]);
 useEffect(()=>{setBeerChecked(false);},[plan?.version]);
 useEffect(()=>{setBeerChecked(false);},[JSON.stringify(beer)]);
 useEffect(()=>{if(!plan||dirty)return;setSelectedCup(plan.cup.pricingCupId);setCatalogCupId(plan.cup.catalogCupId);setAdjustment(plan.pricing.inputSnapshot.costAdjustment);setManualPrices(plan.purchaseVersion===source?.purchaseVersion?plan.pricing.inputSnapshot.manualPrices||{}:{});},[plan?.id,plan?.version,source?.purchaseVersion,dirty]);
 useUnsavedChanges(dirty||priceEditing,busy||unknown||readBlocked,'本次杯型与定价方案');
 const calculation=useMemo(()=>{
  if(!source||!data)return {preview:null,message:''};
  if(!source.purchaseCost)return {preview:null,message:'此采购单尚未填写进货价，请先核对采购信息后再测价。'};
  if(!source.containerId)return {preview:null,message:`此单为 ${source.liters}L，当前标准规则不支持。请补充适用规则，不能自动套用20L。`};
  try{const input={pricingMode:'standard' as const,ruleSetVersion:data.ruleSet.version,purchaseCost:source.purchaseCost,containerId:source.containerId,costAdjustment:adjustment,manualPrices};return {preview:selectedCup?previewPricing({...input,selectedCupId:selectedCup},data.ruleSet):previewStandardPrices(input,data.ruleSet),message:''};}
  catch(error){return {preview:null,message:(error as Error).message};}
 },[source?.purchaseVersion,data?.ruleSet,adjustment,selectedCup,manualPrices]);
 const ruleChanged=!!plan&&!!data&&plan.pricing.ruleSetVersion!==data.ruleSet.version;
 const valid=!!plan&&!readBlocked&&!ruleChanged&&plan.validity?.purchaseCurrent!==false&&plan.validity?.cupCurrent!==false&&plan.purchaseVersion===source?.purchaseVersion;
 const beerIssue=beer?beerAbvIssue(beer.abv,{required:true}):'';
 const infoAligned=!!data&&data.revision===revision;
 const infoValid=valid&&!!plan?.beerConfirmation&&plan.validity?.beerCurrent!==false;
 const cupLink=resolvePricingCup(selectedCup,data?.cups??[]),cupLinked=cupLink.status==='linked'&&cupLink.cup.id===catalogCupId;
 const change=()=>{setDirty(true);setNotice('');setError('');};
 async function save(action:'save-pricing'|'confirm-beer'){
  if(busy||readBlocked)return;
  if(!unknown&&action==='confirm-beer'&&beerIssue){setError(beerIssue+'；请先编辑并保存酒款资料。');return;}
  const retry=unknown&&pending.current;
  if(!retry&&(!data||!source))return;
  const body=retry?null:action==='save-pricing'?{action,purchaseId,beerId,revision:data!.revision,expectedVersion:plan?.version||0,purchaseVersion:source!.purchaseVersion,supplierVersion:source!.supplierVersion,selectedCupId:selectedCup,catalogCupId,costAdjustment:adjustment,manualPrices}:{action,planId:plan?.id,revision,expectedVersion:plan?.version,purchaseVersion:source!.purchaseVersion,supplierVersion:source!.supplierVersion};
  const signature=retry?retry.signature:JSON.stringify(body);if(pending.current?.signature!==signature)pending.current={signature,key:crypto.randomUUID()};
  const ticket=generation.current;observe({taskId:observationTask.current,module:'preparation',type:retry?'retry':'confirm',action,entity:{type:'purchase',id:purchaseId},...(dirty?{changes:[{field:'selectedCupId' as const,before:plan?.cup.pricingCupId,after:selectedCup,reason:'business_changed' as const},{field:'costAdjustment' as const,before:plan?.pricing.inputSnapshot.costAdjustment,after:adjustment,reason:'business_changed' as const}]}:{})});setBusy(true);setError('');setNotice('');
  try{const response=await observationFetch('/api/lifecycle',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key},body:signature},{taskId:observationTask.current,module:'preparation',action,entity:{type:'purchase',id:purchaseId},retry:!!retry});const result=await response.json() as {message?:string;plan?:LifecyclePlan;outcomeUnknown?:boolean};if(ticket!==generation.current)return;if(!response.ok){if(!unknown&&!result.outcomeUnknown&&response.status<500){pending.current=null;if(response.status===409){reload();void onReload();}}else setUnknown(true);throw Error(result.message||'保存未确认，请重试相同操作');}pending.current=null;setUnknown(false);setDirty(false);setBeerChecked(false);setNotice(action==='save-pricing'?'定价与杯型方案已保存，可继续核对同一酒款资料。':'同一酒款资料已确认，可继续制作海报。');await onReload();if(ticket===generation.current)reload();}
  catch(error){if(ticket===generation.current){if(pending.current)setUnknown(true);setError((error as Error).message||'未取得成功回执，可重试相同操作');}}
  finally{if(ticket===generation.current)setBusy(false);}
 }
 return <section className="lifecycle-pricing" aria-label="采购定价与准备">
  <div className="lifecycle-heading"><div><p className="lifecycle-eyebrow">同一采购 · 同一酒款</p><h2>本单准备方案</h2></div><a href="/procurement">返回采购工作台</a></div>
  {(readError||error)&&<div role="alert" className="error-box">{readError||error} <Button variant="outline" onClick={reload}>重新读取</Button></div>}
  {unknown&&<div role="alert" className="info-box">上次保存回执未确认，原参数和请求标识已保留。请核对同一操作后再修改本款。<Button disabled={busy} variant="outline" onClick={()=>{const action=JSON.parse(pending.current!.signature).action;void save(action);}}>核对并重试原保存</Button></div>}
  {notice&&<p role="status" className="notice">{notice}</p>}
  {loading&&<p role="status">正在核对最新采购与准备方案…</p>}
  {!loading&&data&&!source&&<p role="alert" className="error-box">未找到权限内匹配的采购单和酒款，请从采购工作台重新选择。</p>}
  {source&&data&&<>
   <section className="lifecycle-block"><h3>1. 核对本单成本与容量</h3><dl><dt>采购明细号</dt><dd>{source.purchaseId}</dd><dt>酒款</dt><dd>{source.beerName} · {source.beerId}</dd><dt>本单进货价</dt><dd>{source.purchaseCost?'¥'+source.purchaseCost+' / 桶':'待补充'}</dd><dt>每桶容量</dt><dd>{source.liters} L</dd></dl><p className="muted">成本与容量从此采购单读取，保存时服务端重新校验。准备方案单独保存，既有发布售价保持原记录。</p><a href="/procurement">核对或补充采购信息</a></section>
   <section className="lifecycle-block"><div className="lifecycle-step-heading"><span>02</span><div><h3>选一个杯型，确认这款酒的售价</h3><p>杯价已按本条订购明细测算，请核对实际使用的杯具。</p></div></div><label className="checkline"><input type="checkbox" checked={adjustment==='85-percent'} disabled={busy||unknown||readBlocked||priceEditing} onChange={event=>{setAdjustment(event.target.checked?'85-percent':'none');setManualPrices({});change();}}/>本次明确采用85折成本辅助</label>
    {calculation.message&&<p role="alert" className="info-box">{calculation.message}</p>}
    {calculation.preview?.prices&&<><LifecycleCupPicker rules={data.ruleSet} prices={calculation.preview.prices} value={selectedCup} disabled={busy||unknown||readBlocked||priceEditing} onChange={id=>{const link=resolvePricingCup(id,data.cups);setSelectedCup(id);setCatalogCupId(link.status==='linked'?link.cup.id:'');change();}}/><div className="lifecycle-inputs"><div><b>对应实际杯型</b><p role="status">{cupLinked&&cupLink.status==='linked'?`${cupLink.cup.name} · 海报将显示${cupLink.group}模板`:selectedCup?(cupLink.message||'杯型字典已变化，请重新选择价格卡片以关联最新杯型。'):'选择价格卡片后，实际杯型自动关联。'}</p></div>{selectedCup&&!cupLinked&&<a href="/catalog">维护杯型字典</a>}</div><LowCostPriceEditor preview={calculation.preview} rules={data.ruleSet} disabled={busy||unknown||readBlocked||!permissions.includes('purchase.edit')} onApply={prices=>{setManualPrices(prices);change();}} onDirtyChange={setPriceEditing}/><div className="lifecycle-confirm-bar"><p className="muted">选中价格即完成杯型选择。</p><Button disabled={busy||unknown||readBlocked||priceEditing||!calculation.preview||!permissions.includes('purchase.edit')||!selectedCup||!cupLinked} onClick={()=>void save('save-pricing')}>{busy?'正在保存…':'保存定价与杯型方案'}</Button></div></>}

    {ruleChanged&&<p role="status" className="info-box">定价规则已更新。已保存的历史价格保持原值；请核对本次价格并重新保存方案后继续。</p>}
    {plan&&<p className="muted">已保存方案第 {plan.version} 版 · {plan.cup.pricingCupId} → {plan.cup.catalogCupName} · 杯价 ¥{plan.pricing.storePrice} · 规则 {plan.pricing.ruleSetVersion}{!valid?' · 来源已更新，需重新核对':''}</p>}
   </section>
   <section className="lifecycle-block"><h3>3. 确认同一酒款资料</h3>{!infoAligned&&<p role="status" className="info-box">酒款资料与准备记录正在重新同步，请刷新后再确认。<Button variant="outline" onClick={()=>{void onReload();reload();}}>刷新本单资料</Button></p>}{beer&&<dl><dt>稳定酒款ID</dt><dd>{beer.id}</dd><dt>酒名 / 酒厂</dt><dd>{beer.name} / {beer.brewery}</dd><dt>酒型 / 产地</dt><dd>{beer.style} / {beer.origin}</dd><dt>酒精度</dt><dd>{beer.abv||'未填写'}</dd><dt>资料杯型</dt><dd>{plan?.cup.catalogCupName||'待保存杯型方案'}</dd></dl>}{beerIssue&&<p role="status" className="info-box">{beerIssue}；请先编辑并保存当前酒款资料，再确认本单。</p>}<div className="lifecycle-actions"><Button variant="outline" disabled={busy||unknown||readBlocked} onClick={onOpenBeer}>编辑当前酒款资料</Button><label className="checkline"><input type="checkbox" disabled={busy||unknown||readBlocked||!valid||dirty||priceEditing||!infoAligned||!!beerIssue} checked={beerChecked} onChange={event=>setBeerChecked(event.target.checked)}/>已核对当前同一酒款资料</label><Button disabled={busy||unknown||readBlocked||dirty||priceEditing||!valid||!infoAligned||!beerChecked||!!beerIssue||!(orderConfirmAllowed??permissions.includes('beer.edit'))} onClick={()=>void save('confirm-beer')}>确认同一酒款资料</Button></div>{infoValid&&<p role="status" className="muted">酒款资料已确认，后续编辑会要求重新核对。</p>}</section>
   <section className="lifecycle-block"><h3>4. 制作并备存海报</h3><p>海报沿用此方案的酒款、杯型和价格。选择适合杯型的模板，将杯型与价格写入画面，再保存可恢复版本。</p>{infoValid&&!dirty&&!priceEditing&&!unknown&&plan?<a className="lifecycle-next" href={lifecycleHref('posters',purchaseId,beerId,plan.id)}>制作并备存海报 →</a>:<p className="muted">先保存杯型方案并确认酒款资料，即可继续。</p>}</section>
  </>}
 </section>;
}
