import {conflictingImageEdition,imageFilenameText} from './catalog-image-identity';
import {excludedCatalogUrl} from './catalog-source-policy';
import {mediaUrl,imageNameMatches,unrelatedMedia,discoverSearchMedia,type MediaCandidate} from './catalog-media';
import type {CatalogRow} from './catalog';
import {reviewedImageHosts,additionalImageHosts,publicSourceUrl,officialProductSource} from './catalog-media-sources';

export function catalogPreviewUrl(previewId?:string){
 return previewId&&/^[a-f0-9-]{36}$/.test(previewId)?'/api/catalog/search?previewImage='+previewId:'';
}
export const IMAGE_CANDIDATE_LIMIT=10;
const internal=/^\/api\/beer-images\/[a-f0-9-]{36}$/;
export function imageCanBeSaved(candidate:Pick<MediaCandidate,'url'|'sourceUrl'|'productScoped'>){
 if(excludedCatalogUrl(candidate.sourceUrl))return false;
 if(internal.test(candidate.url))return true;
 if(!publicSourceUrl(candidate.url)||!publicSourceUrl(candidate.sourceUrl))return false;
 const image=new URL(candidate.url),page=new URL(candidate.sourceUrl);
 return candidate.productScoped===true||!!(reviewedImageHosts[page.hostname]||additionalImageHosts[page.hostname])?.includes(image.hostname);
}
// Candidate provenance limits collection to this product. Final identity/version/use remain human decisions.
export function imageCandidates(candidates:MediaCandidate[]=[],name=''){
 const valid=candidates.filter(m=>[6,7].includes(m.field)&&m.kind!=='brewery-logo'&&m.kind!=='poster'&&m.vision?.kind!=='unknown'&&m.vision?.identity!=='mismatch'&&m.vision?.kind!=='brewery-logo'&&m.vision?.kind!=='poster'&&(internal.test(m.url)||!!mediaUrl(m.url))&&!!mediaUrl(m.sourceUrl)&&!unrelatedMedia(m.url,m.label))
  .filter(m=>m.contentHash||!name||!conflictingImageEdition((m.label||'')+' '+imageFilenameText(m.url),name))
  .filter(m=>m.productScoped||!m.manualConfirmation||!name||!/(?:^|\s)图片线索$/.test(m.label)&&imageNameMatches(m.label,name))
  .sort((a,b)=>officialImagePriority(b)-officialImagePriority(a)||Math.min(b.width||0,b.height||0)-Math.min(a.width||0,a.height||0))
  .filter((m,i,all)=>all.findIndex(x=>x.url===m.url)===i);
 return ([6,7] as const).flatMap(field=>valid.filter(m=>m.field===field).slice(0,IMAGE_CANDIDATE_LIMIT));
}
export function imageSearchSummary(images:MediaCandidate[]){
 const labels=images.filter(m=>m.field===6).length,photos=images.filter(m=>m.field===7).length;
 if(!labels&&!photos)return '暂未取得本款酒标候选，暂未取得本款罐瓶实拍候选。可展开搜集情况查看原因。';
 return `已搜集酒标 ${labels} 张、酒体图 ${photos} 张。${labels?'':'暂未取得本款酒标候选。'}${photos?'':'暂未取得本款罐瓶实拍候选。'}请查看原图后确认。`;
}
export function catalogImageCandidates(row:CatalogRow){
 const name=row.values[0]||'';
 // Use only server-owned product page/caption provenance here, independent of editable brewery fields.
 return imageCandidates([...(row.mediaCandidates||row.review?.images||[]),...(row.review?.mediaSearch?.finalized?[]:discoverSearchMedia(row.searchPro?.pages||[],name,'',true))],name);
}
export function imageConfirmationChoice(row:CatalogRow,key:string){
 const match=key.match(/^image:(\d{1,3}):(6|7)$/);if(!match)return undefined;
 const image=catalogImageCandidates(row)[Number(match[1])];if(!image)return undefined;
 return {key,field:Number(match[2]),value:image.url,sourceValue:image.url,sourceUrl:image.sourceUrl,quote:image.label,blocked:'',manualReview:true,image};
}

/** Prefer a suitable original from the official product page, keeping clearer fallbacks. */
function officialImagePriority(image:MediaCandidate){
 const dimensions=[image.width,image.height].filter((n):n is number=>!!n);
 if(!image.productScoped||dimensions.length&&Math.min(...dimensions)<600)return 0;
 // Product and publisher metadata tied to this beer outrank a known
 // brewery domain alone. Resolution breaks ties within each level.
 if(image.brewerySource===true)return 2;
 return officialProductSource(image.sourceUrl)?1:0;
}
