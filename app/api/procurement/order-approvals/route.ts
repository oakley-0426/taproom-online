import {readOrderPayment,mutateOrderPayment} from '@/lib/order-payment-db';
import {invoiceError} from '@/lib/booking-invoice-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{return await readOrderPayment(request);}catch(error){return invoiceError(error);}}
export async function POST(request:Request){try{return await mutateOrderPayment(request);}catch(error){return invoiceError(error);}}
