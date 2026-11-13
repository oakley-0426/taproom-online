// Apply a locally reviewed manifest. No network lookup or unverified model output here.
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {BSON,GridFSBucket,type ObjectId} from 'mongodb';
import {getDb,getClient} from './mongo.mjs';
import {readStore,saveStore} from '../db/store';
import {command} from '../lib/domain';
import {catalogValues} from '../lib/catalog';
import {prepareBeerImage,imageFilename} from '../lib/beer-image-storage';
import {stageBeerImage} from '../lib/beer-image-db';
const file=process.argv[2];if(!file)throw Error('请提供已核对的本地补全清单路径');
const raw=await readFile(file,'utf8'),plan=JSON.parse(raw),stamp=createHash('sha256').update(raw).digest('hex');
const publicFields=new Set([1,2,3,4,5,6,7,8,26]),masterFields=new Set([2,3,5,6,7,8,26]);
const uploadedFileIds:ObjectId[]=[];let committed=false;
try{
 const db=await getDb(),snap=await readStore(''),owner=snap.state.owner;
 const user=await db.collection('users').findOne({_id:owner as any,role:'admin',disabled:{$ne:true}});if(!user)throw Error('管理员无效');
 const key=owner+':catalog-enrichment:'+stamp;if(snap.state.processed.some(p=>p.key===key)){console.log('相同补全清单已导入。');process.exitCode=0;}else{
 const before=structuredClone(snap.state),allRows=await db.collection('catalog_research').find({}).toArray();
 const items=[...(plan.patches||[]),...(plan.masters||[]).map((m:any)=>({...m,beerId:m.id,id:'beer:'+m.id}))];
 if(!items.length||items.length>500||new Set(items.map((i:any)=>i.id)).size!==items.length)throw Error('清单为空、过大或有重复行');
 await mkdir('.runtime/catalog-enrichment',{recursive:true});
 const backup='.runtime/catalog-enrichment/'+stamp+'.json';
 await writeFile(backup,BSON.EJSON.stringify({at:new Date(),revision:snap.revision,rows:allRows,beers:before.beers,eventIds:before.events.map(e=>e.id)},undefined,2),{mode:0o600});
 const stagedImages:any[]=[],prepared:any[]=[],changes:any[]=[];let state=snap.state;
 for(const item of items){
  const old=item.beerId?allRows.find((r:any)=>r.beerId===item.beerId):allRows.find((r:any)=>r._id===item.id);if(!item.beerId&&!old)throw Error('资料行不存在：'+item.id);
  const beer=item.beerId?state.beers.find(b=>b.id===item.beerId):undefined;if(item.beerId&&!beer)throw Error('主档不存在：'+item.beerId);
  const values=old?[...old.values]:Array(30).fill('');if(beer){const baseline=catalogValues({id:item.id,version:0,beerId:beer.id,values},state,[],[]);for(const i of [0,1,2,3,4,5,6,7,8,26])values[i]=baseline[i];}
  const applied:number[]=[];
  for(const [index,value] of Object.entries(item.fields||{})){const i=Number(index);if(!publicFields.has(i)||typeof value!=='string'||value.length>4000||(beer&&!masterFields.has(i)))throw Error('不允许更新字段：'+index);if(!values[i]&&value){values[i]=value;applied.push(i);}}
  for(const image of item.images||[]){
   if(![6,7,8].includes(image.field))throw Error('图片字段无效');const current=values[image.field];let replace=!current;
   if(current&&image.replaceSourcePrefix){const previous=current.startsWith('/api/beer-images/')?await db.collection('beer_images').findOne({_id:current.split('/').at(-1) as any}):null;replace=(previous?.sourceUrl||current).startsWith(image.replaceSourcePrefix);}
   if(!replace)continue;
   const imageData=await prepareBeerImage(await readFile(image.file));
   const document=await stageBeerImage(db,imageData,{filename:imageFilename(values[0]+'-'+(image.field===6?'酒标':image.field===7?'酒体图':'海报'),imageData.mime),sourceUrl:image.sourceUrl,sourcePage:image.sourcePage,createdAt:new Date(),createdBy:owner});
   uploadedFileIds.push(document.fileId);stagedImages.push(document);values[image.field]='/api/beer-images/'+document._id;applied.push(image.field);
  }
  if(beer){const catalog={...beer.catalog};for(const i of masterFields)if(values[i])catalog[String(i)]=values[i];
   state=command(state,'beerSave',{...beer,imageUrl:beer.imageUrl??undefined,catalog,abv:beer.abv||item.abv||'',origin:beer.origin==='未知'&&item.origin?item.origin:beer.origin,brewery:beer.brewery==='待核实'&&item.brewery?item.brewery:beer.brewery,correctionReason:'已核对资料补全；保留已有实物与人工数据'},{id:owner,name:String(user.username)}).state;const updated=state.beers.find(b=>b.id===beer.id)!;values[1]=updated.abv;values[4]=updated.origin;}
  if(!values[23])values[23]=String(user.name||user.username||'管理员');
  values[27]=[values[27],`本轮复查 ${plan.checked}：${item.note||'公开资料补全'}\n本轮未填项：未找到匹配的高清酒标／海报保留待搜集；供应商、杯型、售卖与进店价、订货规格、仓储、物流及批次库存由门店记录确认。`].filter(Boolean).join('\n').slice(-4000);
  const sources=[...(old?.sources||[]),...(item.sources||[])].filter((s:any,n:number,a:any[])=>a.findIndex(x=>x.url===s.url)===n);
  const evidence=[...(old?.evidence||[]),...(item.evidence||[]).map((e:any)=>({...e,state:'needs_review',checkedAt:plan.checked}))];
  const mediaCandidates=[...(old?.mediaCandidates||[])];
  for(const i of applied.filter(i=>[6,7,8].includes(i))){const stored=stagedImages.find(im=>'/api/beer-images/'+im._id===values[i]);if(stored&&!stored.sourcePage.startsWith('/'))mediaCandidates.push({field:i,url:values[i],sourceUrl:stored.sourcePage.startsWith('/')?'':stored.sourcePage,label:`已核对保存的${i===6?'酒标':i===7?'产品实拍':'原始海报'} · ${stored.width}×${stored.height}`,kind:i===8?'poster':i===6?'product-art':'product-photo',status:'needs_review'});}
  prepared.push({old,id:old?String(old._id):item.id,document:{id:old?String(old._id):item.id,values,sources,evidence,mediaCandidates,beerId:old?.beerId||item.beerId||null,status:item.status||old?.status||(beer?'已关联酒款':'网页资料补全'),version:(old?.version||0)+1,updatedAt:new Date(),updatedBy:owner,...(!old?{createdAt:new Date(),order:Date.now()}:{} )}});
  changes.push({name:values[0],filledFields:applied,score:values[3],origin:values[4]});
 }
 assert.deepEqual(state.kegs,before.kegs);assert.deepEqual(state.sessions,before.sessions);assert.deepEqual(state.beers.map(b=>b.id),before.beers.map(b=>b.id));
 state.processed.push({key,hash:stamp,result:{ok:true,rows:prepared.length,images:stagedImages.length}});
 const saved=await saveStore(state,snap.revision,async(transactionDb,session)=>{
  if(stagedImages.length)await transactionDb.collection('beer_images').insertMany(stagedImages,{session});
  for(const row of prepared){if(row.old){const r=await transactionDb.collection('catalog_research').updateOne({_id:row.old._id,...(row.old.version===undefined?{version:{$exists:false}}:{version:row.old.version})},{$set:row.document},{session});if(!r.matchedCount)throw Error('资料行版本冲突');}else await transactionDb.collection('catalog_research').insertOne({_id:row.id as any,...row.document},{session});}
 });if(!saved)throw Error('revision冲突，本轮补全未写入');committed=true;
 await writeFile(backup,BSON.EJSON.stringify({at:new Date(),revision:snap.revision,rows:allRows,beers:before.beers,afterRows:prepared.map(r=>({id:r.id,version:r.document.version})),afterBeers:state.beers,newImages:stagedImages.map(i=>i._id),eventIdsAdded:state.events.filter(e=>!before.events.some(b=>b.id===e.id)).map(e=>e.id)},undefined,2),{mode:0o600});
 await writeFile(process.env.CATALOG_ENRICHMENT_RESULT||'outputs/beer-research/hq-upgrade-result.json',JSON.stringify({revision:saved.revision,records:prepared.length,images:stagedImages.length,changes},undefined,2));
 console.log(JSON.stringify({records:prepared.length,images:stagedImages.length,backup,inventoryUnchanged:true,changes},undefined,2));
 }
}finally{if(!committed&&uploadedFileIds.length){const db=await getDb(),bucket=new GridFSBucket(db,{bucketName:'beer_image_files'});for(const id of uploadedFileIds)await bucket.delete(id);}await(await getClient()).close();}
