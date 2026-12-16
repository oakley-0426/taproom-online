import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,mkdtemp,rm,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {once} from 'node:events';
import {BSON} from 'mongodb';
import {createSearchDraftTtlIndex,createObservationTtlIndex} from './mongo.mjs';

const {EJSON}=BSON;
export const streamFormat='taproom-mongo-backup-v3';
const marker=Symbol('validated-stream-backup');
export const isStreamBackup=value=>value?.[marker]===true;
const buckets=['beer_image_files','catalog_file_data','lifecycle_asset_data'];
const recordLimit=128*1024*1024; // A <=16 MiB BSON document may expand through JSON escaping; files span unlimited records.
const requireValue=(condition,message)=>{if(!condition)throw Error(message);};
const encode=value=>EJSON.stringify(value,null,0,{relaxed:false})+'\n';
const order=name=>name.endsWith('.chunks')?{files_id:1,n:1,_id:1}:{_id:1};
const idKey=value=>EJSON.stringify(value,null,0,{relaxed:false});

// Byte buffers and extracted text are never retained across archive records.
function relationState(helpers){
 const collections=Object.fromEntries(helpers.collections.map(name=>[name,[]]));
 const ids=new Map(helpers.collections.map(name=>[name,new Set()]));
 const files=Object.fromEntries(buckets.map(name=>[name,new Map()]));
 const chunks=Object.fromEntries(buckets.map(name=>[name+'.chunks',new Map()]));
 const libraryIds=new Set();
 return {collections,ids,files,chunks,libraryIds,inspectOrderOriginal:helpers.inspectOrderOriginal,inspectFeishuVersion:helpers.inspectFeishuVersion,inspectSupplierIntakeFile:helpers.inspectSupplierIntakeFile,validateObservationDocument:helpers.validateObservationDocument};
}
function inspectDocument(state,name,doc){
 requireValue(doc&&typeof doc==='object'&&!Array.isArray(doc)&&(typeof doc._id==='string'&&doc._id.length>0||doc._id instanceof BSON.ObjectId&&buckets.some(bucket=>name.startsWith(bucket+'.'))),'备份文档 ID 无效：'+name);
 const key=idKey(doc._id),ids=state.ids.get(name);
 requireValue(!ids.has(key),'备份文档 ID 重复：'+name);ids.add(key);
 if(name==='operations_observation_events'){
  requireValue(state.validateObservationDocument?.(doc),'运营观察事件无效');
  // No cross-document business references: do not retain dialogue/text in memory
  // while streaming potentially large observation archives.
  state.collections[name].push({_id:doc._id});return;
 }
 const bucket=buckets.find(bucket=>name.startsWith(bucket+'.'));
 if(bucket){
  if(name.endsWith('.files')){
   requireValue(Number.isSafeInteger(doc.length)&&doc.length>=0&&Number.isSafeInteger(doc.chunkSize)&&doc.chunkSize>0,'备份原文件长度无效');
   const metadata={_id:doc._id,length:doc.length,chunkSize:doc.chunkSize};
   state.files[bucket].set(key,metadata);state.collections[name].push(metadata);
  }else{
   const fileKey=idKey(doc.files_id),file=state.files[bucket].get(fileKey),stats=state.chunks[name].get(fileKey)||{count:0,...(bucket==='lifecycle_asset_data'?{hash:createHash('sha256')}:{})};
   requireValue(file&&Number.isSafeInteger(doc.n)&&doc.n===stats.count&&doc.data instanceof BSON.Binary&&doc.data.length()===Math.min(file.chunkSize,file.length-doc.n*file.chunkSize),'备份原文件分块引用、序号或长度无效');
   stats.hash?.update(Buffer.from(doc.data.buffer).subarray(0,doc.data.length()));stats.count++;state.chunks[name].set(fileKey,stats);
  }
  return;
 }
 if(name==='catalog_file_text'){
  requireValue(state.libraryIds.has(doc.fileId)&&typeof doc.text==='string'&&typeof doc.folded==='string','备份资料文字片段引用或格式无效');return;
 }
 if(name==='catalog_files'){state.libraryIds.add(doc._id);state.collections[name].push({_id:doc._id,fileId:doc.fileId,size:doc.size});return;}
 if(name==='beer_images'){state.collections[name].push({_id:doc._id,fileId:doc.fileId});return;}
 if(name==='booking_payment_proofs'){
  const {dataBase64,...metadata}=doc;
  requireValue(typeof dataBase64==='string' && createHash('sha256').update(JSON.stringify(dataBase64)).digest('hex')===doc.sha256,'实付水单完整性校验失败');
  state.collections[name].push(metadata);return;
 }
 if(name==='booking_payment_files'){
  requireValue(typeof doc.dataBase64==='string' && createHash('sha256').update(Buffer.from(doc.dataBase64,'base64')).digest('hex')===doc._id,'付款原件完整性校验失败');
  state.collections[name].push({_id:doc._id});return;
 }
 if(name==='purchase_order_originals'){state.collections[name].push(state.inspectOrderOriginal(doc));return;}
 if(name==='purchase_import_sources'){
  const {imageBase64,...metadata}=doc;
  requireValue(typeof imageBase64==='string'&&imageBase64.length<=6990508,'备份订购图片原件格式无效');
  const bytes=Buffer.from(imageBase64,'base64');requireValue(bytes.toString('base64')===imageBase64,'备份订购图片原件编码无效');
  state.collections[name].push({...metadata,verifiedSize:bytes.length,verifiedSha256:createHash('sha256').update(bytes).digest('hex')});return;
 }
 if(name==='feishu_approval_versions'){
  state.collections[name].push(state.inspectFeishuVersion(doc));return;
 }
 if(name==='supplier_intake_files'){
  state.collections[name].push(state.inspectSupplierIntakeFile(doc));return;
 }
 if(name==='employee_feedback_attachments'){
  requireValue(doc.data instanceof BSON.Binary,'备份反馈附件格式无效');
  const size=doc.data.length(),verifiedSha256=createHash('sha256').update(Buffer.from(doc.data.buffer).subarray(0,size)).digest('hex');
  state.collections[name].push({_id:doc._id,feedbackId:doc.feedbackId,mimeType:doc.mimeType,sha256:doc.sha256,size,verifiedSha256});return;
 }
 // These collections have no additional cross-document relationships.
 if(['catalog_search_drafts','catalog_options','catalog_hidden_beers','catalog_deleted_rows','catalog_cups'].includes(name)){state.collections[name].push({_id:doc._id});return;}
 state.collections[name].push(doc);
}
function summaryFor(state,counts,helpers,missing=[]){
 for(const stats of state.chunks['lifecycle_asset_data.chunks'].values())if(stats.hash){stats.sha256=stats.hash.digest('hex');delete stats.hash;}
 helpers.validateRelations(state.collections,state);
 const beerIds=new Set(state.collections.beers.map(doc=>doc._id));
 return {legacy:false,missing,missingFixedIds:['fixed-normal','fixed-chat','fixed-east','fixed-maao'].filter(id=>!beerIds.has(id)),counts};
}
function descriptor(path,header,manifest,summary,documentDigests,tempDirectory){
 return {format:streamFormat,path,database:header.database,at:header.at,manifest,summary,documentDigests,tempDirectory,[marker]:true};
}
async function append(stream,line){if(stream.errored)throw stream.errored;if(!stream.write(line))await once(stream,'drain');}

