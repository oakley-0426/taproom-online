import originalTemplates from './poster-templates.json';
import type {PosterField,PosterTemplate} from './poster-renderer';

export const POSTER_PRICE_LAYOUT='cup-price-v1';
export const legacyPosterTemplates=originalTemplates as PosterTemplate[];
function overlayField(key:string,label:string,y:number,fontSize:number,height:number):PosterField {
 return {key,label,x:225,y,width:1800,height,font:'PosterBold',color:'#232018',align:'center',typography:{fontName:'SourceHanSansSC-Bold',fontSize,leading:fontSize*1.2,tracking:0,horizontalScale:1,verticalScale:1,referenceText:'',runs:[],glyphRatio:1,lineIndent:0,sourcePath:'overlay-'+key+'-v1',sourceTransform:[1,0,0,1,0,0]}};
}
/** New identity, same original raster layers. Never mutate an archived template. */
export const currentPosterTemplates:PosterTemplate[]=legacyPosterTemplates.map(template=>({...template,id:`${template.id}-${POSTER_PRICE_LAYOUT}`,sourceTemplateId:template.id,layoutVersion:POSTER_PRICE_LAYOUT,name:template.name+' · 独立杯价版',fields:[...template.fields.map(field=>({...field,label:field.key==='rating'?'Untappd 评分':field.key==='ratingLabel'?'Untappd 评分来源':field.label})),...(!template.fields.some(field=>field.key==='attributes')?[overlayField('attributes','产地 / ABV / IBU',3740,44,70)]:[]),overlayField('price','杯型 / 容量 / 价格',2650,64,130)]}));
export const allPosterTemplates=[...currentPosterTemplates,...legacyPosterTemplates];
export function posterTemplateById(id:string){return allPosterTemplates.find(template=>template.id===id);}
export function currentPosterTemplate(template:PosterTemplate){return currentPosterTemplates.find(candidate=>candidate.sourceTemplateId===(template.sourceTemplateId??template.id))!;}
export function posterFieldLabel(field:PosterField){return field.key==='rating'?'Untappd 评分':field.key==='ratingLabel'?'Untappd 评分来源':field.label;}
