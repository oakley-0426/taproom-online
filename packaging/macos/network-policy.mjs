import {networkInterfaces} from 'node:os';
import {isIP} from 'node:net';
export function ipv4(value){if(typeof value!=='string')return null;const text=value.startsWith('::ffff:')?value.slice(7):value;if(isIP(text)!==4)return null;return text;}
const number=ip=>ip.split('.').reduce((v,x)=>(v*256+Number(x))>>>0,0);
export function privateIP(value){const ip=ipv4(value);if(!ip)return false;const [a,b]=ip.split('.').map(Number);return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);}
export function selectedNetwork(origin,interfaces=networkInterfaces()){
 const u=new URL(origin);
 if(u.protocol!=='https:'||u.port!=='3100'||u.pathname!=='/'||u.search||u.hash||u.username||u.password||!privateIP(u.hostname))throw Error('必须选择本机门店网络的 HTTPS 地址');
 const match=Object.entries(interfaces).filter(([name])=>/^en\d+$/.test(name)).flatMap(([name,rows])=>rows.map(row=>({...row,name}))).find(row=>row.family==='IPv4'&&!row.internal&&row.address===u.hostname);
 if(!match||isIP(match.netmask)!==4)throw Error('所选地址不是当前 Wi-Fi/有线网卡；请重新选择门店网络');
 const mask=number(match.netmask),inverse=(~mask)>>>0;
 if(mask===0||(inverse&(inverse+1))!==0)throw Error('网卡子网掩码无效');
 return {ip:match.address,mask,network:(number(match.address)&mask)>>>0,origin:u.origin};
}
export function allowedPeer(peer,network,local=false){const ip=ipv4(peer);if(local)return ip==='127.0.0.1';return privateIP(ip)&&((number(ip)&network.mask)>>>0)===network.network;}
