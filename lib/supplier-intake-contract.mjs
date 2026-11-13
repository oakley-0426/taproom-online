/**
 * Supplier intake v1: shared browser/Node data contract, with no I/O or database client.
 * This module proposes reviewable data only. It never creates a store command.
 */
export const INTAKE_SCHEMA_VERSION = 'supplier-intake.v2';

export const SUPPLIER_FIELD_DEFINITIONS = Object.freeze([
  {key:'supplierName',label:'供应商名称',section:'supplier',required:true,maxLength:200},
  {key:'contactName',label:'联系人',section:'supplier',required:true,maxLength:100},
  {key:'contactPhone',label:'联系电话',section:'supplier',required:true,maxLength:30},
  {key:'wechat',label:'微信',section:'supplier',maxLength:100},
  {key:'beerName',label:'酒款名称',section:'beer',required:true,maxLength:240},
  {key:'englishName',required:true,label:'英文名称',section:'beer',maxLength:240},
  {key:'brewery',label:'酒厂／品牌',section:'beer',required:true,maxLength:120},
  {key:'style',required:true,label:'酒款风格',section:'beer',maxLength:100},
  {key:'origin',required:true,label:'原产地',section:'beer',maxLength:100},
  {key:'abv',required:true,label:'酒精度',section:'beer',maxLength:20},
  {key:'ibu',label:'苦度 IBU',section:'beer',maxLength:20},
  {key:'description',required:true,label:'酒款介绍',section:'beer',maxLength:4000},
  {key:'ingredients',label:'原料／过敏原说明',section:'beer',maxLength:2000},
  {key:'productVersion',label:'产品版本',section:'beer',maxLength:200},
  {key:'storageAdvice',label:'储存建议',section:'beer',maxLength:1000},
  {key:'packageSpec',required:true,label:'包装／订货规格',section:'quote',maxLength:200},
  {key:'liters',required:true,label:'每桶容量（L）',section:'quote',maxLength:20},
  {key:'quotedPrice',required:true,label:'本次报价（元／桶）',section:'quote',maxLength:30},
  {key:'quoteCurrency',label:'原表报价币种',section:'quote',maxLength:10},
  {key:'quoteBasis',label:'原表单桶计价依据',section:'quote',maxLength:200},
  {key:'quoteSource',label:'原表报价依据',section:'source',maxLength:1000},
  {key:'quoteValidUntil',legacy:true,label:'报价有效期',section:'quote',maxLength:10},
  {key:'orderedCount',required:true,label:'订购数量（待核对）',section:'quote',maxLength:4},
  {key:'leadDays',legacy:true,label:'历史交货天数',section:'quote',maxLength:10},
  {key:'expectedArrivalDate',label:'预计到货日期',section:'quote',maxLength:10},
  {key:'untappdRating',label:'Untappd 原表评分',section:'beer',maxLength:30},
  {key:'untappdRatingCount',label:'评分人数（来源提供）',section:'beer',maxLength:30},
  {key:'untappdSource',label:'评分来源／核对状态',section:'source',maxLength:500},
  {key:'packagedDate',label:'包装／罐装日期',section:'beer',maxLength:100},
  {key:'bestBefore',label:'保质／到期说明',section:'beer',maxLength:200},
  {key:'availability',label:'来源供货状态',section:'source',maxLength:200},
  {key:'labelVolume',label:'酒标瓶罐容量',section:'beer',maxLength:100},
  {key:'notes',label:'补充说明',section:'source',maxLength:2000},
  {key:'attachments',label:'资料附件',section:'source',kind:'attachments',maxItems:6},
].map(field=>Object.freeze(field)));

