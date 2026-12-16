import {slots,statusNames} from './domain';
import {builtInTemplates} from './permissions';

export const healthCollections=['store_meta','beers','kegs','tap_sessions','keg_events','daily_reports','stocktakes','idempotency_requests','users','supplier_accounts','succession_plans','auth_sessions','permission_templates','suppliers','purchases','purchase_order_trash','catalog_research','catalog_cups','catalog_hidden_beers','beer_images','beer_image_files.files','employee_feedback','employee_feedback_replies','employee_feedback_attachments','employee_feedback_notifications'] as const;
export type HealthCollection=typeof healthCollections[number];
export type HealthDocument=Record<string,any>;
export type HealthIndex={key:Record<string,unknown>;unique?:boolean;sparse?:boolean;partialFilterExpression?:Record<string,unknown>;expireAfterSeconds?:number};
export type HealthIndexCapture={status:'read'|'missing'|'unavailable';indexes:HealthIndex[]};
export type HealthInput={collections:Partial<Record<HealthCollection,HealthDocument[]>>;truncated?:HealthCollection[];indexes?:Partial<Record<HealthCollection,HealthIndexCapture>>;indexMetadataObservedAt?:string};
export type HealthFinding={severity:'error'|'needsReview'|'info';code:string;collection:HealthCollection;record:string;field?:string;target?:string;message:string};
export type BeerIdentityEvidence={id:string;name:string;brewery:string;abv:string;style:string;origin:string;englishName:string;orderingSpecifications:string[]};
export type BeerNameReview={classification:'needsReview'|'recordedDifferences';identityStatus:'needsReview';duplicateConclusion:false;beerIds:string[];evidence:BeerIdentityEvidence[];differingFields:string[];message:string};
export type BreweryNameReview={classification:'needsReview';labels:string[];beerIds:string[];message:string};
export type HealthReport={schemaVersion:1;readOnly:true;complete:boolean;status:'notInitialized'|'incomplete'|'issuesFound'|'reviewRequired'|'noStructuralIssues';counts:Record<HealthCollection,number>;summary:{errors:number;needsReview:number;information:number};findings:HealthFinding[];beerNameReviews:BeerNameReview[];breweryNameReviews:BreweryNameReview[];indexMetadata:{observedAt?:string;snapshotConsistent:false};limitations:string[]};

const validId=(id:unknown):id is string=>typeof id==='string'&&!!id.trim();
const label=(value:unknown)=>typeof value==='string'?value.trim().slice(0,200):'';
// This only groups labels for human review. It never defines a master key.
const labelKey=(value:unknown)=>label(value).normalize('NFKC').replace(/\s+/g,' ').toLowerCase();
const known=(value:string)=>!!value&&!['未知','待核实','待分类','其他'].includes(value);
const recordName=(doc:HealthDocument,index:number)=>validId(doc._id)?doc._id:`record#${index+1}`;

