import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BSON} from 'mongodb';
import {initial} from '../lib/domain.ts';
import {parsePurchaseDocumentDraft} from '../lib/purchase-document.ts';
import {backupCollections,backupSessionCollections,backupExcludedCollections,validateBackup,captureBackup,writeBackup,readBackup} from '../scripts/backup-store.mjs';

const clone=value=>BSON.EJSON.parse(BSON.EJSON.stringify(value));
const hash=value=>createHash('sha256').update(value).digest('hex');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const now=new Date('2026-10-27T09:00:00.000Z');
function fixture(){
  const state=initial('admin'),collections=Object.fromEntries(backupCollections.map(name=>[name,[]]));
  collections.store_meta=[{_id:'main',owner:'admin',revision:0,nextKeg:1}];
  collections.users=[{_id:'admin',username:'backup-test-owner',role:'admin',passwordHash:'a'.repeat(32)+':'+'b'.repeat(128)}];
  collections.beers=state.beers.map(beer=>({...beer,_id:beer.id}));
  collections.suppliers=[{_id:'supplier-one',name:'合成供应商',beerIds:[],status:'active',version:1}];
  collections.supplier_accounts=[{_id:'supplier-one',supplierId:'supplier-one',realm:'supplier',passwordHash:'supplier-scrypt-v1$'+'a'.repeat(32)+'$'+'b'.repeat(128),passwordVersion:1,version:1,disabled:false,mustChangePassword:true,createdAt:now,createdBy:'admin',updatedAt:now,updatedBy:'admin'}];
  collections.supplier_intake_files=[{_id:'supplier-file-'+hash('supplier-one:purchase-order:'+hash(png)),supplierId:'supplier-one',kind:'purchase-order',name:'合成订购单.png',type:'image/png',size:png.length,sha256:hash(png),dataBase64:png.toString('base64'),createdAt:now,createdBy:'supplier-one'}];
  collections.supplier_intake_submissions=[{_id:'supplier-submission-fixture',supplierId:'supplier-one',realm:'supplier',supplierNameSnapshot:'合成供应商',version:1,idempotencyKey:'synthetic-request',fingerprint:hash('synthetic-intake'),status:'pending_review',createdAt:now,updatedAt:now,createdBy:'supplier-one',documentIds:[collections.supplier_intake_files[0]._id],documentNumber:'合成订购单',recognitionSnapshots:[],items:[{fields:{beerName:'合成酒款',brewery:'合成酒厂',supplierName:'合成供应商',contactName:'合成联系人',contactPhone:'13800000000',attachments:[]},materialPermissionConfirmed:false}]}];
  const fileHash=hash(png),invoiceId=hash(JSON.stringify(['supplier-one',fileHash])),proofId='synthetic-proof',paymentId='synthetic-payment';
  collections.booking_payment_files=[{_id:fileHash,dataBase64:png.toString('base64')}];
  collections.booking_payment_invoices=[{_id:invoiceId,supplierId:'supplier-one',sha256:fileHash,createdBy:'admin',rows:[],payments:[{id:paymentId,proofId}]}];
  collections.booking_payment_proofs=[{_id:proofId,invoiceId,paymentId,dataBase64:png.toString('base64'),sha256:hash(JSON.stringify(png.toString('base64')))}];
  return {format:'taproom-mongo-backup-v1',database:'synthetic-supplier-backup',at:now,collections};
}
function rejected(mutator,expression){const backup=fixture();mutator(backup.collections);assert.throws(()=>validateBackup(backup),expression);}

test('supplier accounts, private originals and collected sources are business data; all sessions remain excluded',()=>{
  const result=validateBackup(fixture());
  for(const name of ['supplier_accounts','supplier_intake_submissions','supplier_intake_files'])assert.equal(result.counts[name],1);
  for(const name of ['booking_payment_files','booking_payment_proofs','booking_payment_invoices'])assert.equal(result.counts[name],1);
  rejected(c=>{c.booking_payment_files=[];},/付款单供应商、原件或归属无效/);
  rejected(c=>{c.booking_payment_proofs=[];},/实付记录缺少相应水单/);
  assert(backupCollections.includes('succession_plans'));
 assert(backupCollections.includes('supplier_purchase_demands'));
 assert.equal(backupCollections.length,66);assert(backupCollections.includes('purchase_order_originals'));assert(backupCollections.includes('purchase_order_trash'));
assert.equal(new Set(backupCollections).size,backupCollections.length);
  for(const name of ['supplier_library','supplier_preparation_tasks'])assert(backupCollections.includes(name));
  for(const name of ['supplier_auth_sessions','supplier_login_attempts']){
    assert(backupSessionCollections.includes(name));assert(backupExcludedCollections.includes(name));assert(!backupCollections.includes(name));
    rejected(c=>{c[name]=[];},/未知集合|登录会话/);
  }
});

