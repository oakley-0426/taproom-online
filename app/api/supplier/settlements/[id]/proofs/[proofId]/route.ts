import {readSupplierPaymentProof} from '@/lib/supplier-order-payments';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,context:{params:Promise<{id:string;proofId:string}>}){const {id,proofId}=await context.params;return readSupplierPaymentProof(request,id,proofId);}
