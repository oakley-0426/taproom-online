import {observeRequestHandler} from '@/lib/operations-observation-server';
import {readOrderPayments,mutateOrderPayments} from '@/lib/supplier-order-payments';
export const runtime='nodejs';export const dynamic='force-dynamic';export const GET=readOrderPayments;export const POST=observeRequestHandler('payment','payment.request',mutateOrderPayments);
