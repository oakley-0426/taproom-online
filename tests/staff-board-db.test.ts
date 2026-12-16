import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Collection} from 'mongodb';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.MONGODB_URI||'').hostname),'staff board tests require explicit loopback MongoDB');
process.env.MONGODB_DB='taproom_staff_board_test_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial,command}=await import('../lib/domain');
const {readStore,saveStore}=await import('../db/store');
const {createSession,passwordHash,cookieName}=await import('../lib/auth');
const api=await import('../app/api/succession/route');
const board=await import('../app/api/boards/route');
const store=await import('../app/api/store/route');
const db=await getDb(),client=await getClient(),base='http://localhost:3000',cookies:Record<string,string>={};
function req(path:string,body?:unknown,who='staff',key=randomUUID()){
 return new Request(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:base,Host:'localhost:3000',Cookie:cookies[who],'Content-Type':'application/json','Idempotency-Key':key,'X-Board-User-Id':who},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
const read=async(who='staff')=>json(await board.GET(req('/api/boards',undefined,who)));
const post=(input:unknown,who='staff',key=randomUUID())=>api.POST(req('/api/succession',input,who,key));
async function input(slotId='A4',who='staff'){
 const data=await read(who),row=data.boards.flatMap((group:any)=>group.live).find((row:any)=>row.slot.id===slotId);
 return {source:'board',action:'save',revision:data.revision,slotId,version:row.plan?.version||0,nextBeerId:'fixed-normal',expectedOn:'',liters:null,preparationDays:null,supply:null,confirmed:true};
}
const cancel=(value:Awaited<ReturnType<typeof input>>)=>({source:'board',action:'cancel',revision:value.revision,slotId:value.slotId,version:value.version,confirmed:true});
try{
 await createIndexes(db);assert((await db.admin().command({hello:1})).setName,'tests require replica set');
 const at=new Date().toISOString(),actor={id:'admin',name:'合成管理员'};
 let state=initial('admin',at);
 await db.collection('store_meta').insertOne({_id:'main' as any,owner:'admin',businessDay:state.businessDay,closedDays:[],nextKeg:1,revision:0});
 await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id as any,order})));
 for(const id of ['admin','manager','staff']){
  await db.collection('users').insertOne({_id:id as any,username:id,role:id==='admin'?'admin':'staff',templateId:id==='manager'?'manager':'staff',passwordHash:passwordHash(randomUUID()),passwordVersion:0,permissionVersion:0});
  cookies[id]=cookieName+'='+await createSession(id);
 }
 await db.collection('suppliers').insertOne({_id:'synthetic-supplier' as any,name:'合成采购供应商',status:'active',version:1,beerIds:['fixed-normal']});
 state=command(state,'receive',{beerId:'fixed-normal',count:3,liters:20},actor,at).state;
 state=command(state,'purchaseCreate',{beerId:'fixed-normal',supplierId:'synthetic-supplier',supplierName:'合成采购供应商',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',logistics:'reserved',count:2,liters:20,purchasePrice:'100'},actor,at).state;
 assert(await saveStore(state,0));
 const before=await readStore('admin'),view=await read();
 assert.equal(view.canEdit,true,'pure default staff can select the next in-stock beer');assert.equal(view.canViewPurchases,false);
 assert.equal(view.boards.length,4);assert.equal(view.boards.flatMap((group:any)=>group.live).length,20);assert(view.boards.every((group:any)=>group.ordered.length===0));
 const first=await input(),key=randomUUID();await json(await post(first,'staff',key));
 assert.equal((await json(await post(first,'staff',key))).reused,true);
 await db.collection('users').updateOne({_id:'staff' as any},{$set:{deny:['board.operate']}});
 assert.equal((await read()).canEdit,false,'personal deny disables UI editing');
 await json(await post(first,'staff',key),403);await json(await post(cancel(await input())),403);
 const kegId=before.state.kegs[0].id;
 await json(await store.POST(req('/api/store',{type:'assign',payload:{kegId,slot:'A1'},revision:(await readStore('admin')).revision})),403);
 await db.collection('users').updateOne({_id:'staff' as any},{$unset:{deny:''}});
 await json(await post(cancel(await input())));
 const pending=await input(),revocationBefore=await readStore('admin'),originalFind=Collection.prototype.findOne;
 (Collection.prototype as any).findOne=async function(this:Collection,filter:any,options:any){const doc=await originalFind.call(this,filter,options) as any;return this.collectionName==='users'&&options?.session&&filter?._id==='staff'&&doc?{...doc,deny:['board.operate']}:doc;};
 try{await json(await post(pending),403);}finally{Collection.prototype.findOne=originalFind;}
 assert.deepEqual(await readStore('admin'),revocationBefore,'transaction reauthorization rolls back selection');
 const protectedInput=await input('A4','manager');
 const managerPlan={...protectedInput,source:undefined,supply:{kind:'purchase',purchaseId:before.state.purchases[0].id,unit:1},expectedOn:state.businessDay,liters:20,preparationDays:1};
 await json(await post(managerPlan,'manager'));
 const protectedBefore=await db.collection('succession_plans').findOne({_id:'A4' as any});
 const staffProtected=await input();
 assert.equal((await read()).boards[0].live.find((row:any)=>row.slot.id==='A4').pickBlocked,true);
 await json(await post(staffProtected),403);await json(await post(cancel(staffProtected)),403);
 assert.deepEqual(await db.collection('succession_plans').findOne({_id:'A4' as any}),protectedBefore,'staff cannot erase procurement supply or timing');
 for(const invalid of [{...staffProtected,expectedOn:state.businessDay},{...staffProtected,supply:{kind:'purchase',purchaseId:before.state.purchases[0].id,unit:2}},{...staffProtected,source:undefined}])await json(await post(invalid),403);
 const refreshed=await input('A4','manager');
 await json(await post({...managerPlan,revision:refreshed.revision,version:refreshed.version,preparationDays:2},'manager'));
 assert.equal((await db.collection('succession_plans').findOne({_id:'A4' as any}))!.preparationDays,2,'manager retains full timing and supply edits');
 await json(await post(cancel(await input('A4','manager')),'manager'));
 const beforeAssign=await readStore('admin');
 await json(await store.POST(req('/api/store',{type:'assign',payload:{kegId,slot:'A1'},revision:beforeAssign.revision})));
 assert.equal((await readStore('admin')).state.kegs.find(keg=>keg.id===kegId)?.slot,'A1','default staff can assign an available keg');
 const afterAssign=await readStore('admin');
 for(const type of ['purchaseCreate','purchaseReceive','purchasePayment','receive','beerSave'])await json(await store.POST(req('/api/store',{type,payload:{},revision:afterAssign.revision})),403);
 assert.deepEqual(await readStore('admin'),afterAssign,'unauthorized purchasing, receiving, payment and master actions do not write');
 assert.deepEqual(afterAssign.state.beers,before.state.beers);assert.deepEqual(afterAssign.state.purchases,before.state.purchases);assert.equal(afterAssign.state.kegs.length,before.state.kegs.length);
 const addPayload={mode:'add',beerId:'fixed-chat',expectedCount:0,count:1,liters:20,reason:'合成补录',confirmed:true};
 const addRequest={type:'sourceAdjust',payload:addPayload,revision:afterAssign.revision},adjustKey=randomUUID();
 await json(await store.POST(req('/api/store',addRequest,'staff')),403);
 await json(await store.POST(req('/api/store',addRequest,'manager',adjustKey)));
 await json(await store.POST(req('/api/store',addRequest,'manager',adjustKey)));
 const reopened=await readStore('admin'),added=reopened.state.kegs.filter(k=>k.beerId===addPayload.beerId);
 assert.equal(added.length,1,'manager replay must not add another keg');
 assert.equal(reopened.state.events.find(e=>e.kegId===added[0].id&&e.type==='sourceAdjust')?.actorId,'manager');
 const undo={mode:'void',beerId:addPayload.beerId,kegId:added[0].id,expectedCount:1,reason:'合成重复录入',confirmed:true};
 await json(await store.POST(req('/api/store',{type:'sourceAdjust',payload:undo,revision:reopened.revision},'admin')));
 const corrected=(await readStore('admin')).state;
 assert.equal(corrected.kegs.find(k=>k.id===added[0].id)?.status,'voided');
 assert.deepEqual(corrected.events.find(e=>e.kegId===added[0].id&&e.sourceAdjustment?.mode==='void')?.sourceAdjustment,{mode:'void',before:1,after:0});
 console.log('PASS source adjustment permission, replay, receipt reversal and audit after reread');
 console.log('PASS isolated MongoDB staff board: default grants, 20 positions, UI/API deny, revoked retry, transaction rollback, manager supply/timing, procurement protection, physical assignment, no procurement/master expansion');
}finally{await db.dropDatabase();await client.close();}
