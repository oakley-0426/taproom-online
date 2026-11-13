import {listSupplierDemands,replySupplierDemand} from '@/lib/purchase-demands';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=listSupplierDemands;
export const POST=replySupplierDemand;
