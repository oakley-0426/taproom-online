import {spawn} from 'node:child_process';
import {networkInterfaces} from 'node:os';
import {mkdtempSync,readFileSync,statSync} from 'node:fs';
import {request as httpsRequest} from 'node:https';
import {request as httpRequest} from 'node:http';
import {checkServerIdentity} from 'node:tls';
import assert from 'node:assert/strict';
import {randomBytes,X509Certificate} from 'node:crypto';
import path from 'node:path';
const root=path.resolve('packaging/macos/output/stage/桶与酒头.app/Contents/Resources');
const ip=Object.entries(networkInterfaces()).filter(([n])=>/^en\d+$/.test(n)).flatMap(([,rows])=>rows).find(x=>x.family==='IPv4'&&!x.internal&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address))?.address;
assert.ok(ip,'需要局域网连接');const origin=`https://${ip}:3100`,local='https://localhost:3100';
const data=mkdtempSync('/private/tmp/taproom-secure-test-');let ca;
function call(base,url,options={},trusted=true){return new Promise((resolve,reject)=>{const target=new URL(url,base);const q=httpsRequest(target,{...options,ca:trusted?ca:undefined,family:4,servername:"localhost",checkServerIdentity:(_hostname,cert)=>checkServerIdentity(target.hostname,cert)},r=>{const chunks=[];r.on('data',b=>chunks.push(b));r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,text:Buffer.concat(chunks).toString()}));});q.on('error',reject);q.setTimeout(5000,()=>q.destroy(Error('timeout')));q.end(options.body);});}
const post=(base,body,headers={})=>call(base,'/api/auth',{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
async function start(){const p=spawn(path.join(root,'node'),[path.join(root,'launcher.mjs')],{env:{...process.env,TAPROOM_DATA:data,APP_LAN_ORIGIN:origin},stdio:['ignore','pipe','pipe']});let output='';p.stdout.on('data',b=>output+=b);p.stderr.on('data',b=>output+=b);const ended=new Promise(resolve=>p.once('exit',resolve));try{for(let i=0;!output.includes('TAPROOM_READY');i++){assert.ok(p.exitCode===null,output);assert.ok(i<120,'启动超时');await new Promise(r=>setTimeout(r,500));}return {p,ended};}catch(e){p.kill('SIGTERM');await ended;throw e;}}
const password=randomBytes(24).toString('hex');let instance=await start();
try{
 ca=readFileSync(path.join(data,'tls/root.pem'));const fingerprint=new X509Certificate(ca).fingerprint256;
 assert.equal(statSync(path.join(data,'tls/root.key')).mode&0o777,0o600);assert.equal(statSync(path.join(data,'tls')).mode&0o777,0o700);
 await assert.rejects(()=>call(origin,'/api/health',{},false));
 assert.equal((await call(origin,'/api/health')).status,200);
 let r=await post(origin,{action:'setup',username:'lan-test',password});assert.equal(r.status,403,r.text);
 r=await post(local,{action:'setup',username:'lan-test',password});assert.equal(r.status,200,r.text);
 r=await post(origin,{action:'login',username:'lan-test',password},{'X-Forwarded-Proto':'http','X-Forwarded-For':'127.0.0.1','X-Forwarded-Host':'evil.invalid'});assert.equal(r.status,200,r.text);
 assert.match(r.headers['set-cookie'][0],/; Secure/);assert.match(r.headers['set-cookie'][0],/HttpOnly/);
 const cookie=r.headers['set-cookie'][0].split(';')[0];r=await call(origin,'/api/store',{headers:{Cookie:cookie}});assert.equal(r.status,200);
 assert.equal((await post(origin,{action:'logout'},{Origin:'https://untrusted.invalid'})).status,403);
 assert.equal((await call(origin,'/api/health',{headers:{Host:'evil.invalid'}})).status,403);
 assert.equal((await call(local,'/api/health',{headers:{Host:new URL(origin).host}})).status,403);
 assert.equal((await call(origin,'/tls/root.key')).status,404);
 const clear=await new Promise(resolve=>{const q=httpRequest(`http://${ip}:3100/api/health`,r=>{r.resume();resolve(r.statusCode);});q.on('error',()=>resolve(0));q.setTimeout(3000,()=>q.destroy());q.end();});assert.ok(clear!==200);
 r=await call(origin,'/');assert.equal(r.status,200);assert.ok(r.text.includes('/_next/static/'));const asset=r.text.match(/(?:src|href)="([^\"]*\/_next\/static\/[^\"]+)"/)[1];assert.equal((await call(origin,asset)).status,200);
 console.log('PASS: verified HTTPS chain/SAN, untrusted certificate and HTTP refusal, LAN login, Secure cookie, inventory, static resources, origin/Host/header-spoof protection, LAN setup refusal, private-key permissions.');
 instance.p.kill('SIGTERM');assert.equal(await instance.ended,0);
 instance=await start();assert.equal(new X509Certificate(readFileSync(path.join(data,'tls/root.pem'))).fingerprint256,fingerprint);
 r=await post(origin,{action:'login',username:'lan-test',password});assert.equal(r.status,200,r.text);
 console.log('PASS: restart preserves database, account and certificate trust.');
}finally{instance.p.kill('SIGTERM');assert.equal(await instance.ended,0);}
await assert.rejects(()=>call(origin,'/api/health'));console.log('PASS: shutdown stops shared HTTPS endpoint.');
