'use client';
import {useEffect,useState} from 'react';
import {classificationIssue,type ClassificationOption} from '@/lib/catalog-classifications';
import PreparationClassificationField from './preparation/preparation-classification-field';
type Fields={style:string;origin:string;styleLabel?:string;originLabel?:string};
export default function CatalogClassificationFields({value,onChange,disabled}:{value:Fields;onChange:(patch:Partial<Fields>)=>void;disabled:boolean}){
 const [options,setOptions]=useState<ClassificationOption[]>([]),[canAdd,setCanAdd]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState(''),[saving,setSaving]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  async function read(){
   try{
    const response=await fetch('/api/catalog',{cache:'no-store',signal:controller.signal}),data=await response.json();
    if(!response.ok)throw Error(data.message||'分类读取失败');
    if(!controller.signal.aborted){setOptions(data.classifications||[]);setCanAdd(data.admin===true);setReady(true);}
   }catch(failure){if(!controller.signal.aborted)setError((failure as Error).message);}
  }
  void read();return ()=>controller.abort();
 },[]);
 return <>{(['style','origin'] as const).map(kind=>{
  const label=(kind==='style'?value.styleLabel:value.originLabel)||'';
  return <PreparationClassificationField key={kind} kind={kind} base={value[kind]} label={label} options={options} ready={ready} readError={error} issue={ready?classificationIssue(kind,value[kind],label,options):''} disabled={disabled||saving} canAdd={canAdd} onChange={onChange} onBusy={setSaving} onAdded={option=>setOptions(old=>[...old.filter(item=>item.kind!==option.kind||item.name!==option.name),option])}/>;
 })}</>;
}
