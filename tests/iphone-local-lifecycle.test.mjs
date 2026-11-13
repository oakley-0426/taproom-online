// Explicit integration for this existing synthetic environment. Only the iPhone bridge is stopped.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash, X509Certificate} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkIphoneMongo} from '../scripts/iphone-mongo.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),state=path.join(root,'.runtime/iphone-local');
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const before=await json(path.join(root,'.runtime/lifecycle-voice/manifest.json'));
assert(/^taproom_lifecycle_voice_demo_[a-f0-9]{32}$/.test(before.database));
const original=await json(path.join(state,'process.json'));
const ca=()=>readFile(path.join(state,'门店信任证书.cer')).then(data=>new X509Certificate(data).fingerprint256);
const fingerprint=await ca(),env=Object.fromEntries(['PATH','HOME','TMPDIR','LANG','LC_ALL'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
const run=action=>execFileSync(process.execPath,['scripts/lifecycle-iphone.mjs',action],{cwd:root,env,encoding:'utf8',timeout:45000});
const report={cases:[],providerCalls:0,stoppedApplication:false,stoppedMongo:false};
try{
 run('start');run('start');assert.equal((await json(path.join(state,'process.json'))).pid,original.pid);report.cases.push('Repeated start reuses the same bridge and existing application');
 await writeFile(path.join(state,'launcher.lock'),JSON.stringify({owner:createHash('sha256').update(root).digest('hex'),pid:before.appPid,startedAt:'stale-start-before-reboot'}),{mode:0o600,flag:'wx'});
 run('start');assert.equal((await json(path.join(root,'.runtime/lifecycle-voice/manifest.json'))).appPid,before.appPid);report.cases.push('A stale launcher PID record is cleared without signalling the unrelated live application');
 run('stop');assert.equal((await fetch(before.url+'api/health')).status,200);assert.equal((await fetch('http://127.0.0.1:3134/api/health')).status,200);assert.equal((await checkIphoneMongo({voiceRoot:root})).ready,true);report.cases.push('Stopping the mobile bridge preserves both local versions and the shared Mongo');
 run('start');run('restart');assert.notEqual((await json(path.join(state,'process.json'))).pid,original.pid);assert.equal(await ca(),fingerprint);
 const after=await json(path.join(root,'.runtime/lifecycle-voice/manifest.json'));assert.equal(after.database,before.database);assert.equal(after.appPid,before.appPid);assert.equal(after.buildId,before.buildId);report.cases.push('Bridge restart retains the trusted CA, application PID, database identity and BuildID');
 report.status='passed';
}catch(error){report.status='failed';report.error=error.message;process.exitCode=1;}
finally{try{run('start');report.finalBridgeReady=true;}catch{report.finalBridgeReady=false;process.exitCode=1;}await mkdir(path.join(root,'outputs/iphone-local'),{recursive:true,mode:0o700});await writeFile(path.join(root,'outputs/iphone-local/lifecycle.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(report,null,2));}
