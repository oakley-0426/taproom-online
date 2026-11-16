import {createHash} from 'node:crypto';

type Option={value:string;text:string};
export type PaymentFormField={id:string;name:string;type:string;required:boolean;option?:Option[]};
export type OrderPaymentForm={fingerprint:string;date:PaymentFormField;terms:PaymentFormField;supplier:PaymentFormField;attachment:PaymentFormField;amount:PaymentFormField;newSupplier?:PaymentFormField;fields:PaymentFormField[]};
export type OrderApplicant={openId:string;appFingerprint:string;name?:string};
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const identifier=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,180}$/.test(v);
export const paymentAppFingerprint=(appId:string,tenantKey:string)=>createHash('sha256').update(JSON.stringify([appId,tenantKey])).digest('hex');
export function parseOrderPaymentForm(def:unknown):OrderPaymentForm {
 if(!object(def)||def.status!=='ACTIVE')throw Error('飞书付款审批表单未启用');
 if(!Array.isArray(def.node_list)||def.node_list.some((n:unknown)=>!object(n)||n.need_approver===true))throw Error('付款审批流程需要核对自选审批人，请联系管理员');
 let raw:unknown;try{raw=JSON.parse(def.form);}catch{throw Error('飞书付款表单格式无效，请重新核对');}
 if(!Array.isArray(raw)||raw.length<5||raw.length>6)throw Error('飞书付款表单字段已变化，请管理员核对映射');
 const schema:Record<string,string[]>={'支付日期':['date'],'结算方式':['radio','radioV2'],'常规供应商':['radio','radioV2'],'新供应商信息':['input','textarea'],'供应商出具的付款明细':['image','imageV2'],'付款总额':['amount']};
 const ids=new Set<string>(),names=new Set<string>();
 const fields:PaymentFormField[]=raw.map((f:unknown)=>{
  if(!object(f)||!identifier(f.id)||typeof f.name!=='string'||!Object.hasOwn(schema,f.name)||!schema[f.name].includes(f.type)||ids.has(f.id)||names.has(f.name)||Array.isArray(f.children)&&f.children.length)throw Error('飞书付款表单字段名称、类型或编号已变化，请管理员核对映射');
  if(typeof f.required!=='boolean')throw Error('飞书付款表单未返回必填规则，请管理员核对');
  ids.add(f.id);names.add(f.name);
  let option:Option[]|undefined;
  if(f.type.startsWith('radio')){
   if(!Array.isArray(f.option)||!f.option.length||f.option.length>300)throw Error('飞书付款表单选项无法读取');
   const seen=new Set<string>();
   option=f.option.map((o:unknown)=>{
    if(!object(o)||!identifier(o.value)||typeof o.text!=='string'||!o.text.trim()||o.text.length>240||seen.has(o.value))throw Error('飞书付款表单选项无效或重复');
    seen.add(o.value);return {value:o.value,text:o.text};
   });
  }
  return {id:f.id,name:f.name,type:f.type,required:f.required,...(option?{option}:{})};
 });
 const one=(name:string)=>{const f=fields.find(f=>f.name===name);if(!f)throw Error('飞书付款表单缺少'+name);return f;};
 const date=one('支付日期'),terms=one('结算方式'),supplier=one('常规供应商'),attachment=one('供应商出具的付款明细'),amount=one('付款总额'),newSupplier=fields.find(f=>f.name==='新供应商信息');
 if(newSupplier?.required)throw Error('飞书新供应商信息已改为必填，请管理员核对流程');
 for(const label of ['现结','月结'])if(terms.option!.filter(o=>o.text===label).length!==1)throw Error('飞书结算方式须包含唯一的现结和月结选项');
 // Approval metadata is kept server-side. A definition change requires another explicit review.
 const fingerprint=createHash('sha256').update(JSON.stringify({form:raw,nodes:def.node_list,status:def.status})).digest('hex');
 return {fingerprint,date,terms,supplier,attachment,amount,newSupplier,fields};
}
export function paymentSupplierOption(form:OrderPaymentForm,name:string) {
 const options=form.supplier.option!.filter(o=>o.text.normalize('NFKC').trim()===name.normalize('NFKC').trim());
 if(options.length!==1)throw Error('此供应商尚未唯一对应飞书常规供应商，请管理员核对供应商选项');
 return options[0].value;
}
export function paymentDateValue(day:string) {
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('请选择有效的支付日期');
 const date=new Date(day+'T00:00:00Z');
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)throw Error('请选择有效的支付日期');
 return day+'T00:00:00+08:00';
}
export function orderPaymentValues(form:OrderPaymentForm,source:{paymentDate:string;settlementTerms:string;supplierName:string;amountCents:number},fileCode:string) {
 if(!identifier(fileCode))throw Error('飞书附件编号无效');
 if(!Number.isSafeInteger(source.amountCents)||source.amountCents<=0||source.amountCents>10000000000)throw Error('请核对整单应付金额');
 const label=source.settlementTerms==='monthly'?'月结':source.settlementTerms==='cash'?'现结':'';
 const term=form.terms.option!.find(o=>o.text===label);if(!term)throw Error('请选择现结或月结');
 const field=(f:PaymentFormField,value:unknown)=>({id:f.id,type:f.type,value,...(f.type==='amount'?{currency:'CNY'}:{})});
 return [field(form.date,paymentDateValue(source.paymentDate)),field(form.terms,term.value),field(form.supplier,paymentSupplierOption(form,source.supplierName)),field(form.attachment,[fileCode]),field(form.amount,source.amountCents/100)];
}