export async function captureStreamBackup(db,client,helpers){
 // Real MongoDB databases expose listCollections. Narrow test adapters may omit
 // it, but a new production collection must never be silently left out.
 if(typeof db.listCollections==='function'){
  const listed=await db.listCollections({},{nameOnly:true}).toArray(),allowed=new Set([...helpers.collections,...(helpers.excludedCollections??[])]);
  requireValue(listed.every(collection=>allowed.has(collection.name)),'检测到未纳入备份清单的集合，请先核对业务归属并更新备份覆盖；本次未生成备份');
 }
 const directory=await mkdtemp(join(tmpdir(),'taproom-backup-')),path=join(directory,'snapshot.jsonl'),session=client.startSession();
 try{
  const result=await session.withTransaction(async()=>{
   const stream=createWriteStream(path,{flags:'w',mode:0o600}),failure=()=>{};stream.on('error',failure);
   try{
    await once(stream,'open');
    const header={format:streamFormat,at:new Date(),database:db.databaseName,collections:helpers.collections};
    const counts=Object.fromEntries(helpers.collections.map(name=>[name,0])),hash=createHash('sha256'),state=relationState(helpers);
    const digests=Object.fromEntries(helpers.collections.map(name=>[name,createHash('sha256')]));
    const published=Object.fromEntries(buckets.map(bucket=>[bucket,new Set()]));
    const headerLine=encode(header);hash.update(headerLine);await append(stream,headerLine);
    for(const name of helpers.collections){
     const bucket=buckets.find(bucket=>name.startsWith(bucket+'.'));
     for await(const doc of db.collection(name).find({},{session}).sort(order(name))){
      // Uploads stage chunks before publishing their business metadata. Neither
      // incomplete uploads nor crash leftovers belong to a business snapshot.
      if(bucket&&!published[bucket].has(idKey(name.endsWith('.files')?doc._id:doc.files_id)))continue;
      inspectDocument(state,name,doc);
      if(name==='beer_images'&&doc.fileId)published.beer_image_files.add(idKey(doc.fileId));
      if(name==='catalog_files'&&doc.fileId)published.catalog_file_data.add(idKey(doc.fileId));
      if(name==='lifecycle_assets'&&doc.fileId)published.lifecycle_asset_data.add(idKey(doc.fileId));
      const line=encode({collection:name,document:doc});hash.update(line);digests[name].update(helpers.canonical(doc)+'\n');counts[name]++;await append(stream,line);
     }
    }
    const summary=summaryFor(state,counts,helpers),manifest={counts,sha256:hash.digest('hex')};
    await append(stream,encode({manifest}));stream.end();await once(stream,'finish');
    return descriptor(path,header,manifest,summary,Object.fromEntries(helpers.collections.map(name=>[name,digests[name].digest('hex')])),directory);
   }catch(error){stream.destroy();throw error;}
  },{readConcern:{level:'snapshot'}});
  return result;
 }catch(error){await rm(directory,{recursive:true,force:true});throw error;}
 finally{await session.endSession();}
}

