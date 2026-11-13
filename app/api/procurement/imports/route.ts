import {sameOrigin} from '@/lib/auth';
import {uploadPurchaseImport,purchaseImportResponse,purchaseImportFailure} from '@/lib/purchase-import-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){if(!sameOrigin(request))return purchaseImportResponse({code:'ORIGIN_MISMATCH',message:'来源不匹配'},403);try{return await uploadPurchaseImport(request);}catch(error){return purchaseImportFailure(error);}}
