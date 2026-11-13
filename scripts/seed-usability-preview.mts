import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {initial,command,validate,dayOf} from '../lib/domain';
import {allPermissions} from '../lib/permissions';
import {passwordHash} from '../lib/auth';
import {getClient,getDb,createIndexes} from './mongo.mjs';
import {initializeStore,saveStore} from '../db/store';

const uri=new URL(process.env.MONGODB_URI||'');
if(uri.hostname!=='127.0.0.1'||uri.port!=='27068'||process.env.APP_DEPLOYMENT_ENV!=='test'||!/^taproom_usability_preview_[a-z0-9_]+$/.test(process.env.MONGODB_DB||''))throw Error('只允许显式连接27068专属体验测试实例和体验库。');
const client=await getClient(),db=await getDb();
try{
 const hello=await db.admin().command({hello:1});if(!hello.isWritablePrimary||hello.setName!=='taproom-usability-preview-rs')throw Error('体验副本集归属不匹配。');
 if(await db.collection('store_meta').findOne({_id:'main' as any}))throw Error('体验库已有数据，本脚本不会覆盖或重新初始化。');
 await createIndexes(db);await initializeStore();
 const id='admin',username='preview_owner',password=randomUUID()+'Aa!',actor={id,name:'体验管理员',permissions:[...allPermissions]},now=new Date().toISOString();
 await db.collection('users').insertOne({_id:id as any,username,name:actor.name,role:'admin',passwordHash:passwordHash(password),passwordVersion:0,permissionVersion:0,mustChangePassword:false,disabled:false});
 await db.collection('suppliers').insertOne({_id:'preview-supplier' as any,name:'体验供应商',status:'active',beerIds:['fixed-normal','fixed-chat','fixed-east'],version:1,settlementTerms:'monthly',contact:'合成联系人',phone:'',wechat:'',notes:'仅供独立版本试用的合成资料'});
 let state=initial(id);const apply=(type:string,payload:any)=>{const output=command(state,type,payload,actor,now);state=output.state;return output.result;};
 const common={supplierId:'preview-supplier',supplierName:'体验供应商',supplierVersion:1,defaultSettlementTerms:'monthly',settlementTerms:'monthly',count:3,liters:20,purchasePrice:'580',logistics:'transit',futures:false,notes:'合成体验订单，不对应真实业务'};
 const orderId=randomUUID(),normal=apply('purchaseCreate',{...common,beerId:'fixed-normal',orderRef:{id:orderId,number:'体验单-001',lineId:'normal'}}).purchaseId;
 const future=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
 apply('purchaseReceive',{purchaseId:normal,count:1,confirmed:true,expires:future,slot:'A1'});
 apply('purchaseCreate',{...common,beerId:'fixed-chat',count:2,purchasePrice:'680',logistics:'reserved',orderRef:{id:orderId,number:'体验单-001',lineId:'chat'}});
 apply('purchaseCreate',{...common,beerId:'fixed-east',count:2,purchasePrice:'620',orderRef:{id:randomUUID(),number:'体验单-002',lineId:'east'}});
 const direct=apply('receive',{beerId:'fixed-chat',count:2,liters:20,expires:future,slot:'A2',purchasePrice:'680'});
 apply('mount',{kegId:direct.ids[0],tap:2,scannedCode:direct.ids[0],connectionConfirmed:true});
 apply('receive',{beerId:'fixed-maao',count:1,liters:20,produced:'',expires:'',arrived:''});
 validate(state);const saved=await saveStore(state,0);if(!saved)throw Error('体验数据初始化版本冲突。');
 const directory=resolve('.runtime/usability-preview');await mkdir(directory,{recursive:true,mode:0o700});
 await writeFile(resolve(directory,'ACCESS.md'),`# 独立体验版访问\n\n仅本机合成测试，不对应真实账号。\n\n入口：http://127.0.0.1:3156/preview-guide\n\n账号：${username}\n\n密码：${password}\n\n合成数据：体验单-001 正常人订3已收1，聊天记录订2未收；体验单-002 跳东湖订2未收。另有2桶聊天记录（1桶在2号酒头）、1桶缺效期马傲五星拉格。营业日：${dayOf(now)}。\n\n这是独立测试库，旧版本和旧数据保持原样。真实模型与ASR默认关闭，可在授权后显式加载；实际开关见体验指南。搜索与飞书仍关闭。\n`,{flag:'wx',mode:0o600});
 await writeFile(resolve(directory,'database.json'),JSON.stringify({version:1,database:db.databaseName,replicaSet:'taproom-usability-preview-rs',synthetic:true},null,2),{flag:'wx',mode:0o600});
 console.log('独立体验合成数据已创建；本机访问说明位于 .runtime/usability-preview/ACCESS.md。');
}finally{await client.close();}