export const SUPPLIER_ALLOWED_FIELDS = Object.freeze(SUPPLIER_FIELD_DEFINITIONS.map(field=>field.key));
export const SUPPLIER_REQUIRED_FIELDS = Object.freeze(SUPPLIER_FIELD_DEFINITIONS.filter(field=>field.required).map(field=>field.key));
export const ATTACHMENT_RULES = Object.freeze({maxItems:6,maxBytesPerFile:8*1024*1024,mimeTypes:Object.freeze(['image/jpeg','image/png','image/webp'])});
export const FORBIDDEN_INTERNAL_FIELDS = Object.freeze([
  'beerId','supplierId','catalogRowId','catalog','tags','catalogCupId','cupId','cupName',
  'salePrice','manualPrices','pricing','poster','posterDraft','inventory','kegs','sessions',
  'count','purchaseId','paymentStatus','settlementTerms','revision','permissions','role',
]);

const definitions = new Map(SUPPLIER_FIELD_DEFINITIONS.map(field=>[field.key,field]));
const has = (object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const plainObject = value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const cleanText = value=>typeof value==='string'?value.normalize('NFC').replace(/\r\n?/g,'\n').trim():typeof value==='number'&&Number.isFinite(value)?String(value):'';
const validReference = value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(value);
const error = (field,code,message)=>({field,code,message});
const supplied = value=>value!==undefined&&value!==null&&value!=='';
const validDate = value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

/** Trim and canonicalize only allowlisted fields; callers must validate raw input too.
 * @param {any} input
 * @returns {Record<string, any>}
 */
export function normalizeSupplierFields(input={}) {
  const raw=plainObject(input)?input:{};
  const fields={};
  for(const definition of SUPPLIER_FIELD_DEFINITIONS) {
    if(definition.key==='attachments') {
      fields.attachments=Array.isArray(raw.attachments)?raw.attachments.map(attachment=>({
        id:cleanText(attachment?.id),name:cleanText(attachment?.name),
        type:cleanText(attachment?.type).toLowerCase(),size:attachment?.size,
      })):[];
    } else fields[definition.key]=cleanText(raw[definition.key]);
  }
  fields.contactPhone=fields.contactPhone.replace(/[\s()（）-]/g,'');
  fields.abv=fields.abv.replace(/\s*%$/,'');
  return fields;
}

/** partial:true permits incomplete drafts while still rejecting malformed values.
 * @param {any} input
 */
export function validateSupplierFields(input={}, {partial=false}={}) {
  const fields=normalizeSupplierFields(input),errors=[];
  if(!plainObject(input))return {ok:false,fields,errors:[error('$','invalid_object','请提交有效的资料对象')]};
  for(const key of Object.keys(input))if(!definitions.has(key))errors.push(error(key,'field_not_allowed','该字段不属于供应商可填写范围'));
  for(const definition of SUPPLIER_FIELD_DEFINITIONS) {
    const {key,label,maxLength,required}=definition;
    if(key==='attachments')continue;
    const raw=input[key],value=fields[key];
    if(supplied(raw)&&typeof raw!=='string'&&!(typeof raw==='number'&&['abv','ibu','liters','quotedPrice','leadDays','orderedCount'].includes(key)&&Number.isFinite(raw)))errors.push(error(key,'invalid_type',`${label}格式不正确`));
    if(!partial&&required&&!value)errors.push(error(key,'required',`请填写${label}`));
    if(value.length>maxLength)errors.push(error(key,'too_long',`${label}请控制在${maxLength}字以内`));
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))errors.push(error(key,'invalid_text',`${label}含有无效控制字符`));
  }
  if(fields.contactPhone&&!/^\+?\d{7,15}$/.test(fields.contactPhone))errors.push(error('contactPhone','invalid_phone','请填写7—15位联系电话，可带国际区号'));
  for(const [key,max,label] of [['abv',100,'酒精度'],['ibu',2000,'苦度']])if(fields[key]&&(!/^\d+(?:\.\d+)?$/.test(fields[key])||Number(fields[key])>max))errors.push(error(key,'invalid_number',`${label}应为0—${max}之间的数字`));
  if(fields.liters&&(!/^\d+(?:\.\d{1,3})?$/.test(fields.liters)||Number(fields.liters)<=0||Number(fields.liters)>1000))errors.push(error('liters','invalid_capacity','容量应为大于0且不超过1000的数字，最多三位小数'));
  if(fields.quotedPrice&&(!/^\d{1,9}(?:\.\d{1,2})?$/.test(fields.quotedPrice)||Number(fields.quotedPrice)<=0))errors.push(error('quotedPrice','invalid_price','报价应为大于0的金额，最多两位小数'));
  if(fields.expectedArrivalDate&&!validDate(fields.expectedArrivalDate))errors.push(error('expectedArrivalDate','invalid_date','预计到货日期应为有效年月日'));
  if(fields.quoteValidUntil&&!validDate(fields.quoteValidUntil))errors.push(error('quoteValidUntil','invalid_date','报价有效期应为有效日期'));
  if(fields.orderedCount&&(!/^[1-9]\d{0,2}$/.test(fields.orderedCount)||Number(fields.orderedCount)>100))errors.push(error('orderedCount','invalid_ordered_count','订购数量应为1—100的整数，未知可留空'));
  if(fields.leadDays&&(!/^\d{1,4}$/.test(fields.leadDays)||Number(fields.leadDays)>3650))errors.push(error('leadDays','invalid_days','交货天数应为0—3650的整数'));
  if(input.attachments!==undefined&&!Array.isArray(input.attachments))errors.push(error('attachments','invalid_attachments','附件格式不正确'));
  if(fields.attachments.length>ATTACHMENT_RULES.maxItems)errors.push(error('attachments','too_many_attachments','最多上传6份附件'));
  const attachmentIds=new Set();
  fields.attachments.forEach((attachment,index)=>{
    const source=input.attachments[index],path=`attachments.${index}`;
    if(!plainObject(source)||Object.keys(source).some(key=>!['id','name','type','size'].includes(key)))errors.push(error(path,'invalid_attachment','附件只接受私有引用和文件元数据'));
    if(!validReference(attachment.id)||attachmentIds.has(attachment.id))errors.push(error(path,'invalid_attachment_reference','附件引用无效或重复'));
    attachmentIds.add(attachment.id);
    if(!attachment.name||attachment.name.length>240||/[\u0000-\u001f\u007f/\\]/.test(attachment.name))errors.push(error(path,'invalid_filename','附件名称不正确'));
    if(!ATTACHMENT_RULES.mimeTypes.includes(attachment.type))errors.push(error(path,'invalid_mime','图片仅支持 JPG、PNG 或 WebP'));
    if(!Number.isSafeInteger(attachment.size)||attachment.size<1||attachment.size>ATTACHMENT_RULES.maxBytesPerFile)errors.push(error(path,'invalid_size','每张图片需大于0且不超过8MB'));
  });
  return {ok:errors.length===0,fields,errors};
}

