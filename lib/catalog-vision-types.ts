export const imageKinds = ['flat-label','product-packaging','product-scene','brewery-logo','poster','unknown'] as const;
export const imageKindLabels:Record<typeof imageKinds[number],string> = {'flat-label':'平面酒标','product-packaging':'罐瓶正面图','product-scene':'产品实拍','brewery-logo':'酒厂标志',poster:'宣传海报',unknown:'类型待确认'};
export type ImageVisionReview = {
 status:'reviewed'|'failed'|'skipped';model:string;at:string;
 kind?:typeof imageKinds[number];identity?:'matched'|'mismatch'|'uncertain';
 name?:string;brewery?:string;abv?:string;year?:string;text?:string;reason:string;
 usage?:{prompt_tokens:number;completion_tokens:number;total_tokens:number};
};
export function imageVisionBlocked(review?:ImageVisionReview){
 if(review?.status!=='reviewed')return '';
 return review.identity==='mismatch'?'图片上的酒款或酒厂与目标不符':review.kind==='brewery-logo'?'酒厂标志不能作为酒款酒标':review.kind==='unknown'?'图片类型尚未确认':'';
}
