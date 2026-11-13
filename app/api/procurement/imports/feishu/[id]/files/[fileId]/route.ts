import {readFeishuApprovalFile} from '@/lib/feishu-approval-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request,context:{params:Promise<{id:string;fileId:string}>}){
  const {id,fileId}=await context.params;
  return readFeishuApprovalFile(request,id,fileId);
}
