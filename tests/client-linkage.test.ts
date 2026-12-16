import assert from 'node:assert/strict';
import {StoreResponseGate,LatestReadGate} from '../lib/client-response-gate';
import {installUnsavedChangesGuard} from '../lib/unsaved-changes';

const data=(revision:number,id='account-a')=>({revision,me:{id}});
const gate=new StoreResponseGate();
assert.equal(gate.accept(gate.begin(),data(10)),'accepted');
const oldRead=gate.begin(),save=gate.begin();
assert.equal(gate.accept(save,data(11)),'accepted');
assert.equal(gate.accept(oldRead,data(10)),'stale','a delayed read must not undo a save');
const saveThenRead=gate.begin(),newerRead=gate.begin();
assert.equal(gate.accept(newerRead,data(13)),'accepted');
assert.equal(gate.accept(saveThenRead,data(12)),'stale','a save acknowledgement must not undo a later snapshot');
assert(gate.current(saveThenRead),'the successful same-account command acknowledgement remains usable');
const earlierHigher=gate.begin(),laterLower=gate.begin();
assert.equal(gate.accept(laterLower,data(14)),'accepted');
assert.equal(gate.accept(earlierHigher,data(15)),'accepted','revision wins over request start order');
assert.equal(gate.accept(laterLower,data(14)),'stale','even a later-started read cannot lower the accepted revision');
const staleAuth=gate.begin(),freshAuth=gate.begin();
assert(!gate.latest(staleAuth),'old 401 must not clear the account while a fresh read is pending');
assert.equal(gate.accept(freshAuth,data(16)),'accepted');
assert(!gate.latest(staleAuth));
const oldSave=gate.begin(),changedAccount=gate.begin();
assert.equal(gate.accept(changedAccount,data(16,'account-b')),'account-changed');
assert.equal(gate.accept(oldSave,data(999)),'obsolete','prior account response must not repopulate data even with a higher revision');
assert(!gate.current(oldSave),'prior command result and finally callbacks must be ignored');
const beforeLogout=gate.begin();gate.reset();
assert.equal(gate.accept(beforeLogout,data(1000,'account-b')),'obsolete');
const loggedIn=gate.begin();assert.equal(gate.accept(loggedIn,data(16,'account-c')),'accepted');
assert(!gate.latest(beforeLogout),'old 401 cannot log out a newly logged-in account');
const sameRevisionOld=gate.begin(),sameRevisionNew=gate.begin();
assert.equal(gate.accept(sameRevisionNew,data(16,'account-c')),'accepted');
assert.equal(gate.accept(sameRevisionOld,data(16,'account-c')),'stale');
assert.throws(()=>gate.accept(gate.begin(),data(-1,'account-c')),/格式错误/);

const suppliers=new LatestReadGate(),supplierOld=suppliers.begin(),supplierNew=suppliers.begin();
assert(!suppliers.current(supplierOld));assert(suppliers.current(supplierNew));
suppliers.reset();assert(!suppliers.current(supplierNew),'unmounted supplier requests cannot update a new account panel');

const windowEvents=new EventTarget(),documentEvents=new EventTarget();
let dirty=true,busy=false,allowed=false,confirmCount=0;
const remove=installUnsavedChangesGuard(()=>({dirty,busy,label:'测试资料'}),{
 window:Object.assign(windowEvents,{confirm:()=>{confirmCount++;return allowed;}}) as unknown as Window,
 document:documentEvents as unknown as Document,
});
const navigate=()=>{const e=new Event('taproom:navigate',{cancelable:true});windowEvents.dispatchEvent(e);return e;};
assert(navigate().defaultPrevented,'cancelled confirmation blocks parent tab navigation and logout');
allowed=true;assert(!navigate().defaultPrevented);assert.equal(confirmCount,2);
const approvedUnload=new Event('beforeunload',{cancelable:true});windowEvents.dispatchEvent(approvedUnload);assert(!approvedUnload.defaultPrevented,'approved navigation must not ask twice');
busy=true;assert(navigate().defaultPrevented,'saving/uploading blocks navigation');assert.equal(confirmCount,2,'busy navigation must not ask to discard an in-flight save');
// Browser BeforeUnloadEvent exposes a writable string. Node's generic Event
// only exposes a readonly boolean, even for a "beforeunload" event.
const unload=new Event('beforeunload',{cancelable:true});
Object.defineProperty(unload,'returnValue',{writable:true,value:'untouched'});
windowEvents.dispatchEvent(unload);
assert(unload.defaultPrevented);
assert.equal(Reflect.get(unload,'returnValue'),'','legacy browsers also receive the unload signal');
busy=false;allowed=false;
function click(href:string,target='',extra:Record<string,unknown>={}){
 const link={target,hasAttribute:()=>false,getAttribute:()=>href},e=new Event('click',{cancelable:true});
 Object.defineProperties(e,{button:{value:0},target:{value:{closest:()=>link}},...Object.fromEntries(Object.entries(extra).map(([key,value])=>[key,{value}]))});
 documentEvents.dispatchEvent(e);return e;
}
assert(click('/catalog').defaultPrevented,'ordinary links must use the same guard');
assert(!click('/catalog','_blank').defaultPrevented,'a new tab does not discard this editor');
assert(!click('#details').defaultPrevented);assert(!click('tel:123').defaultPrevented);assert(!click('/catalog','',{metaKey:true}).defaultPrevented);
dirty=false;assert(!navigate().defaultPrevented);assert(!click('/catalog').defaultPrevented);
remove();dirty=true;assert(!navigate().defaultPrevented,'guard cleanup must remove listeners');
console.log('PASS: store response revision/account epochs, save/read interleaving, obsolete 401, independent supplier reads and navigation/unload protection.');