test('historical forty-collection JSON files are accepted with explicit empty supplier data',()=>{
  const backup=fixture();
  for(const name of ['supplier_accounts','supplier_intake_submissions','supplier_intake_files'])delete backup.collections[name];
  const result=validateBackup(backup);
  assert.deepEqual(result.missing,['supplier_accounts','supplier_intake_submissions','supplier_intake_files']);
  assert.equal(result.counts.supplier_accounts,0);assert.equal(result.counts.supplier_intake_files,0);
});

test('external accounts cannot restore into internal users or refer to missing suppliers',()=>{
  rejected(c=>{c.supplier_accounts[0].realm='internal';},/供应商账号身份/);
  rejected(c=>{c.supplier_accounts[0].supplierId='missing';},/主档引用/);
  rejected(c=>{c.supplier_accounts[0].passwordHash=c.users[0].passwordHash;},/专属密码散列/);
  rejected(c=>{c.supplier_accounts[0].role='admin';},/内部员工身份或权限/);
  rejected(c=>{c.supplier_accounts[0].permissions=['inventory.view'];},/内部员工身份或权限/);
  rejected(c=>{c.users.push({...c.supplier_accounts[0],_id:'malicious',username:'malicious',role:'admin',passwordHash:c.users[0].passwordHash});},/账号资料无效/);
  rejected(c=>{c.users[0].passwordHash=c.supplier_accounts[0].passwordHash;},/账号密码散列/);
  rejected(c=>{c.supplier_accounts[0].mustChangePassword='false';},/版本或状态/);
});

test('supplier source identity never restores an internal execution command',()=>{
  rejected(c=>{c.supplier_intake_submissions[0].realm='internal';},/提交资料身份/);
  rejected(c=>{c.supplier_intake_submissions[0].supplierId='missing';},/提交资料身份/);
  rejected(c=>{c.supplier_intake_submissions[0].commands=[{type:'receive'}];},/内部执行命令/);
});

test('private originals require canonical Base64, exact byte length, digest, type and supplier ownership',()=>{
  rejected(c=>{c.supplier_intake_files[0].dataBase64+='\n';},/原件长度、编码或摘要/);
  rejected(c=>{c.supplier_intake_files[0].sha256='a'.repeat(64);},/原件长度、编码或摘要/);
  rejected(c=>{c.supplier_intake_files[0].size=9*1024*1024;},/原件长度、编码或摘要/);
  rejected(c=>{c.supplier_intake_files[0].type='application/pdf';},/附件类型/);
  rejected(c=>{c.supplier_intake_files[0].createdBy='another-supplier';},/附件身份/);
  rejected(c=>{c.supplier_intake_files[0].supplierId='missing';c.supplier_intake_files[0].createdBy='missing';},/不存在的供应商账号/);
  rejected(c=>{c.supplier_intake_files[0].publicUrl='https://example.invalid/private.png';},/附件身份/);
});

test('submitted document, material and recognition snapshots preserve the same supplier boundary',()=>{
  rejected(c=>{c.supplier_intake_submissions[0].documentIds=['supplier-file-'+hash('missing')];},/原单引用跨主体、缺失或类型/);
  rejected(c=>{c.supplier_intake_files[0].kind='product-image';},/原单引用跨主体、缺失或类型/);
  rejected(c=>{c.supplier_intake_submissions[0].items[0].fields.salePrice='99';},/资料字段无效/);
  rejected(c=>{c.supplier_intake_submissions[0].items[0].fields.attachments=[{id:'supplier-file-'+hash('missing'),name:'x.png',type:'image/png',size:12}];c.supplier_intake_submissions[0].items[0].materialPermissionConfirmed=true;},/图片引用跨主体、缺失或元数据/);
  const candidate={purchaseDocument:parsePurchaseDocumentDraft({classification:'purchase',documentType:'purchase-order',supplierName:'合成供应商',orderNumber:'合成单',rows:[{name:'合成酒款',brewery:'合成酒厂',productVersion:'2024',packageSpec:'钢桶',milliliters:'20000',count:'1',purchasePrice:'680',priceBasis:'per-keg',packaging:'keg'}],hasUnallocatedDiscount:false}),text:'合成识别候选',reviewSource:'structured_candidate'};
  const backup=fixture(),file=backup.collections.supplier_intake_files[0],submission=backup.collections.supplier_intake_submissions[0];
  file.recognition={...candidate,recognizedAt:now};submission.recognitionSnapshots=[{fileId:file._id,result:candidate,recognizedAt:now}];
  validateBackup(backup);
  const foreign=clone(backup);foreign.collections.supplier_intake_submissions[0].recognitionSnapshots[0].fileId='supplier-file-'+hash('foreign');assert.throws(()=>validateBackup(foreign),/识别快照引用/);
  const executable=clone(backup);executable.collections.supplier_intake_submissions[0].recognitionSnapshots[0].result.purchaseDocument.commands=[];assert.throws(()=>validateBackup(executable),/识别候选格式/);
  const wrongRow=clone(backup);wrongRow.collections.supplier_intake_submissions[0].recognitionSnapshots[0].result.purchaseDocument.rows[0].id='foreign-row';assert.throws(()=>validateBackup(wrongRow),/识别候选格式/);
  rejected(c=>{c.supplier_intake_submissions[0].review={by:'missing',at:now,decision:'accepted'};},/内部审核身份/);
  rejected(c=>{c.supplier_intake_submissions[0].review={by:'admin',at:now,decision:'accepted',adoptedItems:[{index:0,beerId:'missing',fields:['beerName']}]};},/采纳酒款或字段引用/);
});

