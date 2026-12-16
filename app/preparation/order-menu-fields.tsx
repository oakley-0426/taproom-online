'use client';
import {useEffect,useState} from 'react';
import type {PreparationForms} from '@/lib/preparation-types';
import {Button} from '@/components/ui/button';

type Existing={id:string;version:number;name:string;groups:string[];source:string;status:string;variants:{id:string;name:string;priceCents:number;available:boolean}[]};
export default function OrderMenuFields({beerId,beerName,forms,change,disabled}:{beerId:string;beerName:string;forms:PreparationForms;change:(patch:PreparationForms)=>void;disabled:boolean}) {
  const [existing,setExisting]=useState<Existing|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    setExisting(null);setError('');setNotice('');
    fetch('/api/table-order/catalog?manage=1&beerId='+encodeURIComponent(beerId),{cache:'no-store',signal:controller.signal})
      .then(async r=>{if(!r.ok)throw Error();const {products}=await r.json();if(!controller.signal.aborted)setExisting(products.find((p:Existing)=>p.source==='prepared')||products[0]||null);})
      .catch(()=>{if(!controller.signal.aborted)setError('菜单资料读取失败');});
    return ()=>controller.abort();
  },[beerId,attempt]);
  if(existing?.source==='youzan')return <p>已关联有赞商品「{existing.name}」。原有杯型与售价可在点单的商品管理中核对。</p>;
  const member=existing?.variants.find(v=>v.id==='MEMBER440');
  const name=forms.menuName??existing?.name??beerName,group=forms.menuGroup??existing?.groups[0]??'生啤',memberPrice=forms.menuMemberPrice??(member?String(member.priceCents/100):'');
  const dirty=forms.menuName!==undefined||forms.menuGroup!==undefined||forms.menuMemberPrice!==undefined;
  function edit(patch:PreparationForms){setNotice('');change(patch);}
  async function save(){
    if(!existing||busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      if(!name.trim()||!group.trim())throw Error('请输入菜单显示名和分组');
      if(memberPrice&&!/^\d{1,7}(?:\.\d{1,2})?$/.test(memberPrice))throw Error('会员售价最多两位小数');
      const variants=existing.variants.filter(v=>v.id!=='MEMBER440');
      if(memberPrice)variants.push({id:'MEMBER440',name:member?.name||'会员杯（440）',available:member?.available??true,priceCents:Math.round(Number(memberPrice)*100)});
      const response=await fetch('/api/table-order/catalog',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:existing.id,version:existing.version,status:existing.status,name,groups:[...new Set([group,...existing.groups.slice(1)])],variants})});
      const result=await response.json();
      if(!response.ok)throw Error(result.message||'商品未保存');
      setExisting(result.product);change({menuName:undefined,menuGroup:undefined,menuMemberPrice:undefined});setNotice('点单商品设置已保存');
    }catch(cause){setError(cause instanceof Error?cause.message:'保存结果待核对，请重新读取');}
    finally{setBusy(false);}
  }
  return <fieldset className="prep-menu-fields" disabled={disabled||busy}><legend>点单商品</legend>
    {error&&<p role="alert">{error} <button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></p>}
    <label>菜单显示名<input maxLength={180} value={name} onChange={e=>edit({menuName:e.target.value})}/></label>
    <label>点单分组<input maxLength={120} value={group} onChange={e=>edit({menuGroup:e.target.value})}/></label>
    <label>会员杯（440）售价（元）<input inputMode="decimal" maxLength={10} placeholder="选填" value={memberPrice} onChange={e=>edit({menuMemberPrice:e.target.value})}/></label>
    <p className="prep-help">确认杯型后，普通杯和易拉罐采用本单售价。新酒首次上枪后可点。</p>
    {existing&&<Button type="button" variant="outline" disabled={!dirty} onClick={()=>void save()}>保存点单商品设置</Button>}
    {notice&&<p role="status">{notice}</p>}
  </fieldset>;
}