async function* archiveLines(path){
 let remaining='';
 for await(const chunk of createReadStream(path,{encoding:'utf8'})){
  remaining+=chunk;let index;
  while((index=remaining.indexOf('\n'))>=0){
   requireValue(index<=recordLimit,'备份单条记录过大或格式损坏');const line=remaining.slice(0,index+1);remaining=remaining.slice(index+1);yield line;
  }
  requireValue(remaining.length<=recordLimit,'备份单条记录过大或格式损坏');
 }
 requireValue(!remaining.length,'备份记录被截断，缺少完整行');
}
export async function readStreamBackup(path,helpers,onDocument){
 let header,manifest,section=0;
 const counts=Object.fromEntries(helpers.collections.map(name=>[name,0])),hash=createHash('sha256'),state=relationState(helpers);
 const digests=Object.fromEntries(helpers.collections.map(name=>[name,createHash('sha256')]));
 for await(const line of archiveLines(path)){
  requireValue(!manifest,'备份完整性清单后包含多余记录');
  let record;try{record=EJSON.parse(line);}catch{throw Error('备份记录不是有效的 MongoDB EJSON');}
  if(!header){
   const acceptedCollections=[helpers.collections,...(helpers.legacyCollectionLists??[])];
   requireValue(record?.format===streamFormat&&record.at instanceof Date&&Number.isFinite(record.at.getTime())&&typeof record.database==='string'&&record.database.length>0&&acceptedCollections.some(names=>JSON.stringify(record.collections)===JSON.stringify(names)),'备份v3文件头或集合清单无效');
   header=record;hash.update(line);continue;
  }
  if(record?.manifest){manifest=record.manifest;continue;}
  const name=record?.collection,index=helpers.collections.indexOf(name);
  requireValue(index>=section&&index>=0&&record.document,'备份集合记录顺序或格式无效');section=index;
  inspectDocument(state,name,record.document);hash.update(line);digests[name].update(helpers.canonical(record.document)+'\n');counts[name]++;
  if(onDocument)await onDocument(name,record.document);
 }
 requireValue(header&&manifest&&manifest.counts&&Object.keys(manifest.counts).length===header.collections.length&&header.collections.every(name=>manifest.counts[name]===counts[name])&&helpers.collections.filter(name=>!header.collections.includes(name)).every(name=>counts[name]===0),'备份集合计数不匹配或缺少完整性清单');
 requireValue(typeof manifest.sha256==='string'&&manifest.sha256===hash.digest('hex'),'备份 SHA-256 校验失败');
 const missing=helpers.collections.filter(name=>!header.collections.includes(name));
 return descriptor(path,header,manifest,summaryFor(state,counts,helpers,missing),Object.fromEntries(helpers.collections.map(name=>[name,digests[name].digest('hex')])));
}