test('internal review keeps explicit master references and optional hash-only request provenance',()=>{
  const backup=fixture(),submission=backup.collections.supplier_intake_submissions[0];
  submission.status='accepted';submission.version=2;
  submission.review={by:'admin',at:now,decision:'accept',adoptedItems:[{index:0,beerId:'fixed-normal',fields:['beerName']}],purchaseSourceIds:[]};
  validateBackup(backup); // Earlier staged records can omit the new review hashes.
  Object.assign(submission.review,{keyHash:hash('synthetic-review-key'),fingerprint:hash('synthetic-review')});validateBackup(backup);
  const invalidHash=clone(backup);invalidHash.collections.supplier_intake_submissions[0].review.keyHash='not-a-digest';assert.throws(()=>validateBackup(invalidHash),/审核请求指纹/);
  const missingPurchase=clone(backup);missingPurchase.collections.supplier_intake_submissions[0].review.purchaseSourceIds=[hash('missing-source')];assert.throws(()=>validateBackup(missingPurchase),/采购来源引用/);
  const repeated=clone(backup);repeated.collections.supplier_intake_submissions.push({...clone(submission),_id:'another-source'});assert.throws(()=>validateBackup(repeated),/提交请求重复/);
});

test('streaming capture preserves exact supplier source bytes and never reads supplier sessions',async()=>{
  const documents=fixture().collections,readCollections=[];
  const db={databaseName:'synthetic-supplier-stream',listCollections:()=>({toArray:async()=>[...backupCollections,...backupExcludedCollections].map(name=>({name}))}),collection:name=>({find:()=>({sort:()=>({async *[Symbol.asyncIterator](){readCollections.push(name);yield* documents[name];},toArray(){throw Error('Do not materialize cursor arrays');}})})})};
  const client={startSession:()=>({withTransaction:fn=>fn(),endSession:async()=>{}})};
  const directory=await mkdtemp(join(tmpdir(),'supplier-backup-'));
  try{
    const captured=await captureBackup(db,client);
    const path=await writeBackup(captured,directory),decoded=await readBackup(path);
    for(const name of ['booking_payment_files','booking_payment_proofs','booking_payment_invoices'])assert.equal(decoded.summary.counts[name],1);
    assert.equal(decoded.summary.counts.supplier_intake_files,1);
    assert.equal(decoded.summary.counts.supplier_accounts,1);
    assert.equal(decoded.summary.counts.supplier_intake_submissions,1);
    assert.deepEqual(readCollections,[...backupCollections]);
    assert(!readCollections.includes('supplier_auth_sessions'));assert(!readCollections.includes('supplier_login_attempts'));
  }finally{await rm(directory,{recursive:true,force:true});}
});


test('multiple supplier members preserve roles, own avatars and enterprise logo with member audit references',()=>{
 const backup=fixture(),c=backup.collections,first=c.supplier_accounts[0];
 const image={type:'image/png',dataBase64:png.toString('base64'),sha256:hash(png),size:png.length,version:1,updatedAt:now};
 c.suppliers[0].logo=image;first.avatar=image;
 c.supplier_accounts.push({...first,_id:'supplier-member-two',loginName:'member.two',loginKey:'member.two',displayName:'合成运营',supplierRole:'operator',createdBy:first._id,updatedBy:first._id,passwordChangedBy:'supplier-member-two'});
 assert.equal(validateBackup(backup).counts.supplier_accounts,2);
 const foreign=clone(backup);foreign.collections.suppliers.push({_id:'supplier-other',name:'Other',beerIds:[],status:'active',version:1});foreign.collections.supplier_accounts[1].supplierId='supplier-other';assert.throws(()=>validateBackup(foreign),/创建人/);
 const duplicate=clone(backup);duplicate.collections.supplier_accounts.push({...duplicate.collections.supplier_accounts[1],_id:'member-three'});assert.throws(()=>validateBackup(duplicate),/登录账号无效或重复/);
 const corrupt=clone(backup);corrupt.collections.suppliers[0].logo.sha256='a'.repeat(64);assert.throws(()=>validateBackup(corrupt),/Logo完整性/);
});

