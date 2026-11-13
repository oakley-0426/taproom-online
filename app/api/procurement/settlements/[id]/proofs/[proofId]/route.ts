import {readSettlementProof} from '@/lib/supplier-settlement-db';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,context:{params:Promise<{id:string;proofId:string}>}){const {id,proofId}=await context.params;return readSettlementProof(request,id,proofId);}
