import {requirePermissions,authorizeCommit,audit,resolveUser,type AuthorizedActor} from './authorization';
import type {Permission} from './permissions';
import {createHash} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {getDb} from '../scripts/mongo.mjs';
import {readStore,saveStore} from '../db/store';
import {command} from './domain';
import {beerAbvIssue} from './beer-information';
import {catalogValues,type CatalogRow} from './catalog';
import {adoptionChoices,type AdoptionSelection,type ImageInfo} from './catalog-adoption';
import {validateLocalImageReferences} from './image-reference-db';

export class AdoptionError extends Error{constructor(message:string,public status=400){super(message);}}
export async function withImageInfo(db:Db,rows:CatalogRow[],session?:ClientSession){
 const ids=[...new Set(rows.flatMap(row=>[6,7,8].map(field=>row.values[field]).filter(url=>/^\/api\/beer-images\/[a-f0-9-]{36}$/.test(url)).map(url=>url.split('/').at(-1)!)))];
 const images=await db.collection('beer_images').find({_id:{$in:ids as any}},{session}).project({width:1,height:1,size:1}).toArray();
 return rows.map(row=>{const imageInfo:Record<number,ImageInfo>={};for(const field of [6,7,8]){const image=images.find(i=>'/api/beer-images/'+i._id===row.values[field]);if(image?.width&&image?.height)imageInfo[field]={width:image.width,height:image.height,size:image.size};}return {...row,imageInfo};});
}

