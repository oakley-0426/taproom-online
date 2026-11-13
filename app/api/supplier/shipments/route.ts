import {readSupplierLogistics,registerSupplierShipment} from '@/lib/supplier-logistics-db';
import {isDirectStoreOrder,readDirectSupplierLogistics,registerDirectSupplierShipment} from '@/lib/supplier-direct-logistics';
import {readSupplierJson} from '@/lib/supplier-auth';
import {supplierFailure} from '@/lib/supplier-intake';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request){return isDirectStoreOrder(new URL(request.url).searchParams.get('submissionId'))?readDirectSupplierLogistics(request):readSupplierLogistics(request);}
export async function POST(request:Request){try{const input=await readSupplierJson(request.clone(),30000);return isDirectStoreOrder(input.submissionId)?registerDirectSupplierShipment(request):registerSupplierShipment(request);}catch(error){return supplierFailure(error);}}
