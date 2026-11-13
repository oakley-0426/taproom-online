import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createV091SyntheticAccounts} from './v091-synthetic-accounts';
import {APP_VERSION} from '../lib/version';
import {initial,command,validate} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {passwordHash} from '../lib/auth';
import {getClient,getDb,createIndexes} from './mongo.mjs';
import {initializeStore,saveStore} from '../db/store';
import {createV084SyntheticFeishuFixture,storeV084SyntheticFeishuFixture} from './v084-development-fixture.mjs';
import {v084RuntimeProfile,matchesV084DatabaseEnvironment} from './v084-development-settings.mjs';

const profile=v084RuntimeProfile(process.env.TAPROOM_PREPARATION_PROFILE),settings=profile.settings;
if(!matchesV084DatabaseEnvironment(process.env))throw Error('仅允许连接所选profile的专属副本集及全新合成库。');
const client=await getClient(),db=await getDb();
try{
 const hello=await db.admin().command({hello:1});
 if(!hello.isWritablePrimary||hello.setName!==settings.replicaSet)throw Error('V0.8.4副本集归属不匹配。');
 if((await db.listCollections().toArray()).length)throw Error('本库已有集合，拒绝初始化或覆盖任何数据。');
 const now=new Date().toISOString(),instanceId=process.env.V084_DATABASE_INSTANCE_ID;
 await db.collection('v084_development_ownership').insertOne({_id:'main' as any,instanceId,synthetic:true,createdAt:now});
 await createIndexes(db);await initializeStore();
 const current=profile.marker?.startsWith('v091'),username=current?'v091_owner_'+randomUUID().slice(0,8):'v084_synthetic_owner',password=randomUUID()+'Aa!',id=current?'v091-synthetic-admin':'v084-synthetic-admin',actor={id,name:current?'V'+APP_VERSION+' 合成体验管理员':'V0.8.4 合成体验管理员',permissions:[...allPermissions]};
 await db.collection('users').insertOne({_id:id as any,username,name:actor.name,role:'admin',passwordHash:passwordHash(password),passwordVersion:0,permissionVersion:0,mustChangePassword:false,disabled:false});
 await db.collection('suppliers').insertOne({_id:'v084-synthetic-supplier' as any,name:'V0.8.4 合成供应商',status:'active',beerIds:['fixed-normal','fixed-chat','fixed-east'],version:1,settlementTerms:'monthly',contact:'合成联系人',phone:'',wechat:'',notes:'仅供本轮独立测试，不对应真实供应商或经营订单'});
 const cups=profile.marker==='refinement'?[
  {_id:'v084-cup-330' as any,id:'v084-cup-330',name:'合成世涛杯 330mL'},
  {_id:'v084-cup-355' as any,id:'v084-cup-355',name:'合成直筒高脚杯 355mL'},
  {_id:'v084-cup-375' as any,id:'v084-cup-375',name:'合成特酷杯 375mL'},
  {_id:'v084-cup-400' as any,id:'v084-cup-400',name:'合成标准杯 400mL'},
 ]:[
  {_id:'v084-cup-330' as any,id:'v084-cup-330',name:'合成郁金香杯 330mL'},
  {_id:'v084-cup-355' as any,id:'v084-cup-355',name:'合成品脱杯 355mL'},
  {_id:'v084-cup-375' as any,id:'v084-cup-375',name:'合成笛形杯 375mL'},
  {_id:'v084-cup-400' as any,id:'v084-cup-400',name:'合成直身杯 400mL'},
 ];await db.collection('catalog_cups').insertMany(cups);
 let state=initial(id);
 const apply=(payload:any)=>{const output=command(state,'purchaseCreate',payload,actor,now);state=output.state;return output.result;};
 const common={supplierId:'v084-synthetic-supplier',supplierName:'V0.8.4 合成供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',liters:20,logistics:'transit',futures:false,notes:'V0.8.4合成测试订单，无实物库存、未付款'};
 const orderId=randomUUID();
 apply({...common,beerId:'fixed-normal',count:3,purchasePrice:'680',orderRef:{id:orderId,number:'合成测试单-084-001',lineId:'normal'}});
 apply({...common,beerId:'fixed-chat',count:2,purchasePrice:'680',orderRef:{id:orderId,number:'合成测试单-084-001',lineId:'chat'}});
 apply({...common,beerId:'fixed-east',count:2,purchasePrice:'980',orderRef:{id:randomUUID(),number:'合成测试单-084-002',lineId:'east'}});
 const fixture=await createV084SyntheticFeishuFixture(id);
 validate(state);if(!await saveStore(state,0,async(db,session)=>{await storeV084SyntheticFeishuFixture(db,session,fixture);}))throw Error('合成数据初始化版本冲突。');
 const directory=resolve('.runtime',profile.directory);await mkdir(directory,{recursive:true,mode:0o700});
 await writeFile(resolve(directory,'ACCESS.md'),`# V${APP_VERSION} 独立开发测试\n\n仅本机合成测试，不对应真实账号或经营订单。\n\n入口：http://127.0.0.1:${settings.port}/preparation\n\n账号：${username}\n\n密码：${password}\n\n合成测试单-084-001：正常人3桶，每桶680元；聊天记录2桶，每桶680元。合成测试单-084-002：跳东湖2桶，每桶980元。全部为20L；无实物库存，无付款。杯型为本库独立合成字典。\n\n此文件只提供合成库账号。实际联网能力以 /api/runtime 的 serviceMode 与 services 为准；QA合成模式关闭真实服务，完整模式启动必须加载全部批准来源。不会复制其他版本数据库。\n`,{flag:'wx',mode:0o600});
 await writeFile(resolve(directory,'database.json'),JSON.stringify({schema:'taproom-v084-database-v1',root:resolve('.'),instanceId,database:db.databaseName,replicaSet:settings.replicaSet,port:settings.mongoPort,synthetic:true,seededAt:now},null,2)+'\n',{flag:'wx',mode:0o600});
 if(current)await createV091SyntheticAccounts(db,directory);
 console.log(`已创建独立合成库；账号仅写入本树 .runtime/${profile.directory}/ACCESS.md。`);
}finally{await client.close();}
