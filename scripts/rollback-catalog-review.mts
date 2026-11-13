// Conditional rollback, retaining later edits and an audit event for the undo.
import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {isDeepStrictEqual} from 'node:util';import {BSON} from 'mongodb';
import {getDb,getClient} from './mongo.mjs';import {readStore,saveStore} from '../db/store';import {command} from '../lib/domain';
const path=process.argv[2];if(!path)throw Error('请提供本轮录入快照路径；预览后使用 --apply');
try{
 const snapshot=BSON.EJSON.parse(await readFile(path,'utf8'));if(!snapshot.after||!snapshot.result)throw Error('快照未记录成功提交，请先核对完整备份和实际数据');
 const db=await getDb(),snap=await readStore(''),owner=snap.state.owner,key=owner+':catalog-adoption-rollback:'+createHash('sha256').update(snapshot.key).digest('hex');
 if(snap.state.processed.some(item=>item.key===key)){console.log('本轮录入已回滚');}else{
  const user=await db.collection('users').findOne({_id:owner as any,disabled:{$ne:true}});if(!user)throw Error('管理员不可用');
  const current=await db.collection('catalog_research').find({_id:{$in:snapshot.before.rows.map((row:any)=>row._id)}}).toArray();
  for(const row of snapshot.after.rows)if(current.find((item:any)=>String(item._id)===String(row._id))?.version!==row.version)throw Error('存在后续资料编辑，拒绝自动回滚');
  const changedBeers=snapshot.before.beers.filter((beer:any)=>!isDeepStrictEqual(beer,snapshot.after.beers.find((item:any)=>item.id===beer.id)));
  for(const beer of changedBeers)if(!isDeepStrictEqual(snap.state.beers.find(item=>item.id===beer.id),snapshot.after.beers.find((item:any)=>item.id===beer.id)))throw Error('关联主档存在后续修改，拒绝自动回滚');
  console.log(JSON.stringify({rows:snapshot.before.rows.length,beers:changedBeers.map((beer:any)=>beer.name),apply:process.argv.includes('--apply')}));
  if(process.argv.includes('--apply')){
   let state=snap.state;for(const original of changedBeers){state=command(state,'beerSave',{...original,imageUrl:original.imageUrl??'',catalog:original.catalog||{},correctionReason:'回滚本轮检索资料录入'},{id:owner,name:String(user.username)}).state;state.beers=state.beers.map(beer=>beer.id===original.id?original:beer);}
   state.processed.push({key,hash:snapshot.key,result:{ok:true}});
   const saved=await saveStore(state,snap.revision,async(transactionDb,session)=>{for(const before of snapshot.before.rows){const after=snapshot.after.rows.find((row:any)=>String(row._id)===String(before._id)),set:any={values:before.values,version:after.version+1,updatedAt:new Date(),updatedBy:owner},unset:any={};if(before.review?.applied)set['review.applied']=before.review.applied;else unset['review.applied']='';const updated=await transactionDb.collection('catalog_research').updateOne({_id:before._id,version:after.version},{$set:set,...(Object.keys(unset).length?{$unset:unset}:{})},{session});if(!updated.matchedCount)throw Error('版本冲突，整批回滚取消');}});
   if(!saved)throw Error('全局版本冲突，回滚取消');console.log('回滚完成，库存和酒头绑定保留');
  }
 }
}finally{await(await getClient()).close();}
