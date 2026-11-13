import {APP_VERSION} from '@/lib/version';
import {getDb} from '@/scripts/mongo.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(){try{await (await getDb()).command({ping:1});return Response.json({app:'taproom-internal',version:APP_VERSION,ready:true},{headers:{'Cache-Control':'no-store'}});}catch{return Response.json({app:'taproom-internal',version:APP_VERSION,ready:false},{status:503});}}
