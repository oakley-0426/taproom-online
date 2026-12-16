import {parseOrderPaymentForm,paymentAppFingerprint,paymentSupplierOption,orderPaymentValues,type OrderApplicant} from './order-payment-form';
import {parseBookingSubmissionConfig} from './booking-submission-config.mjs';
import {readFeishuApprovalConfig,feishuAccessToken,feishuPaymentScopes,boundedFeishuJson,invalidateFeishuAccessToken} from './feishu-approval-client';
import {invoiceFail,type BookingInvoice} from './booking-invoice';
import {feishuApprovalSourceId} from './feishu-approval-db';

type Field = {id:string;type:string;value?:unknown;currency?:string;options?:Record<string,string>};
type SubmissionConfig = {
  applicants:Record<string,string>;
  amount:Field;attachment:Field;supplier:Field;summary?:Field;
  constants?:Field[];details?:{id:string;order:Field;name:Field;amount:Field};
};
const cleanId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,180}$/.test(id);
export class SubmissionRejected extends Error {}
export function bookingApprovalProvider(userId:string,env:Record<string,string|undefined>=process.env,fetcher:typeof fetch=fetch) {
  const {config}=readFeishuApprovalConfig(env);
  const form=parseBookingSubmissionConfig(env.FEISHU_PAYMENT_SUBMISSION_CONFIG) as SubmissionConfig|undefined;
  const applicant=form&&Object.hasOwn(form.applicants,userId)?form.applicants[userId]:undefined;
  const ready=!!(config&&form&&cleanId(applicant));
  const capability={ready,formConfigured:!!form,applicantMapped:!!form&&cleanId(applicant),message:!config?'飞书审批凭据未加载':!form?'付款审批发起配置待补充（表单控件和发起人映射）':!ready?'当前账号尚未关联飞书发起人':'付款审批发起配置已加载，发送结果按单据记录'};
  async function call(url:string,method:string,body?:FormData|string,creating=false) {
    if(!config) invoiceFail(capability.message,503);
    const token=await feishuAccessToken(config,fetcher);
    const headers:Record<string,string>={Authorization:'Bearer '+token};
    if(typeof body==='string') headers['Content-Type']='application/json; charset=utf-8';
    const signal=AbortSignal.timeout(15000);
    const res=await fetcher(url,{method,headers,body,cache:'no-store',redirect:'error',signal});
    if(!res.ok&&res.status>=500) throw Error('飞书服务暂不可用');
    const data=await boundedFeishuJson(res,signal);
    if(!res.ok||data.code!==0) {
      if(method==='GET'&&Number(data.code)===1390003)return null;
      if(creating&&[60012,1395001].includes(Number(data.code)))throw Error('重复身份需查询原申请');
      if(typeof data.code!=='number'||data.code===0)throw Error('未收到有效回执');
      throw new SubmissionRejected('飞书返回 '+String(data.code)+'，请核对表单、发起人及应用权限');
    }
    if(!data.data||typeof data.data!=='object'||Array.isArray(data.data))throw Error('飞书响应内容不完整');
    return data.data as Record<string,any>;
  }
  async function readOrderForm() {
    if(!config)throw new SubmissionRejected('飞书审批凭据未加载');
    const definition=await call('https://open.feishu.cn/open-apis/approval/v4/approvals/'+encodeURIComponent(config.paymentApprovalCode)+'?locale=zh-CN&with_admin_id=false','GET');
    return parseOrderPaymentForm(definition);
  }
  async function inspectOrderPayment(binding?:OrderApplicant,supplier?:{id:string;name:string}) {
    const blockingReasons:string[]=[];
    if(config&&feishuPaymentScopes(config).create===false)invalidateFeishuAccessToken(config);
    const appFingerprint=config?paymentAppFingerprint(config.appId,config.tenantKey):undefined;
    const applicantMapped=!!binding&&cleanId(binding.openId)&&binding.appFingerprint===appFingerprint;
    let currentForm:ReturnType<typeof parseOrderPaymentForm>|undefined;
    if(!config)blockingReasons.push('飞书审批凭据未加载，请联系管理员');
    else {
      try{currentForm=await readOrderForm();}catch(error){blockingReasons.push(error instanceof Error?error.message:'飞书付款表单读取失败，请重试');}
    }
    const scopes=config?feishuPaymentScopes(config):{create:null,upload:null};
    if(config&&scopes.create!==true)blockingReasons.push(scopes.create===false?'飞书应用尚未获得发起付款审批权限，请管理员开通 approval:instance 并发布生效':'尚未核实飞书发起权限，请重新核对');
    if(config&&scopes.upload!==true)blockingReasons.push('尚未核实飞书附件上传权限，请管理员核对');
    if(!applicantMapped)blockingReasons.push('当前系统账号尚未关联飞书身份，请管理员在员工管理中关联');
    if(currentForm&&supplier)try{paymentSupplierOption(currentForm,supplier.name);}catch(error){blockingReasons.push((error as Error).message);}
    return {ready:blockingReasons.length===0,message:blockingReasons[0]||'付款审批已就绪，请核对整单信息后提交',blockingReasons,applicantMapped,applicantName:binding?.name||'',
      formFingerprint:currentForm?.fingerprint,appFingerprint,formConfigured:!!currentForm,scopes,
      fields:currentForm?.fields.map(f=>({name:f.name,type:f.type,required:f.required,mapped:true}))||[]};
  }
  return {
    capability,
    inspectOrderPayment,
    async inspectDefinition(binding?:OrderApplicant){
      if(!config)invoiceFail('飞书审批凭据未加载',503);
      const def=await call('https://open.feishu.cn/open-apis/approval/v4/approvals/'+encodeURIComponent(config.paymentApprovalCode)+'?locale=zh-CN&with_admin_id=false','GET');
      if(!def||typeof def.form!=='string')invoiceFail('付款审批定义响应不完整',502);
      const found=JSON.parse(def.form),fields:{name:string;type:string;required:boolean|null;mapped:boolean}[]=[];
      let automatic:ReturnType<typeof parseOrderPaymentForm>|undefined;
      try{automatic=parseOrderPaymentForm(def);}catch{}

      if(!Array.isArray(found))invoiceFail('付款审批定义表单无法解析',502);
      const mapped:Field[]=form?[form.amount,form.attachment,form.supplier,...(form.constants||[]),...(form.summary?[form.summary]:[]),...(form.details?[{id:form.details.id,type:'fieldList'},form.details.amount,form.details.name,form.details.order]:[])]:[];
      function visit(items:any[],depth:number){
        if(depth>6)return;
        for(const i of items){if(!i||typeof i.type!=='string'||fields.length>=200)continue;
          fields.push({name:typeof i.name==='string'?i.name.slice(0,120):'',type:i.type.slice(0,40),required:typeof i.required==='boolean'?i.required:null,mapped:mapped.some(f=>f.id===i.id&&f.type===i.type)||!!automatic?.fields.some(f=>f.id===i.id&&f.type===i.type)});
          if(Array.isArray(i.children))visit(i.children,depth+1);
        }
      }
      visit(found,0);
      const scopes=feishuPaymentScopes(config);
      const identityMapped=!!binding&&cleanId(binding.openId)&&binding.appFingerprint===paymentAppFingerprint(config.appId,config.tenantKey);
      const currentCapability=automatic?{...capability,formConfigured:true,applicantMapped:identityMapped,
        ready:identityMapped&&scopes.create===true&&scopes.upload===true,
        message:!identityMapped?'付款表单已匹配，当前账号尚未关联飞书身份':scopes.create!==true?'付款表单已匹配，飞书应用尚未获得发起权限':'付款表单与发起人已就绪，实际发送结果按单据记录'}:capability;
      return {status:def.status,fields,scopes,needsApprover:Array.isArray(def.node_list)&&def.node_list.some((node:any)=>node.need_approver===true),capability:currentCapability};
    },
    async create(doc:BookingInvoice,bytes:Uint8Array,orderNumbers:Map<string,string>){
      if(doc.orderPayment){
        const saved=doc.orderPayment;
        if(saved.applicantId!==userId||!saved.applicantOpenId||!saved.appFingerprint)throw new SubmissionRejected('请使用原发起账号重新核对飞书身份');
        const binding={openId:saved.applicantOpenId,appFingerprint:saved.appFingerprint};
        const check=await inspectOrderPayment(binding,{id:doc.supplierId,name:doc.supplierName});
        if(!check.ready||!config)throw new SubmissionRejected(check.message);
        if(!saved.definitionFingerprint||check.formFingerprint!==saved.definitionFingerprint)throw new SubmissionRejected('飞书付款表单已变化，请重新保存并核对本次申请');
        if(!['image/png','image/jpeg'].includes(doc.mimeType))throw new SubmissionRejected('飞书付款明细只接受图片，请补传供应商原单的 PNG 或 JPG 图片');
        // Re-read and pin the exact definition used for this submission.
        const mapped=await readOrderForm();
        if(mapped.fingerprint!==saved.definitionFingerprint)throw new SubmissionRejected('飞书付款表单已变化，请重新核对');
        const source={paymentDate:saved.paymentDate,settlementTerms:saved.settlementTerms,supplierName:doc.supplierName,amountCents:doc.rows.reduce((n,r)=>n+r.amountCents,0)};
        orderPaymentValues(mapped,source,'validated-before-upload');
        const upload=new FormData();
        upload.set('name',doc.name);upload.set('type','image');
        upload.set('content',new Blob([Uint8Array.from(bytes)],{type:doc.mimeType}),doc.name);
        let file;
        try{file=await call('https://www.feishu.cn/approval/openapi/v2/file/upload','POST',upload);}
        catch(error){throw new SubmissionRejected(error instanceof SubmissionRejected?error.message:'原件上传飞书失败，可重试');}
        if(!cleanId(file?.code))throw new SubmissionRejected('飞书未返回申请附件编号，可重试');
        const values=orderPaymentValues(mapped,source,file.code);
        const data=await call('https://open.feishu.cn/open-apis/approval/v4/instances','POST',JSON.stringify({approval_code:config.paymentApprovalCode,open_id:binding.openId,uuid:doc.requestId,form:JSON.stringify(values)}),true);
        if(!cleanId(data?.instance_code))throw Error('飞书响应中缺少实例编号');
        return data.instance_code as string;
      }
      if(!ready||!form||!config)throw new SubmissionRejected(capability.message);
      if(doc.mimeType==='application/pdf'&&form.attachment.type.startsWith('image'))throw new SubmissionRejected('当前付款表单仅接受图片，请使用支持 PDF 的附件控件');
      const option=form.supplier.options?.[doc.supplierId];
      if(form.supplier.options&&!option)throw new SubmissionRejected('此供应商尚未关联已核定的飞书选项，请补充付款表单映射');
      const supplierValue=option?(form.supplier.type.startsWith('checkbox')?[option]:option):doc.supplierName;
      const upload=new FormData();
      upload.set('name',doc.name);upload.set('type',form.attachment.type.startsWith('image')?'image':'attachment');
      upload.set('content',new Blob([Uint8Array.from(bytes)],{type:doc.mimeType}),doc.name);
      let file;
      try {file=await call('https://www.feishu.cn/approval/openapi/v2/file/upload','POST',upload);}
      catch(error){throw new SubmissionRejected(error instanceof SubmissionRejected?error.message:'原件上传飞书失败，可重试');}
      if(!cleanId(file?.code))throw new SubmissionRejected('飞书未返回申请附件编号，可重试');
      const field=(f:Field,value:unknown)=>({id:f.id,type:f.type,value,...(f.type==='amount'?{currency:f.currency}:{})});
      const shares=doc.rows.flatMap(r=>r.allocations.map(a=>({number:orderNumbers.get(a.purchaseId)||a.purchaseId,name:r.name,quantity:a.quantity,amount:a.amountCents/100})));
      const fields:Field[]=[...(form.constants||[]),field(form.amount,doc.rows.reduce((n,r)=>n+r.amountCents,0)/100),field(form.supplier,supplierValue),field(form.attachment,[file.code])];
      if(form.summary)fields.push(field(form.summary,shares.map(s=>s.number+' '+s.name+' ×'+s.quantity+'桶 ¥'+s.amount.toFixed(2)).join('\n')));
      if(form.details){const t=form.details;fields.push({id:t.id,type:'fieldList',value:shares.map(s=>[field(t.order,s.number),field(t.name,s.name+' ×'+s.quantity+'桶'),field(t.amount,s.amount)])});}
      const data=await call('https://open.feishu.cn/open-apis/approval/v4/instances','POST',JSON.stringify({approval_code:config.paymentApprovalCode,open_id:applicant,uuid:doc.requestId,form:JSON.stringify(fields)}),true);
      if(!cleanId(data?.instance_code))throw Error('飞书响应中缺少实例编号');
      return data.instance_code as string;
    },
    async read(doc:BookingInvoice){
      if(!config)invoiceFail(capability.message,503);
      const id=doc.instanceCode||doc.requestId;
      const data=await call('https://open.feishu.cn/open-apis/approval/v4/instances/'+encodeURIComponent(id)+'?user_id_type=open_id','GET');
      if(!data)return null;
      if(data.approval_code!==config.paymentApprovalCode||!cleanId(data.instance_code)||!data.uuid||String(data.uuid).toLowerCase()!==doc.requestId.toLowerCase()||(doc.instanceCode&&doc.instanceCode!==data.instance_code)) invoiceFail('审批回执与原申请身份不一致',409);
      const states={PENDING:'submitted',APPROVED:'approved',REJECTED:'rejected',CANCELED:'canceled',REVERTED:'canceled',DELETED:'canceled'} as const;
      const status=states[data.status as keyof typeof states];
      if(!status)invoiceFail('审批状态待确认，请稍后刷新',409);
      return {instanceCode:data.instance_code as string,status,archiveSourceId:feishuApprovalSourceId(config.tenantKey,config.paymentApprovalCode,data.instance_code)};
    }
  };
}

