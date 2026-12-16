import {MongoClient} from 'mongodb';
let connecting;
export async function getClient(){
 if(!process.env.MONGODB_URI)throw new Error('未配置 MONGODB_URI');
 if(!connecting)connecting=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:5000}).connect().catch(e=>{connecting=null;throw e;});
 return connecting;
}
export async function getDb(){
 const db=(await getClient()).db(process.env.MONGODB_DB||'taproom_internal');
 const restore=await db.collection('restore_status').findOne({_id:'main'});
 if(restore&&restore.status!=='verified')throw new Error('该数据库的恢复尚未验证通过，不能启动业务访问；请使用已验证的数据库');
 return db;
}
export async function createSearchDraftTtlIndex(db){
 await db.collection('catalog_search_drafts').createIndex({createdAt:1},{expireAfterSeconds:604800});
}
export async function createObservationTtlIndex(db){
 // Only additive observation detail expires. Business events and permission audit do not.
 await db.collection('operations_observation_events').createIndex({expiresAt:1},{expireAfterSeconds:0,name:'observation_detail_expiry'});
}
export async function createIndexes(db,{deferSearchDraftTtl=false,deferObservationTtl=false}={}){
 await db.collection('catalog_file_data.files').createIndex({filename:1,uploadDate:1});
 await db.collection('catalog_file_data.chunks').createIndex({files_id:1,n:1},{unique:true});
 await db.collection('catalog_file_text').createIndex({fileId:1,n:1},{unique:true});
 if(!deferSearchDraftTtl)await createSearchDraftTtlIndex(db);
 await migrateUnarrangedSlotIndex(db);
 for(const field of ['tap','kegId','beerId'])await db.collection('tap_sessions').createIndex({[field]:1},{unique:true,partialFilterExpression:{active:true},name:'active_unique_'+field});
 await db.collection('daily_reports').createIndex({day:1,version:1},{unique:true});
 await db.collection('kegs').createIndex({slot:1,status:1,expires:1});
 await db.collection('succession_plans').createIndex({slotId:1},{unique:true,name:'unique_succession_slot'});
 await db.collection('purchase_order_originals').createIndex({orderId:1,source:1},{unique:true});
 await db.collection('purchase_order_trash').createIndex({status:1,deletedAt:-1});
 await db.collection('purchases').createIndex({beerId:1,logistics:1});
 await db.collection('purchases').createIndex({supplierId:1,paymentStatus:1});
 await db.collection('purchases').createIndex({'orderRef.id':1,'orderRef.lineId':1},{unique:true,partialFilterExpression:{'orderRef.id':{$type:'string'},'orderRef.lineId':{$type:'string'}},name:'unique_order_line'});
 await db.collection('lifecycle_plans').createIndex({purchaseId:1,beerId:1},{unique:true});
 await db.collection('lifecycle_versions').createIndex({planId:1,version:1},{unique:true});
 await db.collection('preparation_drafts').createIndex({createdBy:1,key:1},{unique:true});
 await db.collection('lifecycle_assets').createIndex({planId:1,archiveId:1});
 await db.collection('lifecycle_asset_data.files').createIndex({filename:1,uploadDate:1});
 await db.collection('lifecycle_asset_data.chunks').createIndex({files_id:1,n:1},{unique:true});
 await db.collection('keg_events').createIndex({day:1,occurredAt:1});
 await db.collection('permission_audit').createIndex({target:1,at:-1});
 await db.collection('employee_feedback').createIndex({reporterId:1,updatedAt:-1});
 await db.collection('employee_feedback').createIndex({handlerUserIds:1,updatedAt:-1});
 await db.collection('employee_feedback_replies').createIndex({feedbackId:1,createdAt:1});
 await db.collection('employee_feedback_attachments').createIndex({feedbackId:1},{unique:true});
 await db.collection('employee_feedback_notifications').createIndex({recipientId:1,readAt:1,createdAt:-1});
 await db.collection('users').createIndex({templateId:1});
 await db.collection('users').createIndex({username:1},{unique:true});
 await db.collection('users').createIndex({phoneE164:1},{unique:true,partialFilterExpression:{phoneE164:{$type:'string'}},name:'unique_verified_phone'});
 await db.collection('auth_sessions').createIndex({expiresAt:1},{expireAfterSeconds:0});
 await db.collection('login_attempts').createIndex({expiresAt:1},{expireAfterSeconds:0});
 // External supplier identities never share employee users or sessions.
 await migrateSupplierMemberIndexes(db);
 await db.collection('supplier_accounts').createIndex({realm:1,disabled:1});
 await db.collection('supplier_auth_sessions').createIndex({expiresAt:1},{expireAfterSeconds:0});
 await db.collection('supplier_auth_sessions').createIndex({supplierId:1,realm:1});
 await db.collection('supplier_auth_sessions').createIndex({memberId:1,realm:1});
 await db.collection('supplier_login_attempts').createIndex({expiresAt:1},{expireAfterSeconds:0});
 await db.collection('supplier_intake_submissions').createIndex({supplierId:1,idempotencyKey:1},{unique:true,name:'unique_supplier_intake_request'});
 await db.collection('supplier_intake_submissions').createIndex({supplierId:1,createdAt:-1});
 await db.collection('supplier_intake_files').createIndex({supplierId:1,createdAt:-1});
 await db.collection('booking_payment_invoices').createIndex({supplierId:1,updatedAt:-1});
 await db.collection('booking_payment_invoices').createIndex({'rows.allocations.purchaseId':1});
 await db.collection('supplier_settlements').createIndex({supplierId:1,month:1,kind:1});
 await db.collection('supplier_library').createIndex({supplierId:1,'fields.beerName':1});
 await db.collection('supplier_library').createIndex({supplierId:1,version:1,updatedAt:-1},{name:'supplier_catalog_scope'});
 await db.collection('supplier_purchase_demands').createIndex({requestKey:1,supplierId:1},{unique:true,name:'unique_purchase_demand_request_subject'});
 await db.collection('supplier_purchase_demands').createIndex({supplierId:1,createdAt:-1,_id:-1},{name:'supplier_demands_by_subject'});
 await db.collection('supplier_purchase_demands').createIndex({createdAt:-1,_id:-1});
 await db.collection('supplier_preparation_tasks').createIndex({submissionId:1,itemIndex:1},{unique:true,name:'unique_supplier_preparation_item'});
 await db.collection('operations_observation_events').createIndex({receivedAt:-1,_id:-1});
 await db.collection('operations_observation_events').createIndex({environment:1,module:1,receivedAt:-1});
 await db.collection('operations_observation_events').createIndex({taskId:1,receivedAt:-1});
 await db.collection('operations_observation_events').createIndex({taskKey:1,receivedAt:-1});
 if(!deferObservationTtl)await createObservationTtlIndex(db);
}

