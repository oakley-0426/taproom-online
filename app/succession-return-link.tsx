'use client';
import {useEffect,useState} from 'react';
import {salesBoardHref,validSalesSlot} from '@/lib/sales-board-link';
/** Only a stable slot reference crosses pages; business facts are reread on return. */
export default function SuccessionReturnLink(){
 const [slot,setSlot]=useState('');
 useEffect(()=>{const query=new URLSearchParams(location.search),value=query.get('slotId');if(query.get('view')!=='boards'&&validSalesSlot(value))setSlot(value);},[]);
 if(!slot)return null;
 return <a className="succession-return" href={salesBoardHref(slot)} onClick={event=>{if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))event.preventDefault();}}>← 返回酒板 {slot}（重新核对最新状态）</a>;
}
