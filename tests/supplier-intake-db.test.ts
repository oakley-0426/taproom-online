import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
process.env.MONGODB_DB='taproom_supplier_intake_'+randomUUID().replaceAll('-','');
process.env.SYSTEM_ASSISTANT_ENABLED='false';
const {getDb,getClient,createIndexes}=await import('../scripts/mongo.mjs');
const {initial}=await import('../lib/domain');
const {createSession,passwordHash,cookieName}=await import('../lib/auth');
const {hashSupplierPassword,createSupplierSession,supplierCookieName}=await import('../lib/supplier-auth');
const accountApi=await import('../app/api/supplier-accounts/route');
const {supplierUpload,supplierFile,supplierSubmit,createSupplierRecognitionHandler}=await import('../lib/supplier-intake');
const {listSupplierSubmissions,getSupplierSubmission,reviewSupplierSubmission,internalSupplierFile}=await import('../lib/supplier-review');
const {recognizeSystemAssistantImage}=await import('../lib/system-assistant-tencent');
const {normalizeSupplierFields,supplierOrderReviewFields,supplierOrderMaterialScope}=await import('../lib/supplier-intake-contract.mjs');
const draftApi=await import('../app/api/procurement/imports/[id]/draft/route');
const confirmApi=await import('../app/api/procurement/imports/[id]/confirm/route');
const catalogSearch=await import('../app/api/catalog/search/route');
const {captureBackup,writeBackup,readBackup,restoreBackup}=await import('../scripts/backup-store.mjs');
const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
const db=await getDb(),client=await getClient(),base='http://localhost:3186';
let owner='',manager='',supplier='',other='';
const png=await sharp({create:{width:100,height:100,channels:3,background:'#f5bb36'}}).png().toBuffer();
function req(path:string,body?:unknown,token=supplier,internal=false,key=randomUUID(),origin=base){return new Request(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:origin,Host:'localhost:3186','Content-Type':'application/json',Cookie:(internal?cookieName:supplierCookieName)+'='+token,'Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function json(response:Response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function fixture(){
 for(const c of await db.collections())await c.deleteMany({});
 const state=initial('boss');await db.collection('store_meta').insertOne({_id:'main' as any,owner:'boss',revision:0,businessDay:state.businessDay,closedDays:[],nextKeg:1});await db.collection('beers').insertMany(state.beers.map((b,order)=>({...b,_id:b.id as any,order})));
 await db.collection('users').insertMany([{_id:'boss' as any,username:'boss',role:'admin',passwordHash:passwordHash('Synthetic-Owner123')},{_id:'manager' as any,username:'manager',role:'staff',templateId:'readonly',allow:['supplier.view','supplier.edit'],deny:[],passwordHash:passwordHash('Synthetic-Manager123')}]);
 owner=await createSession('boss');manager=await createSession('manager');
 await db.collection('suppliers').insertMany(['source-a','source-b'].map(id=>({_id:id as any,name:id==='source-a'?'合成供应商甲':'合成供应商乙',status:'active',version:1,beerIds:[]})));
 for(const id of ['source-a','source-b'])await db.collection('supplier_accounts').insertOne({_id:id as any,supplierId:id,realm:'supplier',passwordHash:hashSupplierPassword('Synthetic-Supplier123'),passwordVersion:1,version:1,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'boss'});
 supplier=await createSupplierSession(db,'source-a',1);other=await createSupplierSession(db,'source-b',1);
}
async function upload(kind='purchase-order',token=supplier){return(await json(await supplierUpload(req('/api/supplier/uploads',{kind,name:'合成原单.png',type:'image/png',dataBase64:png.toString('base64')},token)))).file;}
const rawDocument={classification:'line-items',documentType:'item-table',supplierName:'图片抬头候选，与登录身份独立',orderNumber:'SYNTHETIC-001',rows:[
 {name:'同名完整版本 A 20L',brewery:'',milliliters:'20000',count:'',purchasePrice:'680',priceBasis:'per-keg',packaging:'keg'},
 {name:'同名完整版本 A 20L',brewery:'',milliliters:'20000',count:'2',purchasePrice:'700',priceBasis:'per-keg',packaging:'keg'},
 {name:'罐装合成酒330ml',brewery:'',milliliters:'330',count:'24',purchasePrice:'12.345',priceBasis:'unknown',packaging:'unsupported'},
],hasUnallocatedDiscount:true};
const syntheticEnv={SYSTEM_ASSISTANT_ENABLED:'true',SYSTEM_ASSISTANT_MODEL_SOURCE:'research',TENCENT_TOKENHUB_API_KEY:'SYNTHETIC_KEY_ONLY',TENCENT_RESEARCH_MODEL:'deepseek/deepseek-flash'};
const fields=(attachments:any[]=[])=>normalizeSupplierFields({supplierName:'合成供应商甲',contactName:'合成联系人',contactPhone:'13800000000',beerName:'供应商提供的名称',brewery:'供应商提供酒厂',description:'供应商提供的新介绍',englishName:'Synthetic Beer',quotedPrice:'680',liters:'20',orderedCount:'2',style:'美式IPA',origin:'中国',abv:'0',packageSpec:'桶',attachments});
async function submit(docIds:string[]=[],attachment:any[]=[]){return json(await supplierSubmit(req('/api/supplier/intake',{items:[{fields:fields(attachment),materialPermissionConfirmed:true}],documentIds:docIds,documentNumber:'SYNTHETIC-001'})));}
test('supplier intake integration in an isolated random database',{timeout:600000},async context=>{
 async function scenario(name:string,run:()=>Promise<void>){if(process.env.SUPPLIER_INTAKE_TEST_FILTER&&!name.includes(process.env.SUPPLIER_INTAKE_TEST_FILTER))return;await context.test(name,{timeout:/backup restore|legacy review/.test(name)?180000:60000},async()=>{await fixture();await run();});}
 const archiveDir=await mkdtemp(join(tmpdir(),'supplier-intake-backup-')),restoreName='supplier_intake_restore_'+randomUUID().replaceAll('-','');
 try{
 await createIndexes(db);
 await scenario('only the main administrator provisions an existing supplier; credentials never enter employee users or responses',async()=>{
  const body={action:'create',supplierId:'source-a',supplierVersion:1,accountVersion:0,password:'Synthetic-Initial123'};
  await db.collection('supplier_accounts').deleteOne({_id:'source-a' as any});
  await json(await accountApi.POST(req('/api/supplier-accounts',body,manager,true)),403);
  await json(await accountApi.POST(req('/api/supplier-accounts',{...body,supplierId:'missing'},owner,true)),409);
  const key=randomUUID();const result=await json(await accountApi.POST(req('/api/supplier-accounts',body,owner,true,key)));assert(result.account.mustChangePassword);assert(!JSON.stringify(result).includes(body.password));
  assert((await json(await accountApi.POST(req('/api/supplier-accounts',body,owner,true,key)))).reused);
  assert.equal(await db.collection('users').countDocuments(),2);assert.equal(await db.collection('auth_sessions').countDocuments(),2);
  assert(!JSON.stringify(await db.collection('permission_audit').find().toArray()).includes(body.password));
 });
 await scenario('private original images are bounded, idempotent, ownership checked and forbidden before initial-password change',async()=>{
  const file=await upload(),again=await upload();assert.equal(file.id,again.id);assert.equal(await db.collection('supplier_intake_files').countDocuments(),1);
  assert.equal((await supplierFile(req('/file'),file.id)).status,200);assert.equal((await supplierFile(req('/file',undefined,other),file.id)).status,404);
  await db.collection('supplier_accounts').updateOne({_id:'source-a' as any},{$set:{mustChangePassword:true}});assert.equal((await supplierUpload(req('/upload',{kind:'purchase-order',name:'a.png',type:'image/png',dataBase64:png.toString('base64')}))).status,401);
  await db.collection('supplier_accounts').updateOne({_id:'source-a' as any},{$set:{mustChangePassword:false}});
  await json(await supplierUpload(req('/upload',{kind:'purchase-order',name:'fake.png',type:'image/png',dataBase64:Buffer.from('not an image').toString('base64')})),400);
  assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('private reference diagnosis preserves isolation, kind and integrity; a minimal new-wine order stays pending',async()=>{
  const file=await upload('product-image');
  const meta=await json(await supplierFile(req('/file?metadata=1&kind=product-image'),file.id));assert.equal(meta.file.id,file.id);assert.equal(meta.file.kind,'product-image');assert(!('dataBase64' in meta.file));
  const missing=await json(await supplierFile(req('/file?metadata=1',undefined,other),file.id),404);assert.equal(missing.code,'supplier_file_unavailable');assert(!JSON.stringify(missing).includes('source-a'));
  const absent=await json(await supplierFile(req('/file?metadata=1'),'supplier-file-'+'f'.repeat(64)),404);assert.equal(absent.message,missing.message,'Missing and inaccessible references do not reveal another supplier');
  const wrongKind=await json(await supplierFile(req('/file?metadata=1&kind=purchase-order'),file.id),409);assert.equal(wrongKind.code,'supplier_file_kind');
  await db.collection('supplier_intake_files').updateOne({_id:file.id},{$set:{size:file.size+1}});const corrupted=await json(await supplierFile(req('/file?metadata=1&kind=product-image'),file.id),409);assert.equal(corrupted.code,'supplier_file_integrity');
  const minimal=normalizeSupplierFields({supplierName:'合成供应商甲',beerName:'最小新酒订单',liters:'20',packageSpec:'钢桶',orderedCount:'2',quotedPrice:'680'}),body={items:[{fields:minimal,materialPermissionConfirmed:false}],documentIds:[],documentNumber:'SYNTHETIC-MINIMAL'},key=randomUUID();
  const sent=await json(await supplierSubmit(req('/submit',body,supplier,false,key)));assert.equal(sent.receipt.status,'pending_review');assert.equal(sent.receipt.submissions[0].fields.description,'');assert.equal((await json(await supplierSubmit(req('/submit',body,supplier,false,key)))).receipt.receiptId,sent.receipt.receiptId);assert.equal(await db.collection('supplier_intake_submissions').countDocuments(),1);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('one explicit order-wide material confirmation persists exact item references and survives backup restore',async()=>{
  const image=await upload('product-image'),attachment=Object.fromEntries(['id','name','type','size'].map(key=>[key,image[key]]));
  const items=[{fields:fields([attachment]),materialPermissionConfirmed:false},{fields:{...fields(),beerName:'本单无图款',attachments:[]},materialPermissionConfirmed:false}];
  const body={items,documentIds:[],documentNumber:'SYNTHETIC-ORDER-CONSENT',materialPermission:{confirmed:true,materials:supplierOrderMaterialScope(items)}},key=randomUUID();
  await json(await supplierSubmit(req('/submit',{...body,materialPermission:{...body.materialPermission,confirmed:false}})),400);
  await json(await supplierSubmit(req('/submit',{...body,materialPermission:{confirmed:true,materials:[]}})),400);
  assert.equal(await db.collection('supplier_intake_submissions').countDocuments(),0);
  const sent=await json(await supplierSubmit(req('/submit',body,supplier,false,key))),stored=await db.collection('supplier_intake_submissions').findOne({_id:sent.receipt.receiptId});
  assert.deepEqual(stored!.items.map((item:any)=>item.materialPermissionConfirmed),[true,false]);
  assert.deepEqual(stored!.materialPermissionItems.map((item:any)=>item.itemId),stored!.items.map((item:any)=>item.id));
  assert.deepEqual(stored!.materialPermission.materials,[{itemIndex:0,attachmentIds:[image.id]}]);
  assert.equal((await json(await supplierSubmit(req('/submit',body,supplier,false,key)))).receipt.receiptId,sent.receipt.receiptId);
  assert.equal(await db.collection('supplier_intake_submissions').countDocuments(),1);assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
  const archive=await captureBackup(db,client),saved=await writeBackup(archive,archiveDir),checked=await readBackup(saved);
  await restoreBackup(client,checked,restoreName,process.env.MONGODB_DB);
  const restored=await client.db(restoreName).collection('supplier_intake_submissions').findOne({_id:sent.receipt.receiptId});
  assert.deepEqual(restored!.materialPermission,stored!.materialPermission);assert.deepEqual(restored!.materialPermissionItems,stored!.materialPermissionItems);await client.db(restoreName).dropDatabase();
 });
 await scenario('order recognition calls the exact internal image recognizer, keeps duplicate rows and unknowns, never searches or executes',async()=>{
  const file=await upload(),wire:any[]=[];
  const handler=createSupplierRecognitionHandler({recognize:(input,options)=>recognizeSystemAssistantImage(input,options,{env:syntheticEnv,transport:async request=>{wire.push(request);return {status:200,body:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(rawDocument)}}]}};}})});
  const result=await json(await handler(req('/api/supplier/recognize',{fileId:file.id})));const document=result.recognition.purchaseDocument;
  assert.equal(wire.length,1);const outbound=JSON.parse(wire[0].body);assert.equal(outbound.tool_choice,'none');assert.equal(outbound.tools,undefined);assert(outbound.messages[0].content.includes('未知字段'));
  assert.equal(document.rows.length,3);assert.equal(document.rows[0].name,document.rows[1].name);assert.equal(document.rows[0].count,'');assert.equal(document.rows[2].packaging,'unsupported');assert.equal(document.rows[2].purchasePrice,'');
  const product=await upload('product-image');await json(await handler(req('/recognize',{fileId:product.id})),400);assert.equal(wire.length,1);
  assert.equal((await catalogSearch.POST(req('/api/catalog/search',{query:'合成酒'}))).status,401);
  assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('beers').countDocuments(),4);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('supplier image field mapping survives editable draft, submission and final order snapshots without stock or payment changes',async()=>{
  const file=await upload(),raw={...rawDocument,rows:[
   {name:'合成酒厂 / 海岸12（2024）（钢桶）20L',brewery:'合成酒厂',productVersion:'2024 A',packageSpec:'钢桶',milliliters:'20000',count:'2',purchasePrice:'680',priceBasis:'per-keg',packaging:'unknown'},
   {name:'合成酒厂 / 海岸12（2024）（钢桶）30L',brewery:'合成酒厂',productVersion:'2024 B',packageSpec:'钢桶',milliliters:'30000',count:'3',purchasePrice:'900',priceBasis:'per-keg',packaging:'keg'},
  ]};
  const handler=createSupplierRecognitionHandler({recognize:(input,options)=>recognizeSystemAssistantImage(input,options,{env:syntheticEnv,transport:async()=>({status:200,body:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(raw)}}]}})})});
  const recognized=await json(await handler(req('/recognize',{fileId:file.id}))),rows=recognized.recognition.purchaseDocument.rows.map(supplierOrderReviewFields);
  assert.deepEqual(rows.map((row:any)=>[row.beerName,row.brewery,row.productVersion,row.packageSpec,row.liters,row.orderedCount,row.quotedPrice]),[['海岸12（2024）','合成酒厂','2024 A','钢桶','20','2','680'],['海岸12（2024）','合成酒厂','2024 B','钢桶','30','3','900']]);
  assert.deepEqual(recognized.recognition.purchaseDocument.rows.map((row:any)=>row.name),raw.rows.map(row=>row.name),'original structured evidence remains intact across both parser passes');
  const items=rows.map((row:any)=>({fields:normalizeSupplierFields({...fields(),beerName:row.beerName,brewery:row.brewery,productVersion:row.productVersion,packageSpec:row.packageSpec,liters:row.liters,orderedCount:row.orderedCount,quotedPrice:row.quotedPrice}),materialPermissionConfirmed:false}));
  const body={items,documentIds:[file.id],documentNumber:'SYNTHETIC-FIELD-MAPPING'},key=randomUUID(),sent=await json(await supplierSubmit(req('/submit',body,supplier,false,key)));
  assert.equal((await json(await supplierSubmit(req('/submit',body,supplier,false,key)))).receipt.receiptId,sent.receipt.receiptId);
  const saved=await db.collection('supplier_intake_submissions').findOne({_id:sent.receipt.receiptId as any});assert.deepEqual(saved!.items.map((row:any)=>row.fields),items.map((row:any)=>row.fields));assert.equal(saved!.recognitionSnapshots[0].result.purchaseDocument.rows[0].name,raw.rows[0].name);
  const confirmed=await json(await reviewSupplierSubmission(req('/review',{action:'confirm_order',id:sent.receipt.receiptId,version:saved!.version,revision:0,message:'逐行核对合成资料',items:[{index:0},{index:1}]},owner,true)));
  const purchases=await db.collection('purchases').find({_id:{$in:confirmed.purchaseIds}}).sort({liters:1}).toArray();
  assert.deepEqual(purchases.map((p:any)=>[p.sourceItem.beerName,p.sourceItem.brewery,p.sourceItem.productVersion,p.sourceItem.packageSpec,p.liters,p.count,p.purchasePrice,p.paymentStatus]),[['海岸12（2024）','合成酒厂','2024 A','钢桶',20,2,'680','unpaid'],['海岸12（2024）','合成酒厂','2024 B','钢桶',30,3,'900','unpaid']]);
  assert.equal(await db.collection('kegs').countDocuments(),0);assert.equal(await db.collection('beers').countDocuments(),4);assert.equal(await db.collection('supplier_intake_submissions').countDocuments(),1);
 });
 await scenario('submission cannot impersonate another supplier or import internal fields; matching retries reuse the saved receipt',async()=>{
  const body={items:[{fields:fields(),materialPermissionConfirmed:false}],documentIds:[],documentNumber:''};
  await json(await supplierSubmit(req('/submit',{...body,items:[{fields:{...fields(),supplierName:'合成供应商乙'},materialPermissionConfirmed:false}]})),403);
  await json(await supplierSubmit(req('/submit',{...body,items:[{fields:{...fields(),beerId:'fixed-normal'},materialPermissionConfirmed:false}]})),400);
  const key=randomUUID(),result=await json(await supplierSubmit(req('/submit',body,supplier,false,key)));const retry=await json(await supplierSubmit(req('/submit',body,supplier,false,key)));assert.equal(result.receipt.receiptId,retry.receipt.receiptId);
  await json(await supplierSubmit(req('/submit',{...body,documentNumber:'changed'},supplier,false,key)),409);
  assert.equal(await db.collection('supplier_intake_submissions').countDocuments(),1);assert.equal(await db.collection('purchases').countDocuments(),0);
 });
 await scenario('recognition timeout preserves the original and releases the slot for a successful retry',async()=>{
  const file=await upload();
  const timeout=createSupplierRecognitionHandler({recognize:async()=>new Promise<never>(()=>{}),recognitionTimeoutMs:10});
  const expired=await json(await timeout(req('/recognize',{fileId:file.id})),504);assert.match(expired.message,/超时/);
  const saved=await db.collection('supplier_intake_files').findOne({_id:file.id as any});assert.equal(saved!.dataBase64,png.toString('base64'));assert.equal(saved!.recognition,undefined);
  const retry=createSupplierRecognitionHandler({recognize:(input,options)=>recognizeSystemAssistantImage(input,options,{env:syntheticEnv,transport:async()=>({status:200,body:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(rawDocument)}}]}})})});
  assert((await json(await retry(req('/recognize',{fileId:file.id})))).recognition.purchaseDocument.rows.length>0);
  assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
 });
 await scenario('internal reviewers without supplier contact permission cannot read source PII, private originals or write a review',async()=>{
  const file=await upload(),sent=await submit([file.id]);
  await db.collection('users').insertOne({_id:'no-contacts' as any,username:'no-contacts',role:'staff',templateId:'readonly',allow:['supplier.view','supplier.edit','beer.view','beer.edit','purchase.view','purchase.edit'],deny:['supplier.contacts'],passwordHash:passwordHash('Synthetic-NoContacts123')});
  const token=await createSession('no-contacts');
  const denied=await json(await listSupplierSubmissions(req('/review',undefined,token,true)),403);assert(!JSON.stringify(denied).includes('13800000000'));
  const original=await internalSupplierFile(req('/private-file',undefined,token,true),file.id);assert.equal(original.status,403);assert(!await original.text().then(value=>value.includes(png.toString('base64'))));
  await json(await reviewSupplierSubmission(req('/review',{action:'reject',id:sent.receipt.receiptId,version:1,revision:0,message:'无权限不能审核',adoptions:[]},token,true)),403);
  const unchanged=await db.collection('supplier_intake_submissions').findOne({_id:sent.receipt.receiptId as any});assert.equal(unchanged!.status,'pending_review');assert.equal(unchanged!.version,1);
 });
 await scenario('all historical submissions are pageable and exact deep links retain details without internal mutation secrets',async()=>{
  const rows=Array.from({length:111},(_,index)=>({_id:('supplier-submission-'+randomUUID()) as any,realm:'supplier',supplierId:'source-a',supplierNameSnapshot:index===0?'历史目标供应商':'合成供应商甲',version:2,status:index===0?'accepted':'pending_review',items:[{fields:{...fields(),beerName:'分页酒款 '+index,passwordHash:'PRIVATE_FIELD_SECRET'},materialPermissionConfirmed:true}],documentIds:[],documentNumber:'HISTORY-'+index,recognitionSnapshots:[],idempotencyKey:'PRIVATE_KEY_SECRET_'+index,fingerprint:'PRIVATE_FINGERPRINT_SECRET',review:index===0?{by:'boss',at:new Date(),decision:'accept',message:'历史审核说明',adoptedItems:[{index:0,beerId:'fixed-normal',fields:['description']}],purchaseSourceIds:[],keyHash:'PRIVATE_REVIEW_KEY_SECRET',fingerprint:'PRIVATE_REVIEW_FINGERPRINT_SECRET'}:undefined,createdAt:new Date(1700000000000+index*1000)}));
  await db.collection('supplier_intake_submissions').insertMany(rows);
  const first=await json(await listSupplierSubmissions(req('/review',undefined,owner,true)));assert.equal(first.submissions.length,20);assert.deepEqual(first.pagination,{page:1,pageSize:20,total:111,pages:6});
  const last=await json(await listSupplierSubmissions(req('/review?page=6',undefined,owner,true)));assert.equal(last.submissions.length,11);assert.equal(last.submissions.at(-1)._id,rows[0]._id);
  const linked=await json(await listSupplierSubmissions(req('/review?submission='+rows[0]._id,undefined,owner,true)));assert.equal(linked.selectedSubmission._id,rows[0]._id);assert.equal(linked.selectedSubmission.review.message,'历史审核说明');assert.equal(linked.submissions.length,20);
  const detail=await json(await getSupplierSubmission(req('/review',undefined,owner,true),rows[0]._id));assert.equal(detail.submission.items[0].fields.beerName,'分页酒款 0');assert.equal(detail.submission.review.adoptedItems[0].beerId,'fixed-normal');
  for(const response of [first,last,linked,detail])assert(!JSON.stringify(response).includes('PRIVATE_'));
  const filtered=await json(await listSupplierSubmissions(req('/review?q=HISTORY-0&status=accepted',undefined,owner,true)));assert.equal(filtered.pagination.total,1);assert.equal(filtered.submissions[0]._id,rows[0]._id);
  const escaped=await json(await listSupplierSubmissions(req('/review?q='+encodeURIComponent('.*'),undefined,owner,true)));assert.equal(escaped.pagination.total,0,'search must treat regular-expression characters literally');
  await json(await listSupplierSubmissions(req('/review?pageSize=500',undefined,owner,true)),400);
  await json(await getSupplierSubmission(req('/review'),rows[0]._id),401);
  await json(await getSupplierSubmission(req('/review',undefined,manager,true),rows[0]._id),403);
  await json(await getSupplierSubmission(req('/review',undefined,owner,true),'bad-id'),404);
  await json(await getSupplierSubmission(req('/review',undefined,owner,true),'supplier-submission-'+randomUUID()),404);
 });
 await scenario('legacy review checks versions and stages selected facts without master writes, retaining the original procurement source flow',async()=>{
  const file=await upload();const product=await upload('product-image');
  const originalRecognition={...rawDocument,rows:rawDocument.rows.map((row,index)=>index===0?{...row,count:'1',purchasePrice:'650'}:row)};
  const handler=createSupplierRecognitionHandler({recognize:(input,options)=>recognizeSystemAssistantImage(input,options,{env:syntheticEnv,transport:async()=>({status:200,body:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(originalRecognition)}}]}})})});
  await json(await handler(req('/recognize',{fileId:file.id})));const sent=await submit([file.id],[{id:product.id,name:product.name,type:product.type,size:product.size}]);
  await json(await listSupplierSubmissions(req('/review')),401);await json(await listSupplierSubmissions(req('/review',undefined,manager,true)),403);
  await db.collection('supplier_intake_submissions').updateOne({_id:sent.receipt.receiptId as any},{$set:{schemaVersion:'supplier-intake.v1'}});
  const inbox=await json(await listSupplierSubmissions(req('/review',undefined,owner,true))),source=inbox.submissions[0],beer=inbox.beers.find((b:any)=>b.id==='fixed-normal');assert.equal(source._id,sent.receipt.receiptId);assert(!JSON.stringify(inbox).includes('dataBase64'));
  const body={action:'accept',id:source._id,version:source.version,revision:inbox.revision,message:'已核对合成原单',adoptions:[{index:0,beerId:beer.id,beerSnapshotHash:beer.hash,fields:['description','englishName']}]};
  await json(await reviewSupplierSubmission(req('/review',{...body,adoptions:[{...body.adoptions[0],beerSnapshotHash:'0'.repeat(64)}]},owner,true)),409);
  const key=randomUUID(),accepted=await json(await reviewSupplierSubmission(req('/review',body,owner,true,key)));assert.equal(accepted.status,'accepted');assert.equal(accepted.purchaseSourceIds.length,1);
  assert((await json(await reviewSupplierSubmission(req('/review',body,owner,true,key)))).reused);
  const updated=await db.collection('beers').findOne({_id:'fixed-normal' as any});assert.equal(updated!.name,'正常人');assert.equal(updated!.catalog?.['2'],undefined);assert.equal(updated!.catalog?.['5'],undefined);
  assert.equal(await db.collection('purchases').countDocuments(),0);assert.equal(await db.collection('kegs').countDocuments(),0);
  const id=accepted.purchaseSourceIds[0],archived=await db.collection('purchase_import_sources').findOne({_id:id as any});assert.equal(archived!.imageBase64,png.toString('base64'));
  await json(await draftApi.GET(req('/draft'),{params:Promise.resolve({id})}),401);const draft=await json(await draftApi.GET(req('/draft',undefined,owner,true),{params:Promise.resolve({id})}));assert(draft.analysis.rows.length>=2);
  assert.equal(draft.analysis.rows[0].count,'1');assert.equal(draft.analysis.rows[0].purchasePrice,'650');assert(!Object.hasOwn(draft,'supplierReviewed'));
  const reviewedPath='/draft?supplierSubmission='+source._id;
  const corrected=await json(await draftApi.GET(req(reviewedPath,undefined,owner,true),{params:Promise.resolve({id})}));
  assert.deepEqual(corrected.analysis,draft.analysis);assert.equal(corrected.text,draft.text,'opening the supplier overlay must preserve original OCR');
  const reviewed=corrected.supplierReviewed,reviewedRow=reviewed.analysis.rows[0];
  assert.equal(reviewed.submissionId,source._id);assert.equal(reviewed.supplierName,'合成供应商甲');assert.equal(reviewed.documentCount,1);
  assert.equal(reviewedRow.name,'供应商提供的名称');assert.equal(reviewedRow.brewery,'供应商提供酒厂');assert.equal(reviewedRow.count,'2');assert.equal(reviewedRow.liters,'20');assert.equal(reviewedRow.purchasePrice,'680');assert.equal(reviewedRow.packaging,'keg');
  assert.match(reviewedRow.id,/^supplier-reviewed-[a-f0-9-]{36}-1$/);assert(reviewedRow.id.length<=80);
  for(const privateValue of ['contactName','contactPhone','13800000000','合成联系人','供应商提供的新介绍','Synthetic Beer','attachments','supplier-file-','dataBase64'])assert(!JSON.stringify(reviewed).includes(privateValue),'supplierReviewed exposed '+privateValue);
  assert.equal((await db.collection('purchase_import_sources').findOne({_id:id as any}))!.text,archived!.text);
  await json(await draftApi.GET(req(reviewedPath),{params:Promise.resolve({id})}),401);
  await json(await draftApi.GET(req(reviewedPath,undefined,manager,true),{params:Promise.resolve({id})}),403);
  await db.collection('users').insertOne({_id:'purchase-only' as any,username:'purchase-only',role:'staff',templateId:'readonly',allow:['purchase.view','purchase.edit','supplier.view','beer.view'],deny:['supplier.contacts'],passwordHash:passwordHash('Synthetic-PurchaseOnly123')});
  const purchaseOnly=await createSession('purchase-only');
  const safe=await json(await draftApi.GET(req(reviewedPath,undefined,purchaseOnly,true),{params:Promise.resolve({id})}));assert.equal(safe.supplierReviewed.analysis.rows[0].count,'2');assert(!JSON.stringify(safe.supplierReviewed).includes('13800000000'));
  const pending=await submit([file.id]);
  await json(await draftApi.GET(req('/draft?supplierSubmission='+pending.receipt.receiptId,undefined,owner,true),{params:Promise.resolve({id})}),404);
  const unlinked=await submit();
  await db.collection('supplier_intake_submissions').updateOne({_id:unlinked.receipt.receiptId as any},{$set:{schemaVersion:'supplier-intake.v1'}});
  const unlinkedReview=await json(await reviewSupplierSubmission(req('/review',{action:'accept',id:unlinked.receipt.receiptId,version:1,revision:corrected.revision??(await db.collection('store_meta').findOne({_id:'main' as any}))!.revision,message:'无原单的已审核合成资料',adoptions:[]},owner,true)));assert.equal(unlinkedReview.purchaseSourceIds.length,0);
  await json(await draftApi.GET(req('/draft?supplierSubmission='+unlinked.receipt.receiptId,undefined,owner,true),{params:Promise.resolve({id})}),404);
  await json(await draftApi.GET(req('/draft?supplierSubmission='+randomUUID(),undefined,owner,true),{params:Promise.resolve({id})}),404);
  await json(await draftApi.GET(req(reviewedPath+'&supplierSubmission='+source._id,undefined,owner,true),{params:Promise.resolve({id})}),404);
  const revision=(await db.collection('store_meta').findOne({_id:'main' as any}))!.revision;
  const confirmed=await json(await confirmApi.POST(req('/confirm',{revision,confirmed:true,rows:[{sourceRowId:reviewedRow.id,beerId:'fixed-normal',supplierId:'source-a',supplierVersion:1,liters:Number(reviewedRow.liters),count:Number(reviewedRow.count),purchasePrice:reviewedRow.purchasePrice,logistics:'reserved',settlementTerms:'',settlementOverrideConfirmed:false,identityConfirmed:true,packagingConfirmed:true,priceBasisConfirmed:true}]},owner,true),{params:Promise.resolve({id})}));
  assert.equal(confirmed.result.purchaseIds.length,1);assert.equal(await db.collection('kegs').countDocuments(),0);const purchase=await db.collection('purchases').findOne({});assert.equal(purchase!.paymentStatus,'unpaid');assert.equal(purchase!.supplierId,'source-a');
  const closed=await json(await draftApi.GET(req(reviewedPath,undefined,owner,true),{params:Promise.resolve({id})}));assert(closed.registered);assert.equal(closed.analysis.rows.length,0);assert.equal(closed.text,'');assert.equal(closed.supplierReviewed.analysis.rows[0].count,'2');
  const archive=await captureBackup(db,client),saved=await writeBackup(archive,archiveDir),checked=await readBackup(saved);await restoreBackup(client,checked,restoreName,process.env.MONGODB_DB);assert.equal(await client.db(restoreName).collection('supplier_intake_files').countDocuments(),2);assert.equal(await client.db(restoreName).collection('supplier_auth_sessions').countDocuments(),0);
 });
 }finally{await db.dropDatabase();await client.db(restoreName).dropDatabase();await client.close();await rm(archiveDir,{recursive:true,force:true});}
});
