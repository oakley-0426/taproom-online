import {GridFSBucket} from 'mongodb';
import {createHash} from 'node:crypto';
import {actor} from '@/lib/auth';
import {requirePermissions,PermissionError} from '@/lib/authorization';
import {LIFECYCLE_READ_PERMISSIONS,scopedLifecycleAssetAllowed} from '@/lib/lifecycle-db';
import {getDb} from '@/scripts/mongo.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{const user=await actor(request);if(!user)return new Response(null,{status:401});const scoped=new URL(request.url).searchParams.get('preparation')==='1';const required=scoped?['prep.order'] as const:[...LIFECYCLE_READ_PERMISSIONS,'files.read'] as const;requirePermissions(user,required);const {id}=await params;if(!/^[a-f0-9-]{36}$/.test(id))return new Response(null,{status:404});
 const db=await getDb(),asset=await db.collection('lifecycle_assets').findOne({_id:id as any});if(!asset)return new Response(null,{status:404});
 const archive=await db.collection('lifecycle_versions').findOne({planId:asset.planId,action:'archive-poster','plan.poster.archiveId':asset.archiveId});if(!archive||!Object.values(archive.plan.poster.assets).some((value:any)=>value.id===id)||scoped&&!await scopedLifecycleAssetAllowed(db,archive,asset.planId))return new Response(null,{status:404});
 const chunks:Buffer[]=[],hash=createHash('sha256');let size=0;const stream=new GridFSBucket(db,{bucketName:'lifecycle_asset_data'}).openDownloadStream(asset.fileId);for await(const chunk of stream){size+=chunk.length;if(size>150*1024*1024){stream.destroy();throw Error('文件过大');}hash.update(chunk);chunks.push(chunk);}if(size!==asset.size||hash.digest('hex')!==asset.sha256)throw Error('文件不完整');
 const fresh=await actor(request);requirePermissions(fresh,required);if(fresh!.id!==user.id||fresh!.passwordVersion!==user.passwordVersion||fresh!.authSessionId!==user.authSessionId)throw new PermissionError('登录已变更');if(scoped&&!await scopedLifecycleAssetAllowed(db,archive,asset.planId))return new Response(null,{status:404});return new Response(Buffer.concat(chunks),{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Type':asset.mimeType,'Content-Length':String(size),'Content-Disposition':`attachment; filename="${asset.filename}"`}});
 }catch(error){return new Response(null,{status:error instanceof PermissionError?403:503});}
}
