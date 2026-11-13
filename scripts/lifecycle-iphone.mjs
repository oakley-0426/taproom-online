#!/usr/bin/env node
// An on-demand LAN bridge for the existing, persistent local voice environment.
import assert from 'node:assert/strict';
import {createHash, randomUUID, X509Certificate} from 'node:crypto';
import {spawn, execFileSync} from 'node:child_process';
import {networkInterfaces} from 'node:os';
import {promises as fs, openSync, closeSync} from 'node:fs';
import {createServer} from 'node:net';
import https from 'node:https';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {certificates} from './iphone-certificates.mjs';
import {renderIphoneHelp} from './iphone-help.mjs';
import {loadPrivateConfig, startServers} from './lan-https-proxy.mjs';
import {ensureIphoneMongo, checkIphoneMongo} from './iphone-mongo.mjs';

const file=fileURLToPath(import.meta.url), root=path.resolve(path.dirname(file),'..');
const state=path.join(root,'.runtime/iphone-local'), recordFile=path.join(state,'process.json');
const configFile=path.join(state,'lan.json'), baseFile=path.join(root,'.runtime/lifecycle-voice/manifest.json');
const owner=createHash('sha256').update(root).digest('hex'), delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const osEnv=()=>Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const privateIPv4=ip=>typeof ip==='string'&&/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)&&ip.split('.').length===4&&ip.split('.').every(n=>/^\d{1,3}$/.test(n)&&Number(n)<256);

