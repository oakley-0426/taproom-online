import type {Db} from 'mongodb';
import {readFile,open,rename,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const indexes=[{name:'beerId_1_logistics_1',key:{beerId:1,logistics:1}},{name:'supplierId_1_paymentStatus_1',key:{supplierId:1,paymentStatus:1}}] as const;
export type ProcurementMigrationReceipt={schema:'v07-procurement-additive';database:string;createdIndexes:string[];pendingIndex?:string};
async function currentIndexes(db:Db){try{return await db.collection('purchases').listIndexes().toArray();}catch(error){if((error as {code?:number}).code===26)return [];throw error;}}
/** Additive only: no beer, keg, supplier, purchase or permission data is rewritten. */
export async function migrateProcurement(db:Db,checkpoint?:(receipt:ProcurementMigrationReceipt)=>Promise<void>):Promise<ProcurementMigrationReceipt>{
 const existing=await currentIndexes(db),receipt:ProcurementMigrationReceipt={schema:'v07-procurement-additive',database:db.databaseName,createdIndexes:[]};
 for(const spec of indexes){const found=existing.find(item=>item.name===spec.name);if(found&&JSON.stringify(found.key)!==JSON.stringify(spec.key))throw Error('采购索引定义冲突，未进行修复');if(!found){receipt.pendingIndex=spec.name;await checkpoint?.(receipt);await db.collection('purchases').createIndex(spec.key,{name:spec.name});receipt.createdIndexes.push(spec.name);delete receipt.pendingIndex;await checkpoint?.(receipt);}}
 return receipt;
}
/** Exclusively reserve and fsync the recovery journal before any database mutation. */
export async function applyProcurementMigration(db:Db,receiptPath:string){
 const file=await open(receiptPath,'wx',0o600);
 try{await file.writeFile(JSON.stringify({schema:'v07-procurement-additive',database:db.databaseName,createdIndexes:[]},null,2));await file.sync();}finally{await file.close();}
 const checkpoint=async(receipt:ProcurementMigrationReceipt)=>{const temporary=receiptPath+'.'+randomUUID()+'.tmp';let output;try{output=await open(temporary,'wx',0o600);await output.writeFile(JSON.stringify(receipt,null,2));await output.sync();await output.close();output=undefined;await rename(temporary,receiptPath);}finally{await output?.close();await rm(temporary,{force:true});}};
 return migrateProcurement(db,checkpoint);
}
/** Roll back this receipt's auxiliary indexes, retaining all records and collections. */
export async function rollbackProcurement(db:Db,receipt:ProcurementMigrationReceipt){
 if(receipt.schema!=='v07-procurement-additive'||receipt.database!==db.databaseName||!Array.isArray(receipt.createdIndexes)||receipt.createdIndexes.some(name=>!indexes.some(spec=>spec.name===name))||receipt.pendingIndex!==undefined&&!indexes.some(spec=>spec.name===receipt.pendingIndex))throw Error('迁移回执与目标数据库不匹配');
 const existing=await currentIndexes(db);
 const removable=[...new Set([...receipt.createdIndexes,...(receipt.pendingIndex?[receipt.pendingIndex]:[])])];
 for(const name of removable){const found=existing.find(item=>item.name===name),spec=indexes.find(item=>item.name===name)!;if(found){if(JSON.stringify(found.key)!==JSON.stringify(spec.key))throw Error('采购索引已变化，不自动移除');await db.collection('purchases').dropIndex(name);}}
 return {retainedRecords:await db.collection('purchases').countDocuments(),removedIndexes:removable};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const args=process.argv.slice(2),mode=args[0]||'--check',receiptAt=args.indexOf('--receipt'),receiptPath=receiptAt>=0?args[receiptAt+1]:undefined;
 if(!['--check','--apply','--rollback'].includes(mode)||args.some((arg,index)=>index!==0&&index!==receiptAt&&index!==receiptAt+1))throw Error('用法：--check 或 --apply|--rollback --receipt 回执文件');
 if(!process.env.MONGODB_URI||!process.env.MONGODB_DB)throw Error('必须显式设置 MONGODB_URI 与 MONGODB_DB；不会选择默认数据库');
 if(mode!=='--check'&&!receiptPath)throw Error('应用或回滚必须指定 --receipt 文件');
 const {getDb,getClient}=await import('./mongo.mjs');try{const db=await getDb();if(mode==='--check')console.log(JSON.stringify({mode:'read-only',collection:'purchases',indexes:(await currentIndexes(db)).map(item=>item.name)}));else if(mode==='--apply'){await applyProcurementMigration(db,receiptPath!);console.log('采购兼容索引已添加，业务数据未改写；回执已保存。');}else{await rollbackProcurement(db,JSON.parse(await readFile(receiptPath!,'utf8')));console.log('本轮新增辅助索引已回退，采购记录和全部主数据保留。');}}finally{await(await getClient()).close();}
}