/** Saved library references need purchase facts, while descriptive fields remain optional. */
export function validateSupplierOrderFields(input={}) {
 const result=validateSupplierFields(input,{partial:true});
 for(const key of ['supplierName','beerName','packageSpec','liters','quotedPrice','orderedCount'])if(!result.fields[key])result.errors.push(error(key,'required',`请填写${definitions.get(key).label}`));
 result.ok=result.errors.length===0;return result;
}

export class IntakeContractError extends Error {
  constructor(message,errors=[]) {super(message);this.name='IntakeContractError';this.errors=errors;}
}

/** Server-owned context must be reconstructed from a verified invite in production. */
export function createSubmissionEnvelope(input,context={}) {
  const result=validateSupplierFields(input);
  if(!result.ok)throw new IntakeContractError('请先完善资料再提交',result.errors);
  const contextErrors=[];
  for(const key of ['submissionId','inviteReference','idempotencyKey'])if(!validReference(context[key]))contextErrors.push(error(key,'invalid_reference','提交、邀请和幂等引用必须由调用方提供有效的不透明标识'));
  if(typeof context.submittedAt!=='string'||!Number.isFinite(Date.parse(context.submittedAt)))contextErrors.push(error('submittedAt','invalid_timestamp','请提供有效提交时间'));
  if(!['preview','staging'].includes(context.integrationMode))contextErrors.push(error('integrationMode','invalid_mode','此契约只生成预览或待审核资料'));
  const base=context.baseVersion??null;
  if(base!==null) {
    if(!plainObject(base)||Object.keys(base).some(key=>!['storeRevision','beerSnapshotHash','supplierVersion','catalogRowVersion'].includes(key)))contextErrors.push(error('baseVersion','invalid_base','基线版本字段不正确'));
    else {
      for(const key of ['storeRevision','supplierVersion','catalogRowVersion'])if(base[key]!==undefined&&base[key]!==null&&(!Number.isSafeInteger(base[key])||base[key]<0))contextErrors.push(error(`baseVersion.${key}`,'invalid_version','基线版本应为非负整数或空'));
      if(base.beerSnapshotHash!==undefined&&base.beerSnapshotHash!==null&&!/^[a-f0-9]{64}$/.test(base.beerSnapshotHash))contextErrors.push(error('baseVersion.beerSnapshotHash','invalid_hash','酒款快照应为后端计算的SHA-256摘要'));
    }
  }
  if(contextErrors.length)throw new IntakeContractError('提交上下文不正确',contextErrors);
  const provenance={kind:'supplier-self-report',submissionId:context.submissionId,inviteReference:context.inviteReference,submittedAt:context.submittedAt,verification:'pending-review'};
  return {
    schemaVersion:INTAKE_SCHEMA_VERSION,submissionId:context.submissionId,
    inviteReference:context.inviteReference,idempotencyKey:context.idempotencyKey,
    submittedAt:context.submittedAt,integrationMode:context.integrationMode,
    status:'pending_review',baseVersion:base?{...base}:null,fields:result.fields,
    fieldSources:Object.fromEntries(Object.entries(result.fields).filter(([,value])=>Array.isArray(value)?value.length>0:value!=='').map(([key])=>[key,{...provenance}])),
    boundaries:{automaticMasterWrite:false,automaticInventoryWrite:false,quoteIsPurchase:false,attachmentsPrivate:true},
  };
}

