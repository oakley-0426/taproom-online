import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {BSON} from 'mongodb';
import {getDb,getClient} from './mongo.mjs';
import {readStore,saveStore} from '../db/store';
const file=process.argv[2];if(!file)throw Error('请提供补全快照路径');
const backup=BSON.EJSON.parse(await readFile(file,'utf8'));
try{
 if(!Array.isArray(backup.afterRows)||!Array.isArray(backup.afterBeers))throw Error('快照未包含成功提交记录，请先核对实际数据库');
 const db=await getDb(),snap=await readStore('');
 for(const beer of backup.afterBeers){const current=snap.state.beers.find(b=>b.id===beer.id);if(!isDeepStrictEqual(current,beer))throw Error('酒款已有后续修改，拒绝覆盖：'+beer.id);}
 for(const row of backup.afterRows){const current=await db.collection('catalog_research').findOne({_id:row.id as any});if(current?.version!==row.version)throw Error('资料行已有后续修改，拒绝覆盖：'+row.id);}
 snap.state.beers=backup.beers;
 // Keep event history as well as the fingerprint; rollback never erases an operation.
 // Keep the migration fingerprint: rerunning the same manifest after rollback requires a fresh review.
 const saved=await saveStore(snap.state,snap.revision,async(transactionDb,session)=>{
  for(const row of backup.afterRows){const old=backup.rows.find((r:any)=>String(r._id)===row.id),filter={_id:row.id as any,version:row.version};
   if(old){const result=await transactionDb.collection('catalog_research').replaceOne(filter,{...old,version:row.version+1,updatedAt:new Date(),updatedBy:snap.state.owner},{session});if(!result.matchedCount)throw Error('资料行版本冲突');}
   else{const result=await transactionDb.collection('catalog_research').deleteOne(filter,{session});if(!result.deletedCount)throw Error('资料行版本冲突');}
  }
  // Imported image files stay as unreferenced assets, so later/manual image references are not broken.
 });if(!saved)throw Error('revision冲突，未回滚');console.log('补全已回滚，库存及绑定未改动；资料版本继续递增。');
}finally{await(await getClient()).close();}
