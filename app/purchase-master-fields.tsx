'use client';
import {useEffect,useRef,type ReactNode} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import type {Store} from '@/lib/domain';
import SearchableMasterSelect from './searchable-master-select';
export type PurchaseMasterDraft={beerId:string;supplierId:string;newBeer?:{name:string;brewery:string};newSupplier?:{name:string}};
export function purchaseMasterIssue(value:PurchaseMasterDraft){
 if(value.newBeer&&!value.newBeer.name.trim())return '请填写新增酒款名称。';
 if(value.newSupplier&&!value.newSupplier.name.trim())return '请填写新增供应商名称。';
 if(!value.newBeer&&!value.beerId)return '请选择已有酒款或明确新增。';
 if(!value.newSupplier&&!value.supplierId)return '请选择已有供应商或明确新增。';
 return '';
}
type SupplyOption={_id:string;name:string;status:string;beerIds?:string[]};

export function purchaseSupplierChoices(suppliers:SupplyOption[],value:PurchaseMasterDraft,saveRelation=true){
 const linked=suppliers.filter(s=>s.status==='active'&&s.beerIds?.includes(value.beerId));
 const linkedIds=new Set(linked.map(s=>s._id));
 const others=suppliers.filter(s=>!linkedIds.has(s._id)&&(s.status==='active'||s._id===value.supplierId));
 const options=[...linked,...others].map(s=>({id:s._id,label:(linkedIds.has(s._id)?'关联供货 · ':'')+s.name}));
 let hint='';
 if(value.beerId||value.newBeer){
  if(value.supplierId||value.newSupplier){
   if(linkedIds.has(value.supplierId))hint='这家供应商已关联此款酒。';
   else if(saveRelation)hint='确认保存订购单时，将把此款酒加入所选供应商的「供应酒款」。';
   else hint='这家供应商尚未关联此款酒。';
  }else if(linked.length)hint=`已有 ${linked.length} 家关联供货商，请核对后选择。`;
  else hint='此款酒尚无关联供货商。请选择本次供货的供应商。';
 }
 return {options,hint};
}
/** Draft only: masters are persisted with the final purchase transaction. */
export default function PurchaseMasterFields({value,beers,suppliers,onChange,canCreateBeer,canCreateSupplier,disabled=false,labelPrefix='',beerPicker,beerHint,createBeerDraft,saveRelation=true,supplierPreview,fields='both'}:{value:PurchaseMasterDraft;beers:Store['beers'];suppliers:SupplyOption[];onChange:(patch:Partial<PurchaseMasterDraft>)=>void;canCreateBeer:boolean;canCreateSupplier:boolean;disabled?:boolean;labelPrefix?:string;beerPicker?:ReactNode;beerHint?:ReactNode;createBeerDraft?:{name:string;brewery:string};saveRelation?:boolean;supplierPreview?:ReactNode;fields?:'both'|'beer'|'supplier'}){
 const previousBeer=useRef(value.beerId);
 useEffect(()=>{if(fields==='both'&&previousBeer.current!==value.beerId){previousBeer.current=value.beerId;if(value.supplierId||value.newSupplier)onChange({supplierId:'',newSupplier:undefined});}},[value.beerId]);
 const {options,hint}=purchaseSupplierChoices(suppliers,value,saveRelation);
 return <>{fields!=='supplier'&&<div className="purchase-image-master-field" style={beerPicker?{gridColumn:'1 / -1'}:undefined}><span>酒款 *</span>{beerHint&&<small role="status">{beerHint}</small>}{beerPicker&&!value.newBeer?<>{beerPicker}<Button type="button" variant="outline" disabled={disabled||!canCreateBeer} onClick={()=>onChange({beerId:'',newBeer:createBeerDraft??{name:'',brewery:''}})}>＋ 新增酒款</Button></>:<SearchableMasterSelect label={`${labelPrefix}酒款`} pendingDraft={value.newBeer?{label:'新增酒款',name:value.newBeer.name}:undefined} value={value.beerId} placeholder={value.newBeer?`待新增：${value.newBeer.name||'请填写酒款名称'}`:'请选择同一资料库酒款'} options={beers.map(beer=>({id:beer.id,label:[beer.brewery==='待核实'||beer.name.startsWith(beer.brewery)?'':beer.brewery,beer.name,beer.catalog?.['5']!==beer.name?beer.catalog?.['5']:'',beer.catalog?.['14']&&!beer.name.includes(beer.catalog['14'])?beer.catalog['14']:''].filter(Boolean).join(' · ')}))} disabled={disabled} canCreate={canCreateBeer} createLabel="新增酒款" onSelect={beerId=>onChange({beerId,newBeer:undefined})} onCreate={()=>onChange({beerId:'',newBeer:createBeerDraft??{name:'',brewery:''}})}/>} {value.newBeer&&<><label>新增酒款名称<Input aria-label={`${labelPrefix}新增酒款名称`} required maxLength={240} disabled={disabled} value={value.newBeer.name} onChange={event=>onChange({newBeer:{...value.newBeer!,name:event.target.value}})}/></label><label>酒厂（选填）<Input aria-label={`${labelPrefix}新增酒厂`} maxLength={120} disabled={disabled} value={value.newBeer.brewery} onChange={event=>onChange({newBeer:{...value.newBeer!,brewery:event.target.value}})}/></label><small>保存订购单时自动建档，不增加库存。</small></>}</div>}{fields!=='beer'&&<div className="purchase-image-master-field"><span>供应商 *</span><SearchableMasterSelect label={`${labelPrefix}供应商`} value={value.supplierId} placeholder={value.newSupplier?`待新增：${value.newSupplier.name||'请填写供应商名称'}`:'请选择供应商'} options={options} disabled={disabled} canCreate={canCreateSupplier} createLabel="新增供应商" onSelect={supplierId=>onChange({supplierId,newSupplier:undefined})} onCreate={()=>onChange({supplierId:'',newSupplier:{name:''}})}/>{hint&&<small role="status">{hint}</small>}{supplierPreview}{value.newSupplier&&<><label>新增供应商名称<Input aria-label={`${labelPrefix}新增供应商名称`} required maxLength={200} disabled={disabled} value={value.newSupplier.name} onChange={event=>onChange({newSupplier:{name:event.target.value}})}/></label><small>最终确认时一并新增；默认结算及联系方式保持未提供。同名供应商已存在时，请选择已有资料核对默认结算。</small></>}</div>}</>;
}
