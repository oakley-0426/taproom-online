/** File objects retain the original bytes and name through a page reload. */
async function database(){
 return new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open('taproom-preorder-drafts',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('images');
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
}
export async function draftImage(key:string,file?:File|null){
 const db=await database();
 return new Promise<File|undefined>((resolve,reject)=>{
  const tx=db.transaction('images',file===undefined?'readonly':'readwrite'),store=tx.objectStore('images');
  const request=file===undefined?store.get(key):file===null?store.delete(key):store.put(file,key);
  tx.oncomplete=()=>{db.close();resolve(file===undefined?request.result:undefined);};
  tx.onabort=()=>{db.close();reject(tx.error);};
 });
}
