import {observeRequestHandler} from '@/lib/operations-observation-server';
import {readInternalSettlements,mutateInternalSettlements} from '@/lib/supplier-settlement-db';
export const runtime='nodejs';export const dynamic='force-dynamic';
export const GET=readInternalSettlements;export const POST=observeRequestHandler('payment','settlement.request',mutateInternalSettlements);