export const ADOPTION_FIELD_MAPPING = Object.freeze({
  beerName:{scope:'beer-master',target:'name'},brewery:{scope:'beer-master',target:'brewery'},
  abv:{scope:'beer-master',target:'abv'},description:{scope:'beer-master',target:'catalog.2'},
  englishName:{scope:'beer-master',target:'catalog.5'},
  style:{scope:'classification-review',target:'style/styleLabel'},origin:{scope:'classification-review',target:'origin/originLabel'},
  supplierName:{scope:'supplier-review',target:'name'},contactName:{scope:'supplier-review',target:'contact'},
  contactPhone:{scope:'supplier-review',target:'phone'},wechat:{scope:'supplier-review',target:'wechat'},
  packageSpec:{scope:'supplier-quote',target:'packageSpec'},liters:{scope:'supplier-quote',target:'liters'},
  quotedPrice:{scope:'supplier-quote',target:'amountCnyPerKeg'},quoteValidUntil:{scope:'supplier-quote',target:'validUntil'},
  orderedCount:{scope:'supplier-quote',target:'orderedCount'},
  leadDays:{scope:'supplier-quote',target:'leadDays'},expectedArrivalDate:{scope:'supplier-quote',target:'expectedArrivalDate'},
  attachments:{scope:'private-attachment-review',target:'privateSourceReferences'},
  untappdRating:{scope:'source-only',target:null},untappdRatingCount:{scope:'source-only',target:null},untappdSource:{scope:'source-only',target:null},
  packagedDate:{scope:'source-only',target:null},bestBefore:{scope:'source-only',target:null},availability:{scope:'source-only',target:null},labelVolume:{scope:'source-only',target:null},
  ingredients:{scope:'source-only',target:null},ibu:{scope:'source-only',target:null},
  productVersion:{scope:'identity-review',target:null},storageAdvice:{scope:'source-only',target:null},notes:{scope:'source-only',target:null},
});

