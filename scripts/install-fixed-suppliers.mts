/** Explicit additive migration. Reads only the caller-supplied MongoDB settings.
 * Back up an existing database before --apply; this never loads service keys.
 */
import {getClient,getDb} from './mongo.mjs';
import {FIXED_SUPPLIERS,FIXED_SUPPLIER_SOURCE} from '../lib/fixed-suppliers';
import {installFixedSuppliers,planFixedSuppliers} from '../lib/fixed-suppliers-db';
const args=process.argv.slice(2);
if(args.length!==1||!['--plan','--apply'].includes(args[0])){
 console.error('用法：node --import tsx scripts/install-fixed-suppliers.mts --plan|--apply（现有数据库先完整备份）');process.exit(1);
}
let client;
try{
 if(!process.env.MONGODB_URI||!process.env.MONGODB_DB)throw Error('请显式配置目标 MONGODB_URI 与 MONGODB_DB');
 client=await getClient();const db=await getDb();
 if(args[0]==='--plan'){
  const plan=await planFixedSuppliers(db);
  console.log(JSON.stringify({readOnly:true,source:FIXED_SUPPLIER_SOURCE,fixedCount:FIXED_SUPPLIERS.length,existing:plan.existing,toInsert:plan.missing.map(supplier=>({id:supplier.id,name:supplier.name}))},null,2));
 }else{
  const session=client.startSession();
  try{
   const result=await session.withTransaction(()=>installFixedSuppliers(db,session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
   console.log(JSON.stringify({applied:true,source:FIXED_SUPPLIER_SOURCE,fixedCount:FIXED_SUPPLIERS.length,...result,businessOrdersCreated:0,stockAdded:0}));
  }finally{await session.endSession();}
 }
}catch(error){console.error(error instanceof Error&&/固定供应商|请显式|事务/.test(error.message)?error.message:'固定供应商初始化失败，请核对目标数据库与受控错误记录');process.exitCode=1;}
finally{if(client)await client.close();}
