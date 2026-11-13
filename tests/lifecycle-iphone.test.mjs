import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat, unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {X509Certificate} from 'node:crypto';
import {chooseLanAddress} from '../scripts/lifecycle-iphone.mjs';
import {certificates} from '../scripts/iphone-certificates.mjs';

const ipv4=address=>({family:'IPv4',internal:false,address});
test('phone access selects the physical private LAN and excludes VPN or loopback interfaces',()=>{
 const network={lo0:[{...ipv4('127.0.0.1'),internal:true}],utun4:[ipv4('10.8.0.2')],bridge100:[ipv4('192.168.64.1')],en0:[ipv4('192.168.20.5')]};
 assert.equal(chooseLanAddress(network),'192.168.20.5');
 assert.throws(()=>chooseLanAddress(network,'10.8.0.2'));
 assert.throws(()=>chooseLanAddress({utun4:[ipv4('10.8.0.2')]}));
});
test('ambiguous physical networks require an explicit choice, while an existing valid choice is retained',()=>{
 const network={en0:[ipv4('192.168.20.5')],en1:[ipv4('10.0.0.2')]};
 assert.throws(()=>chooseLanAddress(network));
 assert.equal(chooseLanAddress(network,'10.0.0.2'),'10.0.0.2');
 assert.equal(chooseLanAddress(network,undefined,'192.168.20.5'),'192.168.20.5');
 assert.throws(()=>chooseLanAddress(network,'8.8.8.8'));
});
test('a changed LAN IP renews only the leaf, preserving the phone trusted CA and private key permissions',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'taproom-iphone-cert-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 certificates(directory,'192.168.20.5');
 const ca=new X509Certificate(await readFile(path.join(directory,'tls/root.pem')));
 const first=new X509Certificate(await readFile(path.join(directory,'tls/server.pem')));
 assert(first.checkIP('192.168.20.5'));assert(first.verify(ca.publicKey));
 assert.equal((await stat(path.join(directory,'tls/root.key'))).mode&0o777,0o600);
 assert.equal((await stat(path.join(directory,'tls/server.key'))).mode&0o777,0o600);
 certificates(directory,'192.168.20.6');
 const sameCa=new X509Certificate(await readFile(path.join(directory,'tls/root.pem'))),next=new X509Certificate(await readFile(path.join(directory,'tls/server.pem')));
 assert.equal(sameCa.fingerprint256,ca.fingerprint256);assert(next.checkIP('192.168.20.6'));assert(next.verify(ca.publicKey));
 assert.equal(new X509Certificate(await readFile(path.join(directory,'门店信任证书.cer'))).fingerprint256,ca.fingerprint256);
});
test('an incomplete existing CA refuses silent trust replacement',async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'taproom-iphone-cert-partial-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 certificates(directory,'192.168.20.5');
 await unlink(path.join(directory,'tls/root.key'));
 assert.throws(()=>certificates(directory,'192.168.20.5'),/不完整/);
});