function libraryFixture(confirmation='source-row-auto-associated'){
 const backup=fixture(),c=backup.collections,sourceHash=hash('synthetic-workbook');
 const file={...c.supplier_intake_files[0],_id:'supplier-file-'+hash('supplier-one:product-image:'+hash(png)),kind:'product-image',name:'合成酒标.png'};
 c.supplier_intake_files.push(file);
 c.supplier_library=[{_id:'supplier-library-synthetic-auto',supplierId:'supplier-one',version:1,fields:{supplierName:'合成供应商',beerName:'合成报价酒款',liters:'20',quotedPrice:'630.00',quoteCurrency:'CNY',quoteBasis:'原表明确单桶报价',quoteSource:'单桶价格630',attachments:[{id:file._id,name:file.name,type:file.type,size:file.size}]},createdAt:now,updatedAt:now,createdBy:'supplier-one',sourceImages:[{attachmentId:file._id,sourceImageId:'source-image-1',sourceHash,sheet:'合成报价表',row:2,confirmation}],...(confirmation==='source-row-auto-associated'?{importSource:{sourceHash,rowIds:['s1:r2']}}:{})}];
 return backup;
}

test('supplier library backups preserve automatic source-row images and historical manual provenance',()=>{
 for(const confirmation of ['source-row-auto-associated','user-reviewed'])assert.equal(validateBackup(libraryFixture(confirmation)).counts.supplier_library,1);
 const mixed=libraryFixture(),row=mixed.collections.supplier_library[0];row.sourceImages.push({...row.sourceImages[0],sourceImageId:'historical-manual-image',sourceHash:hash('older-manual-source'),sheet:'旧人工表',row:10,confirmation:'user-reviewed'});validateBackup(mixed);
 for(const mutate of [row=>{delete row.importSource;},row=>{row.importSource.sourceHash='bad';},row=>{row.importSource.rowIds=[];},row=>{row.importSource.rowIds=['s1:r2','s1:r2'];},row=>{row.importSource.rowIds=['s1:r2','s1:r3'];},row=>{row.importSource.rowIds=['s0:r2'];},row=>{row.importSource.rowIds=['s1:r0'];},row=>{row.importSource.rowIds=['row-2'];},row=>{row.importSource.extra='unexpected';},row=>{row.sourceImages[0].sourceHash=hash('another-workbook');},row=>{row.sourceImages[0].row=3;},row=>{row.sourceImages[0].sheet='';},row=>{row.sourceImages[0].confirmation='auto';},row=>{row.sourceImages.push({...row.sourceImages[0],sourceImageId:'another-image',sheet:'不同工作表'});},row=>{row.sourceImages.push({...row.sourceImages[0]});}]){
  const invalid=libraryFixture();mutate(invalid.collections.supplier_library[0]);assert.throws(()=>validateBackup(invalid),/导入来源|自动关联|图片来源/);
 }
 const foreign=libraryFixture();foreign.collections.supplier_library[0].supplierId='missing';assert.throws(()=>validateBackup(foreign),/主体/);
});

test('streaming backup round-trip validates automatic image and import provenance without sessions',async()=>{
 const documents=libraryFixture().collections,readCollections=[];
 const db={databaseName:'synthetic-auto-library-backup',listCollections:()=>({toArray:async()=>[...backupCollections,...backupExcludedCollections].map(name=>({name}))}),collection:name=>({find:()=>({sort:()=>({async *[Symbol.asyncIterator](){readCollections.push(name);yield* documents[name];}})})})};
 const client={startSession:()=>({withTransaction:fn=>fn(),endSession:async()=>{}})};
 const directory=await mkdtemp(join(tmpdir(),'supplier-auto-library-backup-'));
 try{
  const captured=await captureBackup(db,client),file=await writeBackup(captured,directory),decoded=await readBackup(file);
  assert.equal(decoded.summary.counts.supplier_library,1);assert.equal(decoded.summary.counts.supplier_intake_files,2);assert.deepEqual(readCollections,[...backupCollections]);
 }finally{await rm(directory,{recursive:true,force:true});}
});
