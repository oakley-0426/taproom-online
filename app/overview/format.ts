export const stamp=(date:string|null)=>date?date.slice(5,16).replace('-','/'):'尚未同步';
const cny=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
export const money=(v:number|null)=>v===null?'—':(v<0?'−':'')+'¥'+cny.format(Math.abs(v)/100);
export const rate=(v:number|null)=>v===null?'—':v.toFixed(1)+'%';
export const litres=(ml:number|null)=>ml===null?'—':Number((ml/1000).toFixed(3))+' L';