/** Internal review helper only. It deliberately returns no command payload or write permission. */
export function previewAdoption(envelope,context={}) {
  if(!['supplier-intake.v1',INTAKE_SCHEMA_VERSION].includes(envelope?.schemaVersion))throw new IntakeContractError('资料契约版本不兼容');
  const checked=validateSupplierFields(envelope.fields);
  if(!checked.ok)throw new IntakeContractError('待审核资料格式不正确',checked.errors);
  if(!Array.isArray(context.selectedFields)||context.selectedFields.some(key=>!SUPPLIER_ALLOWED_FIELDS.includes(key)))throw new IntakeContractError('请显式选择要采纳的资料字段');
  const conflicts=[],base=envelope.baseVersion;
  for(const [key,currentKey] of [['storeRevision','currentStoreRevision'],['beerSnapshotHash','currentBeerSnapshotHash'],['supplierVersion','currentSupplierVersion'],['catalogRowVersion','currentCatalogRowVersion']]) {
    if(base?.[key]!==undefined&&base[key]!==null&&context[currentKey]!==undefined&&base[key]!==context[currentKey])conflicts.push({kind:key,expected:base[key],actual:context[currentKey],resolution:'retain-both-and-review'});
  }
  const selected=[...new Set(context.selectedFields)];
  const proposals=selected.filter(key=>key==='attachments'?checked.fields.attachments.length>0:checked.fields[key]!=='').map(key=>({field:key,value:checked.fields[key],...ADOPTION_FIELD_MAPPING[key],source:envelope.fieldSources?.[key]??null}));
  return {
    schemaVersion:INTAKE_SCHEMA_VERSION,submissionId:envelope.submissionId,
    targetBeerId:typeof context.currentBeer?.id==='string'?context.currentBeer.id:null,
    requiresIdentityReview:!context.currentBeer?.id||selected.includes('productVersion'),
    committable:false,humanReviewRequired:true,conflicts,proposals,
    quote:{currency:'CNY',unit:'per-keg',fields:proposals.filter(item=>item.scope==='supplier-quote')},
    warnings:[
      '当前结果仅供内部审核；采用前须重新读取主档并由原权限、事务、revision与幂等机制保存。',
      '不能按酒名自动关联或合并；版本与规格有疑点时保留候选，人工确认稳定酒款ID。',
      '供应商报价独立保留，不直接改采购成本、订单、库存或付款。',
      '外部附件需私有保存、检查真实文件类型及内容；图片另经审核后进入原图库。',
      ...(!base?['邀请未带内部基线；审核时必须读取并记录最新主档版本。']:[]),
    ],
  };
}

// Identity excludes quantity and quote. A name without known capacity or packaging
// is deliberately not merged with another uncertain source row.
export function supplierItemIdentity(input={}) {
 const f=normalizeSupplierFields(input);
 if(!f.beerName||!f.brewery||!f.liters||!f.packageSpec)return null;
 const word=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-US');
 return JSON.stringify([word(f.beerName),word(f.brewery),String(Number(f.liters)),word(f.packageSpec),word(f.productVersion)]);
}
export function duplicateSupplierItems(items=[]) {
 const seen=new Map(),duplicates=[];
 items.forEach((item,index)=>{const key=supplierItemIdentity(item.fields??item);if(key&&seen.has(key))duplicates.push({index,firstIndex:seen.get(key)});else if(key)seen.set(key,index);});
 return duplicates;
}
export function missingSupplierBeerFields(input={}) {
 const f=normalizeSupplierFields(input);
 return SUPPLIER_FIELD_DEFINITIONS.filter(d=>d.required&&d.section!=='supplier'&&!['orderedCount','quotedPrice'].includes(d.key)&&!f[d.key]).map(d=>d.key);
}

