'use client';
import { useEffect, useState } from 'react';

export const orderUrl = '/api/table-orders';
export const catalogUrl = '/api/table-order/catalog';
export const money = (cents:number) => '¥' + (cents / 100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
export const statusLabels = {active:'已上架',off:'已下架',soldOut:'已售罄',pending:'待上架'};
export type Variant = {id:string;name:string;priceCents:number;available:boolean};
export type Product = {id:string;name:string;groups:string[];source:'youzan'|'prepared'|'manual';version:number;status:keyof typeof statusLabels;variants:Variant[];imageUrl?:string;beerId?:string};
export type BasketItem = {productId:string;skuId:string;name:string;spec:string;unitPriceCents:number;quantity:number};
export class RequestError extends Error {
  constructor(message:string, readonly status:number) { super(message); }
}
export async function read<T>(url:string, init?:RequestInit):Promise<T> {
  const response = await fetch(url,{cache:'no-store', ...init});
  const data = await response.json().catch(()=>null);
  if (!response.ok || data===null) throw new RequestError(data?.message || data?.error || '请求失败，请刷新后重试。',response.status);
  return data;
}
export function send<T>(url:string, body:unknown) {
  return read<T>(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
}
export function useQuery<T>(url:string, generation:number):{data?:T;error?:string} {
  const [result,setResult]=useState<{url:string;generation:number;data?:T;error?:string}>();
  useEffect(()=>{
    const controller=new AbortController();
    read<T>(url,{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted)setResult({url,generation,data});
    }).catch((error:Error)=>{if(!controller.signal.aborted)setResult({url,generation,error:error.message});});
    return ()=>controller.abort();
  },[url,generation]);
  return result?.url===url&&result.generation===generation ? result : {};
}
