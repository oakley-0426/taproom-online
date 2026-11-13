import {runtimeIdentity} from '@/lib/runtime-identity';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(){return Response.json(runtimeIdentity(),{headers:{'Cache-Control':'no-store'}});}
