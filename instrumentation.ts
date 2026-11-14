/** Background workers are part of the application lifecycle only. */
export async function register(){
  if(process.env.NEXT_RUNTIME!=='nodejs')return;
  const {startDailyReportDeliveryWorker}=await import('./lib/daily-report-delivery');
  startDailyReportDeliveryWorker();
  if(process.env.SUPPLIER_SETTLEMENT_AUTO_GENERATE!=='false'){
    const {startSupplierSettlementWorker}=await import('./lib/supplier-settlement-worker');
    startSupplierSettlementWorker();
  }
  if(process.env.APP_DEPLOYMENT_ENV==='test'){
    const {startPaymentCommentWorker}=await import('./lib/feishu-payment-comment-worker');
    startPaymentCommentWorker();
    const {startDailyYouzanWorker}=await import('./lib/youzan-daily-worker');
    startDailyYouzanWorker();
  }
}
