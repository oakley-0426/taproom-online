import type {FeishuApprovalField,FeishuApprovalKind,FeishuApprovalLink} from './feishu-approval-types';

export type FeishuApprovalStoredFile = {
  id:string;name:string;mimeType:string;size:number;sha256:string;status:'saved'|'failed';
  dataBase64?:string;message?:string;paymentComment?:true;
};
export type FeishuApprovalSource = {
  _id:string;tenantKey:string;approvalCode:string;instanceId:string;kind:FeishuApprovalKind;
  number:string;status:'APPROVED'|'UNAVAILABLE';startedAt:number;completedAt:number;
  latestVersionId:string;createdAt:string;updatedAt:string;createdBy:string;
  sourceRevision:number;paymentReadFence?:number;links:FeishuApprovalLink[];
};
export type FeishuApprovalVersion = {
  _id:string;sourceId:string;fingerprint:string;fields:FeishuApprovalField[];
  files:FeishuApprovalStoredFile[];warnings:string[];createdAt:string;createdBy:string;
};
