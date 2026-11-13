import {invoiceError,listBookingInvoices,mutateBookingInvoice} from '@/lib/booking-invoice-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{return await listBookingInvoices(request);}catch(e){return invoiceError(e);}}
export async function POST(request:Request){try{return await mutateBookingInvoice(request);}catch(e){return invoiceError(e);}}