export async function writeStreamBackup(payload,directory,helpers){
 const checked=await readStreamBackup(payload.path,helpers);
 await mkdir(directory,{recursive:true,mode:0o700});
 const path=join(directory,new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()+'.jsonl'),partial=path+'.partial';
 try{
  await pipeline(createReadStream(payload.path),createWriteStream(partial,{flags:'wx',mode:0o600}));
  const copied=await readStreamBackup(partial,helpers);requireValue(copied.manifest.sha256===checked.manifest.sha256,'备份文件在保存期间被修改');
  // Publish a complete file atomically without overwriting an existing path.
  await link(partial,path);await rm(partial);
 }catch(error){await rm(partial,{force:true});throw error;}
 if(payload.tempDirectory){await rm(payload.tempDirectory,{recursive:true,force:true});payload.tempDirectory=undefined;payload.path=path;}
 return path;
}

export async function restoreStreamBackup(client,payload,target,current,helpers){
 // Validate the complete archive before reserving or writing a destination.
 const verified=await readStreamBackup(payload.path,helpers);
 helpers.validateTarget(target,verified.database,current);
 const db=client.db(target);
 requireValue((await db.listCollections({},{nameOnly:true}).toArray()).length===0,'目标库已有集合，拒绝覆盖；请指定新库名');
 await db.createCollection('restore_status');
 await db.collection('restore_status').insertOne({_id:'main',status:'preparing',startedAt:new Date()});
 try{
  for(const name of helpers.collections)await db.createCollection(name);
  // Expired search drafts from an older archive must survive the complete copy
  // and digest verification. Their normal TTL resumes only after that check.
  await helpers.createIndexes(db,{deferSearchDraftTtl:true,deferObservationTtl:true});
  await db.collection('beer_image_files.files').createIndex({filename:1,uploadDate:1});
  await db.collection('beer_image_files.chunks').createIndex({files_id:1,n:1},{unique:true});
  const indexes={};
  for(const name of [...helpers.collections,...(helpers.sessionCollections??['auth_sessions','login_attempts'])])indexes[name]=await db.collection(name).listIndexes().toArray();
  for(const name of Object.keys(indexes))requireValue(await db.collection(name).countDocuments()===0,'目标库在恢复期间被写入，已取消');
  // A reserved, isolated database permits arbitrarily large restores without
  // placing every GridFS chunk in one transaction. Failure keeps it unverified.
  const reread=await readStreamBackup(verified.path,helpers,(name,doc)=>db.collection(name).insertOne(doc));
  requireValue(reread.manifest.sha256===verified.manifest.sha256,'备份文件在恢复期间被修改');
  for(const name of helpers.collections){
   const digest=createHash('sha256');let count=0;
   for await(const doc of db.collection(name).find().sort(order(name))){digest.update(helpers.canonical(doc)+'\n');count++;}
   requireValue(count===verified.summary.counts[name]&&digest.digest('hex')===verified.documentDigests[name],'恢复内容核对失败：'+name);
  }
  await createSearchDraftTtlIndex(db);
  await createObservationTtlIndex(db);
  indexes.operations_observation_events=await db.collection('operations_observation_events').listIndexes().toArray();
  indexes.catalog_search_drafts=await db.collection('catalog_search_drafts').listIndexes().toArray();
  await db.collection('restore_status').updateOne({_id:'main'},{$set:{status:'verified',verifiedAt:new Date(),format:streamFormat,checksum:verified.manifest.sha256,counts:verified.summary.counts,missingFixedIds:verified.summary.missingFixedIds,missingLegacyCollections:verified.summary.missing}});
  const report=Object.fromEntries(Object.entries(indexes).map(([name,docs])=>[name,docs.map(index=>{
   const spec={name:index.name,key:index.key};for(const field of ['unique','partialFilterExpression','expireAfterSeconds'])if(Object.hasOwn(index,field))spec[field]=index[field];return spec;
  })]));
  return {...verified.summary,target,indexes:report};
 }catch(error){await db.collection('restore_status').updateOne({_id:'main'},{$set:{status:'failed',failedAt:new Date()}}).catch(()=>{});throw error;}
}
