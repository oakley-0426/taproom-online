'use client';

import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {previewStandardPrices,priceIds,type PriceId,type PricingPreview,type PricingRuleSet} from '@/lib/pricing';
import './low-cost-price-editor.css';

export type StandardManualPrices=Partial<Record<PriceId,string>>;
type Props={preview:PricingPreview|null;rules:PricingRuleSet;disabled:boolean;onApply:(prices:StandardManualPrices)=>void;onDirtyChange:(dirty:boolean)=>void};

/** The same six-price editor serves the preview and the persisted preparation flows. */
export default function LowCostPriceEditor({preview,rules,disabled,onApply,onDirtyChange}:Props){
 const editable=preview?.standardPriceSource==='low-cost',signature=JSON.stringify(editable?[preview?.prices,preview?.inputSnapshot.purchaseCost,preview?.effectivePurchaseCost,preview?.requestedContainerId,preview?.inputSnapshot.costAdjustment,preview?.ruleSetVersion]:null);
 const [values,setValues]=useState<StandardManualPrices>({}),[error,setError]=useState('');
 useEffect(()=>{setValues(editable?{...preview!.prices!}:{});setError('');},[signature,editable]);
 const dirty=editable&&priceIds.some(id=>values[id]!==preview?.prices?.[id]);
 useEffect(()=>{onDirtyChange(dirty);},[dirty,onDirtyChange]);
 useEffect(()=>()=>onDirtyChange(false),[onDirtyChange]);
 if(!editable||!preview)return null;
 function apply(){
  try{
   const manualPrices=Object.fromEntries(priceIds.filter(id=>values[id]!=='45').map(id=>[id,values[id]??''])) as StandardManualPrices;
   const checked=previewStandardPrices({pricingMode:'standard',ruleSetVersion:rules.version,purchaseCost:preview!.inputSnapshot.purchaseCost,containerId:preview!.requestedContainerId!,costAdjustment:preview!.inputSnapshot.costAdjustment,manualPrices},rules);
   setValues({...checked.prices!});setError('');onApply(checked.inputSnapshot.manualPrices||{});
  }catch(error){setError((error as Error).message);}
 }
 return <section className="low-cost-editor" aria-label="低进价价格设置">
  <div><h3>低进价定价</h3><p>本单符合低进价条件，所有杯型及易拉罐默认45元，可分别修改。过期会员价沿用提档目标杯型的价格。</p></div>
  <fieldset disabled={disabled}><legend className="sr-only">各杯型与易拉罐售价</legend>{priceIds.map(id=><label key={id}>{id==='CAN'?'易拉罐价':`${rules.cups[id].name}（${id}）`}<Input aria-label={`低进价 ${id} 售价（元）`} inputMode="decimal" value={values[id]??''} onChange={event=>{setValues(before=>({...before,[id]:event.target.value}));setError('');}}/></label>)}</fieldset>
  {error&&<p role="alert" className="low-cost-error">{error}</p>}
  <div className="low-cost-actions"><Button type="button" disabled={disabled||!dirty} onClick={apply}>采用本次价格</Button><Button type="button" variant="outline" disabled={disabled} onClick={()=>{setValues({...preview.prices!});setError('');onApply({});}}>恢复全部45元</Button>{dirty&&<span role="status">价格尚未采用，请先采用或恢复后继续。</span>}</div>
 </section>;
}
