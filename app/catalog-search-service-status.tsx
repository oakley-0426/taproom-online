'use client';
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
export type CatalogSearchConfiguration={configured:boolean;modelConfigured:boolean;provider:string};
export function useCatalogSearchService(enabled:boolean,scopeKey=''){
 const [epoch,setEpoch]=useState(0),[state,setState]=useState<{scopeKey:string;checking:boolean;configuration?:CatalogSearchConfiguration;error?:string}>({scopeKey,checking:enabled});
 useEffect(()=>{
  if(!enabled)return;
  let current=true;const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),5000);
  setState({scopeKey,checking:true});
  void fetch('/api/catalog/search',{cache:'no-store',signal:controller.signal}).then(async response=>{
   const data=await response.json();if(!response.ok)throw Error('暂未取得联网服务状态，可重新检查。');
   if(current)setState({scopeKey,checking:false,configuration:{configured:data.configured===true,modelConfigured:data.modelConfigured===true,provider:typeof data.provider==='string'?data.provider:'联网搜索'}});
  }).catch(()=>{if(current)setState({scopeKey,checking:false,error:'暂未取得联网服务状态，可重新检查。'});}).finally(()=>window.clearTimeout(timer));
  return()=>{current=false;window.clearTimeout(timer);controller.abort();};
 },[enabled,scopeKey,epoch]);
 const visible=enabled&&state.scopeKey===scopeKey?state:{scopeKey,checking:enabled};
 return {...visible,recheck:()=>setEpoch(value=>value+1)};
}
export function CatalogSearchServiceDetails({service,disabled=false,compact=false}:{service:ReturnType<typeof useCatalogSearchService>;disabled?:boolean;compact?:boolean}){
 const {configuration,checking,error}=service;
 if(configuration?.configured&&configuration.modelConfigured&&!error)return null;
 if(compact)return <details className="catalog-note prep-search-service"><summary>{checking?'正在检查联网服务…':configuration?`联网搜索：${configuration.configured?'配置已加载':'未启用'} · 资料研究模型：${configuration.modelConfigured?'配置已加载':'未启用'}`:error||'联网服务状态待检查'}</summary><p>配置状态不代表提供方调用成功；实际结果见本次检索回执。{configuration&&!configuration.modelConfigured&&'资料研究模型未启用，只收集来源。'}</p>{error&&<p role="status">{error}</p>}<Button type="button" variant="outline" size="sm" disabled={disabled||checking} onClick={service.recheck}>重新检查联网服务</Button></details>;
 return <div className="catalog-note" aria-live="polite"><p>{checking?'正在检查联网搜索与资料研究配置…':configuration?`联网搜索：${configuration.configured?'配置已加载':'未启用'}；资料研究模型：${configuration.modelConfigured?'配置已加载':'未启用'}。`:'联网服务状态待检查。'}</p>{configuration&&<p>{configuration.configured?'配置状态不代表提供方调用成功；实际结果见每款酒的检索回执。':'当前可查已有档案与本地资料；启用联网搜索后可重新搜索。'}{!configuration.modelConfigured&&'资料研究模型未启用时，联网搜索只收集来源，不能自动核实酒款或提取文字。'}</p>}{error&&<p role="status">{error}</p>}<Button type="button" variant="outline" size="sm" disabled={disabled||checking} onClick={service.recheck}>{checking?'正在检查服务…':'重新检查联网服务'}</Button></div>;
}
export default function CatalogSearchServiceStatus({enabled,scopeKey='',disabled=false}:{enabled:boolean;scopeKey?:string;disabled?:boolean}){
 const service=useCatalogSearchService(enabled,scopeKey);
 return enabled?<CatalogSearchServiceDetails service={service} disabled={disabled}/>:null;
}