export async function migrateSupplierMemberIndexes(db){
 // Incremental multi-member index migration. Existing account IDs, hashes and master data stay intact.
 const supplierIndexes=await db.collection('supplier_accounts').listIndexes().toArray().catch(error=>{if(error.code===26)return [];throw error;});
 await db.collection('supplier_accounts').createIndex({loginKey:1},{unique:true,partialFilterExpression:{loginKey:{$type:'string'}},name:'unique_supplier_member_login'});
 if(supplierIndexes.some(index=>index.name==='unique_supplier_account'))await db.collection('supplier_accounts').dropIndex('unique_supplier_account');
 await db.collection('supplier_accounts').createIndex({supplierId:1},{name:'supplier_members_by_subject'});
}

/** Incremental migration; run through db:init after a verified snapshot backup and with app writers stopped.
 * Old arranged rows stay untouched. Empty strings represent unarranged sessions. */
export async function migrateUnarrangedSlotIndex(db){
 const collection=db.collection('tap_sessions'),partial={active:true,slot:{$gt:''}};
 const indexes=await collection.listIndexes().toArray().catch(error=>{if(error.code===26)return [];throw error;});
 const old=indexes.find(index=>index.name==='active_unique_slot');
 const replacement=indexes.find(index=>index.name==='active_unique_assigned_slot');
 if(replacement&&JSON.stringify(replacement.partialFilterExpression)===JSON.stringify(partial)){if(old)await collection.dropIndex('active_unique_slot');return;}
 const duplicate=await collection.aggregate([{$match:partial},{$group:{_id:'$slot',count:{$sum:1}}},{$match:{count:{$gt:1}}},{$limit:1}]).toArray();
 if(duplicate.length)throw new Error('已安排销售位存在重复有效绑定，索引迁移已停止；未修改业务数据');
 // Build the replacement first: assigned positions remain protected throughout migration.
 await collection.createIndex({slot:1},{unique:true,partialFilterExpression:partial,name:'active_unique_assigned_slot'});
 if(old)await collection.dropIndex('active_unique_slot');
 // Keep the new name: newer MongoDB rejects equivalent indexes with different names.
}
