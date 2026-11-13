import {observeRequestHandler} from '@/lib/operations-observation-server';
import {readInternalLogistics,mutateInternalLogistics} from '@/lib/supplier-logistics-db';
import {isDirectStoreOrder,linkDirectInternalReceipts} from '@/lib/supplier-direct-logistics';
import {readSupplierJson} from '@/lib/supplier-auth';
import {supplierFailure} from '@/lib/supplier-intake';
export const runtime='nodejs';export const dynamic='force-dynamic';
export const GET=readInternalLogistics;
async function observedPOST(request:Request){try{const input=await readSupplierJson(request.clone(),30000);return isDirectStoreOrder(input.submissionId)?linkDirectInternalReceipts(request):mutateInternalLogistics(request);}catch(error){return supplierFailure(error);}}

export const POST=observeRequestHandler('procurement','logistics.request',observedPOST);
