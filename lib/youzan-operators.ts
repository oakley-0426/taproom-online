import type {ClientSession,Db} from 'mongodb';
import type {YouzanOrder} from './youzan-client';
import {storeNonBeer} from './youzan-product-match';

// POS metadata, not a commission allocation. Resolve on read only for employee viewers.
// Keep the directory on the server. A missing account never resolves by display name.
const directory = [
  {alias:'石头',username:'liushaotong'},
  {alias:'小郭',username:'guoying'},
] as const;
export type OrderOperator = {alias:string;username:string|null;employeeId:string|null;whole:boolean;part:boolean;markers:string[]};

export function orderOperators(items:YouzanOrder['items'],users:{_id:string;username:string}[]):OrderOperator[] {
  const labels=new Map<string,string>();
  for(const item of items) {
    if(storeNonBeer(item.title,item.skuName??'')!=='操作员信息')continue;
    labels.set(item.title.normalize('NFKC').replace(/\s+/g,''),item.title);
  }
  return directory.flatMap(({alias,username})=>{
    const whole=labels.has(alias),part=labels.has(alias+'-分项');
    // Only consider the allow-listed POS labels. A closing-table or 500款
    // marker links a person without implying whole-order or split credit.
    const markers=[...labels].filter(([name])=>name===alias||name.startsWith(alias+'-')).map(([,original])=>original);
    if(!markers.length)return [];
    const matches=users.filter(u=>u.username===username);
    const account=matches.length===1?matches[0]:null;
    return [{alias,whole,part,markers,username:account?.username??null,employeeId:account?String(account._id):null}];
  });
}

export async function attachOrderOperators(db:Db,session:ClientSession,orders:YouzanOrder[]) {
  const users=await db.collection<{_id:string;username:string}>('users').find({
    username:{$in:directory.map(x=>x.username)},realm:{$ne:'supplier'}
  },{session,projection:{_id:1,username:1}}).toArray();
  return orders.map(order=>{
    const operators=orderOperators(order.items,users);
    return operators.length?{...order,operators}:order;
  });
}
