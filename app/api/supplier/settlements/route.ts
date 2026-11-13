import {mutateSupplierReceipt} from '@/lib/supplier-order-payments';
import {readSupplierSettlements} from '@/lib/supplier-settlement-db';
export const runtime='nodejs';export const dynamic='force-dynamic';export const GET=readSupplierSettlements;

export const POST=mutateSupplierReceipt;
