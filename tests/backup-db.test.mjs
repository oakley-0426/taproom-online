import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {NextRequest} from 'next/server';
import {BSON, GridFSBucket} from 'mongodb';
import {backupCollections, captureBackup, writeBackup, readBackup, validateBackup, restoreBackup} from '../scripts/backup-store.mjs';
import {command} from '../lib/domain.ts';
import {lifecyclePurchaseVersion} from '../lib/lifecycle.ts';
import {saveLifecycle,stageLifecycleAsset} from '../lib/lifecycle-db.ts';
import {lifecyclePosterPriceText} from '../lib/lifecycle-poster.ts';
import {readFileSync} from 'node:fs';

const prefix = 'taproom_restore_test_' + randomUUID().replaceAll('-', '');
const source = prefix + '_src', target = prefix + '_dst', failed = prefix + '_fail';
const occupied = prefix + '_occupied', race = prefix + '_race', cliTarget = prefix + '_cli', legacyTarget = prefix + '_v1';
const failedStream=prefix+'_v3fail';
const ttlTarget=prefix+'_ttl';
const databases = [source, target, failed, occupied, race, cliTarget, legacyTarget,failedStream,ttlTarget];
process.env.MONGODB_DB = source;
const {getDb, getClient, createIndexes} = await import('../scripts/mongo.mjs');
const {initializeStore, readStore, saveStore} = await import('../db/store.ts');
const {passwordHash, verifyPassword, createSession, actor} = await import('../lib/auth.ts');
const {resolveUser} = await import('../lib/authorization.ts');
const client = await getClient(), db = await getDb();
const directory = await mkdtemp(join(tmpdir(), 'taproom-backup-db-'));
const password = randomUUID() + 'A1';
const clone = value => BSON.EJSON.parse(BSON.EJSON.stringify(value));
try {
  await createIndexes(db);
  await db.collection('users').insertMany([
    {_id: 'admin', username: 'restore-admin', role: 'admin', passwordHash: passwordHash(password), passwordVersion: 2, createdAt: new Date()},
    {_id: 'staff', username: 'restore-staff', role: 'staff', passwordHash: passwordHash(password), disabled: true, createdAt: new Date(), templateId: 'staff', permissionVersion: 4, allow: ['catalog.view'], deny: ['inventory.receive']},
  ]);
  const permissionTemplate = {_id: 'staff', name: '恢复验收自定义店员', permissions: ['inventory.view', 'inventory.receive', 'beer.view'], version: 7, authorizationFence: 2};
  const permissionAudit = {_id: 'restore-permission-audit', actorId: 'admin', actorName: 'restore-admin', at: new Date(), action: 'employee.grant', target: 'staff', changes: {before: {templateId: 'staff', allow: [], deny: [], permissionVersion: 3}, after: {templateId: 'staff', allow: ['catalog.view'], deny: ['inventory.receive'], permissionVersion: 4}}};
  await db.collection('permission_templates').insertOne(permissionTemplate);
  await db.collection('permission_audit').insertOne(permissionAudit);
  await initializeStore();
  let snapshot = await readStore('admin');
  const admin = {id: 'admin', name: 'restore-admin'}, now = new Date().toISOString();
  let state = command(snapshot.state, 'demo', {}, admin, now).state;
  // The positive poster archive fixture confirms complete synthetic facts.
  state = command(state, 'beerSave', {...state.beers.find(beer => beer.id === 'fixed-chat'), abv: '5'}, admin, now).state;
  // Seed the physical A2 reserve referenced by the restored succession history.
  state = command(state, 'receive', {beerId:'fixed-chat', slot:'A2', count:1, liters:20, arrived:state.businessDay}, admin, now).state;
  const firstBinding = state.sessions[0];
  state = command(state, 'temporary', {kegId: firstBinding.kegId, sessionId: firstBinding.id, reason: '恢复测试临时下枪'}, admin, now).state;
  state = command(state, 'mount', {kegId: firstBinding.kegId, tap: firstBinding.tap, scannedCode: firstBinding.kegId, connectionConfirmed: true}, admin, now).state;
  state = command(state, 'countStart', {}, admin, now).state;
  state = command(state, 'countScan', {kegId: state.kegs[0].id, countId: state.counts[0].id, tap: state.sessions[0].tap}, admin, now).state;
  state = command(state, 'countEnd', {countId: state.counts[0].id}, admin, now).state;
  state = command(state, 'purchaseCreate', {beerId:'fixed-normal',supplierId:'supplier',supplierName:'恢复测试供应商',supplierVersion:7,defaultSettlementTerms:'',settlementTerms:'',logistics:'reserved',count:1,liters:20,purchasePrice:'',futures:false}, admin, now).state;
  state = command(state, 'purchaseCreate', {beerId:'fixed-chat',supplierId:'supplier',supplierName:'恢复测试供应商',supplierVersion:7,defaultSettlementTerms:'',settlementTerms:'',logistics:'transit',count:2,liters:20,purchasePrice:'1000',futures:false}, admin, now).state;
  state = command(state, 'close', {day: state.businessDay}, admin, now).state;
  state.processed.push({key: 'restore-idempotency', hash: 'test-fingerprint', result: {ids: [state.kegs[0].id]}});
  const originalOrderId=state.purchases[0].id;
  state.purchases[0].orderRef={id:originalOrderId,number:'恢复测试订购单',lineId:'1'};
  const imageId = randomUUID();
  state.beers[0].imageUrl = '/api/beer-images/' + imageId;
  await saveStore(state, snapshot.revision, async (transactionDb, session) => {
    await transactionDb.collection('beer_images').insertOne({_id: imageId, base64: 'aGVsbG8=', mime: 'image/png', createdAt: new Date()}, {session});
    await transactionDb.collection('suppliers').insertOne({_id: 'supplier', name: '恢复测试供应商', beerIds: ['fixed-normal'], status: 'active', version: 7}, {session});
    await transactionDb.collection('catalog_cups').insertOne({_id: 'cup', id: 'cup', name: '世涛杯 330mL', createdAt: new Date()}, {session});
    await transactionDb.collection('catalog_research').insertOne({_id: 'row', id: 'row', beerId: 'fixed-normal', supplierId: 'supplier', cupId: 'cup', values: Array(30).fill(''), version: 3, sources: [{label: '测试来源'}]}, {session});
  });
  const imageBytes = Buffer.from('restored original image bytes');
  const upload = new GridFSBucket(db, {bucketName:'beer_image_files'}).openUploadStream('restore-test.png');
  await new Promise((resolve,reject) => {upload.on('finish',resolve);upload.on('error',reject);upload.end(imageBytes);});
  await db.collection('beer_images').updateOne({_id:imageId}, {$set:{fileId:upload.id},$unset:{base64:''}});
  for (const name of ['catalog_search_drafts','catalog_options','catalog_hidden_beers','catalog_deleted_rows']) await db.collection(name).insertOne({_id:name+'-test',createdAt:new Date(),kind:'style',name:'测试分类',base:'淡色艾尔'});
  const attachmentBytes = Buffer.from('catalog attachment original');
  await db.collection('catalog_files').insertOne({_id:'attachment-test',bytes:new BSON.Binary(attachmentBytes),createdAt:new Date()});
  const libraryUpload=new GridFSBucket(db,{bucketName:'catalog_file_data'}).openUploadStream('library.txt');libraryUpload.end(attachmentBytes);await new Promise((resolve,reject)=>{libraryUpload.on('finish',resolve);libraryUpload.on('error',reject);});
  await db.collection('catalog_files').insertOne({_id:'gridfs-attachment',fileId:libraryUpload.id,size:attachmentBytes.length,name:'library.txt',textStatus:'ready'});
  await db.collection('catalog_file_text').insertOne({_id:'gridfs-attachment:0',fileId:'gridfs-attachment',n:0,text:'catalog attachment original',folded:'catalogattachmentoriginal'});
  const feedbackBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  const purchaseImportSha=createHash('sha256').update(feedbackBytes).digest('hex');
  const purchaseImportSource={_id:purchaseImportSha,kind:'local-image',name:'restore-keg-order.png',mimeType:'image/png',size:feedbackBytes.length,sha256:purchaseImportSha,imageBase64:feedbackBytes.toString('base64'),text:'合成桶装酒 20L 2桶 680元/桶',createdAt:new Date(),createdBy:'admin',registered:null};
  await db.collection('purchase_import_sources').insertOne(purchaseImportSource);
  await db.collection('purchase_order_originals').insertOne({_id:originalOrderId+':page1',orderId:originalOrderId,source:'page1',name:'订购单.png',mimeType:'image/png',sha256:purchaseImportSha,dataBase64:feedbackBytes.toString('base64')});
  const invoiceId=createHash('sha256').update(JSON.stringify(['supplier',purchaseImportSha])).digest('hex');
  const dataBase64=feedbackBytes.toString('base64'),proofId='settlement-proof-'+randomUUID(),payId='booking-pay-'+randomUUID();
  const allocated={purchaseId:state.purchases[0].id,quantity:1,amountCents:91800};
  const invoiceOriginal={_id:purchaseImportSha,dataBase64},invoiceProof={_id:proofId,id:proofId,invoiceId,paymentId:payId,name:'合成水单.png',type:'image/png',size:feedbackBytes.length,dataBase64,sha256:createHash('sha256').update(JSON.stringify(dataBase64)).digest('hex'),by:'admin',at:now};
  const bookingInvoice={_id:invoiceId,supplierId:'supplier',supplierName:'恢复测试供应商',sha256:purchaseImportSha,name:'合成申请.png',mimeType:'image/png',createdBy:'admin',createdAt:now,updatedAt:now,version:3,status:'approved',requestId:randomUUID(),instanceCode:'synthetic-instance',rows:[{id:'r1',name:'合成报价',quantity:1,liters:20,amountCents:91800,allocations:[allocated]}],payments:[{id:payId,proofId,at:now,by:'admin',amountCents:91800,allocations:[{purchaseId:allocated.purchaseId,amountCents:91800,settled:1}]}]};
  await db.collection('booking_payment_files').insertOne(invoiceOriginal);
  await db.collection('booking_payment_invoices').insertOne(bookingInvoice);
  await db.collection('booking_payment_proofs').insertOne(invoiceProof);

  const feedback={_id:'restore-feedback',reporterId:'staff',reporterName:'restore-staff',handlerUserIds:['admin'],what:'暂停酒头',actual:'需要核对操作',page:'inventory',appVersion:'0.6.0',requestId:'restore-feedback-request',status:'retest',version:3,creationHash:'restore-feedback-hash',createdAt:new Date(),updatedAt:new Date(),hasScreenshot:true};
  const feedbackReplies=[
    {_id:'restore-feedback:auto',feedbackId:feedback._id,kind:'automatic',text:'自动建议：暂停保留有效绑定。',actorId:null,actorName:'自动使用指引',createdAt:new Date(),guidance:{source:'docs/system-user-guide.md',ruleId:'pause'}},
    {_id:'restore-feedback:human',feedbackId:feedback._id,kind:'human',text:'请按说明复测。',actorId:'admin',actorName:'restore-admin',createdAt:new Date()},
    {_id:'restore-feedback:status',feedbackId:feedback._id,kind:'status',text:'待复测',actorId:'admin',actorName:'restore-admin',createdAt:new Date(),resultVersion:3},
  ];
  const feedbackAttachment={_id:feedback._id,feedbackId:feedback._id,data:new BSON.Binary(feedbackBytes),mimeType:'image/png',sha256:createHash('sha256').update(feedbackBytes).digest('hex'),createdAt:new Date()};
  const feedbackNotifications=[
    {_id:'restore-notification-admin',feedbackId:feedback._id,recipientId:'admin',requestId:feedback.requestId,kind:'submitted',createdAt:new Date(),readAt:new Date()},
    {_id:'restore-notification-staff',feedbackId:feedback._id,recipientId:'staff',requestId:feedback.requestId,kind:'reply',createdAt:new Date(),readAt:null},
  ];
  const feedbackAudit={_id:'restore-feedback-audit',actorId:'admin',actorName:'restore-admin',at:new Date(),action:'feedback.status',target:feedback._id,changes:{before:'processing',after:'retest',replyId:'restore-feedback:status'}};
  const feedbackSession=client.startSession();
  try{await feedbackSession.withTransaction(async()=>{
    await db.collection('employee_feedback').insertOne(feedback,{session:feedbackSession});
    await db.collection('employee_feedback_replies').insertMany(feedbackReplies,{session:feedbackSession});
    await db.collection('employee_feedback_attachments').insertOne(feedbackAttachment,{session:feedbackSession});
    await db.collection('employee_feedback_notifications').insertMany(feedbackNotifications,{session:feedbackSession});
    await db.collection('permission_audit').insertOne(feedbackAudit,{session:feedbackSession});
  });}finally{await feedbackSession.endSession();}
  // Exercise the real persistence boundary so every newly backed-up collection
  // contains related business records and final file bytes, not empty fixtures.
  const lifecycleActor=await resolveUser(db,await db.collection('users').findOne({_id:'admin'}));
  const lifecycleSnapshot=await readStore('admin'),lifecyclePurchase=lifecycleSnapshot.state.purchases.find(item=>item.beerId==='fixed-chat');
  let prepared=await saveLifecycle(lifecycleActor,{action:'save-pricing',purchaseId:lifecyclePurchase.id,beerId:lifecyclePurchase.beerId,purchaseVersion:lifecyclePurchaseVersion(lifecyclePurchase),supplierVersion:7,revision:lifecycleSnapshot.revision,expectedVersion:0,selectedCupId:'C330',catalogCupId:'cup',costAdjustment:'none'},randomUUID());
  prepared=await saveLifecycle(lifecycleActor,{action:'confirm-beer',planId:prepared.plan.id,purchaseVersion:prepared.plan.purchaseVersion,supplierVersion:7,revision:prepared.revision,expectedVersion:prepared.plan.version},randomUUID());
  const templates=JSON.parse(readFileSync(new URL('../lib/poster-templates.json',import.meta.url),'utf8')),template=templates.find(item=>item.fields.some(field=>field.key==='attributes'));
  const priceText=lifecyclePosterPriceText(prepared.plan),psdBytes=Buffer.alloc(43);psdBytes.write('8BPS');psdBytes.writeUInt16BE(1,4);psdBytes.writeUInt16BE(3,12);psdBytes.writeUInt32BE(1,14);psdBytes.writeUInt32BE(1,18);psdBytes.writeUInt16BE(8,22);psdBytes.writeUInt16BE(3,24);
  const stagedPng=await stageLifecycleAsset(db,'png',new File([feedbackBytes],'restore-poster.png',{type:'image/png'})),stagedPsd=await stageLifecycleAsset(db,'psd',new File([psdBytes],'restore-poster.psd',{type:'image/vnd.adobe.photoshop'}));
  prepared=await saveLifecycle(lifecycleActor,{action:'archive-poster',planId:prepared.plan.id,purchaseVersion:prepared.plan.purchaseVersion,supplierVersion:7,revision:prepared.revision,expectedVersion:prepared.plan.version,templateId:template.id,draft:{templateId:template.id,templateConfirmed:true,beer:{id:'beer:'+lifecyclePurchase.beerId,masterId:lifecyclePurchase.beerId,name:prepared.plan.beerConfirmation.snapshot.name,status:'已确认资料'},artwork:'',edits:{attributes:{text:priceText,scale:1,color:'#000000'}},layers:{},manualKeys:[],priceField:'attributes',priceText},originalRefs:[template.background]},randomUUID(),[stagedPng,stagedPsd]);
  // The ordinary Store writer assigns the persisted projection order to every
  // idempotency record, including records appended by a related transaction.
  const orderedSnapshot=await readStore('admin');assert(await saveStore(orderedSnapshot.state,orderedSnapshot.revision));
  state = (await readStore('admin')).state;
  const feishuAt=new Date().toISOString(),feishuHash=value=>createHash('sha256').update(value).digest('hex');
  const feishuSourceId=feishuHash(JSON.stringify(['restore-tenant','restore-definition','restore-instance']));
  const feishuPdfBytes=Buffer.from('%PDF-1.7\nsynthetic restored approval\n%%EOF');
  const feishuFile=(id,name,mimeType,bytes)=>({id,name,mimeType,size:bytes.length,sha256:feishuHash(bytes),status:'saved',dataBase64:bytes.toString('base64')});
  const feishuVersion=(fields,files,warnings=[])=>{const fingerprint=feishuHash(JSON.stringify({fields,files,warnings}));return {_id:feishuHash(feishuSourceId+':'+fingerprint),sourceId:feishuSourceId,fingerprint,fields,files,warnings,createdAt:feishuAt,createdBy:'admin'};};
  const oldFeishuVersion=feishuVersion([{id:'item',name:'订购物品',type:'input',text:'合成酒款20L'}],[feishuFile('image','订购单.png','image/png',feedbackBytes)]);
  const latestFeishuVersion=feishuVersion([{id:'item',name:'订购物品',type:'input',text:'合成酒款20L 2桶'}],[feishuFile('image','订购单.png','image/png',feedbackBytes),feishuFile('pdf','审批原件.pdf','application/pdf',feishuPdfBytes),{id:'failed',name:'未保存原件.png',mimeType:'',size:0,sha256:'',status:'failed',message:'附件未保存，请重新核对'}],['审批资料已更新']);
  const feishuSource={_id:feishuSourceId,tenantKey:'restore-tenant',approvalCode:'restore-definition',instanceId:'restore-instance',kind:'purchase',number:'合成审批001',status:'APPROVED',startedAt:Date.now()-1000,completedAt:Date.now(),latestVersionId:latestFeishuVersion._id,sourceRevision:2,createdAt:feishuAt,updatedAt:feishuAt,createdBy:'admin',links:[{orderId:lifecyclePurchase.id,orderNumber:'订购明细 '+lifecyclePurchase.id,purchaseIds:[lifecyclePurchase.id],versionId:oldFeishuVersion._id,at:feishuAt,by:'admin'}]};
  await db.collection('feishu_approval_sources').insertOne(feishuSource);
  await db.collection('feishu_approval_versions').insertMany([oldFeishuVersion,latestFeishuVersion]);
  const preparationKey='restore-preparation',preparationId=feishuHash(JSON.stringify(['preparation-draft','admin',preparationKey]));
  const preparationDraft={_id:preparationId,key:preparationKey,version:3,payload:{activeStage:'poster',purchaseId:lifecyclePurchase.id,beerId:lifecyclePurchase.beerId,sourceId:feishuSourceId,sourceVersionId:latestFeishuVersion._id,forms:{beerName:'准备中的合成酒',posterDraft:JSON.stringify({templateId:template.id,artwork:'',edits:{title:{text:'尚未归档的文字'}}})}},createdBy:'admin',createdAt:feishuAt,updatedAt:feishuAt};
  const preparationSync={_id:'purchase',actorId:'admin',state:'succeeded',runId:'synthetic-restored-run',leaseUntil:feishuAt,message:'已同步为待核对来源',lastAttemptAt:feishuAt,lastSuccessAt:feishuAt,nextAttemptAt:feishuAt,synced:1,failures:0,scanFrom:Date.now()-45*86400000};
  await db.collection('preparation_drafts').insertOne(preparationDraft);await db.collection('preparation_sync_status').insertOne(preparationSync);
  const supplierAccount={_id:'supplier',supplierId:'supplier',realm:'supplier',passwordHash:'supplier-scrypt-v1$'+'a'.repeat(32)+'$'+'b'.repeat(128),passwordVersion:2,version:3,disabled:false,mustChangePassword:false,createdAt:new Date(),createdBy:'admin',updatedAt:new Date(),updatedBy:'supplier'};
  const supplierFile={_id:'supplier-file-'+feishuHash('supplier:purchase-order:'+feishuHash(feedbackBytes)),supplierId:'supplier',kind:'purchase-order',name:'合成供应商订购单.png',type:'image/png',size:feedbackBytes.length,sha256:feishuHash(feedbackBytes),dataBase64:feedbackBytes.toString('base64'),createdAt:new Date(),createdBy:'supplier'};
  const supplierSubmission={_id:'supplier-submission-restore',supplierId:'supplier',realm:'supplier',supplierNameSnapshot:'恢复测试供应商',version:1,idempotencyKey:'restore-supplier-request',fingerprint:feishuHash('synthetic supplier submission'),status:'pending_review',createdAt:new Date(),updatedAt:new Date(),createdBy:'supplier',documentIds:[supplierFile._id],documentNumber:'恢复合成单',recognitionSnapshots:[],items:[{fields:{beerName:'合成供应商酒款',brewery:'合成酒厂',supplierName:'恢复测试供应商',contactName:'合成联系人',contactPhone:'13800000000',attachments:[]},materialPermissionConfirmed:false}]};
  // The all-business restore fixture includes the new library/task graph, with
  // real scoped member, product-original, source-item and original purchase links.
  const supplierMember={...supplierAccount,_id:'supplier-member-restore',loginName:'restore.supplier.member',loginKey:'restore.supplier.member',displayName:'恢复测试运营',supplierRole:'operator',createdBy:'supplier',updatedBy:'supplier'};
  const supplierProductFile={...supplierFile,_id:'supplier-file-'+feishuHash('supplier:product-image:'+feishuHash(feedbackBytes)),kind:'product-image',name:'合成供应商酒款图.png',uploadedBy:supplierMember._id};
  const productReference={id:supplierProductFile._id,name:supplierProductFile.name,type:supplierProductFile.type,size:supplierProductFile.size};
  const supplierCompleteFields={supplierName:'恢复测试供应商',contactName:'合成联系人',contactPhone:'13800000000',beerName:state.beers.find(beer=>beer.id===lifecyclePurchase.beerId).name,englishName:'Synthetic Restore Beer',brewery:'合成酒厂',style:'淡色艾尔',origin:'中国',abv:'5',description:'恢复演练中的供应商资料，仍按人工准备核对流程处理。',liters:'20',packageSpec:'钢桶',orderedCount:String(lifecyclePurchase.count),quotedPrice:lifecyclePurchase.purchasePrice,expectedArrivalDate:'2026-11-03',attachments:[productReference]};
  const supplierLibrary={_id:'supplier-library-'+randomUUID(),supplierId:'supplier',beerId:lifecyclePurchase.beerId,version:2,fields:{...supplierCompleteFields,orderedCount:'',quotedPrice:'',expectedArrivalDate:''},createdAt:new Date(),createdBy:supplierMember._id,updatedAt:new Date(),lastMutation:{key:feishuHash('restore-library-key'),fingerprint:feishuHash('restore-library-content')}};
  // Automatically imported labels and per-keg offers are recoverable business
  // data, including the exact workbook/row identity used for import replay.
  const supplierWorkbookHash=feishuHash('synthetic-auto-import-workbook');
  Object.assign(supplierLibrary,{importSource:{sourceHash:supplierWorkbookHash,rowIds:['s1:r2']},sourceImages:[{attachmentId:supplierProductFile._id,sourceImageId:'workbook-label-1',sourceHash:supplierWorkbookHash,sheet:'合成供货表',row:2,confirmation:'source-row-auto-associated'}]});
  Object.assign(supplierLibrary.fields,{quotedPrice:'630.00',quoteCurrency:'CNY',quoteBasis:'原表明确单桶报价',quoteSource:'单桶价格：630（D2）'});
  const supplierItemId='supplier-item-'+randomUUID(),supplierTaskId='supplier-preparation-'+feishuHash(JSON.stringify([supplierSubmission._id,supplierItemId]));
  supplierSubmission.status='partially_confirmed';supplierSubmission.items.push({id:supplierItemId,sourceIndex:1,status:'confirmed',fields:supplierCompleteFields,materialPermissionConfirmed:true,libraryId:supplierLibrary._id,libraryVersion:supplierLibrary.version,purchaseId:lifecyclePurchase.id,beerId:lifecyclePurchase.beerId,preparationTaskId:supplierTaskId});
  const supplierPreparation={_id:supplierTaskId,id:supplierItemId,taskId:supplierTaskId,submissionId:supplierSubmission._id,supplierId:'supplier',beerId:lifecyclePurchase.beerId,purchaseId:lifecyclePurchase.id,itemIndex:1,fields:supplierCompleteFields,sourceVersion:supplierSubmission.version,status:'pending',version:1,createdAt:new Date(),createdBy:'admin'};
  await db.collection('supplier_accounts').insertMany([supplierAccount,supplierMember]);await db.collection('supplier_intake_files').insertMany([supplierFile,supplierProductFile]);await db.collection('supplier_intake_submissions').insertOne(supplierSubmission);
  await db.collection('supplier_library').insertOne(supplierLibrary);await db.collection('supplier_preparation_tasks').insertOne(supplierPreparation);
  const {catalogProductFields}=await import('../lib/supplier-catalog-store.ts');
  const {PURCHASE_DEMAND_SCHEMA,validStoredPurchaseDemand}=await import('../lib/purchase-demands-contract.mjs');
  const supplierDemand={_id:'purchase-demand-'+feishuHash('restore-supplier-demand'),schemaVersion:PURCHASE_DEMAND_SCHEMA,number:'PD-RESTORE-CATALOG',supplierId:'supplier',supplierNameSnapshot:'恢复测试供应商',version:1,status:'sent',createdBy:'admin',createdAt:new Date(feishuAt),updatedAt:new Date(feishuAt),requestKey:feishuHash('restore-demand-key'),requestFingerprint:feishuHash('restore-demand-content'),expectedArrivalDate:'2026-11-03',notes:'恢复合成选品需求',items:[{id:'demand-item-0',libraryId:supplierLibrary._id,libraryVersion:supplierLibrary.version,count:lifecyclePurchase.count,fields:catalogProductFields(supplierLibrary.fields)}]};
  assert(validStoredPurchaseDemand(supplierDemand));
  await db.collection('supplier_purchase_demands').insertOne(supplierDemand);
  // Keep the new plan graph nonempty without replaying Store commands or moving
  // revision/audit expectations: a fixed A2 plan changed from a real spare keg
  // to one explicit pending unit of its original purchase, preserving history.
  const successionKeg=state.kegs.find(keg=>keg.beerId===lifecyclePurchase.beerId&&keg.status==='ready');assert(successionKeg);
  const successionId='succession-'+randomUUID(),successionBefore={nextBeerId:lifecyclePurchase.beerId,expectedOn:'',liters:lifecyclePurchase.liters,preparationDays:null,supply:{kind:'keg',kegId:successionKeg.id,adoptPartial:false,reason:''}},successionAfter={nextBeerId:lifecyclePurchase.beerId,expectedOn:'2026-11-03',liters:lifecyclePurchase.liters,preparationDays:2,supply:{kind:'purchase',purchaseId:lifecyclePurchase.id,unit:1}};
  const successionPlan={_id:'A2',id:successionId,slotId:'A2',version:2,...successionAfter,reviewReason:'',createdAt:feishuAt,createdBy:'admin',updatedAt:feishuAt,updatedBy:'admin',history:[{action:'save',at:feishuAt,by:'admin',before:null,after:successionBefore},{action:'save',at:feishuAt,by:'admin',before:successionBefore,after:successionAfter}],mutations:[{key:feishuHash('restore-succession-first-key'),fingerprint:feishuHash('restore-succession-first-content'),result:{ok:true,slotId:'A2',planId:successionId,version:1}},{key:feishuHash('restore-succession-second-key'),fingerprint:feishuHash('restore-succession-second-content'),result:{ok:true,slotId:'A2',planId:successionId,version:2}}]};
  await db.collection('succession_plans').insertOne(successionPlan);
  // Preserve a nonempty, immutable settlement graph linked to the actual
  // confirmed supplier source item and original purchase, including proof bytes.
  const {newSettlement,createSettlementApproval,settlementHash}=await import('../lib/supplier-settlement.ts');
  const settlementAt=new Date().toISOString(),settlementMonth=new Date(Date.parse(settlementAt)+8*3600000).toISOString().slice(0,7),settlementUnit=100000;
  const settlementLine={purchaseId:lifecyclePurchase.id,submissionId:supplierSubmission._id,itemId:supplierItemId,orderNumber:supplierSubmission.documentNumber,submittedAt:supplierSubmission.createdAt.toISOString(),beerName:supplierCompleteFields.beerName,liters:lifecyclePurchase.liters,count:lifecyclePurchase.count,unitCents:settlementUnit,amountCents:settlementUnit*lifecyclePurchase.count};
  const settlementRecord=newSettlement('supplier-settlement-'+settlementHash(['restore','supplier',settlementMonth]),'supplier','恢复测试供应商',settlementMonth,'monthly',[settlementLine],settlementAt);
  const settlementApproval=createSettlementApproval(settlementRecord,state.purchases,{id:'supplier',name:'恢复测试供应商',version:7},'admin',settlementAt);settlementApproval.status='unavailable';settlementApproval.confirmedName='restore-admin';settlementApproval.reason='合成恢复测试，未调用飞书';settlementRecord.approvals.push(settlementApproval);settlementRecord.confirmation={by:'admin',name:'restore-admin',at:settlementAt,amountCents:settlementApproval.amountCents,version:1};
  settlementRecord.proofs.push({id:'settlement-proof-'+randomUUID(),name:'演示付款凭证.png',type:'image/png',size:feedbackBytes.length,dataBase64:feedbackBytes.toString('base64'),sha256:settlementHash(feedbackBytes.toString('base64')),at:settlementAt,by:'admin'});
  await db.collection('supplier_settlements').insertOne(settlementRecord);

  await db.collection('supplier_auth_sessions').insertOne({_id:feishuHash('synthetic-supplier-session'),realm:'supplier',supplierId:'supplier',passwordVersion:2,createdAt:new Date(),expiresAt:new Date(Date.now()+3600000)});
  await db.collection('supplier_login_attempts').insertOne({_id:'supplier:login:backup-test',count:1,expiresAt:new Date(Date.now()+3600000)});
  const oldToken = await createSession('admin', 2);
  await db.collection('login_attempts').insertOne({_id: 'login:test', count: 1, expiresAt: new Date(Date.now() + 60000)});
  state = (await readStore('admin')).state; // Include the saved succession intent projection in the expected snapshot.
  // Populate both new observation collections: the complete archive must verify
  // actual event/settings documents, not only tolerate empty optional collections.
  const {defaultObservationSettings}=await import('../lib/operations-observation.ts');
  const {createObservationDocument,sanitizeObservationInput,validObservationDocument}=await import('../lib/operations-observation-db.ts');
  const observationAt=new Date(),observationSettings=defaultObservationSettings();
  await db.collection('operations_observation_settings').insertOne({_id:'main',...observationSettings,version:1,updatedAt:observationAt,updatedBy:'admin'});
  const observationEvent=createObservationDocument({id:'admin',mustChangePassword:false},sanitizeObservationInput({eventId:'restore-observation-event',taskId:'restore-observation-task',module:'inventory',type:'committed',action:'receive',businessKey:'restore-observation-business'},'server'),'server');
  observationEvent.environment='synthetic';
  assert(validObservationDocument(observationEvent),'synthetic observation fixture must satisfy the full event schema');
  await db.collection('operations_observation_events').insertOne(observationEvent);
  assert(validObservationDocument(await db.collection('operations_observation_events').findOne({_id:observationEvent._id})),'stored synthetic observation fixture must preserve its event schema');
  const closingReport=state.reports.at(-1);
  assert.ok(closingReport);
  const notifySettings={_id:'feishu',enabled:true,chatId:'oc_synthetic_backup',version:1};
  await db.collection('daily_report_settings').insertOne(notifySettings);
  await db.collection('daily_report_deliveries').insertOne({
    _id:closingReport.id,day:closingReport.day,version:closingReport.version,createdAt:observationAt,
    chatId:notifySettings.chatId,settingsVersion:notifySettings.version,uuid:randomUUID(),
    status:'sent',detail:'飞书已确认收件。',dueAt:observationAt
  });
  const day = '2026-11-11';
  const order = {
    tid: 'synthetic-tid', shopId: '1001', paidAt: day + ' 15:30:00', updatedAt: day + ' 15:31:00',
    status: 'TRADE_SUCCESS', paymentFen: 3200, refundState: null,
    items: [{oid: '1', title: '合成杯装酒', quantity: 1, paymentFen: 3200}],
  };
  await db.collection('youzan_report_days').insertOne({
    _id: day, shopId: order.shopId, syncedAt: day + 'T17:00:00.000Z', orderCount: 1,
    paymentFen: order.paymentFen, recentWindow: false, reportEnd: day + ' 23:59:59',
    window: {start: day + ' 00:00:00', end: day + ' 23:59:59', basis: '北京时间自然日'},
  });
  await db.collection('youzan_report_orders').insertOne({_id: day + '/' + order.tid, day, order});
  await db.collection('youzan_sales_records').insertMany([
    {_id: 'order/' + order.tid, kind: 'order', order},
    {_id: 'refund/synthetic-refund', kind: 'refund', refund: {refundId: 'synthetic-refund', tid: order.tid, oid: '1', fen: 500}},
    {_id: 'window/' + day, kind: 'window', day, start: day + ' 00:00:00', end: day + ' 23:59:59', ordersAt: day + 'T18:00:00Z', refundsAt: day + 'T18:01:00Z'},
    {_id: 'changes/orders', kind: 'cursor', until: day + ' 23:59:59'},
    {_id: 'changes/refunds', kind: 'cursor', until: day + ' 23:59:59'},
  ]);
  // Create both closed and active table orders through their normal transaction
  // boundary so the archive includes real cancellation and retry records.
  const {importOrderTables,changeTableOrder,getTableOrders}=await import('../lib/table-orders.ts');
  const {menuCommand,saveMenuProduct,lookupOrderSku}=await import('../lib/table-order-catalog.ts');
  await db.collection('users').insertOne({
    _id:'restore-developer',username:'restore-developer',role:'staff',accountType:'developer',
    passwordHash:passwordHash(password),passwordVersion:0,permissionVersion:0,
  });
  const orderingActor=await resolveUser(db,await db.collection('users').findOne({_id:'restore-developer'}));
  const menuGroup={_id:'restore-menu-group',name:'恢复测试生啤',position:0};
  await db.collection('table_order_groups').insertOne(menuGroup);
  const menuInput=menuCommand({
    id:randomUUID(),version:0,name:'恢复测试啤酒',groups:[menuGroup.name],status:'active',
    variants:[
      {id:'standard',name:'标准杯（400）',priceCents:4500,available:true},
      {id:'member',name:'会员杯（440）',priceCents:4800,available:true},
      {id:'member-discount',name:'会员折扣440',priceCents:4800,available:true},
    ],
  });
  const menuSession=client.startSession();
  try{await menuSession.withTransaction(()=>saveMenuProduct(db,menuSession,menuInput));}
  finally{await menuSession.endSession();}
  const tableImport=await importOrderTables(orderingActor,[{area:'恢复测试外摆区',name:'外摆01'}]);
  const tableId=tableImport.tables[0].id;
  const orderAdd={
    action:'add',tableId,orderId:null,revision:0,requestId:randomUUID(),
    items:[
      {productId:menuInput.id,skuId:'standard',quantity:2,unitPriceCents:4500},
      {productId:menuInput.id,skuId:'member',quantity:1,unitPriceCents:4800},
    ],
  };
  const tableAdded=(await changeTableOrder(orderingActor,orderAdd)).order;
  const orderCancel={action:'cancel',tableId,orderId:tableAdded.id,revision:1,requestId:randomUUID(),lineId:tableAdded.lines[0].id,quantity:1};
  await changeTableOrder(orderingActor,orderCancel);
  const orderClose={
    action:'close',tableId,orderId:tableAdded.id,revision:2,requestId:randomUUID(),
    payments:[
      {payer:'付款人甲',items:[{lineId:tableAdded.lines[0].id,quantity:1}]},
      {payer:'付款人乙',items:[{lineId:tableAdded.lines[1].id,quantity:1}]},
    ],
  };
  const tableClosed=(await changeTableOrder(orderingActor,orderClose)).order;
  const tableActive=(await changeTableOrder(orderingActor,{
    ...orderAdd,requestId:randomUUID(),
    items:[{productId:menuInput.id,skuId:'member-discount',quantity:1,unitPriceCents:4800}],
  })).order;
  assert.equal(tableClosed.totalCents,9300);
  assert.equal(tableClosed.paymentStatus,'unconfirmed');
  assert.equal(tableActive.status,'open');
  const payload = await captureBackup(db, client);
  assert.equal(validateBackup(payload).legacy, false);
  assert.equal(payload.format,'taproom-mongo-backup-v3');assert.equal(payload.collections,undefined);
  assert.ok(backupCollections.filter(name=>!['supplier_direct_logistics','purchase_order_trash'].includes(name)).every(name => payload.manifest.counts[name] > 0));
  assert.equal(payload.manifest.counts.purchase_order_trash,0,'This pre-recycle fixture has no archived order; nonempty archive round trips are covered by order-management-db.test.ts');
  const path = await writeBackup(payload, directory), decoded = await readBackup(path);
  const report = await restoreBackup(client, decoded, target);
  const restored = client.db(target);
  for (const name of backupCollections) assert.deepEqual(await restored.collection(name).find({}).sort({_id: 1}).toArray(), await db.collection(name).find({}).sort({_id: 1}).toArray());
  for(const [name,count] of [['table_order_tables',1],['table_orders',2],['table_order_requests',4],['table_order_products',2],['table_order_groups',1]]) {
    assert.equal(payload.manifest.counts[name],count);
    assert.equal(report.counts[name],count);
  }
  const orderReadSession=client.startSession();
  try{
    const tableView=await orderReadSession.withTransaction(async()=>{
      const result=await getTableOrders(restored,tableId,orderReadSession);
      assert.deepEqual(await lookupOrderSku(restored,orderReadSession,menuInput.id,'member-discount'),{
        name:menuInput.name,spec:'会员折扣440',unitPriceCents:4800,
      });
      return result;
    });
    assert.deepEqual(tableView,{order:tableActive,lastClosed:tableClosed});
    assert.equal(tableView.lastClosed.lines[0].cancelled,1);
    assert.deepEqual(tableView.lastClosed.payments.map(payment=>payment.sumCents),[4500,4800]);
    assert.equal(tableView.lastClosed.paymentStatus,'unconfirmed');
  }finally{await orderReadSession.endSession();}
  assert.deepEqual(await restored.collection('table_order_groups').findOne({_id:menuGroup._id}),menuGroup);
  const restoredPreparedMenu=await restored.collection('table_order_products').findOne({beerId:lifecyclePurchase.beerId,source:'prepared'});
  assert(restoredPreparedMenu);
  assert.equal(restoredPreparedMenu.variants[0].priceCents,Math.round(Number(prepared.plan.pricing.storePrice)*100));

  const cancellationReceipt=await restored.collection('table_order_requests').findOne({
    _id:createHash('sha256').update(JSON.stringify([orderingActor.id,orderCancel.requestId])).digest('hex'),
  });
  assert.equal(cancellationReceipt.orderId,tableClosed.id);
  assert.equal(cancellationReceipt.actorId,orderingActor.id);
  assert.deepEqual(cancellationReceipt.cancelled,{lineId:tableAdded.lines[0].id,quantity:1});
  assert.equal(payload.manifest.counts.permission_templates, 1);
  assert.equal(payload.manifest.counts.permission_audit, 10);
  assert.equal(payload.manifest.counts.lifecycle_plans,1);assert.equal(payload.manifest.counts.lifecycle_versions,3);assert.equal(payload.manifest.counts.lifecycle_assets,2);assert.equal(payload.manifest.counts['lifecycle_asset_data.files'],2);assert.equal(payload.manifest.counts['lifecycle_asset_data.chunks'],2);
  const restoredPlan=await restored.collection('lifecycle_plans').findOne({_id:prepared.plan.id});assert.equal(restoredPlan.poster.templateId,template.id);assert.deepEqual(restoredPlan.poster.templateSnapshot,template);assert.equal(restoredPlan.poster.draft.edits.attributes.text,priceText);assert.equal(restoredPlan.beerConfirmation.snapshot.id,lifecyclePurchase.beerId);
  for(const [asset,expectedBytes] of [[stagedPng,feedbackBytes],[stagedPsd,psdBytes]]){const chunks=[];for await(const chunk of new GridFSBucket(restored,{bucketName:'lifecycle_asset_data'}).openDownloadStream(asset.document.fileId))chunks.push(chunk);const bytes=Buffer.concat(chunks);assert.deepEqual(bytes,expectedBytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.asset.sha256);}
  assert.equal(report.indexes.lifecycle_plans.find(index=>index.key.purchaseId).unique,true);assert.equal(report.indexes.lifecycle_versions.find(index=>index.key.planId).unique,true);assert.equal(report.indexes['lifecycle_asset_data.chunks'].find(index=>index.key.files_id).unique,true);
  assert.deepEqual(await restored.collection('permission_templates').findOne({_id: 'staff'}), permissionTemplate);
  assert.deepEqual(await restored.collection('permission_audit').findOne({_id: 'restore-permission-audit'}), permissionAudit);
  assert.deepEqual(await restored.collection('employee_feedback').findOne({_id:feedback._id}),feedback);
  assert.deepEqual(await restored.collection('employee_feedback_replies').find({feedbackId:feedback._id}).sort({_id:1}).toArray(),[...feedbackReplies].sort((a,b)=>a._id.localeCompare(b._id)));
  for(const [name,doc] of [['booking_payment_files',invoiceOriginal],['booking_payment_proofs',invoiceProof],['booking_payment_invoices',bookingInvoice]]){
    assert.equal(report.counts[name],1);assert.deepEqual(await restored.collection(name).findOne({_id:doc._id}),doc);
  }
  assert.equal(payload.manifest.counts.purchase_import_sources,1);
  const restoredPurchaseImport=await restored.collection('purchase_import_sources').findOne({_id:purchaseImportSha});
  assert.deepEqual(restoredPurchaseImport,purchaseImportSource);assert.deepEqual(Buffer.from(restoredPurchaseImport.imageBase64,'base64'),feedbackBytes);assert.equal(createHash('sha256').update(Buffer.from(restoredPurchaseImport.imageBase64,'base64')).digest('hex'),purchaseImportSha);
  assert.equal(payload.manifest.counts.feishu_approval_sources,1);assert.equal(payload.manifest.counts.feishu_approval_versions,2);
  assert.deepEqual(await restored.collection('feishu_approval_sources').findOne({_id:feishuSourceId}),feishuSource);
  assert.deepEqual(await restored.collection('preparation_drafts').findOne({_id:preparationId}),preparationDraft);assert.deepEqual(await restored.collection('preparation_sync_status').findOne({_id:'purchase'}),preparationSync);
  assert.equal(report.indexes.preparation_drafts.find(index=>index.key.createdBy).unique,true);
  for(const version of [oldFeishuVersion,latestFeishuVersion])assert.deepEqual(await restored.collection('feishu_approval_versions').findOne({_id:version._id}),version);
  const restoredFeishuVersion=await restored.collection('feishu_approval_versions').findOne({_id:latestFeishuVersion._id});
  for(const [id,bytes] of [['image',feedbackBytes],['pdf',feishuPdfBytes]]){const file=restoredFeishuVersion.files.find(item=>item.id===id);assert.deepEqual(Buffer.from(file.dataBase64,'base64'),bytes);assert.equal(feishuHash(Buffer.from(file.dataBase64,'base64')),file.sha256);}
  const restoredFeedbackAttachment=await restored.collection('employee_feedback_attachments').findOne({_id:feedback._id});
  assert.deepEqual(Buffer.from(restoredFeedbackAttachment.data.buffer),feedbackBytes);assert.equal(restoredFeedbackAttachment.sha256,feedbackAttachment.sha256);
  assert.deepEqual(await restored.collection('employee_feedback_notifications').find({feedbackId:feedback._id}).sort({_id:1}).toArray(),feedbackNotifications);
  assert.deepEqual(await restored.collection('permission_audit').findOne({_id:feedbackAudit._id}),feedbackAudit);
  const restoredStaff = await resolveUser(restored, await restored.collection('users').findOne({_id: 'staff'}));
  assert.deepEqual(restoredStaff.permissions, ['board.operate', 'prep.order', 'inventory.view', 'beer.view', 'catalog.view'], 'legacy staff backup retains raw template while resolving current default scoped operations');
  const deniedRestoredStaff=await resolveUser(restored,{...await restored.collection('users').findOne({_id:'staff'}),deny:['board.operate','prep.order']});
  assert(!deniedRestoredStaff.permissions.includes('board.operate')&&!deniedRestoredStaff.permissions.includes('prep.order'),'personal denies remain stronger than compatible legacy defaults');
  assert.equal(restoredStaff.permissionVersion, 4);
  assert.equal(restoredStaff.templateId, 'staff');
  assert.equal(await restored.collection('auth_sessions').countDocuments(), 0);
  assert.equal(await restored.collection('login_attempts').countDocuments(), 0);
  assert.equal(await restored.collection('supplier_auth_sessions').countDocuments(),0);
  assert.equal(await restored.collection('supplier_login_attempts').countDocuments(),0);
  assert.deepEqual(await restored.collection('supplier_accounts').findOne({_id:'supplier'}),supplierAccount);
  assert.deepEqual(await restored.collection('supplier_intake_submissions').findOne({_id:supplierSubmission._id}),supplierSubmission);
  assert.deepEqual(await restored.collection('supplier_intake_files').findOne({_id:supplierFile._id}),supplierFile);
  assert.deepEqual(await restored.collection('supplier_accounts').findOne({_id:supplierMember._id}),supplierMember);
  assert.deepEqual(await restored.collection('supplier_intake_files').findOne({_id:supplierProductFile._id}),supplierProductFile);
  assert.equal(payload.manifest.counts.supplier_settlements,1);assert.deepEqual(await restored.collection('supplier_settlements').findOne({_id:settlementRecord._id}),settlementRecord);
  assert.equal(payload.manifest.counts.supplier_library,1);assert.equal(payload.manifest.counts.supplier_preparation_tasks,1);
  assert.equal(payload.manifest.counts.supplier_purchase_demands,1);assert.deepEqual(await restored.collection('supplier_purchase_demands').findOne({_id:supplierDemand._id}),supplierDemand);
  assert.equal(report.indexes.supplier_purchase_demands.find(index=>index.name==='unique_purchase_demand_request_subject').unique,true);
  assert.deepEqual(report.indexes.supplier_purchase_demands.find(index=>index.name==='supplier_demands_by_subject').key,{supplierId:1,createdAt:-1,_id:-1});
  assert.equal(payload.manifest.counts.succession_plans,1);const restoredSuccession=await restored.collection('succession_plans').findOne({_id:successionPlan.slotId});assert.deepEqual(restoredSuccession,successionPlan);
  const restoredSuccessionPurchase=await restored.collection('purchases').findOne({_id:restoredSuccession.supply.purchaseId}),restoredPriorKeg=await restored.collection('kegs').findOne({_id:restoredSuccession.history[0].after.supply.kegId});
  assert.equal(restoredSuccessionPurchase.beerId,restoredSuccession.nextBeerId);assert.equal(restoredPriorKeg.beerId,restoredSuccession.nextBeerId);assert.equal(restoredPriorKeg.slot,restoredSuccession.slotId);assert.equal(restoredSuccession.supply.unit,1);assert.equal(restoredSuccession.history[1].before.supply.kegId,successionKeg.id);assert.deepEqual(restoredSuccession.history[1].after.supply,restoredSuccession.supply);
  const successionIndex=report.indexes.succession_plans.find(index=>index.name==='unique_succession_slot');assert.equal(successionIndex.unique,true);assert.deepEqual(successionIndex.key,{slotId:1});await assert.rejects(()=>restored.collection('succession_plans').insertOne({...successionPlan,_id:'duplicate-succession-slot'}),error=>error.code===11000);
  const restoredSupplierLibrary=await restored.collection('supplier_library').findOne({_id:supplierLibrary._id}),restoredSupplierPreparation=await restored.collection('supplier_preparation_tasks').findOne({_id:supplierTaskId});
  assert.deepEqual(restoredSupplierLibrary,supplierLibrary);assert.deepEqual(restoredSupplierPreparation,supplierPreparation);
  assert.deepEqual(restoredSupplierLibrary.importSource,{sourceHash:supplierWorkbookHash,rowIds:['s1:r2']});
  assert.deepEqual(restoredSupplierLibrary.sourceImages,supplierLibrary.sourceImages);assert.equal(restoredSupplierLibrary.sourceImages[0].confirmation,'source-row-auto-associated');
  for(const field of ['quotedPrice','quoteCurrency','quoteBasis','quoteSource'])assert.equal(restoredSupplierLibrary.fields[field],supplierLibrary.fields[field]);
  assert.equal(restoredSupplierLibrary.createdBy,supplierMember._id);assert.equal(restoredSupplierLibrary.beerId,lifecyclePurchase.beerId);
  const restoredSupplierSource=await restored.collection('supplier_intake_submissions').findOne({_id:restoredSupplierPreparation.submissionId}),restoredSupplierPurchase=await restored.collection('purchases').findOne({_id:restoredSupplierPreparation.purchaseId});
  assert.equal(restoredSupplierSource.items[1].id,restoredSupplierPreparation.id);assert.equal(restoredSupplierSource.items[1].sourceIndex,restoredSupplierPreparation.itemIndex);assert.equal(restoredSupplierSource.items[1].libraryId,restoredSupplierLibrary._id);assert.equal(restoredSupplierSource.items[1].preparationTaskId,restoredSupplierPreparation._id);assert.equal(restoredSupplierPurchase.supplierId,restoredSupplierPreparation.supplierId);assert.equal(restoredSupplierPurchase.beerId,restoredSupplierPreparation.beerId);
  const restoredProductOriginal=await restored.collection('supplier_intake_files').findOne({_id:restoredSupplierLibrary.fields.attachments[0].id});assert.deepEqual(Buffer.from(restoredProductOriginal.dataBase64,'base64'),feedbackBytes);assert.equal(feishuHash(Buffer.from(restoredProductOriginal.dataBase64,'base64')),restoredProductOriginal.sha256);assert.equal(restoredProductOriginal.uploadedBy,supplierMember._id);
  assert.equal(report.indexes.supplier_accounts.some(index=>index.name==='unique_supplier_account'),false);
  const memberLoginIndex=report.indexes.supplier_accounts.find(index=>index.name==='unique_supplier_member_login');assert.equal(memberLoginIndex.unique,true);assert.deepEqual(memberLoginIndex.partialFilterExpression,{loginKey:{$type:'string'}});
  const memberSubjectIndex=report.indexes.supplier_accounts.find(index=>index.name==='supplier_members_by_subject');assert.deepEqual(memberSubjectIndex.key,{supplierId:1});assert.equal(!!memberSubjectIndex.unique,false);
  await assert.rejects(()=>restored.collection('supplier_accounts').insertOne({...supplierMember,_id:'conflicting-supplier-member'}),error=>error.code===11000);
  assert.deepEqual(report.indexes.supplier_library.find(index=>index.key.supplierId).key,{supplierId:1,'fields.beerName':1});assert.deepEqual(report.indexes.supplier_preparation_tasks.find(index=>index.name==='unique_supplier_preparation_item').key,{submissionId:1,itemIndex:1});assert.equal(report.indexes.supplier_preparation_tasks.find(index=>index.name==='unique_supplier_preparation_item').unique,true);
  assert.equal(report.indexes.supplier_intake_submissions.find(index=>index.name==='unique_supplier_intake_request').unique,true);
  assert.equal(report.indexes.supplier_auth_sessions.find(index=>index.key.expiresAt).expireAfterSeconds,0);
  assert.equal(report.indexes.supplier_login_attempts.find(index=>index.key.expiresAt).expireAfterSeconds,0);
  assert.equal((await restored.collection('restore_status').findOne({_id: 'main'})).status, 'verified');
  for (const field of ['tap', 'kegId', 'slot', 'beerId']) {
    const index = report.indexes.tap_sessions.find(index => index.name === (field==='slot'?'active_unique_assigned_slot':'active_unique_' + field));
    assert.equal(index.unique, true); assert.deepEqual(index.partialFilterExpression, field==='slot'?{active:true,slot:{$gt:''}}:{active:true});
  }
  assert.equal(report.indexes.auth_sessions.find(index => index.key.expiresAt).expireAfterSeconds, 0);
  assert.equal(report.indexes['beer_image_files.chunks'].find(i=>i.key.files_id).unique,true);
  assert.equal(report.indexes.catalog_search_drafts.find(i=>i.key.createdAt).expireAfterSeconds,604800);
  assert.equal(report.indexes.employee_feedback_attachments.find(index=>index.key.feedbackId).unique,true);
  assert.deepEqual(report.indexes.employee_feedback_replies.find(index=>index.key.feedbackId).key,{feedbackId:1,createdAt:1});
  assert.deepEqual(report.indexes.employee_feedback_notifications.find(index=>index.key.recipientId).key,{recipientId:1,readAt:1,createdAt:-1});
  const download = new GridFSBucket(restored,{bucketName:'beer_image_files'}).openDownloadStream(upload.id);
  const downloaded=[];for await(const chunk of download)downloaded.push(chunk);assert.deepEqual(Buffer.concat(downloaded),imageBytes);
  assert.deepEqual(Buffer.from((await restored.collection('catalog_files').findOne({_id:'attachment-test'})).bytes.buffer),attachmentBytes);
  assert.equal(report.indexes.users.find(index => index.name === 'unique_verified_phone').unique, true);
  const binding = await restored.collection('tap_sessions').findOne({active: true});
  await assert.rejects(() => restored.collection('tap_sessions').insertOne({...binding, _id: 'conflict'}), error => error.code === 11000);
  await assert.rejects(() => restoreBackup(client, decoded, target), /已有集合/);
  await assert.rejects(() => restoreBackup(client, decoded, source), /拒绝/);
  await client.db(occupied).createCollection('keep_even_if_empty');
  await assert.rejects(() => restoreBackup(client, decoded, occupied), /已有集合/);

  const originalArchive=await readFile(path,'utf8'),broken = join(directory, 'corrupted.jsonl');
  // Older backups can include search drafts whose normal seven-day TTL has
  // already elapsed. Assert against a real destination without waiting for the
  // global TTL monitor or changing MongoDB settings.
  const ttlRecords=originalArchive.trimEnd().split('\n').map(line=>BSON.EJSON.parse(line));
  const oldDraft=ttlRecords.find(record=>record.collection==='catalog_search_drafts').document;
  oldDraft.createdAt=new Date(Date.now()-14*86400000);
  const ttlLines=ttlRecords.slice(0,-1).map(record=>BSON.EJSON.stringify(record,null,0,{relaxed:false})+'\n');
  ttlRecords.at(-1).manifest.sha256=createHash('sha256').update(ttlLines.join('')).digest('hex');
  const ttlPath=join(directory,'old-search-draft.jsonl');await writeFile(ttlPath,ttlLines.join('')+BSON.EJSON.stringify(ttlRecords.at(-1),null,0,{relaxed:false})+'\n');
  const ttlPayload=await readBackup(ttlPath),ttlDb=client.db(ttlTarget),digestsRead=new Set();let ttlCreated=0;
  const ttlDbProxy=new Proxy(ttlDb,{get(realDb,key){
    if(key==='collection')return name=>{const collection=realDb.collection(name);return new Proxy(collection,{get(realCollection,method){
      if(method==='createIndex'&&name==='catalog_search_drafts')return async(spec,options)=>{
        if(options?.expireAfterSeconds!==undefined){
          ttlCreated++;assert.equal((await realDb.collection('restore_status').findOne({_id:'main'})).status,'preparing');
          assert.deepEqual([...digestsRead].sort(),[...backupCollections].sort(),'TTL must start after every destination digest has completed');
          for(const expected of backupCollections)assert.equal(await realDb.collection(expected).countDocuments(),ttlPayload.manifest.counts[expected]);
          assert.deepEqual(await realCollection.findOne({_id:oldDraft._id}),oldDraft,'Expired draft must survive until complete verification');
        }
        return realCollection.createIndex(spec,options);
      };
      if(method==='find')return(...args)=>{const cursor=realCollection.find(...args);let cursorProxy;cursorProxy=new Proxy(cursor,{get(realCursor,member){
        if(member==='sort')return(...sortArgs)=>{realCursor.sort(...sortArgs);return cursorProxy;};
        if(member===Symbol.asyncIterator)return async function*(){for await(const document of realCursor)yield document;digestsRead.add(name);};
        const value=Reflect.get(realCursor,member,realCursor);return typeof value==='function'?value.bind(realCursor):value;
      }});return cursorProxy;};
      const value=Reflect.get(realCollection,method,realCollection);return typeof value==='function'?value.bind(realCollection):value;
    }});};
    const value=Reflect.get(realDb,key,realDb);return typeof value==='function'?value.bind(realDb):value;
  }});
  const ttlClient=new Proxy(client,{get(realClient,key){if(key==='db')return name=>name===ttlTarget?ttlDbProxy:realClient.db(name);const value=Reflect.get(realClient,key,realClient);return typeof value==='function'?value.bind(realClient):value;}});
  const ttlReport=await restoreBackup(ttlClient,ttlPayload,ttlTarget);
  assert.equal(ttlCreated,1);assert.equal((await ttlDb.collection('restore_status').findOne({_id:'main'})).status,'verified');
  assert.equal(ttlReport.indexes.catalog_search_drafts.find(index=>index.key.createdAt).expireAfterSeconds,604800);
  console.log(`PASS: expired search-draft TTL is created only after all ${backupCollections.length} collections finish content verification, before the destination becomes verified.`);
  await writeFile(broken,originalArchive.replace('恢复测试供应商','损坏测试供应商'));
  await assert.rejects(() => readBackup(broken), /SHA-256/);
  const truncated=join(directory,'truncated.jsonl');await writeFile(truncated,originalArchive.slice(0,originalArchive.lastIndexOf('\n',originalArchive.length-2)+1));await assert.rejects(()=>readBackup(truncated),/清单|计数/);
  const legacy={format:'taproom-mongo-backup-v1',at:new Date(),database:source,collections:{}};
  for(const name of backupCollections)legacy.collections[name]=await db.collection(name).find({}).toArray();
  const duplicate = clone(legacy); duplicate.collections.users[1].username = duplicate.collections.users[0].username;
  await assert.rejects(() => restoreBackup(client, duplicate, failed), error => error.code === 11000);
  for (const name of backupCollections) assert.equal(await client.db(failed).collection(name).countDocuments(), 0);
  assert.equal((await client.db(failed).collection('restore_status').findOne({_id: 'main'})).status, 'failed');
  delete legacy.collections.catalog_research; delete legacy.collections.catalog_cups;
  // A pre-cup-dictionary archive also predates lifecycle preparation. Keep the
  // historical missing-collection check internally consistent with that era.
  const lifecycleNames=['lifecycle_plans','lifecycle_versions','lifecycle_assets','lifecycle_asset_data.files','lifecycle_asset_data.chunks'],feishuNames=['feishu_approval_sources','feishu_approval_versions'],preparationNames=['preparation_drafts','preparation_sync_status'];for(const name of [...lifecycleNames,...feishuNames,...preparationNames])delete legacy.collections[name];
  const legacyReport = await restoreBackup(client, legacy, legacyTarget);
  assert.deepEqual(legacyReport.missing, ['catalog_research', 'catalog_cups',...lifecycleNames,...feishuNames,...preparationNames]);
  const races = await Promise.allSettled([restoreBackup(client, decoded, race), restoreBackup(client, decoded, race)]);
  assert.equal(races.filter(result => result.status === 'fulfilled').length, 1);
  // A valid v3 archive can still fail a destination unique index. Its isolated
  // partial database must remain failed; v1's atomic rollback above is preserved.
  const badRecords=originalArchive.trimEnd().split('\n').map(line=>BSON.EJSON.parse(line));
  badRecords.find(record=>record.collection==='users'&&record.document._id==='staff').document.username='restore-admin';
  const changedLines=badRecords.slice(0,-1).map(record=>BSON.EJSON.stringify(record,null,0,{relaxed:false})+'\n'),streamFooter=badRecords.at(-1);
  streamFooter.manifest.sha256=createHash('sha256').update(changedLines.join('')).digest('hex');
  const uniqueArchive=join(directory,'duplicate-v3.jsonl');await writeFile(uniqueArchive,changedLines.join('')+BSON.EJSON.stringify(streamFooter,null,0,{relaxed:false})+'\n');
  const invalidStream=await readBackup(uniqueArchive);await assert.rejects(()=>restoreBackup(client,invalidStream,failedStream),error=>error.code===11000);
  assert.equal((await client.db(failedStream).collection('restore_status').findOne({_id:'main'})).status,'failed');assert(await client.db(failedStream).collection('beers').countDocuments()>0);
  process.env.MONGODB_DB=failedStream;await assert.rejects(()=>getDb(),/恢复尚未验证/);process.env.MONGODB_DB=source;
  const cli = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/restore.mjs', '--file', path, '--target', cliTarget], {encoding: 'utf8', env: process.env});
  assert.equal(cli.status, 0, cli.stderr); assert.match(cli.stdout, /restored/);

  process.env.MONGODB_DB = target;
  const restoredOrderingActor=await resolveUser(restored,await restored.collection('users').findOne({_id:orderingActor.id}));
  const replayed=(await changeTableOrder(restoredOrderingActor,orderCancel)).order;
  assert.deepEqual(replayed,tableClosed);
  assert.equal(await restored.collection('table_order_requests').countDocuments(),4);
  assert.equal((await restored.collection('table_order_tables').findOne({_id:tableId})).activeId,tableActive.id);
  await assert.rejects(()=>changeTableOrder(restoredOrderingActor,{...orderCancel,quantity:2}),/同一提交编号/);
  assert.equal((await restored.collection('table_orders').findOne({_id:tableClosed.id})).totalCents,9300);
  console.log('PASS: table order catalog/group identities, same-price member SKUs, active table and closed receipt, partial cancellation, split amounts and unconfirmed payment round-trip; restored retry receipts prevent duplicate cancellation.');
  assert.equal(await actor(new Request('http://localhost/', {headers: {Cookie: 'taproom_session=' + oldToken}})), null);
  assert.equal(verifyPassword(password, (await restored.collection('users').findOne({_id: 'admin'})).passwordHash), true);
  const auth = await import('../app/api/auth/route.ts');
  const login = username => auth.POST(new NextRequest('http://localhost:3000/api/auth', {method: 'POST', headers: {Origin: 'http://localhost:3000', Host: 'localhost:3000', 'Content-Type': 'application/json'}, body: JSON.stringify({action: 'login', username, password})}));
  assert.equal((await login('restore-staff')).status, 401);
  const loggedIn = await login('restore-admin'); assert.equal(loggedIn.status, 200);
  const cookie = loggedIn.headers.get('set-cookie').split(';')[0];
  const storeApi = await import('../app/api/store/route.ts');
  assert.equal((await storeApi.GET(new Request('http://localhost:3000/api/store', {headers: {Cookie: cookie}}))).status, 200);
  snapshot = await readStore('admin'); assert.deepEqual(snapshot.state, state);
  const date = now.slice(0, 10), key = randomUUID();
  const receipt = {type: 'receive', revision: snapshot.revision, payload: {beerId: 'fixed-normal', liters: 20, count: 1, slot: '', produced: date, arrived: date, expires: '2099-01-01', correctionReason: '恢复演练'}};
  const post = () => storeApi.POST(new NextRequest('http://localhost:3000/api/store', {method: 'POST', headers: {Origin: 'http://localhost:3000', Host: 'localhost:3000', Cookie: cookie, 'Idempotency-Key': key}, body: JSON.stringify(receipt)}));
  const first = await post(); assert.equal(first.status, 200); const firstResult = await first.json();
  assert.deepEqual(firstResult.result.ids, ['K-' + String(state.nextKeg).padStart(6, '0')]);
  const repeated = await post(); assert.equal(repeated.status, 200); assert.deepEqual((await repeated.json()).result, firstResult.result);
  assert.equal((await readStore('admin')).state.kegs.length, state.kegs.length + 1);
  const after = await readStore('admin'); assert.equal(await saveStore(after.state, snapshot.revision), null);
  // Original source content is still untouched after restore and post-restore operations.
  for (const name of backupCollections) assert.deepEqual(await db.collection(name).find({}).sort({_id: 1}).toArray(), await client.db(cliTarget).collection(name).find({}).sort({_id:1}).toArray());
  const orphanId=new BSON.ObjectId(),stagedId=new BSON.ObjectId();
  await db.collection('catalog_file_data.files').insertOne({_id:stagedId,length:1,chunkSize:1});
  await db.collection('catalog_file_data.chunks').insertMany([{_id:new BSON.ObjectId(),files_id:stagedId,n:0,data:new BSON.Binary(Buffer.from('a'))},{_id:new BSON.ObjectId(),files_id:orphanId,n:0,data:new BSON.Binary(Buffer.from('b'))}]);
  const filtered=await captureBackup(db,client);assert.equal(filtered.manifest.counts['catalog_file_data.files'],payload.manifest.counts['catalog_file_data.files']);assert.equal(filtered.manifest.counts['catalog_file_data.chunks'],payload.manifest.counts['catalog_file_data.chunks']);await writeBackup(filtered,directory);
  console.log(`PASS: all ${backupCollections.length} collections including private purchase-source originals, permission templates/audit, GridFS images, library originals/text and legacy BSON attachments round-trip, unique/TTL indexes, SHA-256 rejection, existing/source DB protection, atomic rollback, concurrent restore, v1 and CLI restore.`);
  console.log('PASS: transactional employee feedback, automatic/human/status replies with source, exact PNG screenshot bytes and SHA-256, per-user read/unread notification state and feedback audit round-trip through v3 restore.');
  console.log('PASS: lifecycle pricing/cup mapping, same-ID beer confirmation, three immutable preparation versions, exact template snapshot, PNG/PSD final bytes and SHA-256, unique indexes and pre-lifecycle backup compatibility.');
  console.log('PASS: Feishu approval sources, two immutable form versions, exact image/PDF originals and digests, failed attachment markers, original-version order links and historical missing-collection compatibility.');
  console.log('PASS: supplier member/login indexes, per-supplier library/product original, catalog demand snapshot/scope indexes, confirmed source-item/purchase links and pending preparation task round-trip exactly; all original 48 business collections including frozen settlement/proof records contain related data.');
  console.log('PASS: restored customized role, template version, personal allow/deny and permission version retain effective access; complete permission audit survives restoration.');
  console.log('PASS: restored admin login, disabled staff rejection, old session rejection, inventory read/write, next keg IDs, idempotency and revision protection; source unchanged.');
  console.log('PASS: v3 isolated failed-restore marker, legacy atomic rollback unchanged, and unpublished/orphan GridFS blocks excluded without blocking a valid business backup.');
} finally {
  // Delete only the random databases created by this test, never the configured business DB.
  for (const name of databases) await client.db(name).dropDatabase();
  await client.close(); await rm(directory, {recursive: true, force: true});
}
