import {selectedNetwork} from './network-policy.mjs';
import {certificates} from './certificates.mjs';
import {createGateway} from './gateway.mjs';
import {spawn} from 'node:child_process';
import {mkdirSync,chmodSync} from 'node:fs';
import {createServer} from 'node:net';
import {MongoClient} from './app/node_modules/mongodb/lib/index.js';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.dirname(fileURLToPath(import.meta.url)), data=process.env.TAPROOM_DATA;
if(!data||!process.env.APP_LAN_ORIGIN)throw Error('缺少启动参数');
process.umask(0o077);
mkdirSync(data,{recursive:true,mode:0o700});chmodSync(data,0o700);
const network=selectedNetwork(process.env.APP_LAN_ORIGIN);
const tls=certificates(data,network.ip);
mkdirSync(path.join(data,'database'),{recursive:true,mode:0o700});
const children=[];let stopping=false;const gateways=[];
async function stop(code=0){if(stopping)return;stopping=true;for(const server of gateways){server.close();server.closeAllConnections();}for(const p of [...children].reverse())if(p.exitCode===null){p.kill('SIGTERM');await new Promise(r=>{p.once('exit',r);setTimeout(r,10000).unref();});}process.exit(code);}
process.on('SIGTERM',()=>stop());process.on('SIGINT',()=>stop());
function start(exe,args,options={}){const p=spawn(exe,args,{stdio:'inherit',...options});children.push(p);p.on('error',e=>{console.error(e.message);stop(1);});p.on('exit',code=>{if(!stopping){console.error('服务退出',code);stop(1);}});return p;}
try{
 for(const [port,host] of [[3100,network.ip],[3100,'127.0.0.1'],[3101,'127.0.0.1'],[27019,'127.0.0.1']])await new Promise((resolve,reject)=>{const s=createServer();s.once('error',error=>reject(Error(`端口 ${port} 无法使用（${error.code}），请退出其他实例或重新选择网络`)));s.listen(port,host,()=>s.close(resolve));});
 start(path.join(root,'mongod'),['--dbpath',path.join(data,'database'),'--logpath',path.join(data,'mongo.log'),'--logappend','--port','27019','--bind_ip','127.0.0.1','--replSet','taproom-rs']);
 let ready=false;
 for(let i=0;i<60;i++){const c=new MongoClient('mongodb://127.0.0.1:27019/',{directConnection:true,serverSelectionTimeoutMS:500});try{await c.connect();ready=true;}catch{}finally{await c.close();}if(ready)break;await new Promise(r=>setTimeout(r,500));}
 if(!ready)throw Error('数据库启动失败');
 const env={...process.env,MONGODB_URI:'mongodb://127.0.0.1:27019/?replicaSet=taproom-rs',MONGODB_DB:'taproom_desktop',APP_SECURE_COOKIES:'true',NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'production',PORT:'3101',HOSTNAME:'127.0.0.1'};
 await new Promise((resolve,reject)=>{const p=spawn(process.execPath,['scripts/init-db.mjs'],{cwd:path.join(root,'app'),env,stdio:'inherit'});children.push(p);p.on('error',reject);p.on('exit',code=>code===0?resolve():reject(Error('数据库初始化失败')));});
 start(process.execPath,['server.js'],{cwd:path.join(root,'app'),env});
 let appReady=false;
 for(let i=0;i<90;i++){
  try{const r=await fetch('http://127.0.0.1:3101/api/health',{signal:AbortSignal.timeout(1000)});const d=await r.json();appReady=d.ready&&d.app==='taproom-internal';}catch{}
  if(appReady)break;
  await new Promise(r=>setTimeout(r,500));
 }
 if(!appReady)throw Error('应用启动超时');
 for(const local of [true,false]){
  const server=createGateway(network,tls,local);gateways.push(server);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(3100,local?'127.0.0.1':network.ip,resolve);});
 }
 console.log('TAPROOM_READY');
}catch(e){console.error(e.message);await stop(1);}
