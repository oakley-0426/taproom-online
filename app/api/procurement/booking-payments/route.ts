import {recordBookingPayment,readBookingPayments} from '@/lib/booking-payments-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=readBookingPayments;
export const POST=recordBookingPayment;
