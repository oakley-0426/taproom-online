/** Public source views contain no credentials, provider URLs, or executable business commands. */
export type FeishuApprovalKind = 'purchase' | 'payment';
export type FeishuApprovalField = {id:string;name:string;type:string;text:string};
export type FeishuApprovalMeta = {
  instanceId:string;approvalCode:string;kind:FeishuApprovalKind;number:string;
  status:string;startedAt:number;completedAt:number;
};
export type FeishuAttachmentCandidate = {id:string;name:string;sourceUrl:string;paymentComment?:true};
export type FeishuApprovalDetail = FeishuApprovalMeta & {
  fields:FeishuApprovalField[];attachments:FeishuAttachmentCandidate[];warnings:string[];
};
export type FeishuApprovalConfig = {
  appId:string;appSecret:string;tenantKey:string;
  purchaseApprovalCode:string;paymentApprovalCode:string;downloadHosts:string[];allowSignedCdn?:boolean;dns?:'system'|'cloudflare';
};
export type FeishuApprovalFileView = {
  paymentComment?:true;
  id:string;name:string;mimeType:string;size:number;status:'saved'|'failed';
  url?:string;message?:string;
};
export type FeishuApprovalLink = {
  orderId:string;orderNumber:string;purchaseIds:string[];versionId:string;
  at:string;by:string;
};
export type FeishuApprovalSourceView = {
  id:string;kind:FeishuApprovalKind;instanceId:string;number:string;
  status:'APPROVED'|'UNAVAILABLE';completedAt:number;versionId:string;
  fields:FeishuApprovalField[];files:FeishuApprovalFileView[];warnings:string[];
  links:FeishuApprovalLink[];needsReview:boolean;updatedAt:string;
};
export type FeishuApprovalWorkspace = {
  capability:{enabled:boolean;ready:boolean;missing:string[];message:string};
  sources:FeishuApprovalSourceView[];
  orders:{id:string;number:string;lineCount:number}[];revision:number;
};
export type FeishuApprovalSyncResult = FeishuApprovalWorkspace & {
  synced:number;warnings:string[];pagination:{hasMore:boolean;pageToken?:string};
};