/** Explicit packaging evidence only; capacities, beer styles and unknown units do not imply a keg.
 * @param {string} name
 * @param {string} [packageSpec]
 */
export function hasExplicitKegPackaging(name,packageSpec='') {
  const volume=/[0-9]+(?:\.[0-9]+)?\s*(?:ml|l|毫升|升)(?![a-zA-Z0-9])(?:\s*[x×*]\s*[0-9]+)?/gi;
  const source=cleanText(name).normalize('NFKC').replace(volume,'');
  const spec=cleanText(packageSpec).normalize('NFKC').replace(volume,'').replace(/[\s()\/|·:;-]/g,'');
  if(/^(?:桶|桶装|铁桶|钢桶|一次性桶|太空桶|keg)$/i.test(spec))return true;
  return /\(\s*(?:桶|桶装|铁桶|钢桶|一次性桶|太空桶|keg)\s*\)|\/\s*桶\s*$|(?:桶装|铁桶|钢桶|一次性桶|太空桶|\bkeg\b)\s*$/i.test(source);
}

/** Derive editable supplier order fields from the validated image evidence.
 * This does not change the archived document, infer unknown quantities, or create an order.
 * @param {any} row
 */
export function supplierOrderReviewFields(row) {
  const sourceName=cleanText(row.name),brewery=cleanText(row.brewery),warnings=[];
  const capacity=/([0-9]+(?:\.[0-9]+)?)\s*(ml|l|毫升|升)(?![a-zA-Z0-9])((?:\s*[x×*]\s*[0-9]+)?)/gi;
  const allCapacities=[...sourceName.matchAll(capacity)].filter(match=>match.index===0||!/[0-9.]/.test(sourceName[match.index-1]));
  const capacities=allCapacities.filter(match=>{
    const before=sourceName.slice(0,match.index),after=sourceName.slice(match.index+match[0].length);
    const remainingTail=after.replace(capacity,'').replace(/(?:桶装|铁桶|钢桶|一次性桶|太空桶|\bkeg\b)|[/／]\s*桶|[（(]\s*桶\s*[）)]/gi,'').replace(/[\s（）()·/／|:：,，;；-]/g,'');
    const bracketed=/[（(]\s*$/.test(before)&&/^\s*[）)]/.test(after);
    const adjacentPackage=/(?:[（(]\s*(?:桶|桶装|铁桶|钢桶|一次性桶|太空桶|keg)\s*[）)]|桶装|铁桶|钢桶|一次性桶|太空桶|\bkeg)\s*$/i.test(before)||/^\s*(?:[/／]\s*桶|[（(]\s*(?:桶|桶装|铁桶|钢桶|一次性桶|太空桶|keg)\s*[）)])/i.test(after);
    return !remainingTail||bracketed||adjacentPackage;
  });
  if(capacities.length!==allCapacities.length)warnings.push('名称中的容量形式文字未能确认是规格，已保留原酒名；请对照原图核对。');
  const volumes=capacities.map(match=>Number(match[1])*(/^(?:ml|毫升)$/i.test(match[2])?1:1000));
  const validVolumes=volumes.filter(value=>value>0&&value<=1000000),unique=[...new Set(validVolumes)];
  const sourceMilliliters=typeof row.milliliters==='string'&&row.milliliters!==''?Number(row.milliliters):null;
  let liters=sourceMilliliters!==null&&Number.isFinite(sourceMilliliters)&&sourceMilliliters>0?String(sourceMilliliters/1000):'';
  if(unique.length>1||validVolumes.length!==volumes.length||unique.length===1&&sourceMilliliters!==null&&sourceMilliliters!==unique[0]) {
    warnings.push(`容量信息矛盾：原酒名“${sourceName}”${sourceMilliliters!==null?`；独立容量列为 ${sourceMilliliters/1000} L`:''}。容量已留空，请对照原图核对后填写。`);
    liters='';
  } else if(unique.length===1&&!liters)liters=String(unique[0]/1000);
  let beerName=sourceName;
  // Remove only explicit unit-bearing volume spans, not arbitrary digits or brackets.
  for(const match of [...capacities].reverse())beerName=beerName.slice(0,match.index)+beerName.slice(match.index+match[0].length);
  const packagePattern=/[（(]\s*(桶|桶装|铁桶|钢桶|一次性桶|太空桶|keg)\s*[）)]|[/／]\s*(桶)\s*$|(?:桶装|铁桶|钢桶|一次性桶|太空桶|\bkeg\b)\s*$/gi;
  const packageLabels=[...beerName.matchAll(packagePattern)].map(match=>match[1]||match[2]||match[0].trim());
  beerName=beerName.replace(packagePattern,'').replace(/[（(]\s*[）)]/g,'').replace(/\s{2,}/g,' ').replace(/^[\s·/／|:：-]+|[\s·/／|:：-]+$/g,'').trim();
  // An explicitly recognized brewery prefix can be separated only at a visible delimiter.
  if(brewery&&beerName.startsWith(brewery)) {
    const rest=beerName.slice(brewery.length);
    if(/^\s*[·/／|:：-]\s*\S/.test(rest))beerName=rest.replace(/^\s*[·/／|:：-]\s*/,'');
  }
  if(!beerName){beerName=sourceName;warnings.push('拆分规格后未得到可靠酒名，请对照原图填写正式酒款名称。');}
  const explicitKeg=hasExplicitKegPackaging(sourceName,cleanText(row.packageSpec));
  const packaging=row.packaging==='unknown'&&explicitKeg?'keg':row.packaging;
  if(row.packaging==='unsupported'&&explicitKeg)warnings.push('包装标记与识别分类不一致，本行仍排除，请对照原图核对。');
  const packageSpec=cleanText(row.packageSpec)||[packageLabels[0],...capacities.filter(match=>match[3]).map(match=>match[0])].filter(Boolean).join(' ')||(packaging==='keg'?'桶装':'');
  if(!row.count)warnings.push('订购桶数未提供，请核对后填写；不会默认一桶。');
  if(row.priceBasis==='line-total')warnings.push('原单金额为行合计或总价，未采用为每桶报价。');
  else if(row.priceBasis==='unknown')warnings.push('报价单位或币种未明确，每桶报价保持留空。');
  if(packaging==='unknown')warnings.push('包装未明确，请核对是否为桶装；选中候选不代表已经订购。');
  return {sourceId:row.id,sourceName,selected:packaging==='keg',excluded:packaging==='unsupported',packaging,
    beerName,brewery,productVersion:cleanText(row.productVersion),liters,orderedCount:row.count||'',
    quotedPrice:packaging==='keg'&&row.priceBasis==='per-keg'?row.purchasePrice||'':'',packageSpec,warnings};
}

/** Exact order-level scope. References are verified against owned private files at commit. */
export function supplierOrderMaterialScope(items=[]) {
 return items.flatMap((item,itemIndex)=>{const attachments=item.fields?.attachments||[];return attachments.length?[{itemIndex,attachmentIds:attachments.map(file=>file.id).sort()}]:[];});
}
export function validateOrderMaterialPermission(value,items=[]) {
 const materials=supplierOrderMaterialScope(items);
 if(!plainObject(value)||Object.keys(value).some(key=>!['confirmed','materials'].includes(key))||typeof value.confirmed!=='boolean'||!Array.isArray(value.materials))return false;
 if(materials.length&&value.confirmed!==true)return false;
 return value.materials.length===materials.length&&value.materials.every((entry,index)=>plainObject(entry)&&Object.keys(entry).length===2&&Object.keys(entry).every(key=>['itemIndex','attachmentIds'].includes(key))&&entry.itemIndex===materials[index].itemIndex&&Array.isArray(entry.attachmentIds)&&entry.attachmentIds.length===materials[index].attachmentIds.length&&[...entry.attachmentIds].sort().every((id,position)=>id===materials[index].attachmentIds[position]));
}
