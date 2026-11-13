export function confirmDiscardChanges(label:string,confirm:(message:string)=>boolean=message=>window.confirm(message)){
 return confirm(`${label}有未保存的修改，离开后不会保存这些修改。是否继续？`);
}

type GuardState={dirty:boolean;busy:boolean;label:string};
type Surface={window:Pick<Window,'addEventListener'|'removeEventListener'|'confirm'>;document:Pick<Document,'addEventListener'|'removeEventListener'>};
export function installUnsavedChangesGuard(state:()=>GuardState,surface:Surface={window,document}){
 let approved=false;
 const navigate=(event:Event)=>{const s=state();if(event.defaultPrevented)return;if(s.busy){event.preventDefault();return;}if(s.dirty){if(!confirmDiscardChanges(s.label,message=>surface.window.confirm(message))){event.preventDefault();return;}approved=true;setTimeout(()=>{approved=false;},0);}};
 const unload=(event:Event)=>{const s=state();if(s.busy||s.dirty&&!approved){event.preventDefault();(event as BeforeUnloadEvent).returnValue='';}};
 const click=(event:Event)=>{
  const e=event as MouseEvent;if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  const target=e.target as Element|null,link=target?.closest?.('a[href]') as HTMLAnchorElement|null;
  if(!link||link.hasAttribute('download')||link.target&&link.target!=='_self')return;
  const href=link.getAttribute('href');if(!href||href.startsWith('#')||/^(?:javascript|mailto|tel):/i.test(href))return;
  navigate(e);
 };
 surface.window.addEventListener('taproom:navigate',navigate);
 surface.window.addEventListener('beforeunload',unload);
 surface.document.addEventListener('click',click,true);
 return()=>{surface.window.removeEventListener('taproom:navigate',navigate);surface.window.removeEventListener('beforeunload',unload);surface.document.removeEventListener('click',click,true);};
}
