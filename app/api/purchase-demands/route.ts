import {listPurchaseDemands,sendPurchaseDemands} from '@/lib/purchase-demands';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=listPurchaseDemands;
export const POST=sendPurchaseDemands;
