// Preview first; --apply uses the same guarded transaction as the review UI.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {BSON} from 'mongodb';
import {getDb,getClient} from './mongo.mjs';
import {readStore} from '../db/store';
import {catalogValues,catalogFields,type CatalogRow} from '../lib/catalog';
import {withImageInfo,applyCatalogResearch} from '../lib/catalog-adoption-db';
import {adoptionChoices,recommendedSelections} from '../lib/catalog-adoption';
try{
 const db=await getDb(),before=await readStore(''),owner=before.state.owner,user=await db.collection('users').findOne({_id:owner as any,disabled:{$ne:true}});
 if(!user)throw Error('当前管理员不可用');
 const docs=await db.collection('catalog_research').find({}).sort({order:1}).toArray(),suppliers=await db.collection('suppliers').find({}).toArray(),cups=await db.collection('catalog_cups').find({}).toArray();
 const rows=await withImageInfo(db,docs.map((doc:any)=>({...doc,id:String(doc._id),version:doc.version||0,values:catalogValues({...doc,id:String(doc._id)} as CatalogRow,before.state,suppliers,cups as any)})));
 const selections=recommendedSelections(rows,'refresh'),plan={revision:before.revision,rows:selections},raw=JSON.stringify(plan),fingerprint=createHash('sha256').update(raw).digest('hex'),key='review-import-'+fingerprint;
 const changes=selections.map(selection=>{const row=rows.find(row=>row.id===selection.id)!;return {id:row.id,name:row.values[0],fields:adoptionChoices(row).filter(choice=>selection.keys.includes(choice.key)).map(choice=>({field:catalogFields[choice.field],previous:choice.current,value:choice.value}))};});
 console.log(JSON.stringify({reviewed:rows.filter(row=>row.review).length,changes},undefined,2));
 if(process.argv.includes('--apply')&&selections.length){
  await mkdir('.runtime/catalog-adoption',{recursive:true,mode:0o700});const path='.runtime/catalog-adoption/'+fingerprint+'.json';
  await writeFile(path,BSON.EJSON.stringify({at:new Date(),key,plan,before:{rows:docs.filter((doc:any)=>selections.some(row=>row.id===String(doc._id))),beers:before.state.beers},changes},undefined,2),{mode:0o600});
  const result=await applyCatalogResearch(raw,key,{id:owner,name:String(user.username)}),after=await readStore(owner),afterRows=await db.collection('catalog_research').find({_id:{$in:selections.map(row=>row.id) as any}}).toArray();
  assert.deepEqual(after.state.kegs,before.state.kegs);assert.deepEqual(after.state.sessions,before.state.sessions);assert.deepEqual(after.state.counts,before.state.counts);assert.deepEqual(after.state.beers.map(beer=>beer.id),before.state.beers.map(beer=>beer.id));
  for(const change of changes){const row=afterRows.find((row:any)=>String(row._id)===change.id)!;const values=catalogValues({...row,id:change.id} as CatalogRow,after.state,suppliers,cups as any);for(const item of change.fields)assert.equal(values[catalogFields.indexOf(item.field)],item.value);}
  await writeFile(path,BSON.EJSON.stringify({at:new Date(),key,plan,before:{rows:docs.filter((doc:any)=>selections.some(row=>row.id===String(doc._id))),beers:before.state.beers},after:{rows:afterRows,beers:after.state.beers},changes,result},undefined,2),{mode:0o600});
  console.log(JSON.stringify({result,readback:true,stockUnchanged:true,rollbackSnapshot:path}));
 }
}finally{await(await getClient()).close();}
