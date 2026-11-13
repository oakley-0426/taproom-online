'use client';
import {Check,ChevronDown} from 'lucide-react';
import {Select} from 'radix-ui';
import {storeCupIds,type PricingRuleSet,type StoreCupId} from '@/lib/pricing';

function CupShape({cup}:{cup:StoreCupId}){
 const shape=cup==='C330'?'M13 10h38l-4 26c-2 13-28 13-30 0Z':cup==='C355'?'M20 5h24l-2 35c-1 9-19 9-20 0Z':cup==='C375'?'M11 13h42l-10 23c-3 10-19 10-22 0Z':'M19 5h26l-2 49H21Z';
 return <svg className="lifecycle-cup-art" viewBox="0 0 64 68" fill="none" aria-hidden="true"><path d={shape} fill="currentColor" fillOpacity=".07" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d={cup==='C400'?'M23 57h18':'M32 46v12m-11 3h22'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>;
}
export default function LifecycleCupPicker({rules,prices,value,onChange,disabled}:{rules:PricingRuleSet;prices:Record<string,string>;value:StoreCupId|'';onChange:(id:StoreCupId)=>void;disabled:boolean}){
 return <fieldset disabled={disabled} className="lifecycle-cups" aria-label="选择本单杯型"><legend className="sr-only">选择本单杯型</legend>{storeCupIds.map(id=><label key={id} className="lifecycle-cup-option"><input className="lifecycle-cup-input" type="radio" name="lifecycle-cup" aria-label={`选择 ${id} ${rules.cups[id].name}`} checked={value===id} onChange={()=>onChange(id)}/><span className="lifecycle-cup-check" aria-hidden="true">{value===id&&<Check size={12}/>}</span><CupShape cup={id}/><span className="lifecycle-cup-title">{rules.cups[id].name}</span><span className="lifecycle-cup-volume">{rules.cups[id].nominalMl} mL <span>· {id}</span></span><span className="lifecycle-cup-amount"><small>¥</small>{prices[id]}<small>/ 杯</small></span></label>)}</fieldset>;
}
export function CatalogCupSelect({cups,value,onChange,disabled}:{cups:{id:string;name:string}[];value:string;onChange:(id:string)=>void;disabled:boolean}){
 return <Select.Root value={value} onValueChange={onChange} disabled={disabled}><Select.Trigger className="lifecycle-cup-select" aria-label="对应资料杯型"><Select.Value placeholder="选择资料库中的实际杯型"/><Select.Icon><ChevronDown size={16}/></Select.Icon></Select.Trigger><Select.Portal><Select.Content className="lifecycle-select-menu" position="popper" sideOffset={6} collisionPadding={12}><Select.Viewport>{cups.map(cup=><Select.Item className="lifecycle-select-option" key={cup.id} value={cup.id}><Select.ItemText>{cup.name}</Select.ItemText><Select.ItemIndicator><Check size={14}/></Select.ItemIndicator></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal></Select.Root>;
}
