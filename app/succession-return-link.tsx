'use client';
import {useEffect,useState} from 'react';
/** Only a stable slot reference crosses pages; business facts are reread on return. */
export default function SuccessionReturnLink(){
 const [slot,setSlot]=useState('');
 useEffect(()=>{const value=new URLSearchParams(location.search).get('slotId')||'';if(/^[ABCD][1-5]$/.test(value))setSlot(value);},[]);
 if(!slot)return null;
 return <a className="succession-return" href={'/succession?slotId='+slot} onClick={event=>{if(!window.dispatchEvent(new Event('taproom:navigate',{cancelable:true})))event.preventDefault();}}>← 返回 {slot} 接续准备（重新核对最新状态）</a>;
}
