import {untappdRatingEvidence} from './catalog-rating';
import {allowedCatalogImage} from './catalog-source-policy';
import {catalogSourceUrl} from './catalog-source-url';
import {imageVisionBlocked} from './catalog-vision-types';
import type {CatalogRow} from './catalog';
import type {MediaCandidate} from './catalog-media';

export type ImageInfo={width:number;height:number;size:number};
export type AdoptionChoice={key:string;field:number;value:string;sourceUrl:string;quote:string;quoteZh?:string;citations?:import('./catalog-research').EvidenceCitation[];blocked:string;manualReview?:boolean;reviewState?:string;current:string;image?:MediaCandidate;ratingCount?:number};
export type AdoptionSelection={id:string;version:number;keys:string[];manualKeys?:string[]};
const textFields=new Set([1,2,3,4,5,26]);
const internalImage=/^\/api\/beer-images\/[a-f0-9-]{36}$/;
const source=(url:string)=>!!catalogSourceUrl(url);
export function catalogTextEvidence(row:CatalogRow):import('./catalog-research').Evidence[]{
 if(!row.review)return [];
 const evidence=[...(row.review.evidence||[]),...(row.review.approximateCandidates||[]).flatMap(candidate=>candidate.evidence.map(item=>({...item,state:'rejected' as const})))];
 return evidence.length?evidence.filter((item,index,all)=>all.findIndex(other=>other.field===item.field&&other.value===item.value&&other.url===item.url&&other.quote===item.quote)===index):[1,2,3,4,5,26].flatMap(field=>row.values[field]?.trim()?[{field,value:row.values[field],url:'',quote:'',state:'rejected' as const}]:[]);
}

// Both the browser and server derive choices from stored research, never submitted values.
export function adoptionChoices(row:CatalogRow):AdoptionChoice[]{
 const review=row.review;if(!review)return [];
 const identity=review.identity==='matched'?'':'酒款身份尚未确认';
 const evidence=catalogTextEvidence(row),fields=evidence.map((e,index)=>{
  let blocked='';
  if(!textFields.has(e.field)||!e.value.trim()||e.value.length>4000)blocked='缺少有效字段内容';
  if(!blocked&&e.field===1&&(!Number.isFinite(Number(e.value))||Number(e.value)<0||Number(e.value)>100))blocked='酒精度格式无效';
  if(!blocked&&e.field===3&&(!Number.isFinite(Number(e.value))||Number(e.value)<0||Number(e.value)>5))blocked='Untappd 评分格式无效';
  if(!blocked&&e.field===3&&!untappdRatingEvidence(e))blocked='缺少可核对的 Untappd 酒款页、平台或评分人数；旧值保留待核对';
  if(!blocked&&e.field===4&&row.beerId&&!['中国','日本','欧洲','美洲','其他','未知'].includes(e.value))blocked='须先确认主档的产地分类';
  const differing=!blocked&&evidence.some(x=>x.field===e.field&&x.state==='needs_review'&&x.value!==e.value);
  // Missing evidence or an unverified identity needs an explicit human choice,
  // never an automatic recommendation. Keep the original review for the audit.
  const manualReview=!blocked&&(!!identity||!source(e.url)||!e.quote.trim()||['rejected','conflict'].includes(e.state)||differing);
  if(manualReview)blocked=identity?identity+'，可人工确认':!source(e.url)?'未提供可追溯来源，可人工确认':!e.quote.trim()?'缺少引用原文，可人工确认':e.state==='conflict'||differing?'来源冲突，须人工核对':'自动校验未通过，须人工核对';
  return {manualReview,reviewState:review.evidence?.length?e.state:'unverified_saved',key:'field:'+index,field:e.field,value:e.value,sourceUrl:e.url,quote:e.quote,quoteZh:e.quoteZh,citations:e.citations,blocked,current:row.values[e.field]||'',ratingCount:e.ratingCount};
 });
 const images=(review.images||row.mediaCandidates||[]).flatMap((m,index,all)=>{
  if(!allowedCatalogImage(m)||all.findIndex(x=>x.field===m.field&&x.url===m.url&&allowedCatalogImage(x))!==index)return [];
  // File/provenance/type validity cannot be bypassed by a manual decision.
  let blocked='';
  if(!internalImage.test(m.url)||!Number.isFinite(m.width)||!m.width||m.width<0||!Number.isFinite(m.height)||!m.height||m.height<0||!Number.isFinite(m.size)||!m.size||m.size<0||m.size>20*1024*1024||!source(m.sourceUrl))blocked='图片尚未下载验证';
  if(!blocked&&({6:'product-art',7:'product-photo',8:'poster'} as const)[m.field]!==m.kind)blocked='图片类型与字段不符';
  if(!blocked&&m.vision?.status==='reviewed'&&m.vision.kind==='brewery-logo')blocked='酒厂标志不能作为酒款图片';
  const versionNote=/历史包装|实物核对|版本待确认|whole[ -]cone/i.test(m.label+' '+m.sourceUrl)?'来源包装或版本存在差异，请核对原图':'';
  const visionNote=imageVisionBlocked(m.vision)||(m.vision?.status==='reviewed'&&m.vision.identity==='uncertain'?'图片上的身份信息尚未读清':'');
  const manualReview=!blocked&&!!(m.manualConfirmation||identity||visionNote||versionNote);
  if(manualReview)blocked=[visionNote,versionNote,identity,m.manualConfirmation?'请预览图片并逐张确认用途':''].filter(Boolean).join('；');
  return [{key:'image:'+index,field:m.field,value:m.url,sourceUrl:m.sourceUrl,quote:m.label,blocked,manualReview,reviewState:manualReview?'image_manual':undefined,current:row.values[m.field]||'',image:m}];
 });
 return [...fields,...images];
}

export function recommendedKeys(row:CatalogRow,mode:'fill'|'refresh'='fill'){
 const available=adoptionChoices(row).filter(c=>!c.blocked&&c.value!==c.current),keys:string[]=[];
 for(const c of available.filter(c=>!c.image)){
  const empty=!c.current.trim()||(c.field===4&&c.current==='未知');
  if(empty||(mode==='refresh'&&c.field===3&&c.ratingCount)){
   if(!keys.some(key=>available.find(x=>x.key===key)?.field===c.field))keys.push(c.key);
  }
 }
 for(const field of [6,7,8]){
  const candidates=available.filter(c=>c.image&&c.field===field&&Math.min(c.image.width!,c.image.height!)>=800).sort((a,b)=>Math.min(b.image!.width!,b.image!.height!)-Math.min(a.image!.width!,a.image!.height!));
  const best=candidates[0];if(!best)continue;
  const current=row.imageInfo?.[field];
  if(!best.current||(mode==='refresh'&&current&&Math.min(best.image!.width!,best.image!.height!)>Math.min(current.width,current.height)))keys.push(best.key);
 }
 return keys;
}

export function recommendedSelections(rows:CatalogRow[],mode:'fill'|'refresh'='fill'):AdoptionSelection[]{
 return rows.map(row=>({id:row.id,version:row.version,keys:recommendedKeys(row,mode)})).filter(row=>row.keys.length);
}
