import type {Db,MongoClient} from 'mongodb';
import {healthCollections,type HealthCollection,type HealthInput,type HealthIndexCapture} from './data-health';

// Inclusion projections are intentional: do not load documents and redact later.
// No password, session-token hash, contact, feedback body, binary or file text.
export const healthProjections:Record<HealthCollection,Record<string,0|1>>={
 store_meta:{_id:1,owner:1,revision:1,nextKeg:1},
 beers:{_id:1,id:1,name:1,brewery:1,style:1,origin:1,abv:1,imageUrl:1,'catalog.5':1,'catalog.6':1,'catalog.7':1,'catalog.8':1},
 kegs:{_id:1,id:1,beerId:1,slot:1,status:1,purchaseId:1},
 tap_sessions:{_id:1,id:1,kegId:1,beerId:1,sessionBeerId:1,tap:1,slot:1,end:1,active:1},
 keg_events:{_id:1,id:1,kegId:1,actorId:1},
 daily_reports:{_id:1,id:1,day:1,version:1},
 stocktakes:{_id:1,id:1,'expected.id':1,'expected.tap':1,'seen.id':1,'seen.tap':1},
 idempotency_requests:{_id:1,key:1,hash:1},
 users:{_id:1,role:1,templateId:1},
 supplier_accounts:{_id:1,supplierId:1,realm:1},
 succession_plans:{_id:1,id:1,slotId:1,version:1,nextBeerId:1,'supply.kind':1,'supply.kegId':1,'supply.purchaseId':1,'supply.unit':1},
 auth_sessions:{_id:0,userId:1},
 permission_templates:{_id:1},
 suppliers:{_id:1,beerIds:1},
 purchase_order_trash:{_id:1,orderId:1,status:1,version:1,purchaseIds:1},
 purchases:{_id:1,id:1,beerId:1,supplierId:1,logistics:1,paymentStatus:1,count:1,receiptIds:1,'sourceItem.submissionId':1},
 catalog_research:{_id:1,id:1,beerId:1,supplierId:1,cupId:1,version:1},
 catalog_cups:{_id:1,id:1},
 catalog_hidden_beers:{_id:1},
 beer_images:{_id:1,fileId:1},
 'beer_image_files.files':{_id:1},
 employee_feedback:{_id:1,reporterId:1,handlerUserIds:1,hasScreenshot:1,'source.realm':1,'source.supplierId':1,'source.memberId':1},
 employee_feedback_replies:{_id:1,feedbackId:1,kind:1,actorId:1},
 employee_feedback_attachments:{_id:1,feedbackId:1},
 employee_feedback_notifications:{_id:1,feedbackId:1,recipientId:1},
};
export const healthIndexCollections=['tap_sessions','daily_reports','users','employee_feedback_attachments'] as const;

export function assertHealthConfiguration(env:Record<string,string|undefined>):void{
 if(!env.MONGODB_URI?.trim()||!env.MONGODB_DB?.trim())throw Error('只读检查必须显式设置 MONGODB_URI 和 MONGODB_DB；不会默认选择数据库。');
 if(!/^mongodb(?:\+srv)?:\/\//.test(env.MONGODB_URI)||!/^[^\s\/\\.\u0000"$*<>:|?]{1,63}$/.test(env.MONGODB_DB))throw Error('只读检查的显式 MongoDB 配置格式无效；连接配置不会输出。');
}

/** Use the explicitly supplied database. This function has no write helpers. */
export async function captureDataHealth(db:Db,client:MongoClient,{maxRecords=10000}:{maxRecords?:number}={}):Promise<HealthInput>{
 if(!Number.isSafeInteger(maxRecords)||maxRecords<1||maxRecords>100000)throw Error('记录上限必须为 1–100000 的整数。');
 const session=client.startSession();
 let captured:Pick<HealthInput,'collections'|'truncated'>;
 try{captured=(await session.withTransaction(async()=>{
  const collections:HealthInput['collections']={},truncated:HealthCollection[]=[];
  for(const name of healthCollections){
   // MongoDB find projections do not select array indexes. Compute only the
   // few worksheet fields needed, rather than fetching notes or other cells.
   const documents=name==='catalog_research'
    ?await db.collection(name).aggregate([{$project:{...healthProjections[name],values:{$let:{vars:{source:{$cond:[{$isArray:'$values'},'$values',[]]}},in:Object.fromEntries([0,6,7,8,14].map(index=>[String(index),{$arrayElemAt:['$$source',index]}]))}}}},{$limit:maxRecords+1}],{session,maxTimeMS:10000}).toArray()
    :await db.collection(name).find({},{session,projection:healthProjections[name],maxTimeMS:10000}).limit(maxRecords+1).toArray();
   if(documents.length>maxRecords)truncated.push(name);
   collections[name]=documents.slice(0,maxRecords);
  }
  return {collections,truncated};
 },{readConcern:{level:'snapshot'},maxCommitTimeMS:5000}))!;}finally{await session.endSession();}
 // listIndexes cannot run in a multi-document snapshot transaction. Metadata
 // is deliberately read afterwards and labelled as a separate observation.
 const indexes:HealthInput['indexes']={};
 for(const name of healthIndexCollections){let observation:HealthIndexCapture;try{
  const docs=await db.collection(name).listIndexes({maxTimeMS:10000}).toArray();
  observation={status:'read',indexes:docs.map(index=>({key:index.key,...(index.unique===true?{unique:true}:{}),...(index.sparse===true?{sparse:true}:{}),...(index.partialFilterExpression?{partialFilterExpression:index.partialFilterExpression}:{}),...(typeof index.expireAfterSeconds==='number'?{expireAfterSeconds:index.expireAfterSeconds}:{})}))};
 }catch(error){observation={status:(error as {code?:number})?.code===26?'missing':'unavailable',indexes:[]};}indexes[name]=observation;}
 return {...captured,indexes,indexMetadataObservedAt:new Date().toISOString()};
}
