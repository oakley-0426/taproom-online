import {getDb,getClient,migrateSupplierMemberIndexes} from './mongo.mjs';
// Explicit target only. This command neither reads service keys nor rewrites account/password data.
if(!process.env.MONGODB_URI||!process.env.MONGODB_DB)throw Error('请显式设置目标 MONGODB_URI 和 MONGODB_DB；先完成目标库完整备份');
if(process.argv.slice(2).some(arg=>arg!=='--apply'))throw Error('用法：node --import tsx scripts/migrate-supplier-members.mts [--apply]');
const db=await getDb(),client=await getClient();try{
 const collection=db.collection('supplier_accounts'),duplicates=await collection.aggregate([{$match:{loginKey:{$type:'string'}}},{$group:{_id:'$loginKey',n:{$sum:1}}},{$match:{n:{$gt:1}}},{$count:'n'}]).toArray();
 const invalidRoles=await collection.countDocuments({supplierRole:{$exists:true,$nin:['admin','operator']}});
 const brokenSubjects=await collection.aggregate([{$lookup:{from:'suppliers',localField:'supplierId',foreignField:'_id',as:'subject'}},{$match:{subject:{$size:0}}},{$count:'n'}]).toArray();
 const summary={accounts:await collection.countDocuments({}),duplicateLogins:duplicates[0]?.n??0,invalidRoles,missingSupplierSubjects:brokenSubjects[0]?.n??0,applied:false,preservesAccountIdsAndPasswords:true};
 if(summary.duplicateLogins||summary.invalidRoles||summary.missingSupplierSubjects)throw Error('迁移存在需人工核对的冲突：'+JSON.stringify(summary));
 if(process.argv.includes('--apply')){await migrateSupplierMemberIndexes(db);summary.applied=true;}
 console.log(JSON.stringify(summary));
}finally{await client.close();}
