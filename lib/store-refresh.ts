/** A notice invalidates a view; only the view's authorized API read supplies data. */
export type StoreRefreshScope='beer'|'catalog'|'lifecycle'|'inventory'|'purchase'|'supplier';
export type StoreRefreshChange={scope:StoreRefreshScope;beerId?:string;purchaseId?:string;revision?:number};
export type StoreRefreshNotice=StoreRefreshChange&{id:string;at:number};
const eventName='taproom:store-refresh',storageKey='taproom:store-refresh:v1';
const scopes:StoreRefreshScope[]=['beer','catalog','lifecycle','inventory','purchase','supplier'];
export function validStoreRefreshNotice(value:unknown):value is StoreRefreshNotice{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const notice=value as Record<string,unknown>;
 return scopes.includes(notice.scope as StoreRefreshScope)&&typeof notice.id==='string'&&notice.id.length>0&&notice.id.length<=150&&typeof notice.at==='number'&&Number.isFinite(notice.at)&&notice.at>=0&&['beerId','purchaseId'].every(key=>notice[key]===undefined||typeof notice[key]==='string'&&notice[key].length>0&&notice[key].length<=200)&&(notice.revision===undefined||Number.isSafeInteger(notice.revision)&&Number(notice.revision)>=0)&&Object.keys(notice).every(key=>['scope','id','at','beerId','purchaseId','revision'].includes(key));
}
export function publishStoreRefresh(change:StoreRefreshChange){
 if(typeof window==='undefined')return;
 const notice={...change,id:crypto.randomUUID(),at:Date.now()};if(!validStoreRefreshNotice(notice))return;
 window.dispatchEvent(new CustomEvent(eventName,{detail:notice}));
 // No business values, credentials or draft contents enter browser storage.
 try{window.localStorage.setItem(storageKey,JSON.stringify(notice));}catch{/* Focus and periodic reads remain available when storage is disabled. */}
}
export function subscribeStoreRefresh(listener:(notice:StoreRefreshNotice)=>void){
 if(typeof window==='undefined')return ()=>{};
 const seen=new Set<string>();
 const deliver=(value:unknown)=>{if(!validStoreRefreshNotice(value)||seen.has(value.id))return;seen.add(value.id);if(seen.size>100)seen.delete(seen.values().next().value!);listener(value);};
 const local=(event:Event)=>deliver((event as CustomEvent).detail);
 const remote=(event:StorageEvent)=>{if(event.key!==storageKey||!event.newValue)return;try{deliver(JSON.parse(event.newValue));}catch{/* An unrelated or malformed notice cannot change business state. */}};
 window.addEventListener(eventName,local);window.addEventListener('storage',remote);
 return ()=>{window.removeEventListener(eventName,local);window.removeEventListener('storage',remote);};
}
