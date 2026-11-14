// Declared synthetic persisted fixtures test the production snapshot/permission
// reader. Browser acceptance separately exercises the original business commands.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
process.env.MONGODB_DB='taproom_catalog_inventory_'+randomUUID().replaceAll('-','');
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs'),db=await getDb();await createIndexes(db);
const auth=await import('../app/api/auth/route'),api=await import('../app/api/catalog/route');
const {readStore}=await import('../db/store'),{createSession}=await import('../lib/auth');
const base='http://127.0.0.1:3000';
try{
 const setup=await auth.POST(new Request(base+'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'setup',username:'synthetic-inventory',password:randomUUID()+'A1'})}));assert.equal(setup.status,200);
 await db.collection('users').updateOne({_id:'admin' as any},{$set:{accountType:'developer'}});
 const cookie=setup.headers.get('set-cookie')!.split(';')[0];await readStore('admin');
 const snapshot=await db.collection('store_meta').findOne({_id:'main' as any}),beerId='fixed-normal',p={_id:'synthetic-purchase-a',id:'synthetic-purchase-a',beerId,supplierId:'synthetic-supplier',supplierName:'合成供货方',supplierVersion:1,defaultSettlementTerms:'',settlementTerms:'',paymentStatus:'unpaid',logistics:'transit',futures:false,liters:20,count:5,purchasePrice:'100',produced:'',expires:'',arrived:'',batch:'',notes:'',receiptIds:['synthetic-keg'],createdAt:'2026-10-30T00:00:00.000Z',createdBy:'admin',updatedAt:'2026-10-30T00:00:00.000Z',receivedAt:'2026-10-30T00:00:00.000Z'};
 await db.collection('purchases').insertOne(p as any);
 await db.collection('kegs').insertOne({_id:'synthetic-keg' as any,id:'synthetic-keg',beerId,purchaseId:p._id,liters:20,slot:'',produced:'',expires:'2099-12-31',arrived:'2026-10-30',status:'ready',firstAt:null,remaining:'',batch:''});
 await db.collection('supplier_intake_submissions').insertOne({_id:'synthetic-source-a' as any,realm:'supplier',supplierId:p.supplierId,version:1,items:[{id:'synthetic-line-a',status:'confirmed',purchaseId:p._id}],shipments:[{id:'synthetic-batch-a',items:[{itemId:'synthetic-line-a',count:2}]}],logisticDecisions:[]});
 const values=Array(30).fill('');values[0]='旧资料行';values[16]='旧仓储标签';values[18]='旧物流标签';values[23]='旧填写人';values[24]='旧父记录';
 await db.collection('catalog_research').insertMany([{_id:'synthetic-row-a' as any,beerId,values,version:1},{_id:'synthetic-row-b' as any,beerId,values:[...values],version:1}]);
 const get=async(c=cookie)=>{const response=await api.GET(new Request(base+'/api/catalog',{headers:{Cookie:c}}));assert.equal(response.status,200,await response.clone().text());return response.json();};
 const page=await get(),rows=page.rows.filter((row:any)=>row.beerId===beerId);assert.equal(rows.length,2);
 for(const row of rows){assert.equal(row.catalogInventory.availableReserve,1);assert.equal(row.catalogInventory.reservedOutside,3);assert.equal(row.catalogInventory.transitOutstanding,1);assert.equal(row.catalogInventory.physicalTotal,1);assert.equal(row.catalogInventory.lines.length,1);assert.equal(row.catalogInventory.lines[0].purchaseId,p._id);assert.equal(row.values.length,30);assert.equal(row.values[16],'旧仓储标签');assert.equal(row.values[18],'旧物流标签');assert.equal(row.values[23],'旧填写人');assert.equal(row.values[24],'旧父记录');}
 assert.equal((await db.collection('store_meta').findOne({_id:'main' as any}))!.revision,snapshot!.revision,'GET never advances business revision');assert.equal(await db.collection('kegs').countDocuments(),1);assert.equal(await db.collection('purchases').countDocuments(),1);
 await db.collection('users').insertOne({_id:'catalog-inventory-reader' as any,username:'catalog-inventory-reader',role:'staff',passwordVersion:0,templateId:'readonly',allow:['catalog.view','inventory.view'],deny:['purchase.view','files.read']});
 const staff='taproom_session='+await createSession('catalog-inventory-reader');const limited=(await get(staff)).rows.find((row:any)=>row.id==='synthetic-row-a');assert.equal(limited.catalogInventory.availableReserve,1);assert.equal(limited.catalogInventory.reservedOutside,null);assert.deepEqual(limited.catalogInventory.lines,[]);
 await db.collection('users').updateOne({_id:'catalog-inventory-reader' as any},{$set:{allow:['catalog.view'],deny:['purchase.view','inventory.view','files.read']}});
 const hidden=(await get(staff)).rows.find((row:any)=>row.id==='synthetic-row-a');assert.equal(hidden.catalogInventory,undefined);
 console.log('PASS catalog inventory snapshot GET 5/2/1, exact source identity, duplicate rows, 30-key history retention, no business writes and fresh permission cropping in random DB');
}finally{await db.dropDatabase();await (await getClient()).close();}
