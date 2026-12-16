'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {subscribeStoreRefresh} from '@/lib/store-refresh';
import {salesBoardHref} from '@/lib/sales-board-link';
export type SuccessionSummaryRow={slot:{id:string};current:null|{beer?:{id:string;name:string}};nextBeer:null|{id:string;name:string};status:string;supplyStatus:string;plan:null|{expectedOn:string;reviewReason:string}};
export function useSuccessionSummary(userId:string|undefined,enabled:boolean){
 const [rows,setRows]=useState<SuccessionSummaryRow[]>([]),[ready,setReady]=useState(false),[error,setError]=useState(''),sequence=useRef(0),active=useRef(false),revision=useRef(0);
 const read=useCallback(async()=>{if(!enabled||!userId)return;const ticket=++sequence.current;try{const response=await fetch('/api/succession',{cache:'no-store'}),data=await response.json();if(!active.current||ticket!==sequence.current)return;if(!response.ok)throw Error(data.message||'接续摘要读取失败');if(data.userId!==userId||!Array.isArray(data.rows))throw Error('接续摘要身份或资料已变化');if(data.revision<revision.current)return;revision.current=data.revision;setRows(data.rows);setError('');setReady(true);}catch(problem){if(active.current&&ticket===sequence.current){setRows([]);setError(problem instanceof Error?problem.message:'接续摘要读取失败');setReady(false);}}},[userId,enabled]);
 useEffect(()=>{active.current=true;revision.current=0;setRows([]);setReady(false);setError('');void read();const refresh=()=>{if(!document.hidden)void read();},ended=()=>{sequence.current++;setRows([]);setReady(false);setError('');};const unsubscribe=subscribeStoreRefresh(refresh);window.addEventListener('focus',refresh);window.addEventListener('taproom:refresh',refresh);window.addEventListener('taproom:account-ended',ended);const timer=enabled?setInterval(refresh,20000):undefined;return()=>{active.current=false;sequence.current++;if(timer)clearInterval(timer);unsubscribe();window.removeEventListener('focus',refresh);window.removeEventListener('taproom:refresh',refresh);window.removeEventListener('taproom:account-ended',ended);};},[read,enabled]);
 return {rows,ready,error};
}
export default function SuccessionBeerSummary({rows,beerId,legacyText,ready,error}:{rows:SuccessionSummaryRow[];beerId?:string;legacyText?:string;ready:boolean;error:string}){
 const related=rows.filter(row=>row.current?.beer?.id===beerId||row.nextBeer?.id===beerId);
 return <div className="catalog-business-fields">{related.map(row=><a key={row.slot.id} href={salesBoardHref(row.slot.id)}>{row.slot.id}：{row.current?.beer?.name||'空位'} → {row.nextBeer?.name||'下一款待安排'} · {row.status}{row.plan?.reviewReason?' · 待核对':''}</a>)}{!related.length&&<span>{error?'接续摘要待重读':ready?'暂无关联接续安排':'接续摘要读取中…'}</span>}{legacyText&&<small>历史备用文字（待核对）：{legacyText}</small>}</div>;
}
