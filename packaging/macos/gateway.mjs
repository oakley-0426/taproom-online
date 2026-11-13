import {createServer} from 'node:https';
import {request} from 'node:http';
import {allowedPeer} from './network-policy.mjs';
export function createGateway(network,tls,local=false){
 const origin=local?'https://localhost:3100':network.origin;
 const hosts=local?['localhost:3100','127.0.0.1:3100']:[new URL(network.origin).host];
 const server=createServer({...tls,minVersion:'TLSv1.2',maxHeaderSize:16384},async(req,res)=>{
  const reject=(status,message)=>{res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end(message);req.resume();};
  if(!allowedPeer(req.socket.remoteAddress,network,local))return reject(403,'仅允许门店同一子网设备访问');
  if(!hosts.includes(req.headers.host))return reject(403,'访问地址不匹配');
  if(!req.url?.startsWith('/')||req.url.startsWith('//'))return reject(400,'无效请求');
  const expected=local?`https://${req.headers.host}`:origin;
  if(!['GET','HEAD'].includes(req.method)&&req.headers.origin!==expected)return reject(403,'来源不匹配');
  if(req.method==='CONNECT'||req.method==='TRACE')return reject(405,'不支持的请求');
  const headers={...req.headers};
  for(const key of Object.keys(headers))if(key.startsWith('x-forwarded-')||['forwarded','connection','upgrade','proxy-authorization','proxy-connection'].includes(key))delete headers[key];
  headers['x-forwarded-proto']='https';headers['x-forwarded-host']=req.headers.host;headers['x-forwarded-for']=req.socket.remoteAddress;
  let authBody;
  if(req.method==='POST'&&req.url.split('?')[0]==='/api/auth'){
   const chunks=[];let size=0;
   try{for await(const chunk of req){size+=chunk.length;if(size>2000)return reject(413,'请求过大');chunks.push(chunk);}authBody=Buffer.concat(chunks);const body=JSON.parse(authBody.toString());if(body.action==='setup'&&!local)return reject(403,'首次管理员必须在主机界面创建');}catch{return reject(400,'无效请求');}
  }
  const upstream=request({hostname:'127.0.0.1',port:3101,path:req.url,method:req.method,headers,timeout:30000},reply=>{
   if(res.writableEnded){reply.resume();return;}
   res.writeHead(reply.statusCode,{...reply.headers,'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'});reply.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy());upstream.on('error',()=>{if(!res.headersSent)reject(502,'服务暂不可用');else res.destroy();});
  req.on('aborted',()=>upstream.destroy());res.on('close',()=>upstream.destroy());
  if(authBody)upstream.end(authBody);else{let size=0;req.on('data',chunk=>{size+=chunk.length;if(size>6*1024*1024){upstream.destroy();if(!res.headersSent)reject(413,'请求过大');}});req.pipe(upstream);}
 });
 server.headersTimeout=15000;server.requestTimeout=30000;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;
 server.on('upgrade',(_req,socket)=>socket.destroy());
 return server;
}