/** Analyze already projected records without changing them or applying repairs. */
export function analyzeDataHealth(input:HealthInput):HealthReport{
 const findings:HealthFinding[]=[],truncated=new Set(input.truncated||[]),missing=new Set(healthCollections.filter(name=>!Array.isArray(input.collections[name])));
 const rows=(name:HealthCollection)=>input.collections[name]||[];
 const counts=Object.fromEntries(healthCollections.map(name=>[name,rows(name).length])) as Record<HealthCollection,number>;
 const add=(severity:HealthFinding['severity'],code:string,collection:HealthCollection,record:string,message:string,field?:string,target?:string)=>findings.push({severity,code,collection,record,...(field?{field}:{}),...(target?{target}:{}),message});
 const completeCollection=(name:HealthCollection)=>!truncated.has(name)&&!missing.has(name);
 for(const name of missing)add('needsReview','capture.collectionNotRead',name,'collection','该集合未读取，不能据此确认引用或数据健康。');
 for(const name of truncated)add('needsReview','capture.truncated',name,'collection','该集合超过本次记录上限；结果不完整，不能给出健康结论。');
 const maps=new Map<HealthCollection,Map<string,HealthDocument>>();
 for(const name of healthCollections){const map=new Map<string,HealthDocument>();for(const [i,doc] of rows(name).entries()){
  if(name==='auth_sessions')continue; // Session token hashes are intentionally never loaded.
  if(name==='beer_image_files.files'){if(doc._id!==undefined&&doc._id!==null)map.set(String(doc._id),doc);else add('error','image.invalidFileId',name,recordName(doc,i),'GridFS 文件元数据缺少 ID。');continue;}
  if(!validId(doc._id)){add('error','identity.invalid',name,recordName(doc,i),'文档稳定 ID 缺失或不是有效字符串。','_id');continue;}
  if(map.has(doc._id))add('error','identity.duplicateDocumentId',name,doc._id,'读取结果含相同文档稳定 ID。','_id');
  map.set(doc._id,doc);
 }maps.set(name,map);}
 const byId=(name:HealthCollection)=>maps.get(name)!;
 const coreIds:HealthCollection[]=['beers','kegs','tap_sessions','keg_events','daily_reports','stocktakes','purchases','catalog_cups'];
 for(const name of [...coreIds,'idempotency_requests'] as HealthCollection[]){const key=name==='idempotency_requests'?'key':'id',seen=new Set<string>();for(const [i,doc] of rows(name).entries()){
  if(!validId(doc[key])||doc[key]!==doc._id)add('error','identity.businessIdMismatch',name,recordName(doc,i),'业务 ID 与文档稳定 ID 不一致。',key);
  if(validId(doc[key])&&seen.has(doc[key]))add('error','identity.duplicateBusinessId',name,recordName(doc,i),'不同记录使用相同业务 ID。',key);
  if(validId(doc[key]))seen.add(doc[key]);
 }}
 const ref=(collection:HealthCollection,doc:HealthDocument,index:number,field:string,targetCollection:HealthCollection,value:unknown,optional=false)=>{
  if(optional&&(value===undefined||value===null||value===''))return;
  if(!validId(value)){add('error','reference.invalid',collection,recordName(doc,index),'引用没有有效稳定 ID。',field);return;}
  if(completeCollection(targetCollection)&&!byId(targetCollection).has(value))add('error','reference.missing',collection,recordName(doc,index),'引用指向不存在的对象。',field,value);
 };
 const meta=rows('store_meta').find(doc=>doc._id==='main'),initialized=!!meta;
 if(!meta){const hasCore=['beers','kegs','tap_sessions','users'].some(name=>rows(name as HealthCollection).length);add(hasCore?'error':'info',hasCore?'store.missingMeta':'store.notInitialized','store_meta','main',hasCore?'已有业务对象但缺少唯一门店状态。':'尚未初始化；本报告不代表已有经营数据库健康。');}
 if(rows('store_meta').some(doc=>doc._id!=='main'))add('error','store.additionalMeta','store_meta','collection','存在 main 之外的门店状态记录；不会自动合并。');
 if(meta){ref('store_meta',meta,0,'owner','users',meta.owner);if(!Number.isSafeInteger(meta.revision)||meta.revision<0)add('error','store.invalidRevision','store_meta','main','revision 不是非负安全整数。','revision');}
 const recycledIds=new Set<string>();
 for(const [index,item] of rows('purchase_order_trash').entries()){
  if(item._id!==item.orderId||!['deleted','restored'].includes(item.status)||!Number.isSafeInteger(item.version)||item.version<1||!Array.isArray(item.purchaseIds)||!item.purchaseIds.length||new Set(item.purchaseIds).size!==item.purchaseIds.length)add('error','purchase.trashInvalid','purchase_order_trash',recordName(item,index),'订单回收记录身份、状态或明细编号无效。');
  if(item.status==='deleted')for(const id of Array.isArray(item.purchaseIds)?item.purchaseIds:[]){
   if(recycledIds.has(id)||byId('purchases').has(id))add('error','purchase.trashConflict','purchase_order_trash',recordName(item,index),'回收明细与活跃订单或其他回收单重复。','purchaseIds',id);
   recycledIds.add(id);
  }
 }
 const purchaseReceipts=new Set<string>();
 for(const [index,purchase] of rows('purchases').entries()){
  if(purchase.beerId||!purchase.sourceItem?.submissionId)ref('purchases',purchase,index,'beerId','beers',purchase.beerId);ref('purchases',purchase,index,'supplierId','suppliers',purchase.supplierId);
  const ids=Array.isArray(purchase.receiptIds)?purchase.receiptIds:[];
  if(!['reserved','transit','arrived'].includes(purchase.logistics)||!['paid','unpaid'].includes(purchase.paymentStatus)||!Array.isArray(purchase.receiptIds)||!Number.isInteger(purchase.count)||purchase.count<1||purchase.count>100||(purchase.logistics==='arrived'?ids.length!==purchase.count:ids.length>=purchase.count))add('error','purchase.invalidState','purchases',recordName(purchase,index),'采购付款、物流或收货数量不一致。');
  for(const id of ids){ref('purchases',purchase,index,'receiptIds','kegs',id);const keg=byId('kegs').get(id);if(purchaseReceipts.has(id)||keg&&(keg.purchaseId!==purchase.id||keg.beerId!==purchase.beerId))add('error','purchase.receiptMismatch','purchases',recordName(purchase,index),'收货酒桶重复或采购酒款引用不一致。','receiptIds',id);purchaseReceipts.add(id);}
 }
 const successionClaims=new Set<string>();for(const [i,plan] of rows('succession_plans').entries()){
  if(plan._id!==plan.slotId||!slots.some(slot=>slot.id===plan.slotId)||!Number.isSafeInteger(plan.version)||plan.version<1)add('error','succession.invalidPlan','succession_plans',recordName(plan,i),'接续计划销售位或版本无效。');
  ref('succession_plans',plan,i,'nextBeerId','beers',plan.nextBeerId,true);
  if(plan.supply?.kind==='keg')ref('succession_plans',plan,i,'supply.kegId','kegs',plan.supply.kegId);
  if(plan.supply?.kind==='purchase')ref('succession_plans',plan,i,'supply.purchaseId','purchases',plan.supply.purchaseId);
  if(plan.nextBeerId&&plan.supply){const key=plan.supply.kind==='keg'?'keg:'+plan.supply.kegId:'purchase:'+plan.supply.purchaseId+':'+plan.supply.unit;if(successionClaims.has(key))add('error','succession.duplicateSupply','succession_plans',recordName(plan,i),'相同供给保障多个接续位置。');successionClaims.add(key);}
 }
 const positionIds=new Set(slots.map(slot=>slot.id));
 let largestKeg=0;
 for(const [i,keg] of rows('kegs').entries()){
  ref('kegs',keg,i,'beerId','beers',keg.beerId);
  ref('kegs',keg,i,'purchaseId','purchases',keg.purchaseId,true);
  if(keg.purchaseId&&completeCollection('purchases')&&!purchaseReceipts.has(keg.id))add('error','purchase.orphanReceipt','kegs',recordName(keg,i),'采购关联酒桶没有出现在对应采购的收货记录中。','purchaseId',keg.purchaseId);
  const match=typeof keg.id==='string'?/^K-(\d+)$/.exec(keg.id):null;
  if(!match||!Number.isSafeInteger(Number(match[1])))add('error','keg.invalidSequenceId','kegs',recordName(keg,i),'桶号不是有效的已分配 K-数字编号。','id');else largestKeg=Math.max(largestKeg,Number(match[1]));
  if(keg.slot!==''&&!positionIds.has(keg.slot))add('error','keg.invalidSlot','kegs',recordName(keg,i),'销售位不是现有 20 个稳定 ID 之一。','slot');
  if(!Object.hasOwn(statusNames,keg.status))add('error','keg.invalidStatus','kegs',recordName(keg,i),'桶状态不属于现有业务状态。','status');
 }
 if(meta&&(!Number.isSafeInteger(meta.nextKeg)||meta.nextKeg<1||meta.nextKeg<=largestKeg))add('error','keg.sequenceWouldReuseId','store_meta','main','nextKeg 无效或会重复使用已有桶号。','nextKeg');
 const active=new Map<string,Map<unknown,string>>();for(const field of ['tap','kegId','slot','beerId'])active.set(field,new Map());
 const bound=new Set<string>();
 for(const [i,binding] of rows('tap_sessions').entries()){
  ref('tap_sessions',binding,i,'kegId','kegs',binding.kegId);
  const keg=byId('kegs').get(binding.kegId),record=recordName(binding,i);
  if(!Number.isInteger(binding.tap)||binding.tap<1||binding.tap>20||(binding.slot!==''&&!positionIds.has(binding.slot)))add('error','binding.invalidPosition','tap_sessions',record,'酒头或销售位超出现有范围。');
  if(binding.active!==!binding.end||keg&&(binding.beerId!==keg.beerId||binding.sessionBeerId!==keg.beerId))add('error','binding.invalidDerivedState','tap_sessions',record,'持久化 active 或派生酒款引用与绑定／桶不一致。');
  if(!binding.end){
   bound.add(binding.kegId);
   if(keg&&(keg.status!=='active'||keg.slot!==binding.slot))add('error','binding.kegStateMismatch','tap_sessions',record,'有效绑定与桶当前状态或销售位不一致。');
   const values={tap:binding.tap,kegId:binding.kegId,slot:binding.slot,beerId:keg?.beerId};
   for(const field of ['tap','kegId','slot','beerId'] as const){const value=values[field];if(value===undefined||field==='slot'&&value==='')continue;const seen=active.get(field)!;if(seen.has(value))add('error','binding.duplicateActive','tap_sessions',record,'同一对象存在多个有效绑定；暂停仍占绑定。',field,String(value));else seen.set(value,record);}
  }
 }
 if(completeCollection('tap_sessions'))for(const [i,keg] of rows('kegs').entries())if(keg.status==='active'&&!bound.has(keg.id))add('error','binding.missingActive','kegs',recordName(keg,i),'在售桶没有有效绑定。');
 for(const [i,event] of rows('keg_events').entries()){ref('keg_events',event,i,'kegId','kegs',event.kegId,true);ref('keg_events',event,i,'actorId','users',event.actorId,true);}
 const reportVersions=new Set<string>();for(const [i,report] of rows('daily_reports').entries()){const key=JSON.stringify([report.day,report.version]);if(!Number.isSafeInteger(report.version)||report.version<1||reportVersions.has(key))add('error','report.invalidVersion','daily_reports',recordName(report,i),'日报日期版本无效或重复。');reportVersions.add(key);}
 for(const [i,count] of rows('stocktakes').entries())for(const field of ['expected','seen']){
  if(!Array.isArray(count[field])){add('error','stocktake.invalidRows','stocktakes',recordName(count,i),'盘点记录列表无效。',field);continue;}
  const seen=new Set<string>();for(const item of count[field]){if(!item||typeof item!=='object'){add('error','stocktake.invalidEntry','stocktakes',recordName(count,i),'盘点列表包含无效条目。',field);continue;}ref('stocktakes',count,i,field+'.id','kegs',item.id);if(seen.has(item.id))add('error','stocktake.duplicateKeg','stocktakes',recordName(count,i),'盘点列表重复引用同桶。',field,item.id);seen.add(item.id);if(item.tap!==null&&(!Number.isInteger(item.tap)||item.tap<1||item.tap>20))add('error','stocktake.invalidTap','stocktakes',recordName(count,i),'盘点酒头记录无效。',field+'.tap');}
 }
 for(const [i,item] of rows('idempotency_requests').entries())if(typeof item.hash!=='string'||!item.hash)add('error','idempotency.missingFingerprint','idempotency_requests',recordName(item,i),'幂等指纹缺失；不输出指纹内容。','hash');
 for(const [i,user] of rows('users').entries()){
  if(!['admin','staff'].includes(user.role))add('error','employee.invalidRole','users',recordName(user,i),'员工基础角色无效。','role');
  if(user.templateId&&!Object.hasOwn(builtInTemplates,user.templateId))ref('users',user,i,'templateId','permission_templates',user.templateId);
 }
 for(const [i,session] of rows('auth_sessions').entries())ref('auth_sessions',session,i,'userId','users',session.userId);
 for(const [i,supplier] of rows('suppliers').entries()){
  if(!Array.isArray(supplier.beerIds)){add('error','supplier.invalidBeerIds','suppliers',recordName(supplier,i),'供应商供货能力引用列表无效。','beerIds');continue;}
  for(const id of supplier.beerIds)ref('suppliers',supplier,i,'beerIds','beers',id);
 }
 for(const [i,row] of rows('catalog_research').entries()){
  // Older saved worksheet rows may omit id/version; _id remains authoritative.
  if(row.id!==undefined&&row.id!==row._id)add('error','identity.businessIdMismatch','catalog_research',recordName(row,i),'资料行业务 ID 与文档 ID 不一致。','id');
  if(row.version!==undefined&&row.version!==null&&(!Number.isSafeInteger(row.version)||row.version<0))add('error','catalog.invalidVersion','catalog_research',recordName(row,i),'资料行版本不是非负安全整数。','version');
  for(const [field,target] of [['beerId','beers'],['supplierId','suppliers'],['cupId','catalog_cups']] as const)ref('catalog_research',row,i,field,target,row[field],true);
  if(typeof row._id==='string'&&row._id.startsWith('beer:')&&row.beerId!==row._id.slice(5))add('error','catalog.projectedIdentityMismatch','catalog_research',row._id,'保留投影行没有关联其原酒款稳定 ID。','beerId');
 }
 for(const [i,hidden] of rows('catalog_hidden_beers').entries())ref('catalog_hidden_beers',hidden,i,'_id','beers',hidden._id);
 const localImage=(collection:HealthCollection,doc:HealthDocument,i:number,field:string,value:unknown)=>{if(typeof value!=='string')return;const match=/^\/api\/beer-images\/([a-f0-9-]{36})$/.exec(value);if(match)ref(collection,doc,i,field,'beer_images',match[1]);};
 for(const [i,beer] of rows('beers').entries()){localImage('beers',beer,i,'imageUrl',beer.imageUrl);for(const field of ['6','7','8'])localImage('beers',beer,i,'catalog.'+field,beer.catalog?.[field]);}
 for(const [i,row] of rows('catalog_research').entries())for(const field of [6,7,8])localImage('catalog_research',row,i,'values.'+field,row.values?.[field]);
 // GridFS file IDs are BSON ObjectIds, unlike stable business string IDs.
 const imageFiles=new Set(rows('beer_image_files.files').map(doc=>String(doc._id)));
 for(const [i,image] of rows('beer_images').entries())if(image.fileId!==undefined&&image.fileId!==null&&completeCollection('beer_image_files.files')&&!imageFiles.has(String(image.fileId)))add('error','image.missingOriginal','beer_images',recordName(image,i),'图片引用的 GridFS 原文件元数据不存在。','fileId');
 const validSupplierReporter=(feedback:HealthDocument)=>{const source=feedback.source,member=byId('supplier_accounts').get(source?.memberId);return source?.realm==='supplier'&&validId(source.supplierId)&&validId(source.memberId)&&feedback.reporterId==='supplier:'+source.supplierId+':'+source.memberId&&!!member&&member.realm==='supplier'&&member.supplierId===source.supplierId;};
 for(const [i,member] of rows('supplier_accounts').entries())ref('supplier_accounts',member,i,'supplierId','suppliers',member.supplierId);
 for(const [i,feedback] of rows('employee_feedback').entries()){
  if(feedback.source?.realm==='supplier'){if(completeCollection('supplier_accounts')&&!validSupplierReporter(feedback))add('error','feedback.invalidSupplierReporter','employee_feedback',recordName(feedback,i),'供应商反馈提交人与原主体或成员不一致。','reporterId');}else ref('employee_feedback',feedback,i,'reporterId','users',feedback.reporterId);
  if(!Array.isArray(feedback.handlerUserIds))add('error','feedback.invalidHandlers','employee_feedback',recordName(feedback,i),'历史处理人稳定 ID 列表无效。');else for(const id of feedback.handlerUserIds)ref('employee_feedback',feedback,i,'handlerUserIds','users',id);
  if(completeCollection('employee_feedback_attachments')){const attached=rows('employee_feedback_attachments').some(item=>item.feedbackId===feedback._id);if(typeof feedback.hasScreenshot!=='boolean'||feedback.hasScreenshot!==attached)add('error','feedback.attachmentStateMismatch','employee_feedback',recordName(feedback,i),'反馈截图标记与附件引用不一致。');}
 }
 for(const [i,reply] of rows('employee_feedback_replies').entries()){
  ref('employee_feedback_replies',reply,i,'feedbackId','employee_feedback',reply.feedbackId);
  const feedback=byId('employee_feedback').get(reply.feedbackId);if(reply.actorId===null&&reply.kind==='automatic')continue;
  if(!(feedback&&reply.actorId===feedback.reporterId&&validSupplierReporter(feedback)))ref('employee_feedback_replies',reply,i,'actorId','users',reply.actorId);
  // A developer may handle any historical/unassigned ticket; actor references above preserve provenance after revocation.
 }
 for(const [i,file] of rows('employee_feedback_attachments').entries()){ref('employee_feedback_attachments',file,i,'feedbackId','employee_feedback',file.feedbackId);if(file._id!==file.feedbackId)add('error','feedback.attachmentIdentityMismatch','employee_feedback_attachments',recordName(file,i),'附件 ID 不等于所属反馈稳定 ID。');}
 for(const [i,notice] of rows('employee_feedback_notifications').entries()){
  ref('employee_feedback_notifications',notice,i,'feedbackId','employee_feedback',notice.feedbackId);ref('employee_feedback_notifications',notice,i,'recipientId','users',notice.recipientId);
  // Notification recipients include all developers, independent of assignment history.
 }
 const beerNameReviews:BeerNameReview[]=[],breweryNameReviews:BreweryNameReview[]=[],beerGroups=new Map<string,HealthDocument[]>(),breweryGroups=new Map<string,HealthDocument[]>();
 for(const beer of rows('beers')){
  if(labelKey(beer.name)&&labelKey(beer.brewery)){const key=JSON.stringify([labelKey(beer.brewery),labelKey(beer.name)]);beerGroups.set(key,[...(beerGroups.get(key)||[]),beer]);}
  if(labelKey(beer.brewery))breweryGroups.set(labelKey(beer.brewery),[...(breweryGroups.get(labelKey(beer.brewery))||[]),beer]);
 }
 for(const group of beerGroups.values())if(new Set(group.map(beer=>beer.id)).size>1){
  const evidence:BeerIdentityEvidence[]=group.map(beer=>({id:label(beer.id),name:label(beer.name),brewery:label(beer.brewery),abv:label(beer.abv),style:label(beer.style),origin:label(beer.origin),englishName:label(beer.catalog?.['5']),orderingSpecifications:[...new Set(rows('catalog_research').filter(row=>row.beerId===beer.id).map(row=>label(row.values?.[14])).filter(Boolean))].sort()}));
  const differingFields:string[]=[];for(const field of ['abv','style','origin','englishName'] as const)if(new Set(evidence.map(item=>item[field]).filter(known)).size>1)differingFields.push(field);
  const specs=evidence.map(item=>item.orderingSpecifications);if(specs.every(values=>values.length)&&new Set(specs.map(values=>JSON.stringify(values))).size>1)differingFields.push('orderingSpecifications');
  beerNameReviews.push({classification:differingFields.length?'recordedDifferences':'needsReview',identityStatus:'needsReview',duplicateConclusion:false,beerIds:evidence.map(item=>item.id),evidence,differingFields,message:differingFields.length?'已存属性或订购规格存在明确差异，不作为重复主档结论；实际版本身份仍需核对。':'名称相似且缺少独立版本身份依据，仅列为待核对，不能据此判定重复或自动合并。'});
 }
 for(const group of breweryGroups.values()){const labels=[...new Set(group.map(beer=>label(beer.brewery)))];if(labels.length>1)breweryNameReviews.push({classification:'needsReview',labels,beerIds:group.map(beer=>label(beer.id)),message:'酒厂只有文本字段，没有独立酒厂主档 ID；名称格式变体仅供核对，不代表重复酒厂对象。'});}
 let indexUnavailable=false;
 const requireIndex=(collection:HealthCollection,fields:string[],partial?:Record<string,unknown>)=>{
  const capture=input.indexes?.[collection];if(!capture||capture.status==='unavailable'){indexUnavailable=true;add('needsReview','index.notInspected',collection,'indexes','索引元数据未能读取，不能确认唯一约束。');return;}
  const match=capture.indexes.some(index=>index.unique===true&&index.sparse!==true&&Object.keys(index.key).length===fields.length&&fields.every(field=>index.key[field]===1||index.key[field]===-1)&&JSON.stringify(index.partialFilterExpression||{})===JSON.stringify(partial||{}));
  if(!match)add('error','index.missingUniqueConstraint',collection,'indexes','缺少预期唯一约束；检查不会创建或修复索引。',fields.join(','));
 };
 if(initialized){for(const field of ['tap','kegId','slot','beerId'])requireIndex('tap_sessions',[field],field==='slot'?{active:true,slot:{$gt:''}}:{active:true});requireIndex('daily_reports',['day','version']);requireIndex('users',['username']);requireIndex('employee_feedback_attachments',['feedbackId']);}
 const complete=missing.size===0&&truncated.size===0&&!indexUnavailable;
 const summary={errors:findings.filter(item=>item.severity==='error').length,needsReview:findings.filter(item=>item.severity==='needsReview').length+beerNameReviews.length+breweryNameReviews.length,information:findings.filter(item=>item.severity==='info').length+beerNameReviews.filter(item=>item.classification==='recordedDifferences').length};
 const status=!complete?'incomplete':summary.errors?'issuesFound':!initialized?'notInitialized':summary.needsReview?'reviewRequired':'noStructuralIssues';
 return {schemaVersion:1,readOnly:true,complete,status,counts,summary,findings,beerNameReviews,breweryNameReviews,indexMetadata:{...(input.indexMetadataObservedAt?{observedAt:input.indexMetadataObservedAt}:{}),snapshotConsistent:false},limitations:['只读报告不修复、去重、合并、初始化或更改索引。','酒厂是文本字段；没有独立版本字段，名称与订购规格不构成唯一自然键；别名／译名不会自动合并。','同一酒款多条订购资料或不同桶容量不作为重复主档证据。','索引元数据在业务快照事务之外读取，不能宣称二者同一时点。','不读取密码、会话令牌、配置、联系方式、反馈正文、截图字节或文件正文；不验证附件字节／摘要、真实经营完整性或现场硬件。']};
}

export function formatDataHealth(report:HealthReport):string{
 const display=(value:string)=>value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,character=>'\\u'+character.charCodeAt(0).toString(16).padStart(4,'0'));
 const lines=[`主数据只读检查：${report.status}`,`完整性：${report.complete?'本次范围完整':'不完整，不能给出健康结论'}；确定错误 ${report.summary.errors}；待核对 ${report.summary.needsReview}；信息 ${report.summary.information}`];
 for(const finding of report.findings)lines.push(`[${finding.severity}] ${finding.collection}/${display(finding.record)} ${finding.code}${finding.field?' ('+display(finding.field)+')':''}：${finding.message}`);
 for(const review of report.beerNameReviews)lines.push(`[${review.classification}] 酒款 ${review.beerIds.map(display).join('、')}：${review.message}`);
 for(const review of report.breweryNameReviews)lines.push(`[needsReview] 酒厂名称 ${review.labels.map(display).join(' / ')}：${review.message}`);
 lines.push(...report.limitations.map(value=>'说明：'+value));return lines.join('\n')+'\n';
}
