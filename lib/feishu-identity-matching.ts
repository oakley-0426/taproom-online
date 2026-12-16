export type FeishuPerson={openId:string;name:string;englishName:string;available:boolean};
export type FeishuIdentity={openId:string;appFingerprint:string;name:string};
export type FeishuAccount={id:string;username:string;name:string;disabled:boolean;version:number;binding:FeishuIdentity|null;bindingCurrent:boolean};
export type FeishuIdentityWorkspace={accounts:FeishuAccount[];people:FeishuPerson[];appFingerprint:string;directory:{ready:boolean;message:string}};
export function normalizeIdentityName(value:string){return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\s._-]+/g,'').trim();}
export function uniqueFeishuCandidate(account:Pick<FeishuAccount,'name'|'username'>,accounts:Pick<FeishuAccount,'name'|'username'>[],people:FeishuPerson[]){
 const keys=(a:Pick<FeishuAccount,'name'|'username'>)=>[normalizeIdentityName(a.name),normalizeIdentityName(a.username)].filter(Boolean);
 const matches=(a:Pick<FeishuAccount,'name'|'username'>,p:FeishuPerson)=>p.available&&keys(a).some(key=>[normalizeIdentityName(p.name),normalizeIdentityName(p.englishName)].filter(Boolean).includes(key));
 const candidates=people.filter(person=>matches(account,person));
 return candidates.length===1&&accounts.filter(item=>matches(item,candidates[0])).length===1?candidates[0]:undefined;
}
