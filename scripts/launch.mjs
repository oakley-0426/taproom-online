import {spawn} from 'node:child_process';import {existsSync,readdirSync} from 'node:fs';
import {MongoClient} from 'mongodb';import {networkInterfaces} from 'node:os';
const lanAddresses=Object.entries(networkInterfaces()).filter(([name])=>name.startsWith('en')).flatMap(([,rows])=>rows||[]).filter(x=>x.family==='IPv4'&&!x.internal).map(x=>x.address);
const listenHost=process.env.APP_LISTEN_HOST||(process.env.APP_LAN_ORIGIN?new URL(process.env.APP_LAN_ORIGIN).hostname:'127.0.0.1');
const displayAddresses=()=>{console.log('Local: http://localhost:3000/');if(process.env.APP_LAN_ORIGIN)console.log('LAN: '+process.env.APP_LAN_ORIGIN+'/');else if(listenHost==='0.0.0.0')for(const ip of lanAddresses)console.log('LAN: http://'+ip+':3000/');};
const children=[];let stopping=false;
function run(args,options={}){return new Promise((resolve,reject)=>{const p=spawn(process.execPath,args,{stdio:'inherit',...options});p.once('error',reject);p.once('exit',code=>code===0?resolve():reject(Error('步骤失败，请查看上方提示')));});}
function stop(code=0){if(stopping)return;stopping=true;for(const p of children)p.kill('SIGINT');setTimeout(()=>process.exit(code),1500);}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
try{
 const probe=new MongoClient('mongodb://127.0.0.1:27018/',{directConnection:true,serverSelectionTimeoutMS:1000});
 let alive=false;try{await probe.connect();alive=true;}catch{}finally{await probe.close();}
 if(!alive){const directory=readdirSync('.runtime/mongodb').find(s=>s.startsWith('mongodb-macos')&&existsSync('.runtime/mongodb/'+s+'/bin/mongod'));if(!directory)throw Error('缺少本地MongoDB运行文件，请按README安装');
 const child=spawn('.runtime/mongodb/'+directory+'/bin/mongod',['--dbpath','.runtime/mongodb/data','--logpath','.runtime/mongodb/logs/mongod.log','--port','27018','--bind_ip','127.0.0.1','--replSet','taproom-rs'],{stdio:'inherit'});children.push(child);child.on('error',e=>{console.error(e.message);stop(1);});
 let ready=false;for(let i=0;i<30;i++){const c=new MongoClient('mongodb://127.0.0.1:27018/',{directConnection:true,serverSelectionTimeoutMS:500});try{await c.connect();ready=true;}catch{}finally{await c.close();}if(ready)break;await new Promise(r=>setTimeout(r,500));}if(!ready)throw Error('数据库启动失败，请查看 .runtime/mongodb/logs/mongod.log');}
 await run(['--env-file=.env.local','scripts/init-db.mjs']);
 if(!existsSync('.next/BUILD_ID'))await run(['node_modules/next/dist/bin/next','build','--webpack']);
 try{const r=await fetch('http://'+(listenHost==='0.0.0.0'?'127.0.0.1':listenHost)+':3000/api/health',{signal:AbortSignal.timeout(2000)});const d=await r.json();if(d.app==='taproom-internal'&&d.ready){console.log('应用已运行。');displayAddresses();returnEnd();}}catch{}
 displayAddresses();
 const app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname',listenHost,'--port','3000'],{stdio:'inherit'});children.push(app);app.on('error',e=>{console.error(e.message);stop(1);});app.on('exit',code=>stop(code||0));console.log('保持本窗口开启；按Control+C停止由本窗口启动的服务。');
}catch(e){console.error(e.message);stop(1);}
function returnEnd(){console.log('现有服务继续运行，可以关闭此窗口。');process.exit(0);}
