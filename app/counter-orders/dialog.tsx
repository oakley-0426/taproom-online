'use client';
import {useEffect,useRef,type ReactNode} from 'react';

export default function Dialog({title,onClose,children,busy=false}:{title:string;onClose:()=>void;children:ReactNode;busy?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=ref.current;
    element?.showModal();
    return ()=>element?.close();
  },[]);
  return <dialog className="co-dialog" ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <div className="co-heading"><h2>{title}</h2><button type="button" aria-label="关闭" disabled={busy} onClick={onClose}>关闭</button></div>{children}
  </dialog>;
}
