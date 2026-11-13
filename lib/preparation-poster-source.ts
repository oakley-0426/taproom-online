import {posterBeerContent,posterBeerOptions} from './poster-beers';
import {briefFromBeer,type PosterBrief,type PosterCopyDraft} from './poster-copy';
import {isCopyKey,type CopyKey} from './poster-layout';
import type {PosterLayerEdits} from './poster-layers';
import {editFor,type PosterEdits,type PosterTemplate} from './poster-renderer';
import type {LifecyclePlan} from './lifecycle-types';
import {lifecyclePosterPriceText} from './lifecycle-poster';
import {preparationPosterBinding} from './preparation-poster';

export type Selection={id:string;name:string;status:string;masterId?:string};
export type Draft={templateId:string;edits:PosterEdits;artwork:string;beer?:Selection;brief?:PosterBrief;manualKeys?:CopyKey[];copyDraft?:PosterCopyDraft;layers?:Record<string,PosterLayerEdits>;templateConfirmed?:boolean;specialTemplateSelected?:boolean;priceField?:string;priceText?:string;preparationContext?:ReturnType<typeof preparationPosterBinding>};

export function posterPriceField(template:PosterTemplate,preferred?:string){return template.fields.find(field=>field.key==='price')?.key??template.fields.find(field=>field.key===preferred)?.key??template.fields.find(field=>field.key==='attributes')?.key??template.fields.find(field=>field.key==='tagline')?.key??template.fields[0].key;}

export function mergePreparationPosterSource(plan:LifecyclePlan, template:PosterTemplate, draft?:Draft):Draft {
 if(!plan.beerConfirmation)throw Error('请先确认本方案的酒款资料');
 const beer=posterBeerOptions([plan.beerConfirmation.snapshot],[])[0];
 const content=posterBeerContent(beer,template);
 const edits={...(draft?.edits??content.edits)};
 for(const [key,value] of Object.entries(content.edits)){
  if(isCopyKey(key))continue;
  const field=template.fields.find(item=>item.key===key);
  edits[key]={...(field?editFor(field,edits):value),text:value.text};
 }
 const priceField=posterPriceField(template,draft?.priceField);
 const priceText=lifecyclePosterPriceText(plan);
 const target=template.fields.find(item=>item.key===priceField)!;
 edits[priceField]={...editFor(target,edits),text:priceText,hidden:false,opacity:1,...(target.key==='price'?{fit:'adapt' as const}:{})};
 return {...draft,templateId:template.id,edits,artwork:content.artwork,
  beer:{id:beer.id,masterId:plan.beerId,name:beer.name,status:'准备方案最新确认资料'},
  brief:briefFromBeer(beer),priceField,priceText,preparationContext:preparationPosterBinding(plan),
  templateConfirmed:false,specialTemplateSelected:false,copyDraft:undefined};
}
