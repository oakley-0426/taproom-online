const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,180}$/.test(id);
const field=(item,types)=>plain(item)&&validId(item.id)&&types.includes(item.type);
const money=item=>field(item,['number'])||(field(item,['amount'])&&item.currency==='CNY');
const choice=item=>field(item,['radio','radioV2','checkbox','checkboxV2'])&&plain(item.options)&&Object.values(item.options).length&&Object.values(item.options).every(validId);
export function parseBookingSubmissionConfig(raw) {
  if(typeof raw!=='string'||raw.length>12000)return;
  try{
    const v=JSON.parse(raw);
    if(!plain(v)||!plain(v.applicants)||!Object.keys(v.applicants).length||
      !Object.entries(v.applicants).every(([k,id])=>k.length<=200&&k.length>0&&validId(id))||
      !money(v.amount)||!field(v.attachment,['image','imageV2','attachment','attachmentV2'])||
      !(field(v.supplier,['input','textarea'])||choice(v.supplier))||(v.summary&&!field(v.summary,['input','textarea']))||
      (v.constants&&(!Array.isArray(v.constants)||v.constants.some(f=>!plain(f)||!validId(f.id)||!validId(f.type)||f.value===undefined)))||
      (v.details&&(!validId(v.details.id)||!field(v.details.order,['input'])||!field(v.details.name,['input','textarea'])||!money(v.details.amount))))return;
    const ids=[v.amount.id,v.attachment.id,v.supplier.id,...(v.constants||[]).map(f=>f.id)];
    if(v.summary)ids.push(v.summary.id);
    if(v.details)ids.push(v.details.id,v.details.order.id,v.details.name.id,v.details.amount.id);
    if(new Set(ids).size===ids.length)return v;
  }catch{return;}
}

