import {createFeishuApprovalHandlers} from '@/lib/feishu-approval-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const handlers=createFeishuApprovalHandlers();
export const GET=handlers.GET;
export const POST=handlers.POST;
