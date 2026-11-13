'use client';

import {useId,useMemo,useState} from 'react';
import {ArrowLeft,ArrowRight,Check,ChevronDown,Download,Plus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {beerAbvIssue} from '@/lib/beer-information';
import {styles,type Store} from '@/lib/domain';
import {origins} from '@/lib/catalog-classifications';
import {createManualPrice,previewPricing,previewStandardPrices,pricingConfiguration,storeCupIds,type ManualPrice,type PricingMode,type PricingPreview,type StandardPriceComparisonInput,type StoreCupId} from '@/lib/pricing';
import {useUnsavedChanges} from './use-unsaved-changes';
import LowCostPriceEditor,{type StandardManualPrices} from './low-cost-price-editor';
import SearchableMasterSelect from './searchable-master-select';
import './pricing.css';

type Props={s:Store;busy:boolean;canEdit:boolean;act:(type:string,p:any)=>Promise<any>;userId:string;initialBeerId?:string;onOpenLibrary:(beerId?:string)=>void};
type Completion='none'|'local-association'|'master-saved';

function CupIllustration({id}:{id:StoreCupId}){
  const shape=id==='C330'?'M14 9h36l-4 29c-1 9-27 9-28 0Z':id==='C355'?'M18 6h28l-2 34c0 8-24 8-24 0Z':id==='C375'?'M10 10h44l-9 28c-3 9-23 9-26 0Z':'M17 5h30l-2 47H19Z';
  return <svg className="pricing-cup-art" viewBox="0 0 64 68" fill="none" aria-hidden="true"><path d={shape} fill="currentColor" fillOpacity=".12" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/><path d={id==='C400'?'M19 18h26':'M19 20h26'} stroke="currentColor" strokeWidth="1.4" opacity=".5"/>{id!=='C400'&&<path d="M32 45v13m-12 3h24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>}</svg>;
}

/** Compare, choose and confirm, then use the existing beer library. Prices remain a local preview. */
export default function PricingPanel({s,busy,canEdit,act,userId,initialBeerId='',onOpenLibrary}:Props){
  const rules=useMemo(()=>pricingConfiguration(),[]),cupGroup=useId();
  const [mode,setMode]=useState<PricingMode>('standard'),[cost,setCost]=useState(''),[container,setContainer]=useState('20L'),[discount,setDiscount]=useState(false),[divisor,setDivisor]=useState(''),[specification,setSpecification]=useState('');
  const [manual1,setManual1]=useState(''),[manual2,setManual2]=useState(''),[override1,setOverride1]=useState<ManualPrice|null>(null),[override2,setOverride2]=useState<ManualPrice|null>(null);
  const [preview,setPreview]=useState<PricingPreview|null>(null),[cupConfirmed,setCupConfirmed]=useState(false),[step,setStep]=useState<1|2>(1),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [beerId,setBeerId]=useState(initialBeerId),[newBeer,setNewBeer]=useState(false),[completion,setCompletion]=useState<Completion>('none'),[snapshotExported,setSnapshotExported]=useState(false);
  const [standardManual,setStandardManual]=useState<StandardManualPrices>({}),[priceEditing,setPriceEditing]=useState(false);
  const [draft,setDraft]=useState({name:'',brewery:'',style:'待分类',origin:'未知',abv:'',tags:[] as string[]});
  const associated=s.beers.find(beer=>beer.id===beerId),selectedCup=preview?.selectedCupId;
  const hasDraft=!!(cost||divisor||specification||manual1||manual2||draft.name||draft.brewery||preview||priceEditing);
  useUnsavedChanges(hasDraft&&(!snapshotExported||priceEditing),busy,'酒价预览与录入');
  const invalidate=()=>{setPreview(null);setCupConfirmed(false);setStep(1);setError('');setNotice('');setCompletion('none');setSnapshotExported(false);};
  const clearAssociationNotice=()=>{setCompletion('none');setNotice('');setSnapshotExported(false);};
  const standardInput=():StandardPriceComparisonInput=>({pricingMode:'standard',ruleSetVersion:rules.version,purchaseCost:cost,containerId:container,costAdjustment:discount?'85-percent':'none',manualPrices:standardManual});
  const invalidateCost=()=>{setStandardManual({});invalidate();};
  function applyStandardPrices(manualPrices:StandardManualPrices){
    setStandardManual(manualPrices);setCupConfirmed(false);setStep(1);clearAssociationNotice();setError('');
    try{const input={...standardInput(),manualPrices};setPreview(selectedCup?previewPricing({...input,selectedCupId:selectedCup},rules):previewStandardPrices(input,rules));}catch(error){setError((error as Error).message);}
  }
  function calculate(){
    invalidate();
    try{setPreview(mode==='standard'?previewStandardPrices(standardInput(),rules):previewPricing({pricingMode:'special',ruleSetVersion:rules.version,purchaseCost:cost,specialDivisor:divisor,salesSpecification:specification,manualPrice1:override1,manualPrice2:override2},rules));}
    catch(error){setError((error as Error).message);}
  }
  function chooseCup(id:StoreCupId){
    setCupConfirmed(false);clearAssociationNotice();setError('');
    try{setPreview(previewPricing({...standardInput(),selectedCupId:id},rules));}catch(error){setPreview(null);setError((error as Error).message);}
  }
  function applyManual(which:1|2){
    invalidate();
    try{const value=createManualPrice(which===1?manual1:manual2,userId,new Date().toISOString());if(which===1){setOverride1(value);setManual1(value.value);}else{setOverride2(value);setManual2(value.value);}}
    catch(error){setError((error as Error).message);}
  }
  function cancelManual(which:1|2){if(which===1){setOverride1(null);setManual1('');}else{setOverride2(null);setManual2('');}invalidate();}
  function downloadSnapshot(){
    if(!preview||priceEditing)return;
    const output={purpose:'preview-only; prices and existing-beer associations are not persisted',beerId:associated?.id??null,newBeerName:newBeer?draft.name:null,masterDataSaved:completion==='master-saved',confirmedCup:mode==='standard'?cupConfirmed:null,preview};
    const url=URL.createObjectURL(new Blob([JSON.stringify(output,null,2)],{type:'application/json'})),link=document.createElement('a');
    link.href=url;link.download='taproom-pricing-preview.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setSnapshotExported(true);
  }
  async function save(){
    if(!preview||preview.pricingMode==='standard'&&(!preview.selectedCupId||!cupConfirmed))return;
    setError('');
    if(!newBeer){
      if(!associated){setError('请选择已有酒款，或选择新增酒款。');return;}
      setCompletion('local-association');setSnapshotExported(false);
      setNotice(`已在本次预览中选择“${associated.name}”。本次关联与价格尚未保存到系统，可导出快照留存。`);return;
    }
    if(!canEdit)return;
    const issue=beerAbvIssue(draft.abv,{required:true});if(issue){setError(issue);return;}
    const result=await act('beerSave',draft);
    if(result){
      setBeerId(typeof result.beerId==='string'?result.beerId:'');setNewBeer(false);
      setCompletion('master-saved');setSnapshotExported(false);
      setNotice(typeof result.beerId==='string'?'新酒款主档已保存到酒款资料库。价格尚未保存，未增加库存；可导出本次定价快照。':'新酒款主档已保存，但返回编号缺失，请在酒款资料库核对。价格尚未保存，请勿重复新增。');
    }
  }
  const canProceed=!priceEditing&&!!preview&&(preview.pricingMode==='special'||!!selectedCup&&cupConfirmed);
  return <section className="pricing-workflow" aria-label="酒价计算与录入">
    <div className="pricing-topline"><ol className="pricing-steps" aria-label="定价步骤"><li aria-current={step===1?'step':undefined}><span>{step===2?<Check size={13}/>:1}</span>算价与选杯</li><li aria-current={step===2?'step':undefined}><span>2</span>录入酒款</li></ol><button className="pricing-library-link" type="button" onClick={()=>onOpenLibrary(associated?.id)}>酒款资料库 <ArrowRight size={14}/></button></div>
    {error&&<p role="alert" className="pricing-alert">{error}</p>}
    {notice&&<div role="status" className="pricing-notice"><Check size={18}/><p>{notice}</p></div>}

    {step===1&&<>
      <form className="pricing-input-card" aria-label="计算酒价" onSubmit={event=>{event.preventDefault();calculate();}}>
        <div className="pricing-section-heading"><div><p className="pricing-kicker">01 / 计算</p><h2>独立价格预览</h2><p>先看价格，再选择适合的门店杯型。</p></div><label className="pricing-mode">定价模式<select value={mode} disabled={busy||priceEditing} onChange={event=>{setMode(event.target.value as PricingMode);invalidateCost();}}><option value="standard">标准桶装酒</option><option value="special">特殊酒款</option></select></label></div>
        <fieldset disabled={busy||priceEditing} className="pricing-input-fields"><legend className="pricing-sr-only">定价输入</legend>
          <label className="pricing-cost">{discount&&mode==='standard'?'原进货价格（元）':'进货价格（元）'}<div className="pricing-money-input"><span aria-hidden="true">¥</span><Input aria-label="进货价格（元）" inputMode="decimal" value={cost} onChange={event=>{setCost(event.target.value);invalidateCost();}} placeholder="输入进货价格"/></div></label>
          {mode==='standard'?<label>桶规格<select aria-label="桶规格" value={container} onChange={event=>{setContainer(event.target.value);invalidateCost();}}><option value="20L">20L</option><option value="30L">30L</option><option value="29.3L">29.3L</option><option value="10L" disabled>10L · 暂不支持</option></select></label>:<><label>特殊计价系数<Input aria-label="特殊计价系数" inputMode="decimal" value={divisor} onChange={event=>{setDivisor(event.target.value);invalidate();}}/></label><label>销售规格<Input aria-label="销售规格" value={specification} onChange={event=>{setSpecification(event.target.value);invalidate();}} placeholder="例如：瓶装 / 单杯"/></label></>}
        </fieldset>
        <div className="pricing-input-footer"><p>计算仅作预览，暂不改写系统售价。</p><Button type="submit" disabled={busy||priceEditing} className="pricing-primary">计算预览 <ArrowRight size={16}/></Button></div>
        <details className="pricing-details"><summary>计算选项与规则说明 <ChevronDown size={15}/></summary><div className="pricing-details-body">
          {mode==='standard'?<><label className="pricing-check"><input type="checkbox" disabled={busy||priceEditing} checked={discount} onChange={event=>{setDiscount(event.target.checked);invalidateCost();}}/>使用85折成本辅助（原进货价×0.85，仅一次）</label><p>20L有效成本不超过630元、30L／29.3L不超过945元时，全部价格默认45元并允许修改。超过该门槛沿用原公式、0.5元档位和3680元上限，公式售价不可修改。29.3L保留原规格并沿用30L规则。</p><p>杯型由人工选择。成本推荐门槛、实物杯具与标准出酒量、CAN容量仍待核实，C440仅作参考和过期会员提档终点。</p></>:<p>特殊模式独立计算两个售价，不套标准桶规格、成本范围或0.5元档位。售价2从未取整的原值独立乘0.85后取整。</p>}
          <p>规则版本 {rules.version}。缺价是否跳过计算、价格写回时机及0元人工价政策待确认；原有酒款资料的价格仍非必填。</p>
        </div></details>
      </form>

      {mode==='special'&&<details className="pricing-details pricing-manual-settings"><summary>人工售价设置{override1||override2?' · 已有覆盖':''} <ChevronDown size={15}/></summary><div className="pricing-manual-grid">{([1,2] as const).map(which=>{const override=which===1?override1:override2,value=which===1?manual1:manual2;return <div className="pricing-manual-card" key={which}><label>人工售价 {which}<Input aria-label={`人工售价 ${which}`} inputMode="decimal" value={value} disabled={busy} placeholder="留空使用公式" onChange={event=>{if(which===1)setManual1(event.target.value);else setManual2(event.target.value);invalidate();}}/></label><div className="pricing-manual-actions"><Button type="button" variant="outline" disabled={busy} onClick={()=>applyManual(which)}>采用人工售价 {which}</Button><button type="button" disabled={busy||!override} onClick={()=>cancelManual(which)}>取消覆盖 {which}</button></div><p>{override?`当前使用 ${override.value} 元 · 人工覆盖`:'当前使用公式计算'}{override&&<small>修改人 {override.modifiedBy} · {new Date(override.modifiedAt).toLocaleString('zh-CN')}<br/>修改成本或系数后仍保留，可单独取消。</small>}{value&&value!==override?.value&&<small>输入尚未采用，请点击“采用人工售价 {which}”。</small>}</p></div>;})}</div></details>}
    </>}

    {preview&&<section className="pricing-results" aria-label="本次定价预览">
      {preview.pricingMode==='standard'&&preview.prices?<>
        {step===1&&<><div className="pricing-section-heading"><div><p className="pricing-kicker">02 / 选杯</p><h2>选一个杯型，看看售价</h2><p>{preview.requestedContainerId} · 有效进货价 ¥{preview.effectivePurchaseCost}</p></div><span className="pricing-preview-badge">仅预览</span></div>
          <fieldset className="pricing-cup-options" aria-label="选择门店杯型" disabled={busy||priceEditing}><legend className="pricing-sr-only">选择门店杯型</legend>{storeCupIds.map(id=><label key={id} className={'pricing-cup-card'+(selectedCup===id?' is-selected':'')}><input type="radio" name={cupGroup} aria-label={`选择 ${id} ${rules.cups[id].name}`} value={id} checked={selectedCup===id} disabled={!rules.cups[id].selectable} onChange={()=>chooseCup(id)}/><span className="pricing-cup-selector" aria-hidden="true">{selectedCup===id&&<Check size={12}/>}</span><CupIllustration id={id}/><span className="pricing-cup-name">{rules.cups[id].name}</span><span className="pricing-cup-size">{id} · {rules.cups[id].nominalMl}ml</span><span className="pricing-cup-price"><small>¥</small>{preview.prices![id]}</span></label>)}</fieldset>
          <aside className="pricing-reference">C440 · 440ml <span>参考价 ¥{preview.prices.C440}</span><small>仅供参考与提档，不可选为门店杯型</small></aside>
        </>}
        {selectedCup&&<div className="pricing-selected" aria-label="所选杯型价格"><div className="pricing-selected-heading"><h3>{rules.cups[selectedCup].name} <span>{selectedCup} · {rules.cups[selectedCup].nominalMl}ml</span></h3>{step===2&&<span className="pricing-preview-badge">杯型已确认</span>}</div><div className="pricing-price-summary">{[['门店售价',preview.storePrice],['过期会员提档价',preview.expiredMemberPrice],['易拉罐价',preview.canPrice]].map(([label,value],index)=><div key={label} className={index===0?'pricing-price-main':''}><p>{label}</p><strong><small>¥</small>{value}</strong>{index===1&&<span>提档至 {preview.expiredMemberCupId}</span>}</div>)}</div></div>}
        {selectedCup&&step===1&&<label className="pricing-check pricing-confirm"><input type="checkbox" checked={cupConfirmed} onChange={event=>{setCupConfirmed(event.target.checked);setSnapshotExported(false);}}/>已人工核对并确认所选门店杯型</label>}
      </>:<><div className="pricing-section-heading"><div><p className="pricing-kicker">02 / 核对</p><h2>特殊酒款售价</h2><p>有效进货价 ¥{preview.effectivePurchaseCost}{specification&&` · ${specification}`}</p></div><span className="pricing-preview-badge">仅预览</span></div><div className="pricing-special-results">{([1,2] as const).map(which=><div key={which}><p>售价 {which}<span>{preview[which===1?'price1Source':'price2Source']==='manual'?'人工覆盖':'公式计算'}</span></p><strong><small>¥</small>{preview[which===1?'price1':'price2']}</strong><small>公式参考 ¥{preview[which===1?'formulaPrice1':'formulaPrice2']}</small></div>)}</div></>}
      {step===1&&preview.pricingMode==='standard'&&<LowCostPriceEditor preview={preview} rules={rules} disabled={busy} onApply={applyStandardPrices} onDirtyChange={setPriceEditing}/>}
      {step===1&&<div className="pricing-next"><p>{preview.pricingMode==='standard'?!selectedCup?'比较价格后，请选择杯型。':!cupConfirmed?'核对实物杯型后，继续录入酒款。':'杯型已确认，下一步选择或新增酒款。':'核对两个售价后，继续录入酒款。'}</p><Button type="button" className="pricing-primary" disabled={busy||!canProceed} onClick={()=>{setStep(2);setError('');setNotice('');}}>下一步：录入信息 <ArrowRight size={16}/></Button></div>}
      <details className="pricing-details"><summary>本次计算详情与快照 <ChevronDown size={15}/></summary><div className="pricing-details-body"><p>规则版本 {preview.ruleSetVersion} · 本次价格尚未保存到系统。</p>{preview.pricingMode==='standard'?<><p>{preview.standardPriceSource==='low-cost'?'本次适用低进价规则：六价默认45元，人工修改已记录在快照中。':'杯价先对“成本×倍率÷系数”向下取整，再执行低价加3及76～79统一79规则；CAN整体取整前应用0.88并执行独立低价规则。'}过期会员按目标杯型价格输出，有效会员逻辑不变。</p><p>{storeCupIds.map(id=>`${id}：${rules.cups[id].coefficient}`).join(' · ')} · C440：{rules.cups.C440.coefficient}（参考）</p></>:<p>售价1=floor(成本×3÷系数)；售价2=floor(成本×3×0.85÷系数)。人工覆盖独立保留、独立取消。</p>}<pre>{JSON.stringify(preview.inputSnapshot,null,2)}</pre><Button type="button" variant="outline" disabled={priceEditing} onClick={downloadSnapshot}><Download size={15}/>导出定价快照</Button></div></details>
    </section>}

    {step===2&&preview&&<form className="pricing-entry-card" aria-label="第二步酒款信息" onSubmit={event=>{event.preventDefault();void save();}}>
      <div className="pricing-section-heading"><div><p className="pricing-kicker">03 / 录入</p><h2>这次为哪款酒定价？</h2><p>关联原有酒款，或新增到同一酒款资料库。</p></div></div>
      <fieldset disabled={busy||completion==='master-saved'} className="pricing-entry-fields"><legend className="pricing-sr-only">酒款资料</legend>
        <label>酒款来源<select aria-label="酒款来源" value={newBeer?'new':'existing'} onChange={event=>{setNewBeer(event.target.value==='new');clearAssociationNotice();}}><option value="existing">关联已有酒款</option><option value="new" disabled={!canEdit}>新增到酒款资料库</option></select></label>
        {!newBeer?<div><span>已有酒款</span><SearchableMasterSelect label="关联已有酒款" value={beerId} placeholder="选择酒款" options={s.beers.map(beer=>({id:beer.id,label:`${beer.brewery} · ${beer.name}`}))} disabled={busy||completion==='master-saved'} canCreate={canEdit} createLabel="新增酒款" onSelect={id=>{setBeerId(id);clearAssociationNotice();}} onCreate={()=>{setNewBeer(true);clearAssociationNotice();}}/></div>:<>
          <label>酒名 *<Input aria-label="酒名" required maxLength={500} value={draft.name} onChange={event=>{setDraft({...draft,name:event.target.value});setSnapshotExported(false);}}/></label>
          <label>酒厂 *<Input aria-label="酒厂" required maxLength={500} value={draft.brewery} onChange={event=>{setDraft({...draft,brewery:event.target.value});setSnapshotExported(false);}}/></label>
          <label>酒型<select value={draft.style} onChange={event=>setDraft({...draft,style:event.target.value})}>{styles.map(style=><option key={style}>{style}</option>)}</select></label>
          <label>产地分类<select value={draft.origin} onChange={event=>setDraft({...draft,origin:event.target.value})}>{origins.map(origin=><option key={origin}>{origin}</option>)}</select></label>
          <label>酒精度 ABV（%） *<Input aria-label="酒精度 ABV（%）" required type="number" min={0} max={100} step="any" value={draft.abv} onChange={event=>setDraft({...draft,abv:event.target.value})}/></label>
          <div className="pricing-tags">{['果泥','酸','偏酸','偏甜'].map(tag=><label key={tag}><input type="checkbox" checked={draft.tags.includes(tag)} onChange={event=>setDraft({...draft,tags:event.target.checked?[...draft.tags,tag]:draft.tags.filter(item=>item!==tag)})}/>{tag}</label>)}</div>
        </>}
      </fieldset>
      <div className="pricing-save-boundary"><span className="pricing-preview-badge">价格未保存</span><p>{completion==='master-saved'?'新酒款主档已保存。本次价格与杯型仍仅供预览，导出快照可留存。':newBeer?'保存只新增酒款主档，价格与杯型仅保留在本次预览中。':'本次酒款关联与价格仅供预览，不写入系统。'}<button type="button" onClick={()=>onOpenLibrary(associated?.id)}>查看完整酒款资料 <ArrowRight size={13}/></button></p></div>
      <div className="pricing-entry-actions"><button className="pricing-back" type="button" disabled={busy} onClick={invalidate}><ArrowLeft size={15}/>返回调整酒价</button><div><Button type="button" variant="outline" disabled={priceEditing} onClick={downloadSnapshot}><Download size={15}/>导出定价快照</Button><Button type="submit" className="pricing-primary" disabled={busy||completion!=='none'||(newBeer?!canEdit:!associated)}>{newBeer?<><Plus size={16}/>保存新酒款主档</>:'确认本次关联'}</Button></div></div>
    </form>}
  </section>;
}
