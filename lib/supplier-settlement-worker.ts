let started=false,running=false;
/** A missed 5th is caught on next launch. This job only prepares drafts and never creates monthly payment approvals. */
export function startSupplierSettlementWorker(){
 if(started)return;started=true;
 const tick=async()=>{if(running||!process.env.MONGODB_URI)return;running=true;try{const {generateDueSupplierSettlements}=await import('./supplier-settlement-db');await generateDueSupplierSettlements();}catch{console.error('供应商月结自动准备未完成；可在付款对账页重试，原账单和付款事实保留');}finally{running=false;}};
 const initial=setTimeout(()=>{void tick();},30000);initial.unref();const interval=setInterval(()=>{void tick();},3600000);interval.unref();
}
