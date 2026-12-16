import {optionalBeerBoard} from '../lib/beer-board.ts';
import {createHash, randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BSON} from 'mongodb';
import {slots, successionSlot, validate} from '../lib/domain.ts';
import {purchaseOrders} from '../lib/purchase-orders.ts';
import {createIndexes,createObservationTtlIndex} from './mongo.mjs';
import {validObservationDocument,validObservationSettingsDocument} from '../lib/operations-observation-db.ts';
import {preparationKey,preparationPayload} from '../lib/preparation-validation.ts';
import {parsePurchaseDocumentDraft} from '../lib/purchase-document.ts';
import {validateSupplierFields,validateSupplierOrderFields,SUPPLIER_ALLOWED_FIELDS,validateOrderMaterialPermission} from '../lib/supplier-intake-contract.mjs';
import {validStoredPurchaseDemand} from '../lib/purchase-demands-contract.mjs';
import {isStreamBackup,captureStreamBackup,readStreamBackup,writeStreamBackup,restoreStreamBackup,streamFormat} from './backup-stream.mjs';

const {EJSON} = BSON;
const feedbackCollections = ['employee_feedback', 'employee_feedback_replies', 'employee_feedback_attachments', 'employee_feedback_notifications'];
const lifecycleCollections=['lifecycle_plans','lifecycle_versions','lifecycle_assets','lifecycle_asset_data.files','lifecycle_asset_data.chunks'];
const feishuCollections=['feishu_approval_sources','feishu_approval_versions'];
const preparationCollections=['preparation_drafts','preparation_sync_status'];
const supplierCollections=['supplier_accounts','supplier_intake_submissions','supplier_intake_files','supplier_library','supplier_preparation_tasks'];
const youzanReportCollections=['youzan_report_days','youzan_report_orders'];
const dailyNotificationCollections=['daily_report_settings','daily_report_deliveries'];
const bookingCollections=['booking_payment_invoices','booking_payment_files','booking_payment_proofs'];
const observationCollections=['operations_observation_events','operations_observation_settings'];
const tableOrderCollections = ['table_order_tables','table_orders','table_order_requests','table_order_products','table_order_groups'];
export const backupCollections = Object.freeze([
  'store_meta', 'beers', 'kegs', 'tap_sessions', 'keg_events', 'daily_reports',
  'stocktakes', 'idempotency_requests', 'users', 'suppliers', 'beer_images',
  'catalog_research', 'catalog_cups',
  'beer_image_files.files', 'beer_image_files.chunks', 'catalog_search_drafts',
  'catalog_options', 'catalog_files', 'catalog_hidden_beers', 'catalog_deleted_rows',
  'catalog_file_data.files', 'catalog_file_data.chunks', 'catalog_file_text',
  'permission_templates', 'permission_audit',
  ...feedbackCollections,
  'purchases', 'purchase_import_sources',
  ...lifecycleCollections,
  ...feishuCollections,
  ...preparationCollections,
  ...supplierCollections,
  'supplier_settlements', 'supplier_purchase_demands', 'succession_plans', 'supplier_direct_logistics',
  ...observationCollections, ...bookingCollections, ...dailyNotificationCollections, ...youzanReportCollections, 'youzan_sales_records', ...tableOrderCollections, 'purchase_order_trash', 'purchase_order_originals',
]);
// This development-only marker belongs to the isolated runtime, never restored business data.
export const backupSessionCollections=Object.freeze(['auth_sessions','login_attempts','supplier_auth_sessions','supplier_login_attempts']);
export const backupExcludedCollections=Object.freeze([...backupSessionCollections,'restore_status','v084_development_ownership','feishu_payment_comment_schedule','youzan_sync_locks','youzan_sync_schedule']);
const optionalLegacyCollections = new Set(backupCollections.slice(11));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function requireValue(condition, message) { if (!condition) throw Error(message); }
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
}
function canonical(value) { return JSON.stringify(sorted(EJSON.serialize(value, {relaxed: false}))); }
function ordered(docs) {
  return [...docs].sort((a, b) => {
    const left = canonical(a._id), right = canonical(b._id);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}
function checksum(payload) {
  const collections = Object.fromEntries(Object.keys(payload.collections).map(name => [name, ordered(payload.collections[name])]));
  return createHash('sha256').update(canonical({
    format: payload.format, at: payload.at, database: payload.database, collections,
    counts: payload.manifest.counts,
  })).digest('hex');
}

const sha256 = value => createHash('sha256').update(value).digest('hex');
const sha256Value = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isoTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const limitedText = (value, maximum = 500, allowEmpty = false) => typeof value === 'string' && value.length <= maximum && (allowEmpty || value.length > 0);
function exactKeys(value, allowed) { return object(value) && Object.keys(value).every(key => allowed.includes(key)); }
function inspectSupplierRecognition(recognition){
  requireValue(exactKeys(recognition,['purchaseDocument','text','reviewSource','recognizedAt'])&&recognition.reviewSource==='structured_candidate'&&limitedText(recognition.text,160000,true)&&recognition.recognizedAt instanceof Date&&Number.isFinite(recognition.recognizedAt.getTime()),'供应商原单识别候选档案无效');
  try{
    const document=recognition.purchaseDocument;requireValue(object(document)&&Array.isArray(document.rows),'供应商原单识别候选格式无效');
    // The parser creates row IDs on output and deliberately forbids IDs on input.
    const rows=document.rows.map((row,index)=>{requireValue(object(row)&&row.id===`document-row-${index+1}`,'供应商原单识别候选行身份无效');const {id,...input}=row;return input;});
    requireValue(canonical(parsePurchaseDocumentDraft({...document,rows}))===canonical(document),'供应商原单识别候选格式无效');
  }catch{throw Error('供应商原单识别候选格式无效');}
}
function inspectSupplierIntakeFile(file,compact=false){
  requireValue(exactKeys(file,['_id','supplierId','kind','name','type','size','sha256','dataBase64','createdAt','createdBy','uploadedBy','recognition',...(compact?['verifiedSize','verifiedSha256']:[])])&&typeof file._id==='string'&&/^supplier-file-[a-f0-9]{64}$/.test(file._id)&&limitedText(file.supplierId,200)&&file.createdBy===file.supplierId,'供应商私有附件身份无效');
  requireValue(['purchase-order','product-image'].includes(file.kind)&&limitedText(file.name,240)&&!/[\u0000-\u001f\u007f/\\]/.test(file.name)&&['image/jpeg','image/png','image/webp'].includes(file.type)&&file.createdAt instanceof Date&&Number.isFinite(file.createdAt.getTime()),'供应商私有附件类型或档案无效');
  const bytes=compact?null:typeof file.dataBase64==='string'&&file.dataBase64.length<=11184812?Buffer.from(file.dataBase64,'base64'):null;
  const size=compact?file.verifiedSize:bytes?.length,digest=compact?file.verifiedSha256:bytes?sha256(bytes):'';
  const maxBytes=file.kind==='purchase-order'?5*1024*1024:8*1024*1024;
  requireValue(Number.isSafeInteger(file.size)&&file.size>0&&file.size<=maxBytes&&file.size===size&&sha256Value(file.sha256)&&file.sha256===digest&&(compact||bytes.toString('base64')===file.dataBase64),'供应商私有附件原件长度、编码或摘要无效');
  if(file.recognition!==undefined){requireValue(file.kind==='purchase-order','供应商原单识别不能引用产品图片');inspectSupplierRecognition(file.recognition);}
  const {dataBase64,...metadata}=file;
  return {...metadata,verifiedSize:size,verifiedSha256:digest};
}
function inspectOrderOriginal(image){
  const {dataBase64,...metadata}=image;
  requireValue(typeof dataBase64==='string'&&dataBase64.length>0&&dataBase64.length<=6990508,'订购原图长度无效');
  const bytes=Buffer.from(dataBase64,'base64');
  requireValue(bytes.length<=5*1024*1024&&bytes.toString('base64')===dataBase64&&sha256(bytes)===image.sha256,'订购原图编码或摘要校验失败');
  return metadata;
}
function inspectFeishuVersion(version, compact = false) {
  requireValue(exactKeys(version,['_id','sourceId','fingerprint','fields','files','warnings','createdAt','createdBy',...(compact?['verifiedFingerprint']:[])]) && Array.isArray(version.fields) && version.fields.length <= 200 && Array.isArray(version.files) && Array.isArray(version.warnings) && version.warnings.length <= 40 && version.warnings.every(value=>typeof value==='string'), '备份飞书审批版本字段或警告无效');
  let textLength = 0, totalSize = 0;
  const ids = new Set(), files = [];
  for (const field of version.fields) {
    requireValue(exactKeys(field,['id','name','type','text']) && ['id','name','type'].every(key=>limitedText(field[key],500,true)) && typeof field.text==='string', '备份飞书审批表单字段无效');
    textLength += field.text.length;
  }
  requireValue(textLength <= 160000, '备份飞书审批表单文字过长');
  for (const file of version.files) {
    requireValue(exactKeys(file,['id','name','mimeType','size','sha256','status','dataBase64','message','paymentComment',...(compact?['verifiedSize','verifiedSha256']:[])]) && limitedText(file.id) && limitedText(file.name) && !ids.has(file.id) && (file.paymentComment===undefined||file.paymentComment===true), '备份飞书审批附件身份无效');
    ids.add(file.id);
    const {dataBase64,...metadata}=file;
    if (file.status==='saved') {
      const bytes=compact?null:typeof dataBase64==='string'&&dataBase64.length<=6990508?Buffer.from(dataBase64,'base64'):null;
      const size=compact?file.verifiedSize:bytes?.length, digest=compact?file.verifiedSha256:bytes?sha256(bytes):'';
      requireValue(['image/png','image/jpeg','image/webp','application/pdf'].includes(file.mimeType) && Number.isSafeInteger(file.size) && file.size>0 && file.size<=5*1024*1024 && file.size===size && sha256Value(file.sha256) && file.sha256===digest && (compact||bytes.toString('base64')===dataBase64), '备份飞书审批附件原件长度或摘要无效');
      totalSize += file.size;
      files.push({...metadata,verifiedSize:size,verifiedSha256:digest});
    } else {
      requireValue(file.status==='failed' && file.size===0 && file.mimeType==='' && file.sha256==='' && dataBase64===undefined && limitedText(file.message,2000) && !/https?:\/\/|bearer\s|(?:access_token|app_secret|authorization)\s*[:=]/i.test(file.message), '备份飞书审批失败附件标记无效');
      files.push(metadata);
    }
  }
  requireValue(totalSize <= 8*1024*1024, '备份飞书审批附件总大小超限');
  const fingerprint=compact?version.verifiedFingerprint:sha256(JSON.stringify({fields:version.fields,files:version.files,warnings:version.warnings}));
  requireValue(sha256Value(version.fingerprint) && fingerprint===version.fingerprint && sha256Value(version.sourceId) && version._id===sha256(version.sourceId+':'+version.fingerprint), '备份飞书审批历史版本摘要无效');
  return {...version,files,verifiedFingerprint:fingerprint};
}

// A snapshot transaction covers every business collection; sessions are intentionally excluded.
export async function captureBackup(db, client) {
  return captureStreamBackup(db,client,streamHelpers());
}

export async function writeBackup(payload, directory = 'backups') {
  if(isStreamBackup(payload))return writeStreamBackup(payload,directory,streamHelpers());
  validateBackup(payload);
  await mkdir(directory, {recursive: true, mode: 0o700});
  const path = join(directory, new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID() + '.json');
  await writeFile(path, EJSON.stringify(payload, null, 2, {relaxed: false}), {mode: 0o600, flag: 'wx'});
  return path;
}

export async function readBackup(path) {
  // Probe a bounded prefix. A v3 archive is never read into one string.
  const {open}=await import('node:fs/promises');let file;
  try{file=await open(path,'r');const prefix=Buffer.alloc(4096),read=await file.read(prefix,0,prefix.length,0);let header;try{header=JSON.parse(prefix.subarray(0,read.bytesRead).toString('utf8').split('\n')[0]);}catch{}if(header?.format===streamFormat)return await readStreamBackup(path,streamHelpers());}
  catch(error){if(error instanceof Error&&error.message.startsWith('备份'))throw error;throw Error('备份无法读取或不是有效的 MongoDB EJSON 文件');}
  finally{await file?.close();}
  let payload;
  try { payload = EJSON.parse(await readFile(path, 'utf8')); }
  catch { throw Error('备份无法读取或不是有效的 MongoDB EJSON 文件'); }
  validateBackup(payload);
  return payload;
}

export function validateBackup(payload) {
  if(isStreamBackup(payload))return payload.summary;
  requireValue(object(payload), '备份格式错误');
  const legacy = payload.format === 'taproom-mongo-backup-v1';
  requireValue(legacy || payload.format === 'taproom-mongo-backup-v2', '不支持的备份版本');
  requireValue(typeof payload.database === 'string' && payload.database.length > 0, '备份缺少来源数据库');
  requireValue(payload.at instanceof Date && Number.isFinite(payload.at.getTime()), '备份时间无效');
  requireValue(object(payload.collections), '备份缺少集合');
  requireValue(Object.keys(payload.collections).every(name => backupCollections.includes(name)), '备份包含未知集合或登录会话');
  const missing = [];
  for (const name of backupCollections) {
    if (!Object.hasOwn(payload.collections, name) && optionalLegacyCollections.has(name)) {
      missing.push(name);
      continue;
    }
    const docs = payload.collections[name];
    requireValue(Array.isArray(docs), '备份缺少或损坏集合：' + name);
    const ids = new Set();
    for (const doc of docs) {
      requireValue(object(doc) && (typeof doc._id === 'string' && doc._id.length > 0 || doc._id instanceof BSON.ObjectId && (name.startsWith('beer_image_files.')||name.startsWith('catalog_file_data.')||name.startsWith('lifecycle_asset_data.'))), '文档 ID 无效：' + name);
      const id = canonical(doc._id);
      requireValue(!ids.has(id), '文档 ID 重复：' + name);
      ids.add(id);
    }
  }
  if (!legacy) {
    requireValue(object(payload.manifest) && object(payload.manifest.counts), '备份缺少完整性清单');
    requireValue(Object.keys(payload.manifest.counts).length === Object.keys(payload.collections).length && Object.keys(payload.manifest.counts).every(name => Object.hasOwn(payload.collections, name)), '集合计数清单不完整');
    for (const name of Object.keys(payload.collections)) requireValue(payload.manifest.counts[name] === payload.collections[name].length, '集合计数不匹配：' + name);
    requireValue(typeof payload.manifest.sha256 === 'string' && payload.manifest.sha256 === checksum(payload), '备份 SHA-256 校验失败');
  }
  validateRelations(payload.collections);
  const beerIds = new Set(payload.collections.beers.map(doc => doc._id));
  const missingFixedIds = ['fixed-normal', 'fixed-chat', 'fixed-east', 'fixed-maao'].filter(id => !beerIds.has(id));
  return {legacy, missing, missingFixedIds, counts: Object.fromEntries(backupCollections.map(name => [name, payload.collections[name]?.length ?? 0]))};
}

function validateRelations(c,compact) {
  if(!compact)for(const event of c.operations_observation_events??[])requireValue(validObservationDocument(event),'运营观察事件无效');
  const observationSettings=c.operations_observation_settings??[];
  requireValue(observationSettings.length<=1&&observationSettings.every(validObservationSettingsDocument),'运营观察设置无效');
  const beers = new Map(c.beers.map(doc => [doc._id, doc]));
  const kegs = new Map(c.kegs.map(doc => [doc._id, doc]));
  const users = new Map(c.users.map(doc => [doc._id, doc]));
  const positions = new Set(slots.map(slot => slot.id));
  const meta = c.store_meta[0];
  requireValue(c.store_meta.length === 1 && meta._id === 'main', '备份必须包含唯一的门店状态');
  requireValue(Number.isSafeInteger(meta.revision) && meta.revision >= 0 && Number.isSafeInteger(meta.nextKeg) && meta.nextKeg >= 1, '门店版本或桶号序列无效');
  // Old data may identify a staff-role account as the owner. Preserve that
  // supported legacy-owner state; do not rewrite its role or lose its backup.
  // A supported isolated installation may use a stable administrator ID other
  // than "admin". Preserve it rather than inventing an account during backup.
  // Legacy installations with the original setup account remain compatible.
  const administratorPresent=users.has('admin')||c.users.some(user=>user.role==='admin'&&user.disabled!==true);
  requireValue(users.has(meta.owner) && administratorPresent, '门店所有者或管理员账号缺失');
  for (const name of ['beers', 'kegs', 'tap_sessions', 'keg_events', 'daily_reports', 'stocktakes']) {
    for (const doc of c[name]) requireValue(doc.id === doc._id, '业务 ID 与文档 ID 不一致：' + name);
  }
  const validateIdentityImage=image=>{if(image===undefined)return;requireValue(image&&typeof image==='object'&&!Array.isArray(image)&&exactKeys(image,['type','dataBase64','sha256','size','version','updatedAt'])&&image.type==='image/png'&&typeof image.dataBase64==='string'&&image.dataBase64.length<=2800000&&Number.isSafeInteger(image.version)&&image.version>=1&&image.updatedAt instanceof Date&&Number.isFinite(image.updatedAt.getTime()),'头像或Logo资料无效');const bytes=Buffer.from(image.dataBase64,'base64');requireValue(bytes.length===image.size&&bytes.length<=2*1024*1024&&bytes.toString('base64')===image.dataBase64&&createHash('sha256').update(bytes).digest('hex')===image.sha256&&bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(16)<=256&&bytes.readUInt32BE(20)>0&&bytes.readUInt32BE(20)<=256,'头像或Logo完整性或尺寸无效');};
  for(const supplier of c.suppliers)validateIdentityImage(supplier.logo);
  for (const user of c.users) {
    validateIdentityImage(user.avatar);
    requireValue(typeof user.username === 'string' && ['admin', 'staff'].includes(user.role)&&user.realm!=='supplier'&&user.accountType!=='supplier', '账号资料无效');
    if(user.accountType!==undefined)requireValue(['internal','developer'].includes(user.accountType),'账号分类无效');
    if(user.feedbackSupportLead!==undefined)requireValue(typeof user.feedbackSupportLead==='boolean','支持负责人授权标识无效');
    requireValue(typeof user.passwordHash === 'string' && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(user.passwordHash), '账号密码散列无效');
  }
  const validSupplierReporter=item=>{const source=item.source,member=(c.supplier_accounts??[]).find(a=>a._id===source?.memberId&&a.supplierId===source?.supplierId);return source?.realm==='supplier'&&!!member&&item.reporterId==='supplier:'+source.supplierId+':'+source.memberId;};
  const feedback = new Map((c.employee_feedback ?? []).map(doc => [doc._id, doc]));
  const screenshots = new Map((c.employee_feedback_attachments ?? []).map(doc => [doc.feedbackId, doc]));
  for (const item of feedback.values()) {
    requireValue((users.has(item.reporterId)||validSupplierReporter(item)) && Array.isArray(item.handlerUserIds) && item.handlerUserIds.every(id => users.has(id)), '备份反馈提交人或处理人引用无效');
    requireValue(['pending', 'processing', 'retest', 'resolved'].includes(item.status) && Number.isSafeInteger(item.version) && item.version >= 1, '备份反馈状态或版本无效');
    requireValue(typeof item.hasScreenshot === 'boolean' && item.hasScreenshot === screenshots.has(item._id), '备份反馈截图引用不一致');
  }
  // Historic developer replies/notifications remain valid after reassignment or revocation.
  // Current runtime access is checked from account classification, never these historical IDs.
  for (const reply of c.employee_feedback_replies ?? []) {
    const item = feedback.get(reply.feedbackId);
    requireValue(item && ['automatic', 'human', 'status'].includes(reply.kind) && (reply.actorId === null && reply.kind === 'automatic' || (users.has(reply.actorId)||reply.actorId===item.reporterId&&validSupplierReporter(item))), '备份反馈回复或处理人引用无效');
  }
  for (const file of c.employee_feedback_attachments ?? []) {
    requireValue(feedback.has(file.feedbackId) && file._id === file.feedbackId && file.mimeType === 'image/png', '备份反馈附件引用或类型无效');
    const size = compact ? file.size : file.data instanceof BSON.Binary ? file.data.length() : -1;
    const sha256 = compact ? file.verifiedSha256 : size >= 0 ? createHash('sha256').update(Buffer.from(file.data.buffer).subarray(0, size)).digest('hex') : '';
    requireValue(size > 0 && size <= 5 * 1024 * 1024 && /^[a-f0-9]{64}$/.test(file.sha256) && sha256 === file.sha256, '备份反馈附件长度或摘要无效');
  }
  for (const notification of c.employee_feedback_notifications ?? []) {
    const item = feedback.get(notification.feedbackId);
    requireValue(item && users.has(notification.recipientId), '备份反馈通知接收人引用无效');
  }
  let largestKeg = 0;
  for (const keg of c.kegs) {
    requireValue(beers.has(keg.beerId), '酒桶引用不存在的酒款');
    requireValue(keg.slot === '' || positions.has(keg.slot), '酒桶销售位无效');
    const number = /^K-(\d+)$/.exec(keg.id);
    requireValue(number && Number.isSafeInteger(Number(number[1])), '酒桶编号无效');
    largestKeg = Math.max(largestKeg, Number(number[1]));
  }
  requireValue(meta.nextKeg > largestKeg, '桶号序列会重复使用已有编号');
  for (const binding of c.tap_sessions) {
    const keg = kegs.get(binding.kegId);
    requireValue(keg && binding.beerId === keg.beerId && binding.sessionBeerId === keg.beerId, '酒头绑定引用不一致');
    requireValue(binding.active === !binding.end && typeof binding.paused === 'boolean', '酒头绑定状态无效');
    requireValue(Number.isInteger(binding.tap) && binding.tap >= 1 && binding.tap <= 20 && (binding.slot === '' || positions.has(binding.slot)), '酒头或销售位超出范围');
  }
  for(const purchase of c.purchases??[])requireValue(purchase.id===purchase._id,'业务 ID 与文档 ID 不一致：purchases');
  validate({boardSlotOrder:meta.boardSlotOrder,beers:c.beers, kegs: c.kegs, sessions: c.tap_sessions,purchases:c.purchases??[]});
  for (const supplier of c.suppliers) requireValue(Array.isArray(supplier.beerIds) && supplier.beerIds.every(id => beers.has(id)), '供应商酒款关联无效');
  const suppliers = new Set(c.suppliers.map(doc => doc._id));
  const supplierAccounts=new Map(),supplierAccountIds=new Set(),supplierLoginKeys=new Set(),allSupplierMembers=new Map((c.supplier_accounts??[]).map(account=>[account._id,account]));
  const memberOrInternal=(id,supplierId)=>users.has(id)||allSupplierMembers.get(id)?.supplierId===supplierId;
  for(const account of c.supplier_accounts??[]){
    requireValue(account.realm==='supplier'&&typeof account._id==='string'&&suppliers.has(account.supplierId)&&!supplierAccountIds.has(account._id),'供应商账号身份或主档引用无效');
    supplierAccountIds.add(account._id);supplierAccounts.set(account.supplierId,account);
    const legacy=account._id===account.supplierId&&account.loginName===undefined;
    requireValue(legacy||typeof account.loginName==='string'&&account.loginName.length>=1&&account.loginName.length<=200&&!/[\u0000-\u001f\u007f]/.test(account.loginName)&&account.loginName===account.loginName.normalize('NFC').trim()&&account.loginKey===account.loginName.toLocaleLowerCase('en-US')&&!supplierLoginKeys.has(account.loginKey),'供应商成员登录账号无效或重复');
    if(!legacy)supplierLoginKeys.add(account.loginKey);
    requireValue(account.supplierRole===undefined&&legacy||['admin','operator'].includes(account.supplierRole),'供应商成员角色无效');
    if(account.displayName!==undefined)requireValue(typeof account.displayName==='string'&&account.displayName.length>=1&&account.displayName.length<=240,'供应商成员姓名无效');
    requireValue(typeof account.passwordHash==='string'&&/^supplier-scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(account.passwordHash),'供应商账号专属密码散列无效');
    requireValue(Number.isSafeInteger(account.passwordVersion)&&account.passwordVersion>=1&&Number.isSafeInteger(account.version)&&account.version>=1&&typeof account.disabled==='boolean'&&typeof account.mustChangePassword==='boolean','供应商账号版本或状态无效');
    requireValue(!['role','permissions','allow','deny','templateId','username','authSessionId'].some(key=>Object.hasOwn(account,key)),'供应商账号不能包含内部员工身份或权限');
    requireValue(account.createdAt instanceof Date&&Number.isFinite(account.createdAt.getTime())&&memberOrInternal(account.createdBy,account.supplierId),'供应商账号创建人或时间无效');
    if(account.updatedAt!==undefined)requireValue(account.updatedAt instanceof Date&&Number.isFinite(account.updatedAt.getTime()),'供应商账号时间无效');
    if(account.updatedBy!==undefined)requireValue(memberOrInternal(account.updatedBy,account.supplierId),'供应商账号更新人无效');
    for(const key of ['passwordChangedAt','lastLoginAt'])if(account[key]!==undefined)requireValue(account[key] instanceof Date&&Number.isFinite(account[key].getTime()),'供应商账号时间无效');
    if(account.passwordChangedBy!==undefined)requireValue(memberOrInternal(account.passwordChangedBy,account.supplierId),'供应商账号改密人无效');
    validateIdentityImage(account.avatar);
  }
  const supplierFiles=new Map();
  for(const file of c.supplier_intake_files??[]){
    inspectSupplierIntakeFile(file,!!compact);
    requireValue(suppliers.has(file.supplierId)&&supplierAccounts.has(file.supplierId),'供应商私有附件引用不存在的供应商账号');
    if(file.uploadedBy!==undefined)requireValue(memberOrInternal(file.uploadedBy,file.supplierId),'供应商附件上传人身份无效');
    supplierFiles.set(file._id,file);
  }
  for(const entry of c.supplier_library??[]){
    requireValue(suppliers.has(entry.supplierId)&&supplierAccounts.has(entry.supplierId)&&Number.isSafeInteger(entry.version)&&entry.version>=1,'供应商资料库主体或版本无效');
    requireValue(entry.beerId===undefined||beers.has(entry.beerId),'供应商资料库酒款引用无效');
    requireValue(validateSupplierFields(entry.fields,{partial:true}).ok,'供应商资料库字段无效');
    requireValue(entry.createdAt instanceof Date&&entry.updatedAt instanceof Date&&memberOrInternal(entry.createdBy,entry.supplierId),'供应商资料库创建信息无效');
    for(const file of entry.fields.attachments??[]){const saved=supplierFiles.get(file.id);requireValue(saved&&saved.supplierId===entry.supplierId&&saved.kind==='product-image'&&saved.name===file.name&&saved.type===file.type&&saved.size===file.size,'供应商资料库图片引用跨主体或无效');}
    const importSource=entry.importSource;
    if(importSource!==undefined)requireValue(exactKeys(importSource,['sourceHash','rowIds'])&&sha256Value(importSource.sourceHash)&&Array.isArray(importSource.rowIds)&&importSource.rowIds.length===1&&new Set(importSource.rowIds).size===importSource.rowIds.length&&importSource.rowIds.every(id=>typeof id==='string'&&/^s[1-9]\d*:r[1-9]\d*$/.test(id)),'供应商资料库导入来源必须对应唯一原表行');
    if(entry.sourceImages!==undefined){
      requireValue(Array.isArray(entry.sourceImages)&&entry.sourceImages.length<=6,'供应商图片来源列表无效');
      const imageKeys=new Set(),autoSheets=new Set();
      for(const image of entry.sourceImages){
        requireValue(exactKeys(image,['attachmentId','sourceImageId','sourceHash','sheet','row','confirmation'])&&entry.fields.attachments.some(file=>file.id===image.attachmentId)&&limitedText(image.sourceImageId,200)&&!/[\u0000-\u001f\u007f]/.test(image.sourceImageId)&&limitedText(image.sheet,240)&&!/[\u0000-\u001f\u007f]/.test(image.sheet)&&sha256Value(image.sourceHash)&&Number.isSafeInteger(image.row)&&image.row>=1&&image.row<=10000000&&['user-reviewed','source-row-auto-associated'].includes(image.confirmation),'供应商图片来源关联或核对标记无效');
        const imageKey=canonical([image.attachmentId,image.sourceImageId,image.sourceHash,image.sheet,image.row]);requireValue(!imageKeys.has(imageKey),'供应商图片来源关联重复');imageKeys.add(imageKey);
        if(image.confirmation==='source-row-auto-associated'){
          requireValue(importSource&&image.sourceHash===importSource.sourceHash&&String(image.row)===importSource.rowIds[0].split(':r')[1],'供应商自动关联图片与导入来源不一致');
          autoSheets.add(image.sheet);requireValue(autoSheets.size===1,'供应商自动关联图片不能跨原表工作表');
        }
      }
    }
  }
  const preparationLinks=new Set();
  for(const task of c.supplier_preparation_tasks??[]){
    const source=(c.supplier_intake_submissions??[]).find(source=>source._id===task.submissionId),purchase=(c.purchases??[]).find(p=>p._id===task.purchaseId);
    requireValue(source&&source.supplierId===task.supplierId&&purchase&&purchase.supplierId===task.supplierId&&purchase.beerId===task.beerId&&(beers.has(task.beerId)||task.beerId===''&&task.status==='pending'&&purchase.sourceItem?.submissionId===task.submissionId&&purchase.sourceItem?.itemId===task.id&&purchase.receiptIds.length===0),'供应商准备任务关联无效');
    requireValue(Number.isSafeInteger(task.itemIndex)&&task.itemIndex>=0&&source.items.some((item,index)=>(item.sourceIndex??index)===task.itemIndex&&item.purchaseId===task.purchaseId),'供应商准备明细关联无效');
    const link=canonical([task.submissionId,task.itemIndex]);requireValue(!preparationLinks.has(link),'供应商准备明细任务重复');preparationLinks.add(link);
    requireValue(Number.isSafeInteger(task.version)&&task.version>=1&&['pending','confirmed'].includes(task.status)&&validateSupplierFields(task.fields,{partial:task.status==='pending'}).ok,'供应商准备任务字段或版本无效');
    if(task.confirmedFields!==undefined)requireValue(validateSupplierFields(task.confirmedFields).ok,'供应商准备已核对字段无效');
    if(task.createdBeerId!==undefined)requireValue(beers.has(task.createdBeerId)&&users.has(task.createdBeerBy)&&task.createdBeerAt instanceof Date&&object(task.createMutation)&&sha256Value(task.createMutation.key)&&sha256Value(task.createMutation.fingerprint)&&task.createMutation.result?.beerId===task.createdBeerId&&task.createMutation.result?.purchaseId===task.purchaseId,'供应商准备新增主档恢复记录无效');
    requireValue(users.has(task.createdBy)&&task.createdAt instanceof Date,'供应商准备任务创建人无效');
    if(task.status==='confirmed')requireValue(users.has(task.confirmedBy)&&task.confirmedAt instanceof Date,'供应商准备任务核对人无效');
  }
  const ledgerPurchases=new Set(),ledgerTransfers=new Map();
  for(const statement of c.supplier_settlements??[]){
    requireValue(typeof statement._id==='string'&&/^supplier-settlement-[a-f0-9]{64}$/.test(statement._id)&&suppliers.has(statement.supplierId)&&Number.isSafeInteger(statement.version)&&statement.version>=1&&/^\d{4}-(0[1-9]|1[0-2])$/.test(statement.month)&&['cash','monthly'].includes(statement.kind),'供应商结算身份或版本无效');
    requireValue(Array.isArray(statement.lines)&&statement.lines.length>0&&Array.isArray(statement.approvals)&&Array.isArray(statement.adjustments)&&Array.isArray(statement.proofs)&&Array.isArray(statement.payments)&&Array.isArray(statement.mutations),'供应商结算记录不完整');
    for(const line of statement.lines){const purchase=(c.purchases??[]).find(p=>p._id===line.purchaseId),source=(c.supplier_intake_submissions??[]).find(s=>s._id===line.submissionId);requireValue(purchase&&purchase.supplierId===statement.supplierId&&(line.source==='store'?line.submissionId==='store:'+line.purchaseId&&line.itemId===line.purchaseId:source?.supplierId===statement.supplierId&&source.items.some(i=>i.purchaseId===line.purchaseId))&&!ledgerPurchases.has(line.purchaseId)&&Number.isSafeInteger(line.unitCents)&&line.unitCents>=0&&Number.isSafeInteger(line.count)&&line.count>0&&line.amountCents===line.unitCents*line.count,'供应商结算明细引用或金额无效');ledgerPurchases.add(line.purchaseId);}
    if(statement.lineRevisions!==undefined)requireValue(Array.isArray(statement.lineRevisions)&&statement.lineRevisions.every(change=>statement.lines.some(line=>line.purchaseId===change.purchaseId)&&users.has(change.by)&&isoTime(change.at)&&change.before?.source==='store'&&change.after?.source==='store'&&change.before.purchaseId===change.purchaseId&&change.after.purchaseId===change.purchaseId),'门店订单结算明细修订历史无效');
    const approvalIds=new Set();
    for(const approval of statement.approvals){
      requireValue(typeof approval.id==='string'&&!approvalIds.has(approval.id)&&['unavailable','queued','sending','unknown','pending','approved','rejected','withdrawn'].includes(approval.status)&&Number.isSafeInteger(approval.amountCents)&&approval.amountCents>0&&Number.isSafeInteger(approval.paidCents)&&approval.paidCents>=0&&approval.paidCents<=approval.amountCents&&Number.isSafeInteger(approval.baselinePaidCents)&&approval.baselinePaidCents>=0&&Number.isSafeInteger(approval.statementVersion)&&approval.statementVersion>0&&approval.statementVersion<=statement.version&&users.has(approval.createdBy)&&isoTime(approval.createdAt)&&isoTime(approval.updatedAt)&&approval.snapshot?.amountCents===approval.amountCents&&Array.isArray(approval.snapshot.lines)&&approval.snapshot.lines.length>0&&Array.isArray(approval.snapshot.adjustments)&&approval.snapshot.supplier?.id===statement.supplierId,'付款审批快照或金额无效');approvalIds.add(approval.id);
      for(const line of approval.snapshot.lines){const current=statement.lines.find(item=>item.purchaseId===line.purchaseId);requireValue(current&&line.submissionId===current.submissionId&&line.itemId===current.itemId&&Number.isSafeInteger(line.unitCents)&&line.unitCents>=0&&Number.isSafeInteger(line.count)&&line.count>0&&line.amountCents===line.count*line.unitCents,'付款审批冻结明细跨供应商或金额无效');}
      requireValue(approval.snapshot.adjustments.every(item=>Number.isSafeInteger(item.amountCents)&&users.has(item.by)),'付款审批冻结更正金额或来源无效');
    }
    requireValue(statement.adjustments.every(item=>typeof item.id==='string'&&Number.isSafeInteger(item.amountCents)&&users.has(item.by)&&isoTime(item.at)&&(!item.purchaseId||statement.lines.some(line=>line.purchaseId===item.purchaseId))),'供应商结算更正金额或来源无效');
    requireValue(new Set(statement.adjustments.map(item=>item.id)).size===statement.adjustments.length,'供应商结算更正身份重复');
    if(statement.confirmation)requireValue(users.has(statement.confirmation.by)&&isoTime(statement.confirmation.at)&&Number.isSafeInteger(statement.confirmation.amountCents)&&statement.confirmation.amountCents>0&&Number.isSafeInteger(statement.confirmation.version)&&statement.confirmation.version>0&&statement.confirmation.version<=statement.version,'供应商结算确认记录无效');
    for(const payment of statement.payments){
      requireValue(typeof payment.id==='string'&&Number.isSafeInteger(payment.amountCents)&&payment.amountCents!==0&&users.has(payment.by)&&isoTime(payment.at),'供应商结算付款事实无效');
      if(payment.transferTotalCents!==undefined){requireValue(payment.amountCents>0&&Number.isSafeInteger(payment.transferTotalCents)&&payment.transferTotalCents>=payment.amountCents,'汇总转账总额无效');const transfer=ledgerTransfers.get(payment.id)||{supplierId:statement.supplierId,total:payment.transferTotalCents,allocated:0};requireValue(transfer.supplierId===statement.supplierId&&transfer.total===payment.transferTotalCents,'汇总转账不能跨供应商或改变总额');transfer.allocated+=payment.amountCents;ledgerTransfers.set(payment.id,transfer);}
      if(payment.receipt!==undefined){requireValue(Array.isArray(payment.receiptHistory)&&payment.receiptHistory.length>0&&canonical(payment.receipt)===canonical(payment.receiptHistory.at(-1)),'供应商收款反馈历史不完整');for(const receipt of payment.receiptHistory){const member=allSupplierMembers.get(receipt.by);requireValue(['confirmed','difference'].includes(receipt.status)&&Number.isSafeInteger(receipt.reportedAmountCents)&&receipt.reportedAmountCents>=0&&member?.supplierId===statement.supplierId&&isoTime(receipt.at)&&limitedText(receipt.name,200)&&limitedText(receipt.note,500,true)&&(receipt.status!=='confirmed'||receipt.reportedAmountCents===payment.amountCents),'供应商收款反馈身份或金额无效');}}
      if(payment.kind==='refund'||payment.kind==='credit'){const purchase=(c.purchases??[]).find(p=>p._id===payment.purchaseId);requireValue(payment.amountCents<0&&statement.lines.some(line=>line.purchaseId===payment.purchaseId)&&purchase?.paymentRecords?.some(record=>record.kind==='reversal'&&record.amountCents===payment.amountCents&&record.recordedBy===payment.by&&record.recordedAt===payment.at),'供应商结算退款或抵扣原付款引用无效');if(payment.kind==='credit')requireValue((c.purchases??[]).some(p=>p._id===payment.targetPurchaseId&&p.supplierId===statement.supplierId&&p.paymentRecords?.some(record=>record.amountCents===-payment.amountCents&&record.recordedBy===payment.by&&record.recordedAt===payment.at)),'供应商结算抵扣目标引用无效');}
      else{requireValue(payment.amountCents>0&&Array.isArray(payment.allocations)&&payment.allocations.reduce((n,line)=>n+line.amountCents,0)===payment.amountCents&&(!payment.approvalId||approvalIds.has(payment.approvalId)),'供应商结算付款分配金额无效');for(const allocation of payment.allocations){const purchase=(c.purchases??[]).find(p=>p._id===allocation.purchaseId);requireValue(statement.lines.some(line=>line.purchaseId===allocation.purchaseId)&&purchase?.paymentRecords?.some(record=>record.id===allocation.paymentRecordId&&record.amountCents===allocation.amountCents&&record.recordedBy===payment.by&&record.recordedAt===payment.at),'供应商结算付款分配引用无效');}for(const id of payment.proofIds??[])requireValue(statement.proofs.some(proof=>proof.id===id),'供应商结算付款凭证关联无效');}
    }
    for(const proof of statement.proofs){const bytes=Buffer.from(proof.dataBase64||'','base64');requireValue((proof.archiveHash ? /^[a-f0-9]{64}$/.test(proof.archiveHash)&&['application/pdf','image/png','image/jpeg','image/webp'].includes(proof.type)&&sha256(bytes)===proof.archiveHash : proof.type==='image/png')&&bytes.length===proof.size&&bytes.length>0&&bytes.length<=8*1024*1024&&bytes.toString('base64')===proof.dataBase64&&sha256(JSON.stringify(proof.dataBase64))===proof.sha256&&users.has(proof.by),'付款凭证内容或权限关联无效');}
  }
  for(const transfer of ledgerTransfers.values())requireValue(transfer.allocated===transfer.total,'汇总转账逐单分配与总额不一致');
  const demands=new Map(),demandRequestKeys=new Set(),library=new Map((c.supplier_library??[]).map(row=>[row._id,row]));
  for(const demand of c.supplier_purchase_demands??[]){
    requireValue(validStoredPurchaseDemand(demand)&&suppliers.has(demand.supplierId)&&users.has(demand.createdBy),'采购需求身份、快照或状态无效');
    const key=canonical([demand.requestKey,demand.supplierId]);requireValue(!demandRequestKeys.has(key),'采购需求请求重复');demandRequestKeys.add(key);
    for(const item of demand.items){const row=library.get(item.libraryId);requireValue(row&&row.supplierId===demand.supplierId&&row.version>=item.libraryVersion,'采购需求酒品库引用跨主体、缺失或版本无效');}
    if(demand.reply){
      requireValue(allSupplierMembers.get(demand.reply.by)?.supplierId===demand.supplierId,'采购需求回复成员跨主体或不存在');
      for(const item of demand.reply.items){const requested=demand.items.find(line=>line.id===item.id),row=library.get(requested.libraryId);requireValue(row&&row.version>=item.libraryVersion,'采购需求回复资料版本无效');}
    }
    if(demand.submissionId){const source=(c.supplier_intake_submissions??[]).find(row=>row._id===demand.submissionId);requireValue(source&&source.supplierId===demand.supplierId&&source.purchaseDemandId===demand._id,'采购需求回复订单关联跨主体或无效');}
    demands.set(demand._id,demand);
  }
  const supplierRequestKeys=new Set();
  for(const submission of c.supplier_intake_submissions??[]){
    requireValue(submission.realm==='supplier'&&suppliers.has(submission.supplierId)&&supplierAccounts.has(submission.supplierId),'供应商提交资料身份或主档引用无效');
    const validateMaterialEvidence=evidence=>{
      if(evidence.materialPermission==null){requireValue(evidence.materialPermissionItems==null,'整单素材授权缺少确认范围');return;}
      const snapshots=evidence.materialPermissionItems;
      requireValue(Array.isArray(snapshots)&&snapshots.length>0&&snapshots.length<=20&&snapshots.every(item=>object(item)&&limitedText(item.itemId,150)&&(submission.items||[]).some(line=>line.id===item.itemId)&&validateSupplierOrderFields(item.fields).ok),'整单素材授权明细快照无效');
      requireValue(validateOrderMaterialPermission(evidence.materialPermission,snapshots),'整单素材授权与当次附件范围不一致');
      for(const item of snapshots)for(const attachment of item.fields.attachments){const file=supplierFiles.get(attachment.id);requireValue(file&&file.supplierId===submission.supplierId&&file.kind==='product-image'&&file.name===attachment.name&&file.type===attachment.type&&file.size===attachment.size,'整单素材授权附件引用无效');}
    };
    validateMaterialEvidence(submission);for(const previous of submission.history||[])validateMaterialEvidence(previous);
    requireValue(!['command','commands','role','permissions','inventory','kegs','tap_sessions','paymentStatus'].some(key=>Object.hasOwn(submission,key)),'供应商提交资料不能包含内部执行命令或权限');
    requireValue(exactKeys(submission,['_id','realm','supplierId','supplierNameSnapshot','version','status','documentIds','documentNumber','items','recognitionSnapshots','idempotencyKey','fingerprint','createdAt','updatedAt','createdBy','review','schemaVersion','history','orderMutations','reviewHistory','submissionMutations','firstSubmittedAt','shipments','receiptLinks','logisticDecisions','logisticMutations','receiptAuthorizationFence','preparationFence','purchaseDemandId','materialPermission','materialPermissionItems','submissionConfirmed'])&&limitedText(submission.supplierNameSnapshot,240)&&Number.isSafeInteger(submission.version)&&submission.version>=1&&['pending_review','changes_requested','partially_confirmed','accepted','rejected'].includes(submission.status)&&memberOrInternal(submission.createdBy,submission.supplierId),'供应商提交资料版本或状态无效');
    if(submission.submissionConfirmed!==undefined)requireValue(submission.submissionConfirmed===true,'供应商整单真实性与素材确认记录无效');
    if(submission.preparationFence!==undefined)requireValue(Number.isSafeInteger(submission.preparationFence)&&submission.preparationFence>=0,'供应商准备并发核对标识无效');
    if(submission.purchaseDemandId!==undefined){const demand=demands.get(submission.purchaseDemandId);requireValue(demand&&demand.supplierId===submission.supplierId&&demand.submissionId===submission._id,'供应商订单采购需求反向关联无效');}
    requireValue(limitedText(submission.idempotencyKey,120)&&sha256Value(submission.fingerprint)&&submission.createdAt instanceof Date&&Number.isFinite(submission.createdAt.getTime())&&submission.updatedAt instanceof Date&&Number.isFinite(submission.updatedAt.getTime()),'供应商提交资料指纹或时间无效');
    if(submission.firstSubmittedAt!==undefined)requireValue(submission.firstSubmittedAt instanceof Date&&Number.isFinite(submission.firstSubmittedAt.getTime()),'供应商首次正式提交日期无效');
    const shipmentIds=new Set(),linkedKegIds=new Set();
    for(const shipment of submission.shipments??[]){
      requireValue(typeof shipment.id==='string'&&!shipmentIds.has(shipment.id)&&/^\d{4}-\d{2}-\d{2}$/.test(shipment.shippedOn)&&isoTime(shipment.at)&&memberOrInternal(shipment.by,submission.supplierId)&&Array.isArray(shipment.items)&&shipment.items.length>0,'供应商发货批次身份或日期无效');shipmentIds.add(shipment.id);
      const estimateValid=(estimate,revision=false)=>{requireValue(object(estimate)&&exactKeys(estimate,['minDays','maxDays','shippedOn','at','by','reason','previous'])&&Number.isSafeInteger(estimate.minDays)&&Number.isSafeInteger(estimate.maxDays)&&estimate.minDays>=0&&estimate.maxDays>=estimate.minDays&&estimate.maxDays<=3650&&/^\d{4}-\d{2}-\d{2}$/.test(estimate.shippedOn)&&isoTime(estimate.at)&&memberOrInternal(estimate.by,submission.supplierId)&&(!revision||limitedText(estimate.reason,1000)),'供应商原预计或修订历史无效');};
      if(shipment.originalEstimate!==undefined)estimateValid(shipment.originalEstimate);
      if(shipment.estimateRevisions!==undefined){requireValue(Array.isArray(shipment.estimateRevisions),'供应商预计修订历史无效');for(const estimate of shipment.estimateRevisions){estimateValid(estimate,true);if(estimate.previous)requireValue(exactKeys(estimate.previous,['shippedOn','minDays','maxDays'])&&/^\d{4}-\d{2}-\d{2}$/.test(estimate.previous.shippedOn)&&((estimate.previous.minDays===null&&estimate.previous.maxDays===null)||(Number.isSafeInteger(estimate.previous.minDays)&&Number.isSafeInteger(estimate.previous.maxDays)&&estimate.previous.minDays>=0&&estimate.previous.maxDays>=estimate.previous.minDays&&estimate.previous.maxDays<=3650)),'供应商预计修订前快照无效');}}
      for(const line of shipment.items)requireValue(submission.items.some((item,index)=>(item.id||'legacy-item-'+index)===line.itemId)&&Number.isSafeInteger(line.count)&&line.count>0,'供应商发货明细或数量无效');
      for(const file of shipment.attachments??[]){const saved=supplierFiles.get(file.id);requireValue(saved&&saved.supplierId===submission.supplierId&&saved.name===file.name&&saved.type===file.type&&saved.size===file.size,'供应商发货凭证跨主体或无效');}
    }
    for(const link of submission.receiptLinks??[]){const purchase=(c.purchases??[]).find(p=>p._id===link.purchaseId),batch=(submission.shipments??[]).find(s=>s.id===link.shipmentId);requireValue(purchase&&purchase.supplierId===submission.supplierId&&submission.items.some(item=>item.purchaseId===link.purchaseId&&item.id===link.itemId)&&batch?.items.some(line=>line.itemId===link.itemId)&&Array.isArray(link.kegIds)&&link.kegIds.length>0&&users.has(link.by)&&isoTime(link.at),'供应商实收关联跨主体或无效');for(const id of link.kegIds){requireValue(purchase.receiptIds.includes(id)&&!linkedKegIds.has(id),'供应商实收关联重复或无效');linkedKegIds.add(id);}}
    for(const decision of submission.logisticDecisions??[]){const purchase=(c.purchases??[]).find(p=>p._id===decision.purchaseId);requireValue(purchase&&purchase.supplierId===submission.supplierId&&submission.items.some(item=>item.purchaseId===decision.purchaseId&&item.id===decision.itemId)&&['await_reship','cancel'].includes(decision.decision)&&Number.isSafeInteger(decision.shortageCount)&&decision.shortageCount>0&&decision.cancelCount===(decision.decision==='cancel'?decision.shortageCount:0)&&users.has(decision.by)&&isoTime(decision.at),'供应商物流差异决定引用或数量无效');}
    if(submission.submissionMutations!==undefined)requireValue(Array.isArray(submission.submissionMutations)&&submission.submissionMutations.every(entry=>limitedText(entry.key,120)&&sha256Value(entry.fingerprint)),'供应商提交历史请求指纹无效');
    const requestKey=canonical([submission.supplierId,submission.idempotencyKey]);requireValue(!supplierRequestKeys.has(requestKey),'供应商提交请求重复');supplierRequestKeys.add(requestKey);
    requireValue(limitedText(submission.documentNumber,120,true)&&Array.isArray(submission.documentIds)&&submission.documentIds.length<=20&&new Set(submission.documentIds).size===submission.documentIds.length,'供应商原单引用无效');
    for(const id of submission.documentIds){const file=supplierFiles.get(id);requireValue(file&&file.supplierId===submission.supplierId&&file.kind==='purchase-order','供应商原单引用跨主体、缺失或类型无效');}
    requireValue(Array.isArray(submission.items)&&submission.items.length>0&&submission.items.length<=20,'供应商提交酒款明细无效');
    for(const item of submission.items){
      requireValue(exactKeys(item,['id','sourceIndex','status','fields','materialPermissionConfirmed','libraryId','libraryVersion','purchaseId','beerId','preparationTaskId'])&&typeof item.materialPermissionConfirmed==='boolean','供应商酒款资料或素材确认无效');
      const fields=submission.schemaVersion==='supplier-intake.v2'&&item.libraryId?validateSupplierOrderFields(item.fields):validateSupplierFields(item.fields,{partial:submission.schemaVersion!=='supplier-intake.v2'});requireValue(fields.ok,'供应商酒款资料字段无效');
      if(item.libraryId!==undefined)requireValue(limitedText(item.libraryId,150)&&Number.isSafeInteger(item.libraryVersion)&&item.libraryVersion>=0,'供应商资料库快照引用无效');
      if(item.status==='confirmed')requireValue((c.purchases??[]).some(p=>p._id===item.purchaseId&&p.beerId===item.beerId&&p.supplierId===submission.supplierId&&(beers.has(item.beerId)||item.beerId===''&&p.sourceItem?.submissionId===submission._id&&p.sourceItem?.itemId===item.id&&p.receiptIds.length===0)),'供应商已确认明细关联无效');
      requireValue(!fields.fields.attachments.length||item.materialPermissionConfirmed,'供应商酒款素材尚未确认');
      for(const attachment of fields.fields.attachments){const file=supplierFiles.get(attachment.id);requireValue(file&&file.supplierId===submission.supplierId&&file.kind==='product-image'&&file.name===attachment.name&&file.type===attachment.type&&file.size===attachment.size,'供应商酒款图片引用跨主体、缺失或元数据无效');}
    }
    requireValue(Array.isArray(submission.recognitionSnapshots)&&submission.recognitionSnapshots.length<=20,'供应商原单识别快照无效');
    for(const snapshot of submission.recognitionSnapshots){
      requireValue(exactKeys(snapshot,['fileId','result','recognizedAt'])&&submission.documentIds.includes(snapshot.fileId)&&snapshot.recognizedAt instanceof Date&&Number.isFinite(snapshot.recognizedAt.getTime())&&exactKeys(snapshot.result,['purchaseDocument','text','reviewSource']),'供应商原单识别快照引用无效');
      inspectSupplierRecognition({...snapshot.result,recognizedAt:snapshot.recognizedAt});
    }
    if(submission.review!==undefined){
      const review=submission.review;
      requireValue(exactKeys(review,['by','at','decision','message','adoptedItems','purchaseSourceIds','keyHash','fingerprint'])&&users.has(review.by)&&review.at instanceof Date&&Number.isFinite(review.at.getTime())&&limitedText(review.decision,80)&&(review.message===undefined||limitedText(review.message,4000,true)),'供应商内部审核身份或档案无效');
      for(const key of ['keyHash','fingerprint'])if(review[key]!==undefined)requireValue(sha256Value(review[key]),'供应商内部审核请求指纹无效');
      if(review.adoptedItems!==undefined){
        requireValue(Array.isArray(review.adoptedItems)&&review.adoptedItems.length<=20,'供应商内部采纳明细无效');
        for(const adopted of review.adoptedItems)requireValue(exactKeys(adopted,['index','beerId','fields'])&&Number.isSafeInteger(adopted.index)&&adopted.index>=0&&adopted.index<submission.items.length&&beers.has(adopted.beerId)&&Array.isArray(adopted.fields)&&adopted.fields.every(field=>SUPPLIER_ALLOWED_FIELDS.includes(field)),'供应商内部采纳酒款或字段引用无效');
      }
      if(review.purchaseSourceIds!==undefined)requireValue(Array.isArray(review.purchaseSourceIds)&&review.purchaseSourceIds.length<=20&&review.purchaseSourceIds.every(id=>(c.purchase_import_sources??[]).some(source=>source._id===id)),'供应商内部采购来源引用无效');
    }
  }
  const directOrders=new Set();
  for(const ledger of c.supplier_direct_logistics??[]){
    const expectedId='direct-logistics-'+createHash('sha256').update(JSON.stringify([ledger.supplierId,ledger.orderKey])).digest('hex'),identity=JSON.stringify([ledger.supplierId,ledger.orderKey]);
    requireValue(exactKeys(ledger,['_id','supplierId','orderKey','createdAt','updatedAt','shipments','receiptLinks','logisticMutations','receiptAuthorizationFence'])&&ledger._id===expectedId&&!directOrders.has(identity)&&suppliers.has(ledger.supplierId)&&supplierAccounts.has(ledger.supplierId)&&limitedText(ledger.orderKey,200)&&isoTime(ledger.createdAt)&&isoTime(ledger.updatedAt),'门店订单发货主档引用或身份无效');directOrders.add(identity);
    if(ledger.receiptAuthorizationFence!==undefined)requireValue(Number.isSafeInteger(ledger.receiptAuthorizationFence)&&ledger.receiptAuthorizationFence>=0,'门店订单发货核对标识无效');
    const own=(c.purchases??[]).filter(p=>p.supplierId===ledger.supplierId&&(p.orderRef?.id||p._id)===ledger.orderKey),byPurchase=new Map(own.map(p=>[p._id,p]));
    requireValue(own.length>0&&own.every(p=>!p.sourceItem?.submissionId&&!(c.supplier_intake_submissions??[]).some(source=>source.items.some(item=>item.purchaseId===p._id))),'门店订单发货采购引用跨来源或无效');
    requireValue(Array.isArray(ledger.shipments)&&ledger.shipments.length>0&&Array.isArray(ledger.logisticMutations)&&ledger.logisticMutations.length>0&&(ledger.receiptLinks===undefined||Array.isArray(ledger.receiptLinks)),'门店订单发货事实或请求记录无效');
    const batches=new Map(),shipped=new Map(),usedKegs=new Set(),usedLinks=new Set(),linkedCounts=new Map();
    const estimateValid=(estimate,revision=false)=>{requireValue(exactKeys(estimate,['minDays','maxDays','shippedOn','at','by','reason','previous'])&&Number.isSafeInteger(estimate.minDays)&&Number.isSafeInteger(estimate.maxDays)&&estimate.minDays>=0&&estimate.maxDays>=estimate.minDays&&estimate.maxDays<=3650&&/^\d{4}-\d{2}-\d{2}$/.test(estimate.shippedOn)&&Number.isFinite(Date.parse(estimate.shippedOn))&&new Date(estimate.shippedOn).toISOString().slice(0,10)===estimate.shippedOn&&isoTime(estimate.at)&&memberOrInternal(estimate.by,ledger.supplierId)&&(!revision||limitedText(estimate.reason,1000)),'门店订单发货预计或修订历史无效');if(estimate.previous)requireValue(exactKeys(estimate.previous,['shippedOn','minDays','maxDays'])&&/^\d{4}-\d{2}-\d{2}$/.test(estimate.previous.shippedOn)&&Number.isSafeInteger(estimate.previous.minDays)&&Number.isSafeInteger(estimate.previous.maxDays)&&estimate.previous.minDays>=0&&estimate.previous.maxDays>=estimate.previous.minDays&&estimate.previous.maxDays<=3650,'门店订单发货修订前快照无效');};
    for(const batch of ledger.shipments){
      requireValue(exactKeys(batch,['id','shippedOn','items','carrier','trackingNumber','attachments','originalEstimate','estimateRevisions','at','by'])&&typeof batch.id==='string'&&/^supplier-shipment-[a-f0-9-]{36}$/.test(batch.id)&&!batches.has(batch.id)&&/^\d{4}-\d{2}-\d{2}$/.test(batch.shippedOn)&&Number.isFinite(Date.parse(batch.shippedOn))&&new Date(batch.shippedOn).toISOString().slice(0,10)===batch.shippedOn&&isoTime(batch.at)&&memberOrInternal(batch.by,ledger.supplierId)&&limitedText(batch.carrier,100,true)&&limitedText(batch.trackingNumber,160,true)&&Array.isArray(batch.items)&&batch.items.length>0&&batch.items.length<=20&&Array.isArray(batch.attachments)&&batch.attachments.length<=10,'门店订单发货批次身份或日期无效');batches.set(batch.id,batch);estimateValid(batch.originalEstimate);requireValue(Array.isArray(batch.estimateRevisions),'门店订单发货修订历史无效');for(const revision of batch.estimateRevisions)estimateValid(revision,true);
      const itemIds=new Set();for(const line of batch.items){requireValue(exactKeys(line,['itemId','count','beerName'])&&byPurchase.has(line.itemId)&&!itemIds.has(line.itemId)&&Number.isSafeInteger(line.count)&&line.count>0&&limitedText(line.beerName,240),'门店订单发货明细跨单或数量无效');itemIds.add(line.itemId);shipped.set(line.itemId,(shipped.get(line.itemId)||0)+line.count);requireValue(shipped.get(line.itemId)<=byPurchase.get(line.itemId).count,'门店订单累计发货超过订购数量');}
      const fileIds=new Set();for(const file of batch.attachments){const stored=supplierFiles.get(file.id);requireValue(exactKeys(file,['id','name','type','size'])&&stored&&stored.supplierId===ledger.supplierId&&stored.kind==='purchase-order'&&stored.name===file.name&&stored.type===file.type&&stored.size===file.size&&!fileIds.has(file.id),'门店订单发货凭证跨供应商或无效');fileIds.add(file.id);}
    }
    for(const link of ledger.receiptLinks??[]){const purchase=byPurchase.get(link.purchaseId),batch=batches.get(link.shipmentId),line=batch?.items.find(item=>item.itemId===link.itemId);requireValue(exactKeys(link,['id','purchaseId','itemId','shipmentId','kegIds','at','by'])&&limitedText(link.id,100)&&!usedLinks.has(link.id)&&purchase&&link.itemId===link.purchaseId&&line&&Array.isArray(link.kegIds)&&link.kegIds.length>0&&link.kegIds.length<=100&&users.has(link.by)&&isoTime(link.at),'门店订单实收关联跨单或无效');usedLinks.add(link.id);for(const id of link.kegIds){requireValue(kegs.has(id)&&purchase.receiptIds.includes(id)&&!usedKegs.has(id),'门店订单实收桶号跨单、重复或无效');usedKegs.add(id);}const key=JSON.stringify([link.shipmentId,link.itemId]);linkedCounts.set(key,(linkedCounts.get(key)||0)+link.kegIds.length);requireValue(linkedCounts.get(key)<=line.count,'门店订单关联实收超过本批发货数量');}
    const mutationKeys=new Set();for(const entry of ledger.logisticMutations){requireValue(exactKeys(entry,['key','fingerprint','result'])&&sha256Value(entry.key)&&sha256Value(entry.fingerprint)&&!mutationKeys.has(entry.key)&&exactKeys(entry.result,['ok','shipmentId','message'])&&entry.result.ok===true&&limitedText(entry.result.message,500)&&(entry.result.shipmentId===undefined||batches.has(entry.result.shipmentId)),'门店订单发货幂等记录无效');mutationKeys.add(entry.key);}
  }
  const successionSlots=new Set(),successionClaims=new Set();
  const successionSupply=(supply,nextBeerId)=>{
    if(supply===null)return;
    requireValue(object(supply),'接续供给关联无效');
    if(supply.kind==='keg'){const keg=kegs.get(supply.kegId);requireValue(exactKeys(supply,['kind','kegId','adoptPartial','reason'])&&keg&&(!nextBeerId||keg.beerId===nextBeerId)&&typeof supply.adoptPartial==='boolean'&&typeof supply.reason==='string'&&supply.reason.length<=1000,'接续实物关联无效');}
    else{const purchase=(c.purchases??[]).find(p=>p._id===supply.purchaseId);requireValue(supply.kind==='purchase'&&exactKeys(supply,['kind','purchaseId','unit','shipmentId'])&&purchase&&(!nextBeerId||purchase.beerId===nextBeerId)&&Number.isSafeInteger(supply.unit)&&supply.unit>=1&&supply.unit<=purchase.count,'接续采购数量关联无效');if(supply.shipmentId)requireValue((c.supplier_intake_submissions??[]).some(source=>source.items.some(item=>item.purchaseId===supply.purchaseId)&&(source.shipments??[]).some(batch=>batch.id===supply.shipmentId)),'接续发货批次关联无效');}
  };
  for(const plan of c.succession_plans??[]){
    requireValue((!Object.hasOwn(plan,'boardSelection')||typeof plan.boardSelection==='boolean')&&exactKeys(plan,['_id','id','slotId','version','boardSelection','nextBeerId','expectedOn','liters','preparationDays','supply','reviewReason','createdAt','createdBy','updatedAt','updatedBy','history','mutations'])&&plan._id===plan.slotId&&positions.has(plan.slotId)&&!successionSlots.has(plan.slotId)&&typeof plan.id==='string'&&plan.id.startsWith('succession-')&&Number.isSafeInteger(plan.version)&&plan.version>=1,'接续计划身份、销售位或版本无效');successionSlots.add(plan.slotId);
    requireValue((plan.nextBeerId===''||beers.has(plan.nextBeerId))&&(plan.expectedOn===''||/^\d{4}-\d{2}-\d{2}$/.test(plan.expectedOn))&&(plan.liters===null||Number.isFinite(plan.liters)&&plan.liters>0&&plan.liters<=1000)&&(plan.preparationDays===null||Number.isSafeInteger(plan.preparationDays)&&plan.preparationDays>=0&&plan.preparationDays<=365)&&users.has(plan.createdBy)&&users.has(plan.updatedBy)&&isoTime(plan.createdAt)&&isoTime(plan.updatedAt)&&typeof plan.reviewReason==='string','接续计划酒款、日期或审计无效');
    successionSupply(plan.supply,plan.nextBeerId);
    if(plan.nextBeerId&&plan.supply){const key=plan.supply.kind==='keg'?'keg:'+plan.supply.kegId:'purchase:'+plan.supply.purchaseId+':'+plan.supply.unit;requireValue(!successionClaims.has(key),'接续供给重复分配');successionClaims.add(key);}
    requireValue(Array.isArray(plan.history)&&plan.history.length>0&&Array.isArray(plan.mutations),'接续计划历史缺失');
    for(const h of plan.history){requireValue(['save','cancel','mounted','unexpected_mount'].includes(h.action)&&users.has(h.by)&&isoTime(h.at),'接续计划历史办理人或日期无效');for(const snapshot of [h.before,h.after])if(snapshot){requireValue(snapshot.nextBeerId===''||beers.has(snapshot.nextBeerId),'接续历史酒款引用无效');successionSupply(snapshot.supply,snapshot.nextBeerId);}if(h.sessionId)requireValue(c.tap_sessions.some(binding=>binding.id===h.sessionId&&binding.kegId===h.kegId&&successionSlot(meta,binding)===plan.slotId),'接续历史实际绑定引用无效');}
    for(const mutation of plan.mutations)requireValue(sha256Value(mutation.key)&&sha256Value(mutation.fingerprint)&&object(mutation.result),'接续请求指纹无效');
  }
  for(const purchase of c.purchases??[]){requireValue(suppliers.has(purchase.supplierId),'采购供应商引用无效');for(const record of purchase.paymentRecords||[])requireValue(users.has(record.recordedBy),'采购付款记录引用无效的内部办理人');}
  const purchases=new Set((c.purchases??[]).map(doc=>doc._id)),importedPurchases=new Set();
  // Recycled orders retain complete original rows and source deduplication.
  // Financial, inventory and other operational references still require active purchases.
  const recycledPurchaseIds=new Set();
  for(const item of c.purchase_order_trash??[]){
    requireValue(item._id===item.orderId&&limitedText(item.orderId,200)&&limitedText(item.number,240)&&['explicit','image-import','legacy-single'].includes(item.source)&&['deleted','restored'].includes(item.status)&&Number.isSafeInteger(item.version)&&item.version>=1&&Array.isArray(item.purchases)&&item.purchases.length>0&&Array.isArray(item.purchaseIds)&&item.purchaseIds.length===item.purchases.length&&new Set(item.purchaseIds).size===item.purchaseIds.length&&Array.isArray(item.positions)&&item.positions.length===item.purchases.length&&item.positions.every(v=>Number.isSafeInteger(v)&&v>=0),'订单回收原件身份或位置无效');
    requireValue(users.has(item.deletedBy)&&limitedText(item.deletedByName,240)&&isoTime(item.deletedAt)&&limitedText(item.reason,500)&&Array.isArray(item.history)&&item.history.length>0&&item.history.every(h=>['delete','restore'].includes(h.action)&&users.has(h.by)&&limitedText(h.name,240)&&isoTime(h.at)&&limitedText(h.reason,500))&&item.history.at(-1).action===(item.status==='deleted'?'delete':'restore'),'订单回收操作记录无效');
    validate({beers:c.beers,kegs:[],sessions:[],purchases:item.purchases});
    requireValue(item.purchases.every((p,index)=>p.id===item.purchaseIds[index]&&suppliers.has(p.supplierId)&&p.receiptIds.length===0&&p.logistics==='reserved'&&p.paymentStatus==='unpaid'&&!p.paymentRecords?.length&&!p.paymentOpeningBalanceCents&&!p.booking?.settled&&!p.booking?.checkedQuantity&&!p.booking?.checkedCents&&!p.booking?.history.some(event=>event.kind==='payment')&&!p.sourceItem?.submissionId&&p.booking?.sourcePaymentStatus!=='已付款'),'订单回收原件包含不可删除业务事实');
    const groups=purchaseOrders({beers:c.beers,purchases:item.purchases},{imports:(c.purchase_import_sources??[]).map(source=>({id:source._id,name:source.name,registered:source.registered}))});
    requireValue(groups.length===1&&groups[0].id===item.orderId&&groups[0].number===item.number,'回收订单分组身份不一致');
    if(item.status==='deleted')for(const id of item.purchaseIds){requireValue(!purchases.has(id)&&!recycledPurchaseIds.has(id),'回收订单与活跃明细重复');recycledPurchaseIds.add(id);}
  }

  const originalKeys=new Set();
  const sourceOrders=new Set([...(c.purchases??[]).map(p=>p.orderRef?.id),...(c.purchase_order_trash??[]).map(t=>t.orderId)]);
  for(const image of c.purchase_order_originals??[]){
    requireValue(limitedText(image.orderId,200)&&sourceOrders.has(image.orderId)&&typeof image.source==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(image.source),'订购原图的订单或来源无效');
    const key=JSON.stringify([image.orderId,image.source]);requireValue(!originalKeys.has(key),'订购原图来源重复');originalKeys.add(key);
    requireValue(limitedText(image.name,120)&&['image/png','image/jpeg','image/webp'].includes(image.mimeType)&&sha256Value(image.sha256),'订购原图元数据无效');
    if(!compact)inspectOrderOriginal(image);
  }
  const invoiceFiles=new Set((c.booking_payment_files??[]).map(file=>file._id));
  const invoiceProofs=new Map((c.booking_payment_proofs??[]).map(proof=>[proof._id,proof]));
  const invoices=new Map((c.booking_payment_invoices??[]).map(doc=>[doc._id,doc]));
  const purchaseSuppliers=new Map((c.purchases??[]).map(p=>[p.id,p.supplierId]));
  if(!compact)for(const file of c.booking_payment_files??[]){
    requireValue(sha256Value(file._id)&&typeof file.dataBase64==='string'&&sha256(Buffer.from(file.dataBase64,'base64'))===file._id,'付款申请原件摘要无效');
  }
  for(const invoice of invoices.values()){
    requireValue(suppliers.has(invoice.supplierId)&&users.has(invoice.createdBy)&&invoiceFiles.has(invoice.sha256)&&invoice._id===sha256(JSON.stringify([invoice.supplierId,invoice.sha256]))&&Array.isArray(invoice.rows),'付款单供应商、原件或归属无效');
    for(const row of invoice.rows)requireValue(Array.isArray(row.allocations)&&row.allocations.every(a=>purchaseSuppliers.get(a.purchaseId)===invoice.supplierId),'付款单匹配引用无效');
    for(const pay of invoice.payments??[])requireValue(invoiceProofs.get(pay.proofId)?.invoiceId===invoice._id&&invoiceProofs.get(pay.proofId)?.paymentId===pay.id,'实付记录缺少相应水单');
  }
  for(const proof of invoiceProofs.values()){
    requireValue(invoices.get(proof.invoiceId)?.payments?.some(p=>p.id===proof.paymentId&&p.proofId===proof._id),'实付水单引用无效');
    if(!compact)requireValue(typeof proof.dataBase64==='string'&&sha256(JSON.stringify(proof.dataBase64))===proof.sha256,'实付水单摘要无效');
  }
  for(const source of c.purchase_import_sources??[]){
    requireValue(source.kind==='local-image'&&source._id===source.sha256&&/^[a-f0-9]{64}$/.test(source.sha256)&&users.has(source.createdBy),'订购图片来源身份或提交人无效');
    requireValue(['image/png','image/jpeg','image/webp'].includes(source.mimeType)&&typeof source.name==='string'&&source.name.length>0&&source.name.length<=120&&source.createdAt instanceof Date&&Number.isFinite(source.createdAt.getTime())&&typeof source.text==='string'&&source.text.length<=120000,'订购图片来源类型或识别档案无效');
    const bytes=compact?null:typeof source.imageBase64==='string'&&source.imageBase64.length<=6990508?Buffer.from(source.imageBase64,'base64'):null;
    const size=compact?source.verifiedSize:bytes?.length,sha256=compact?source.verifiedSha256:bytes?createHash('sha256').update(bytes).digest('hex'):'';
    requireValue(Number.isSafeInteger(source.size)&&source.size>0&&source.size<=5*1024*1024&&source.size===size&&sha256===source.sha256&&(compact||bytes.toString('base64')===source.imageBase64),'订购图片原件长度或摘要无效');
    const registration=source.registered;
    requireValue(registration===null||registration&&registration.sourceId===source._id&&users.has(registration.by)&&typeof registration.at==='string'&&Number.isFinite(Date.parse(registration.at))&&typeof registration.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(registration.fingerprint)&&Array.isArray(registration.purchaseIds)&&registration.purchaseIds.length>0&&registration.purchaseIds.length<=20,'订购图片采购登记标记无效');
    if(registration)for(const id of registration.purchaseIds){requireValue((purchases.has(id)||recycledPurchaseIds.has(id))&&!importedPurchases.has(id),'订购图片采购引用缺失或重复');importedPurchases.add(id);}
  }
  const feishuSources=new Map((c.feishu_approval_sources??[]).map(doc=>[doc._id,doc]));
  const feishuVersions=new Map((c.feishu_approval_versions??[]).map(doc=>[doc._id,doc]));
  const orderGroups=new Map(purchaseOrders({purchases:c.purchases??[],beers:c.beers},{imports:(c.purchase_import_sources??[]).map(source=>({id:source._id,name:source.name,registered:source.registered}))}).map(order=>[order.id,order]));
  for(const source of feishuSources.values()){
    requireValue(exactKeys(source,['_id','tenantKey','approvalCode','instanceId','kind','number','status','startedAt','completedAt','latestVersionId','sourceRevision','paymentReadFence','createdAt','updatedAt','createdBy','links']) && ['tenantKey','approvalCode','instanceId'].every(key=>limitedText(source[key])) && source._id===sha256(JSON.stringify([source.tenantKey,source.approvalCode,source.instanceId])) && ['purchase','payment'].includes(source.kind), '备份飞书审批来源身份无效');
    requireValue(Number.isSafeInteger(source.sourceRevision) && source.sourceRevision>=1 && (source.paymentReadFence===undefined||Number.isSafeInteger(source.paymentReadFence)&&source.paymentReadFence>=0), '备份飞书审批来源版本无效');
    requireValue(limitedText(source.number,500,true) && ['APPROVED','UNAVAILABLE'].includes(source.status) && [source.startedAt,source.completedAt].every(value=>Number.isSafeInteger(value)&&value>=0) && isoTime(source.createdAt) && isoTime(source.updatedAt) && users.has(source.createdBy), '备份飞书审批来源状态或提交人无效');
    const latest=feishuVersions.get(source.latestVersionId);
    requireValue(latest?.sourceId===source._id, '备份飞书审批最新版本引用无效');
    requireValue(Array.isArray(source.links) && source.links.length<=50, '备份飞书审批订购关联无效');
    for(const link of source.links){
      const order=orderGroups.get(link?.orderId),version=feishuVersions.get(link?.versionId);
      requireValue(exactKeys(link,['orderId','orderNumber','purchaseIds','versionId','at','by']) && order && link.orderNumber===order.number && version?.sourceId===source._id && users.has(link.by) && isoTime(link.at) && Array.isArray(link.purchaseIds) && link.purchaseIds.length===order.purchaseIds.length && new Set(link.purchaseIds).size===link.purchaseIds.length && link.purchaseIds.every(id=>purchases.has(id)&&order.purchaseIds.includes(id)), '备份飞书审批订购或历史版本关联无效');
    }
  }
  for(const version of feishuVersions.values()){
    requireValue(feishuSources.has(version.sourceId) && isoTime(version.createdAt) && users.has(version.createdBy), '备份飞书审批历史版本来源或提交人无效');
    inspectFeishuVersion(version,!!compact);
  }
  for(const draft of c.preparation_drafts??[]){
    requireValue(exactKeys(draft,['_id','key','version','payload','updatedAt','createdBy','createdAt'])&&users.has(draft.createdBy)&&isoTime(draft.createdAt)&&isoTime(draft.updatedAt)&&Number.isSafeInteger(draft.version)&&draft.version>=1,'备份准备草稿版本或账号无效');
    preparationKey(draft.key);preparationPayload(draft.payload);
    requireValue(draft._id===sha256(JSON.stringify(['preparation-draft',draft.createdBy,draft.key])),'备份准备草稿身份无效');
    // Draft references may be stale or unregistered. They are never business completion evidence.
  }
  for(const status of c.preparation_sync_status??[]){
    requireValue(exactKeys(status,['_id','actorId','state','runId','leaseUntil','message','lastAttemptAt','lastSuccessAt','nextAttemptAt','synced','failures','scanFrom'])&&status._id==='purchase'&&users.has(status.actorId)&&['running','succeeded','failed'].includes(status.state)&&limitedText(status.runId,200)&&limitedText(status.message,1000)&&['leaseUntil','lastAttemptAt','nextAttemptAt'].every(key=>isoTime(status[key]))&&(status.lastSuccessAt===undefined||isoTime(status.lastSuccessAt))&&[status.synced,status.failures,status.scanFrom].every(value=>Number.isSafeInteger(value)&&value>=0),'备份准备自动同步状态无效');
  }
  const cups = new Set((c.catalog_cups ?? []).map(doc => doc._id));
  const plans=new Map((c.lifecycle_plans??[]).map(doc=>[doc._id,doc]));
  const versions=new Map((c.lifecycle_versions??[]).map(doc=>[doc._id,doc]));
  const lifecycleAssets=new Map((c.lifecycle_assets??[]).map(doc=>[doc._id,doc]));
  const assetFiles=new Map((c['lifecycle_asset_data.files']??[]).map(doc=>[canonical(doc._id),doc]));
  const assetChunks=new Map();
  for(const chunk of compact?[]:c['lifecycle_asset_data.chunks']??[]){const id=canonical(chunk.files_id);requireValue(assetFiles.has(id)&&Number.isSafeInteger(chunk.n)&&chunk.n>=0&&chunk.data instanceof BSON.Binary,'海报文件分块引用或格式无效');const list=assetChunks.get(id)??[];list.push(chunk);assetChunks.set(id,list);}
  const assetDigests=new Map();
  for(const [id,file] of assetFiles){
    requireValue(Number.isSafeInteger(file.length)&&file.length>0&&Number.isSafeInteger(file.chunkSize)&&file.chunkSize>0,'海报原文件长度无效');
    if(compact){const stats=compact.chunks['lifecycle_asset_data.chunks'].get(id);requireValue(stats?.count===Math.ceil(file.length/file.chunkSize),'海报文件分块缺失或长度不匹配');assetDigests.set(id,stats.sha256);}
    else{const list=(assetChunks.get(id)??[]).sort((a,b)=>a.n-b.n);requireValue(list.length===Math.ceil(file.length/file.chunkSize)&&list.every((chunk,n)=>chunk.n===n&&chunk.data.length()===Math.min(file.chunkSize,file.length-n*file.chunkSize)),'海报文件分块缺失或长度不匹配');const hash=createHash('sha256');for(const chunk of list)hash.update(Buffer.from(chunk.data.buffer).subarray(0,chunk.data.length()));assetDigests.set(id,hash.digest('hex'));}
  }
  function validateLifecyclePlan(plan){
    requireValue(plan&&purchases.has(plan.purchaseId)&&beers.has(plan.beerId)&&plan.purchaseSnapshot?.id===plan.purchaseId&&plan.purchaseSnapshot?.beerId===plan.beerId,'准备方案采购或酒款引用无效');
    requireValue(Number.isSafeInteger(plan.version)&&plan.version>=1&&typeof plan.pricing?.inputSnapshot?.purchaseCost==='string'&&Number(plan.pricing.inputSnapshot.purchaseCost)===Number(plan.purchaseSnapshot.purchasePrice)&&plan.pricing?.selectedCupId===plan.cup?.pricingCupId&&cups.has(plan.cup?.catalogCupId)&&typeof plan.cup?.catalogCupName==='string','准备方案定价快照或杯型映射无效');
    requireValue(users.has(plan.createdBy)&&users.has(plan.updatedBy)&&suppliers.has(plan.purchaseSnapshot.supplierId)&&/^[a-f0-9]{64}$/.test(plan.purchaseVersion),'准备方案版本或核对人引用无效');
    if(plan.beerConfirmation)requireValue(plan.beerConfirmation.beerId===plan.beerId&&plan.beerConfirmation.snapshot?.id===plan.beerId&&users.has(plan.beerConfirmation.confirmedBy),'准备方案酒款确认引用无效');
    if(plan.poster){const poster=plan.poster;requireValue(plan.beerConfirmation&&poster.beerSnapshotHash===plan.beerConfirmation.snapshotHash&&Number.isSafeInteger(poster.exportVersion)&&poster.exportVersion>=1&&users.has(poster.archivedBy)&&poster.draft?.templateConfirmed===true&&poster.templateSnapshot?.id===poster.templateId&&/^[a-f0-9]{64}$/.test(poster.templateVersion)&&/^[a-f0-9]{64}$/.test(poster.contentHash)&&Array.isArray(poster.originalRefs),'海报归档版本或确认快照无效');for(const [kind,ref] of Object.entries(poster.assets??{})){const asset=lifecycleAssets.get(ref.id);requireValue(['png','psd'].includes(kind)&&asset&&asset.planId===plan.id&&asset.sha256===ref.sha256,'海报归档最终产物引用无效');}}
  }
  for(const plan of plans.values()){requireValue(plan.id===plan._id,'准备方案ID无效');validateLifecyclePlan(plan);const version=versions.get(`${plan.id}:${plan.version}`);requireValue(version&&canonical(version.plan)===canonical(Object.fromEntries(Object.entries(plan).filter(([key])=>key!=='_id'))),'准备方案最新版本档案缺失或不一致');}
  for(const version of versions.values()){requireValue(plans.has(version.planId)&&version._id===`${version.planId}:${version.version}`&&version.plan?.id===version.planId&&version.plan?.version===version.version,'准备方案历史版本引用无效');validateLifecyclePlan(version.plan);}
  for(const asset of lifecycleAssets.values()){
    const file=assetFiles.get(canonical(asset.fileId));requireValue(asset.id===asset._id&&plans.has(asset.planId)&&users.has(asset.createdBy)&&file&&file.length===asset.size&&assetDigests.get(canonical(asset.fileId))===asset.sha256&&['png','psd'].includes(asset.kind)&&asset.size>0&&asset.size<=(asset.kind==='png'?20:150)*1024*1024,'海报最终原文件、摘要或归属无效');
    requireValue([...versions.values()].some(version=>version.planId===asset.planId&&version.plan.poster?.archiveId===asset.archiveId&&version.plan.poster?.assets?.[asset.kind]?.id===asset.id),'海报最终产物未关联可恢复档案');
  }
  for (const row of c.catalog_research ?? []) {
    optionalBeerBoard(row.board);
    requireValue(!row.beerId || beers.has(row.beerId), '资料行引用不存在的酒款');
    requireValue(!row.supplierId || suppliers.has(row.supplierId), '资料行引用不存在的供应商');
    requireValue(!row.cupId || cups.has(row.cupId), '资料行引用不存在的杯型');
  }
  const files = new Map((c['beer_image_files.files'] ?? []).map(doc => [canonical(doc._id), doc]));
  const chunks = new Map();
  for (const chunk of compact?[]:c['beer_image_files.chunks'] ?? []) {
    const id = canonical(chunk.files_id);
    requireValue(files.has(id) && Number.isSafeInteger(chunk.n) && chunk.n >= 0 && chunk.data instanceof BSON.Binary, '图片分块引用或格式无效');
    const list = chunks.get(id) ?? []; list.push(chunk); chunks.set(id, list);
  }
  for (const [id, file] of files) {
    requireValue(Number.isSafeInteger(file.length) && file.length >= 0 && Number.isSafeInteger(file.chunkSize) && file.chunkSize > 0, '图片文件长度无效');
    if(compact)requireValue((compact.chunks['beer_image_files.chunks'].get(id)?.count??0)===Math.ceil(file.length/file.chunkSize),'图片分块缺失、重复或长度不匹配');
    else{
      const list = (chunks.get(id) ?? []).sort((a,b) => a.n - b.n);
      requireValue(list.length === Math.ceil(file.length / file.chunkSize) && list.every((chunk, n) => chunk.n === n && chunk.data.length() === Math.min(file.chunkSize, file.length - n * file.chunkSize)), '图片分块缺失、重复或长度不匹配');
    }
  }
  for (const image of c.beer_images) if (image.fileId) requireValue(files.has(canonical(image.fileId)), '图库引用不存在的原始图片文件');
  const attachments=new Map((c['catalog_file_data.files']??[]).map(doc=>[canonical(doc._id),doc])),attachmentChunks=new Map();
  for(const chunk of compact?[]:c['catalog_file_data.chunks']??[]){
    const id=canonical(chunk.files_id);
    requireValue(attachments.has(id)&&Number.isSafeInteger(chunk.n)&&chunk.n>=0&&chunk.data instanceof BSON.Binary,'资料文件分块引用或格式无效');
    const list=attachmentChunks.get(id)??[];list.push(chunk);attachmentChunks.set(id,list);
  }
  for(const [id,file] of attachments){
    requireValue(Number.isSafeInteger(file.length)&&file.length>=0&&Number.isSafeInteger(file.chunkSize)&&file.chunkSize>0,'资料文件长度无效');
    if(compact)requireValue((compact.chunks['catalog_file_data.chunks'].get(id)?.count??0)===Math.ceil(file.length/file.chunkSize),'资料文件分块缺失或长度不匹配');
    else{
      const list=(attachmentChunks.get(id)??[]).sort((a,b)=>a.n-b.n);
      requireValue(list.length===Math.ceil(file.length/file.chunkSize)&&list.every((chunk,n)=>chunk.n===n&&chunk.data.length()===Math.min(file.chunkSize,file.length-n*file.chunkSize)),'资料文件分块缺失或长度不匹配');
    }
  }
  const libraryFiles=new Set((c.catalog_files??[]).map(doc=>doc._id));
  for(const file of c.catalog_files??[])if(file.fileId)requireValue(attachments.has(canonical(file.fileId))&&attachments.get(canonical(file.fileId)).length===file.size,'资料库引用不存在或长度不符的原文件');
  for(const chunk of c.catalog_file_text??[])requireValue(libraryFiles.has(chunk.fileId)&&typeof chunk.text==='string'&&typeof chunk.folded==='string','资料文字片段引用或格式无效');
  const images = new Set(c.beer_images.map(doc => doc._id));
  for (const beer of c.beers) for (const value of [beer.imageUrl, ...Object.values(beer.catalog ?? {})]) {
    if (typeof value === 'string' && value.startsWith('/api/beer-images/')) requireValue(images.has(value.slice('/api/beer-images/'.length)), '酒款引用不存在的酒标图片');
  }
  for (const row of c.catalog_research ?? []) for (const field of [6,7,8]) {
    const value=row.values?.[field];
    if (typeof value==='string' && value.startsWith('/api/beer-images/')) requireValue(images.has(value.slice('/api/beer-images/'.length)), '资料行引用不存在的图片');
  }
  for (const item of c.idempotency_requests) requireValue(item.key === item._id && typeof item.hash === 'string', '幂等记录无效');
}

export function validateTarget(target, source, current = process.env.MONGODB_DB || 'taproom_internal') {
  requireValue(typeof target === 'string' && /^[a-zA-Z0-9_-]{1,63}$/.test(target), '目标库名只允许1—63位英文、数字、下划线或连字符');
  requireValue(![source, current, 'taproom_internal', 'admin', 'local', 'config'].map(name => name.toLowerCase()).includes(target.toLowerCase()), '拒绝恢复到来源库、当前内测库或系统库；请指定新库名');
}

export async function restoreBackup(client, payload, target, current) {
  if(isStreamBackup(payload))return restoreStreamBackup(client,payload,target,current,streamHelpers());
  const summary = validateBackup(payload);
  validateTarget(target, payload.database, current);
  const db = client.db(target);
  requireValue((await db.listCollections({}, {nameOnly: true}).toArray()).length === 0, '目标库已有集合，拒绝覆盖；请指定新库名');
  await db.createCollection('restore_status');
  // A unique marker reserves the new target against another simultaneous restore.
  await db.collection('restore_status').insertOne({_id: 'main', status: 'preparing', startedAt: new Date()});
  const session = client.startSession();
  try {
    for (const name of backupCollections) await db.createCollection(name);
    await createIndexes(db,{deferObservationTtl:true});
    await db.collection('beer_image_files.files').createIndex({filename:1,uploadDate:1});
    await db.collection('beer_image_files.chunks').createIndex({files_id:1,n:1},{unique:true});
    const indexes = {};
    for (const name of [...backupCollections, ...backupSessionCollections]) indexes[name] = await db.collection(name).listIndexes().toArray();
    await session.withTransaction(async () => {
      for (const name of Object.keys(indexes)) requireValue(await db.collection(name).countDocuments({}, {session}) === 0, '目标库在恢复期间被写入，已取消');
      for (const name of backupCollections) {
        const docs = payload.collections[name] ?? [];
        if (docs.length) await db.collection(name).insertMany(docs, {session});
      }
      // Compare complete documents before commit, including dates, images and revisions.
      for (const name of backupCollections) {
        const docs = await db.collection(name).find({}, {session}).toArray();
        requireValue(canonical(ordered(docs)) === canonical(ordered(payload.collections[name] ?? [])), '恢复内容核对失败：' + name);
      }
      await db.collection('restore_status').updateOne({_id: 'main'}, {$set: {
        status: 'verified', verifiedAt: new Date(), format: payload.format,
        checksum: payload.manifest?.sha256 ?? null, counts: summary.counts,
        missingFixedIds: summary.missingFixedIds, missingLegacyCollections: summary.missing,
      }}, {session});
    }, {readConcern: {level: 'snapshot'}, writeConcern: {w: 'majority'}});
    await createObservationTtlIndex(db);
    indexes.operations_observation_events=await db.collection('operations_observation_events').listIndexes().toArray();
    const indexReport = Object.fromEntries(Object.entries(indexes).map(([name, docs]) => [name, docs.map(index => {
      const spec = {name: index.name, key: index.key};
      for (const field of ['unique', 'partialFilterExpression', 'expireAfterSeconds']) {
        if (Object.hasOwn(index, field)) spec[field] = index[field];
      }
      return spec;
    })]));
    return {...summary, target, indexes: indexReport};
  } catch (error) {
    await db.collection('restore_status').updateOne({_id: 'main'}, {$set: {status: 'failed', failedAt: new Date()}}).catch(() => {});
    throw error;
  } finally { await session.endSession(); }
}

function streamHelpers(){
  const beforeOrderOriginals=backupCollections.filter(name=>name!=='purchase_order_originals');
  const beforeOrderTrash=beforeOrderOriginals.filter(name=>name!=='purchase_order_trash');
  const beforeTableOrders=beforeOrderTrash.filter(name=>!tableOrderCollections.includes(name));
  const beforeSalesRecords=beforeTableOrders.filter(name=>name!=='youzan_sales_records');
  const beforeYouzan=beforeSalesRecords.filter(name=>!youzanReportCollections.includes(name));
  const beforeNotifications=beforeYouzan.filter(name=>!dailyNotificationCollections.includes(name));
  const beforeBooking=beforeNotifications.filter(name=>!bookingCollections.includes(name));
  const beforeObservation=beforeBooking.filter(name=>!observationCollections.includes(name));
  const beforeDirect=beforeObservation.filter(name=>name!=='supplier_direct_logistics');
  const beforeDemands=beforeDirect.filter(name=>name!=='supplier_purchase_demands');
  const beforeSuccession=beforeDirect.filter(name=>name!=='succession_plans');
  const beforeBoth=beforeDirect.filter(name=>!['supplier_purchase_demands','succession_plans'].includes(name));
  const beforeSettlement=beforeBoth.filter(name=>name!=='supplier_settlements');
  const beforePortalDevelopment=beforeBoth.filter(name=>!['supplier_library','supplier_preparation_tasks','supplier_settlements'].includes(name));
  const beforeSupplierAccounts=beforeBoth.filter(name=>name!=='supplier_settlements'&&!supplierCollections.includes(name));
  const beforePreparation=beforeSupplierAccounts.filter(name=>!preparationCollections.includes(name));
  const beforeFeishu=beforePreparation.filter(name=>!feishuCollections.includes(name));
  const beforeLifecycle=beforeFeishu.filter(name=>!lifecycleCollections.includes(name));
  const beforeImports=beforeLifecycle.filter(name=>name!=='purchase_import_sources');
  const beforePurchases=beforeImports.filter(name=>name!=='purchases');
  const beforeFeedback = beforePurchases.filter(name => !feedbackCollections.includes(name));
  return {collections:backupCollections,legacyCollectionLists:[beforeOrderOriginals,beforeOrderTrash,beforeTableOrders,beforeSalesRecords,beforeYouzan,beforeNotifications,beforeBooking,beforeObservation,beforeDirect,beforeDemands,beforeSuccession,beforeBoth,beforeSettlement,beforePortalDevelopment,beforeSupplierAccounts,beforePreparation,beforeFeishu,beforeLifecycle,beforeImports,beforePurchases,beforeFeedback,beforeFeedback.filter(name=>!['permission_templates','permission_audit'].includes(name))],excludedCollections:backupExcludedCollections,sessionCollections:backupSessionCollections,canonical,validateRelations,inspectFeishuVersion,inspectSupplierIntakeFile,inspectOrderOriginal,validateObservationDocument:validObservationDocument,validateTarget,createIndexes};
}