export async function applyCatalogResearch(raw:string,key:string,user:{id:string;name:string;passwordVersion?:number;authSessionId?:string}){
 if(!key||key.length>120)throw new AdoptionError('请求标识错误');
 const p=JSON.parse(raw);
 if(!Number.isInteger(p.revision)||!Array.isArray(p.rows)||!p.rows.length||p.rows.length>100)throw new AdoptionError('请选择有效的资料行');
 const selected=p.rows as AdoptionSelection[];
 if(selected.some(row=>typeof row.id!=='string'||!row.id||row.id.length>150||!Number.isInteger(row.version)||row.version<0||!Array.isArray(row.keys)||!row.keys.length||row.keys.length>30||row.keys.some(key=>typeof key!=='string'||!/^(field|image):\d{1,3}$/.test(key)))||selected.some(row=>row.manualKeys!==undefined&&(!Array.isArray(row.manualKeys)||row.manualKeys.some(key=>typeof key!=='string'||!row.keys.includes(key))||new Set(row.manualKeys).size!==row.manualKeys.length))||new Set(selected.map(row=>row.id)).size!==selected.length)throw new AdoptionError('录入选择格式错误');
 const db=await getDb(),snap=await readStore(user.id);
 const account=await db.collection('users').findOne({_id:user.id as any,disabled:{$ne:true}});if(!account)throw new AdoptionError('请先登录',401);const authorized=await resolveUser(db,account);Object.defineProperty(authorized,'authSessionId',{value:user.authSessionId,enumerable:false});if(user.passwordVersion!==undefined&&user.passwordVersion!==authorized.passwordVersion)throw new AdoptionError('登录已失效',401);const needed:Permission[]=['catalog.edit'];requirePermissions(authorized,needed);
 const token=user.id+':catalog-adoption:'+key,hash=createHash('sha256').update(raw).digest('hex');
 const prior=snap.state.processed.find(item=>item.key===token);
 if(prior){if(prior.hash!==hash)throw new AdoptionError('请求标识已被使用',409);return prior.result;}
 if(snap.revision!==p.revision)throw new AdoptionError('系统资料已更新，请重新载入并核对',409);
 const docs=await db.collection('catalog_research').find({_id:{$in:selected.map(row=>row.id) as any}}).toArray();
 const [suppliers,cups]=await Promise.all([db.collection('suppliers').find({}).toArray(),db.collection('catalog_cups').find({}).toArray()]);
 let state=snap.state;const updates:{old:any;values:string[];applied:NonNullable<NonNullable<CatalogRow['review']>['applied']>}[]=[],at=new Date().toISOString(),masterSelections=new Map<string,string>();
 for(const selection of selected){
  const old=docs.find((doc:any)=>String(doc._id)===selection.id);
  if(!old||(old.version||0)!==selection.version)throw new AdoptionError('资料行版本冲突，请重新载入并核对',409);
  const row={...old,id:selection.id,values:catalogValues({...old,id:selection.id} as CatalogRow,state,suppliers,cups as any)} as CatalogRow;
  const choices=adoptionChoices(row),fields=new Set<number>(),values=[...row.values],applied=[];
  for(const key of selection.keys){
   const choice=choices.find(c=>c.key===key);
   if(!choice||(choice.blocked&&!(choice.manualReview&&selection.manualKeys?.includes(key))))throw new AdoptionError(choice?.blocked||'候选已变化，请重新核对');
   if(fields.has(choice.field))throw new AdoptionError('同一字段只能选择一个候选');fields.add(choice.field);
   if(old.beerId){const shared=old.beerId+':'+choice.field;if(masterSelections.has(shared)&&masterSelections.get(shared)!==choice.value)throw new AdoptionError('同一酒款主档存在不同录入选择，请逐款核对');masterSelections.set(shared,choice.value);}
   const same=values[choice.field]===choice.value;
   applied.push({field:choice.field,value:choice.value,previous:values[choice.field],sourceUrl:choice.sourceUrl,at,by:user.name,action:same?'confirmed' as const:'updated' as const,...(choice.manualReview?{manual:true,reviewState:choice.reviewState}:{})});values[choice.field]=choice.value;
  }
  if(!applied.length)continue;
  const beer=state.beers.find(beer=>beer.id===old.beerId);
  if(old.beerId&&!beer)throw new AdoptionError('关联酒款已不存在');
  if(beer&&applied.some(item=>item.action!=='confirmed')){
   needed.push('beer.edit');if(applied.some(item=>[6,7,8].includes(item.field)))needed.push('beer.image');requirePermissions(authorized,needed);
   const abvIssue=beerAbvIssue(values[1],{required:true});if(abvIssue)throw new AdoptionError(abvIssue+'；请先补全酒精度，或将对应酒精度候选一起采用。当前资料和候选已保留。');
   const catalog={...beer.catalog};for(const item of applied)if([2,3,5,6,7,8,26].includes(item.field))catalog[String(item.field)]=item.value;
   state=command(state,'beerSave',{...beer,styleLabel:beer.styleLabel||'',originLabel:beer.originLabel||'',imageUrl:undefined,catalog,abv:values[1],origin:values[4],...(applied.some(item=>item.field===7)?{imageUrl:values[7]}:{}),correctionReason:'采用已核对或人工确认的酒款检索资料'},authorized).state;
  }
  updates.push({old,values,applied});
 }
 if(!updates.length)throw new AdoptionError('所选内容已与表格一致，无需重复录入');
 const result={ok:true,revision:snap.revision+1,rows:updates.map(({old,applied})=>({id:String(old._id),version:(old.version||0)+1,fields:applied.map(item=>item.field)})),rowCount:updates.length,fieldCount:updates.reduce((total,row)=>total+row.applied.length,0)};
 state.processed.push({key:token,hash,result});
 const saved=await saveStore(state,snap.revision,async(transactionDb,session)=>{
  await authorizeCommit(transactionDb,session,authorized,needed);await audit(transactionDb,session,authorized,'catalog.adopt',token,{rows:result.rows});
  for(const {old,values,applied} of updates){
   await validateLocalImageReferences(transactionDb,[values[6],values[7],values[8]],session);
   // Validate the actual saved file inside the same transaction as its reference.
   for(const item of applied.filter(item=>[6,7,8].includes(item.field))){
    const image=await transactionDb.collection('beer_images').findOne({_id:item.value.split('/').at(-1) as any},{session});
    if(!image||!image.size||image.size>20*1024*1024||!image.width||!image.height)throw new AdoptionError('图片文件已不可用，请重新核对');
    if(image.fileId&&!await transactionDb.collection('beer_image_files.files').findOne({_id:image.fileId,length:{$lte:20*1024*1024}},{session}))throw new AdoptionError('图片原文件已不可用');
    if(!image.fileId&&!image.base64)throw new AdoptionError('图片原文件已不可用');
   }
   const changed=await transactionDb.collection('catalog_research').updateOne({_id:old._id,...(old.version===undefined?{version:{$exists:false}}:{version:old.version})},{$set:{values,version:(old.version||0)+1,'review.applied':[...(old.review?.applied||[]),...applied].slice(-100),updatedAt:new Date(),updatedBy:user.id}},{session});
   if(!changed.matchedCount)throw new AdoptionError('资料行版本冲突，整批录入已取消',409);
  }
 });
 if(!saved)throw new AdoptionError('系统资料已更新，整批录入已取消，请重新载入',409);
 return result;
}
