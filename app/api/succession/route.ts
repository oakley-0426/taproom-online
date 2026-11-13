import {readSuccession,mutateSuccession} from '@/lib/succession-db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=readSuccession;
export const POST=mutateSuccession;
