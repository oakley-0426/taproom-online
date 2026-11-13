import {mkdirSync,readFileSync,writeFileSync,existsSync,chmodSync,renameSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {X509Certificate,randomBytes} from 'node:crypto';
import path from 'node:path';
export function certificates(data,ip){
 const dir=path.join(data,'tls');mkdirSync(dir,{recursive:true,mode:0o700});chmodSync(dir,0o700);
 const file=name=>path.join(dir,name);
 const run=args=>{const r=spawnSync('/usr/bin/openssl',args,{encoding:'utf8'});if(r.status!==0)throw Error('本机 HTTPS 证书生成失败，请查看系统 OpenSSL 是否可用');};
 if(!existsSync(file('root.pem'))||!existsSync(file('root.key'))){
  if(existsSync(file('root.pem'))||existsSync(file('root.key')))throw Error('HTTPS 根证书文件不完整，停止启动以免静默更换设备信任');
  writeFileSync(file('root.conf'),'[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\nCN=Taproom Local CA '+randomBytes(6).toString('hex')+'\n[ca]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n',{mode:0o600});
  run(['req','-x509','-newkey','rsa:3072','-nodes','-sha256','-days','3650','-config',file('root.conf'),'-keyout',file('root.key'),'-out',file('root.pem')]);
 }
 chmodSync(file('root.key'),0o600);
 const ca=new X509Certificate(readFileSync(file('root.pem')));
 if(Date.parse(ca.validTo)<Date.now()+86400000)throw Error('门店根证书已到期，请重新配置成员设备信任');
 let current;
 try{current=new X509Certificate(readFileSync(file('server.pem')));}catch{}
 if(!current||!current.checkIP(ip)||Date.parse(current.validTo)<Date.now()+7*86400000||!existsSync(file('server.key'))||!current.verify(ca.publicKey)){
  writeFileSync(file('server.conf'),`[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN=Taproom Local Server\n[server]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1,IP:${ip}\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid,issuer\n`,{mode:0o600});
  run(['req','-new','-newkey','rsa:2048','-nodes','-sha256','-config',file('server.conf'),'-keyout',file('server-next.key'),'-out',file('server.csr')]);
  run(['x509','-req','-in',file('server.csr'),'-CA',file('root.pem'),'-CAkey',file('root.key'),'-set_serial','0x'+randomBytes(16).toString('hex'),'-days','365','-sha256','-extfile',file('server.conf'),'-extensions','server','-out',file('server-next.pem')]);
  chmodSync(file('server-next.key'),0o600);renameSync(file('server-next.key'),file('server.key'));renameSync(file('server-next.pem'),file('server.pem'));rmSync(file('server.csr'),{force:true});
 }
 run(['x509','-in',file('root.pem'),'-outform','DER','-out',path.join(data,'门店信任证书.cer')]);
 writeFileSync(path.join(data,'证书指纹.txt'),`门店 HTTPS 根证书 SHA-256 指纹：\n${ca.fingerprint256}\n仅分享“门店信任证书.cer”。不要分享 tls 文件夹或任何 .key 文件。\n`,{mode:0o600});
 return {key:readFileSync(file('server.key')),cert:readFileSync(file('server.pem'))};
}
