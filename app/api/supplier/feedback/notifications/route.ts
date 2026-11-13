import {readSupplierFeedbackNotifications,markSupplierFeedbackNotificationsRead} from '@/lib/supplier-feedback';
export const runtime='nodejs';export const dynamic='force-dynamic';
export const GET=readSupplierFeedbackNotifications;export const PATCH=markSupplierFeedbackNotificationsRead;
