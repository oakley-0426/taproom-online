import {bookingInvoiceFile,invoiceError} from '@/lib/booking-invoice-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){try{return await bookingInvoiceFile(request,(await params).id);}catch(e){return invoiceError(e);}}

