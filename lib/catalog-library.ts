import {createReadStream} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {GridFSBucket,type Db,type ClientSession} from 'mongodb';
import {catalogFileName} from './catalog-files';
import {primaryResearchName} from './catalog-research-plan';
import type {NameQuery} from './catalog-name-input';

import {extractMaterialFile} from './material-extraction';

export const catalogFileBucket=(db:Db)=>new GridFSBucket(db,{bucketName:'catalog_file_data'});
export const libraryTextKey=(text:string)=>text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export type LibraryPassage={url:string;label:string;snippet:string};
export function catalogFileStream(db:Db,file:any):Readable{
 return file.fileId?catalogFileBucket(db).openDownloadStream(file.fileId):Readable.from([Buffer.from(file.bytes.buffer)]);
}

// Index the complete extracted text in small documents; originals are always retained.
export type IndexCommit=(write:(session?:ClientSession)=>Promise<unknown>)=>Promise<unknown>;
export async function indexCatalogFile(db:Db,file:any,beforeSave?:()=>Promise<void>,commit:IndexCommit=write=>write()){
 let directory='';
 try{
  directory=await mkdtemp(path.join(tmpdir(),'taproom-library-'));
  const {extension}=catalogFileName(file.name),input=path.join(directory,'source.'+extension),output=path.join(directory,'text.txt');
  const {createWriteStream}=await import('node:fs');
  await pipeline(catalogFileStream(db,file),createWriteStream(input,{mode:0o600}));
  let textFile=input;
  if(!['txt','csv','tsv'].includes(extension)){
   await extractMaterialFile(input,output);
   textFile=output;
  }
  // A retry only replaces this file's index. Readers select ready files, so partial
  // extraction cannot become evidence; no business records are changed.
  await beforeSave?.();await commit(session=>db.collection('catalog_files').updateOne({_id:file._id},{$set:{textStatus:'pending'},$unset:{textError:''}},{session}));
  await commit(session=>db.collection('catalog_file_text').deleteMany({fileId:file._id},{session}));
  const stream=createReadStream(textFile,{encoding:'utf8'});let remaining='',n=0,characters=0;
  const save=async(text:string)=>{if(!text.trim())return;await beforeSave?.();const chunk=n;await commit(session=>db.collection('catalog_file_text').insertOne({_id:(file._id+':'+chunk) as any,fileId:file._id,n:chunk,text,folded:libraryTextKey(text)},{session}));n++;};
  for await(const value of stream){const part=String(value);characters+=part.length;remaining+=part;while(remaining.length>=4000){await save(remaining.slice(0,4000));remaining=remaining.slice(3500);}}
  if(remaining.trim())await save(remaining);
  if(!n)throw Error('未提取到文字，请检查文件是否含可读取内容');
  await beforeSave?.();await commit(session=>db.collection('catalog_files').updateOne({_id:file._id},{$set:{textStatus:'ready',textChunks:n,textCharacters:characters,indexedAt:new Date()},$unset:{textError:''}},{session}));
  return {textStatus:'ready' as const};
 }catch(error:any){
  await beforeSave?.();
  const textError=error.code==='ENOENT'?'本地提取组件不可用':String(error.stderr||error.message||'文字提取失败').trim().slice(0,300);
  await beforeSave?.();await commit(session=>db.collection('catalog_files').updateOne({_id:file._id},{$set:{textStatus:'failed',textError,indexedAt:new Date()}},{session}));
  return {textStatus:'failed' as const,textError};
 }finally{if(directory)await rm(directory,{recursive:true,force:true});}
}

const indexing=new Map<string,Promise<unknown>>();
export async function ensureCatalogFileIndex(db:Db,file:any,beforeSave?:()=>Promise<void>,commit?:IndexCommit){
 const key=db.databaseName+':'+file._id;
 const current=indexing.get(key);if(current){const result=await current;await beforeSave?.();return result;}
 const job=indexCatalogFile(db,file,beforeSave,commit).finally(()=>indexing.delete(key));indexing.set(key,job);return job;
}
export async function librarySignature(db:Db,session?:ClientSession){
 const digest=createHash('sha256');
 for await(const file of db.collection('catalog_files').find({},{session,projection:{_id:1,textStatus:1,indexedAt:1}}).sort({_id:1}))digest.update(JSON.stringify(file));
 return digest.digest('hex');
}
export async function searchCatalogLibrary(db:Db,query:NameQuery,signal?:AbortSignal,session?:ClientSession):Promise<LibraryPassage[]>{
 // Existing BSON archives are indexed lazily without rewriting their originals.
 // Legacy files are explicitly indexed by an authorized files.write request.
 const names=[...new Set([query.hints?.english||'',primaryResearchName(query.name),query.name].map(libraryTextKey).filter(Boolean))];
 if(!names.length)return [];
 const ready=await db.collection('catalog_files').find({textStatus:'ready'},{projection:{_id:1,name:1},session}).toArray(),files=new Map(ready.map(file=>[String(file._id),file]));
 if(!ready.length)return [];
 const regex=names.map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
 const matches=db.collection('catalog_file_text').find({fileId:{$in:ready.map(file=>file._id)},folded:{$regex:regex}},{session}).sort({fileId:1,n:1}).limit(16);
 const passages:LibraryPassage[]=[];
 for await(const chunk of matches){signal?.throwIfAborted();const file=files.get(String(chunk.fileId))!;passages.push({url:'/api/catalog/files/'+file._id+'#chunk-'+chunk.n,label:'本地资料：'+file.name+' · 片段 '+(chunk.n+1),snippet:chunk.text});}
 return passages;
}
