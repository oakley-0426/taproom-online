import {sameOrigin} from '@/lib/auth';
import {confirmPurchaseImport,purchaseImportResponse,purchaseImportFailure} from '@/lib/purchase-import-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){if(!sameOrigin(request))return purchaseImportResponse({code:'ORIGIN_MISMATCH',message:'来源不匹配'},403);try{return await confirmPurchaseImport(request,(await params).id);}catch(error){return purchaseImportFailure(error);}}