export function chooseLanAddress(interfaces, requested, previous){
 const candidates=[...new Set(Object.entries(interfaces).filter(([name])=>/^(?:en\d+|eth\d+|wlan\d+|wl\w+)$/.test(name)).flatMap(([,rows])=>rows||[]).filter(row=>row.family==='IPv4'&&!row.internal&&privateIPv4(row.address)).map(row=>row.address))];
 if(requested){assert(candidates.includes(requested),'指定地址不属于当前有线或Wi-Fi局域网');return requested;}
 if(previous&&candidates.includes(previous))return previous;
 assert(candidates.length===1,candidates.length?'有多个局域网地址，请用 --ip 明确指定':'未找到局域网地址，请连接Wi-Fi或有线网络');
 return candidates[0];
}
async function ordinary(fileName,{privateFile=false}={}){
 const info=await fs.lstat(fileName);
 assert(info.isFile()&&!info.isSymbolicLink()&&info.uid===process.getuid()&&info.nlink===1&&!(info.mode&0o022)&&info.size<1024*1024,'本地状态文件归属或权限异常');
 assert(await fs.realpath(fileName)===path.resolve(fileName),'本地状态不能使用符号链接');
 if(privateFile)assert((info.mode&0o777)===0o600,'私有状态文件必须仅当前用户可读写');
 return info;
}
async function json(fileName){await ordinary(fileName,{privateFile:true});return JSON.parse(await fs.readFile(fileName,'utf8'));}
async function writeJson(fileName,value){
 const temporary=fileName+'.'+randomUUID()+'.tmp';
 await fs.writeFile(temporary,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
 await fs.rename(temporary,fileName);
}
async function prepare(){
 const parent=path.dirname(state), info=await fs.lstat(parent);
 assert(info.isDirectory()&&!info.isSymbolicLink()&&info.uid===process.getuid()&&!(info.mode&0o022),'运行目录归属异常');
 await fs.mkdir(state,{mode:0o700});
}
async function safeState(){
 try{await prepare();}catch(error){if(error.code!=='EEXIST')throw error;}
 const info=await fs.lstat(state);
 assert(info.isDirectory()&&!info.isSymbolicLink()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700&&await fs.realpath(state)===state,'手机运行目录归属或权限异常');
}
async function base(){
 const m=await json(baseFile);
 assert(m.version===1&&m.root===root&&m.owner===owner&&/^taproom_lifecycle_voice_demo_[a-f0-9]{32}$/.test(m.database),'不是当前本地演示环境');
 assert(m.url===`http://127.0.0.1:${m.appPort}/`&&Number.isInteger(m.appPort)&&m.appPort>1024,'本地应用地址异常');
 assert(m.seededAt,'请先完成本机管理员初始化；手机启动器不会新建或重置数据');
 return m;
}
function processIdentity(pid){
 if(!Number.isSafeInteger(pid)||pid<2)return null;
 try{const options={encoding:'utf8',env:{...osEnv(),LC_ALL:'C'}};return {startedAt:execFileSync('/bin/ps',['-p',String(pid),'-o','lstart='],options).trim(),command:execFileSync('/bin/ps',['-p',String(pid),'-o','command='],options).trim()};}
 catch(error){if(error.status===1)return null;throw error;}
}
function ownsProxy(record){
 assert(record?.schema===1&&record.root===root&&record.owner===owner&&typeof record.id==='string','手机服务记录不属于当前检出');
 const live=processIdentity(record.pid);
 if(!live)return false;
 return live.startedAt===record.startedAt&&live.command.includes(file)&&live.command.includes('serve '+record.id);
}
async function readRecord(){try{return await json(recordFile);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function until(check,message,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await delay(200);}throw Error(message);}
async function loopbackHealth(m){
 try{
  const [health,auth,page]=await Promise.all([fetch(m.url+'api/health',{signal:AbortSignal.timeout(3000)}),fetch(m.url+'api/auth',{signal:AbortSignal.timeout(3000)}),fetch(m.url,{signal:AbortSignal.timeout(3000)})]);
  if(health.status!==200||auth.status!==200||page.status!==200)return false;
  const [h,a,html]=await Promise.all([health.json(),auth.json(),page.text()]);
  const buildId=(await fs.readFile(path.join(root,'.next/BUILD_ID'),'utf8')).trim();
  return h.ready===true&&h.app==='taproom-internal'&&a.setup===false&&buildId===m.buildId&&html.includes(buildId)&&html.includes('data-deployment-environment="test"');
 }catch{return false;}
}
async function ensureApp(){
 let m=await base();
 const current=processIdentity(m.appPid), expected=path.join(root,'scripts/lifecycle-voice-runtime.mjs');
 if(current&&current.command.includes(expected)&&current.command.includes('serve '+m.id)){
  assert(await loopbackHealth(m),'已有本地应用未通过健康检查，保留现场并停止重复启动');return m;
 }
 // A stale PID is only a record; never signal a newly reused unrelated PID.
 if(m.appPid){m.appPid=null;await writeJson(baseFile,m);}
 await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[expected,'start'],{cwd:root,env:osEnv(),stdio:['ignore','ignore','inherit']});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('本地应用启动失败，请查看专属应用日志')));});
 m=await base();await until(()=>loopbackHealth(m),'本地应用未就绪');return m;
}
async function portFree(port,host){const socket=createServer();await new Promise((resolve,reject)=>{socket.once('error',reject);socket.listen(port,host,resolve);});await new Promise(resolve=>socket.close(resolve));}
async function tlsHealth(config){
 try{
  const ca=new X509Certificate(await fs.readFile(config.caFile)).toString();
  return await new Promise(resolve=>{const req=https.get(config.publicOrigin+'/api/health',{ca,timeout:3000},res=>{let data='';res.on('data',chunk=>data+=chunk);res.on('end',()=>{try{resolve(res.statusCode===200&&JSON.parse(data).ready===true);}catch{resolve(false);}});});req.once('error',()=>resolve(false));req.once('timeout',()=>{req.destroy();resolve(false);});});
 }catch{return false;}
}
async function stopProxy(){
 const record=await readRecord();if(!record)return;
 if(ownsProxy(record)){
  process.kill(record.pid,'SIGTERM');
  await until(()=>!processIdentity(record.pid),'手机服务仍在退出，请稍后重试');
 }
 await fs.unlink(recordFile);
}
async function qrCode(helpUrl){
 const image=path.join(state,'iPhone扫码.png'),note=path.join(state,'qr.json');
 try{const saved=await json(note);if(saved.helpUrl===helpUrl){await ordinary(image);return true;}}catch(error){if(error.code!=='ENOENT')throw error;}
 // A changed Wi-Fi address must never leave a stale QR image advertised as current.
 await fs.unlink(image).catch(error=>{if(error.code!=='ENOENT')throw error;});
 try{
  await new Promise((resolve,reject)=>{const child=spawn('/usr/bin/swift',['-module-cache-path',path.join(state,'swift-cache'),path.join(root,'scripts/iphone-qr.swift'),helpUrl,image],{cwd:root,env:osEnv(),stdio:'ignore'});const timeout=setTimeout(()=>{child.kill('SIGTERM');reject(Error('QR timeout'));},45000);child.once('error',error=>{clearTimeout(timeout);reject(error);});child.once('exit',code=>{clearTimeout(timeout);code===0?resolve():reject(Error('QR failed'));});});
  await writeJson(note,{helpUrl});return true;
 }catch{await fs.unlink(image).catch(()=>{});return false;}
}
async function locked(action){
 const lock=path.join(state,'launcher.lock');
 const claim=()=>fs.writeFile(lock,JSON.stringify({owner,pid:process.pid,startedAt:processIdentity(process.pid)?.startedAt}),{flag:'wx',mode:0o600});
 try{await claim();}
 catch(error){if(error.code!=='EEXIST')throw error;const existing=await json(lock),live=processIdentity(existing.pid);assert(!(existing.owner===owner&&live&&live.startedAt===existing.startedAt&&live.command.includes(file)),'另一条手机启动命令正在运行');await fs.unlink(lock);await claim();}
 try{return await action();}finally{await fs.unlink(lock);}
}
async function start(requested){
 await ensureIphoneMongo({voiceRoot:root});const m=await ensureApp(),old=await readRecord();
 const ip=chooseLanAddress(networkInterfaces(),requested,old?.ip),httpsPort=3443,helpPort=3080;
 if(old&&ownsProxy(old)&&old.ip===ip){const bundle=await loadPrivateConfig(configFile);if(await tlsHealth(bundle.config)){await qrCode(`http://${ip}:${helpPort}/`);console.log('手机环境已运行\n'+bundle.config.publicOrigin+'/procurement\n首次设置：http://'+ip+':'+helpPort+'/');return;}}
 await stopProxy();await portFree(httpsPort,ip);await portFree(helpPort,ip);
 const tlsDir=path.join(state,'tls');try{const info=await fs.lstat(tlsDir);assert(info.isDirectory()&&!info.isSymbolicLink()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700,'证书目录权限异常');}catch(error){if(error.code!=='ENOENT')throw error;}
 certificates(state,ip);
 const ca=new X509Certificate(await fs.readFile(path.join(tlsDir,'root.pem'))),appUrl=`https://${ip}:${httpsPort}/procurement`,helpUrl=`http://${ip}:${helpPort}/`;
 const caName=ca.subject.split('\n').find(line=>line.startsWith('CN='))?.slice(3)||ca.subject;
 await fs.writeFile(path.join(state,'iphone.html'),renderIphoneHelp({appUrl,helpUrl,fingerprint:ca.fingerprint256,caName}),{mode:0o600});
 const config={bindAddress:ip,httpsPort,helpPort,upstreamPort:m.appPort,keyFile:path.join(tlsDir,'server.key'),certFile:path.join(tlsDir,'server.pem'),caFile:path.join(state,'门店信任证书.cer'),helpFile:path.join(state,'iphone.html')};
 await writeJson(configFile,config);
 const id=randomUUID(),log=openSync(path.join(state,'proxy.log'),'a',0o600),child=spawn(process.execPath,[file,'serve',id],{cwd:root,env:osEnv(),stdio:['ignore',log,log],detached:true});child.unref();closeSync(log);
 const identity=processIdentity(child.pid);assert(identity,'手机代理未启动');
 const record={schema:1,root,owner,id,pid:child.pid,startedAt:identity.startedAt,ip,httpsPort,helpPort,buildId:m.buildId};
 await writeJson(recordFile,record);
 const bundle=await loadPrivateConfig(configFile);
 try{await until(()=>tlsHealth(bundle.config),'手机HTTPS服务未就绪');}catch(error){await stopProxy();throw error;}
 await writeJson(path.join(state,'ready.json'),{appUrl,helpUrl,caName,fingerprint:ca.fingerprint256,buildId:m.buildId,httpsReady:true,iphoneVerified:false,checkedAt:new Date().toISOString()});
 await qrCode(helpUrl);
 console.log('iPhone本地环境已就绪\n使用地址：'+appUrl+'\n首次设置：'+helpUrl+'\n请在同一Wi-Fi的iPhone上安装并信任该本地证书，再允许麦克风。');
}
async function status(){
 const m=await base(),mongo=await checkIphoneMongo({voiceRoot:root}),record=await readRecord();let httpsReady=false,url=null,helpUrl=null;
 if(record&&ownsProxy(record)){const {config}=await loadPrivateConfig(configFile);httpsReady=await tlsHealth(config);url=config.publicOrigin+'/procurement';helpUrl=`http://${config.bindAddress}:${config.helpPort}/`;}
 console.log(JSON.stringify({applicationReady:await loopbackHealth(m),mongoReady:mongo.ready,httpsReady,url,helpUrl,dataRetained:true,iphonePhysicalVerified:false},null,2));
}
async function main(){
 const action=process.argv[2]||'start';await safeState();
 if(action==='serve'){
  assert(/^[a-f0-9-]{36}$/.test(process.argv[3]||''),'代理启动标识异常');
  const servers=await startServers(await loadPrivateConfig(configFile));let stopping=false;
  const stop=()=>{if(stopping)return;stopping=true;for(const server of servers)server.close();setTimeout(()=>{for(const server of servers)server.closeAllConnections();},3000).unref();};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);return;
 }
 assert(['start','restart','stop','status'].includes(action),'使用 start、restart、stop 或 status');
 if(action==='status'){await status();return;}
 const args=process.argv.slice(3);assert(args.length===0||args.length===2&&args[0]==='--ip'&&privateIPv4(args[1]),'仅支持 --ip 局域网IPv4');
 await locked(async()=>{if(action==='stop'||action==='restart')await stopProxy();if(action!=='stop')await start(args[1]);else console.log('已停止手机HTTPS入口；本机应用、数据库和全部数据保留。');});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(error=>{console.error('iPhone环境：'+error.message);process.exitCode=1;});
