import {sameOrigin} from '@/lib/auth';
import {previewManualBeerImage,purchaseImportFailure,purchaseImportResponse} from '@/lib/purchase-import-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!sameOrigin(request)) return purchaseImportResponse({message:'来源不匹配'},403);
  try {
    return await previewManualBeerImage(request);
  } catch (error) {
    return purchaseImportFailure(error);
  }
}
