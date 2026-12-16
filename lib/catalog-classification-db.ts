import {createHash} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {classificationKey,classificationOption,type ClassificationOption,verifiedClassifications} from './catalog-classifications';
import type {SearchOutcome} from './catalog-search';

export async function saveClassification(db:Db,session:ClientSession,userId:string,input:unknown){
 const option=classificationOption(input),{kind,name}=option;
 const key=classificationKey(kind,name),collection=db.collection('catalog_options');
 const old=await collection.find({kind},{session,projection:{kind:1,name:1,base:1}}).toArray();
 for(const doc of old){
  if(typeof doc.name!=='string'||classificationKey(kind,doc.name)!==key)continue;
  const match=classificationOption(doc);
  if((input as ClassificationOption).base&&match.base!==option.base)throw Error('同名选项分类冲突，请使用已有选项');
  return match;
 }
 const id=createHash('sha256').update('classification:'+kind+':'+key).digest('hex');
 const saved=await collection.findOneAndUpdate({_id:id as any},{$setOnInsert:{kind,name,...((input as ClassificationOption).base?{base:option.base}:{}),createdAt:new Date(),createdBy:userId}},{upsert:true,session,returnDocument:'after'});
 return classificationOption(saved);
}
export async function saveResearchClassifications(db:Db,session:ClientSession,userId:string,outcome:SearchOutcome){
 const tags:ClassificationOption[]=[];
 for(const input of verifiedClassifications(outcome))tags.push(await saveClassification(db,session,userId,input));
 return tags;
}
