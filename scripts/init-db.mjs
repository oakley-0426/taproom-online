import {getClient,getDb,createIndexes} from './mongo.mjs';
import {MongoClient} from 'mongodb';
const localUri=new URL(process.env.MONGODB_URI);localUri.searchParams.delete('replicaSet');
const client=await new MongoClient(localUri.toString(),{directConnection:true,serverSelectionTimeoutMS:10000}).connect();
try{
 const admin=client.db('admin');
 try{await admin.command({replSetGetStatus:1});}catch(e){
  if(e.code!==94)throw e;
  const u=new URL(process.env.MONGODB_URI);if(!['127.0.0.1','localhost'].includes(u.hostname))throw Error('只允许自动初始化本机副本集');
  await admin.command({replSetInitiate:{_id:'taproom-rs',members:[{_id:0,host:'127.0.0.1:27018'}]}});
 }
 for(let i=0;i<40;i++){const h=await admin.command({hello:1});if(h.isWritablePrimary)break;if(i===39)throw Error('副本集尚未就绪');await new Promise(r=>setTimeout(r,500));}
 await createIndexes(await getDb());console.log('MongoDB 单节点副本集与业务索引就绪。');
}finally{await client.close();await (await getClient()).close();}
