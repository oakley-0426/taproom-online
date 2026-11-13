// Optional research ranking metadata must survive the actual v3 backup stream.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {MongoClient} from 'mongodb';
import {initial} from '../lib/domain.ts';
import {captureBackup,writeBackup,readBackup,restoreBackup} from '../scripts/backup-store.mjs';
const uri=process.env.MONGODB_URI;
assert(uri&&['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname),'Explicit loopback synthetic replica set required');
const prefix='taproom_v100_media_backup_'+randomUUID().replaceAll('-',''),source=prefix+'_s',target=prefix+'_t',client=await new MongoClient(uri).connect(),db=client.db(source),directory=await mkdtemp(join(tmpdir(),'taproom-v100-media-backup-'));
const evidence='docs/evidence/v1.0.0/media-backup.json';let passed=false,cleanedUp=false;
try{
 const state=initial('admin');await db.collection('users').insertOne({_id:'admin',username:'synthetic-media-backup',role:'admin',passwordHash:'a'.repeat(32)+':'+'b'.repeat(128)});await db.collection('store_meta').insertOne({_id:'main',owner:'admin',revision:0,nextKeg:1});await db.collection('beers').insertMany(state.beers.map((beer,order)=>({...beer,_id:beer.id,order})));
 const image={field:7,url:'https://images.squarespace-cdn.com/synthetic-original.jpg',sourceUrl:'https://newbrew.beer/products/synthetic-beer',label:'Synthetic Beer',kind:'product-photo',status:'needs_review',width:1600,height:1200,productScoped:true,manualConfirmation:true,brewerySource:true};
 const values=Array(30).fill('');values[0]='Synthetic Beer';const review={testedAt:new Date().toISOString(),identity:'matched',warning:'',evidence:[],images:[image]};
 await db.collection('catalog_research').insertOne({_id:'marker-row',id:'marker-row',beerId:'fixed-normal',version:1,values,mediaCandidates:[image],review});
 const draftId=createHash('sha256').update('owned-synthetic-marker').digest('hex');await db.collection('catalog_search_drafts').insertOne({_id:draftId,name:'Synthetic Beer',createdBy:'admin',createdAt:new Date(),outcome:{values,mode:'searchpro',candidates:[],sources:[{url:image.sourceUrl,label:'Synthetic publisher'}],mediaCandidates:[image],review}});
 const captured=await captureBackup(db,client);const file=await writeBackup(captured,directory),read=await readBackup(file);assert.equal(read.format,'taproom-mongo-backup-v3');await restoreBackup(client,read,target,source);
 const restored=client.db(target),row=await restored.collection('catalog_research').findOne({_id:'marker-row'}),draft=await restored.collection('catalog_search_drafts').findOne({_id:draftId});assert.deepEqual(row.mediaCandidates,[image]);assert.deepEqual(row.review.images,[image]);assert.deepEqual(draft.outcome.mediaCandidates,[image]);assert.deepEqual(draft.outcome.review.images,[image]);assert.equal(await restored.collection('beers').countDocuments(),4);passed=true;console.log('PASS: optional brewerySource retained byte-for-byte in catalog research, review images and saved drafts through v3 capture/write/read/restore');
}finally{await client.db(source).dropDatabase();await client.db(target).dropDatabase();cleanedUp=true;await client.close();await rm(directory,{recursive:true,force:true});await mkdir('docs/evidence/v1.0.0',{recursive:true});await writeFile(evidence,JSON.stringify({date:'2026-11-09',passed,synthetic:true,format:'taproom-mongo-backup-v3',collections:['catalog_research.mediaCandidates','catalog_research.review.images','catalog_search_drafts.outcome.mediaCandidates','catalog_search_drafts.outcome.review.images'],cleanedUp},null,2)+'\n');}
