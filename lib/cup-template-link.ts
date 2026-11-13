import type {StoreCupId} from './pricing';

export type CupTemplateGroup='大肚杯'|'特酷杯'|'直杯'|'高脚杯';
export type CatalogCupRef={id:string;name:string};
const CUP_LINKS:Record<StoreCupId,{group:CupTemplateGroup;ml:number;names:readonly string[]}>= {
 C330:{group:'大肚杯',ml:330,names:['世涛杯','大肚杯']},
 C355:{group:'高脚杯',ml:355,names:['直筒高脚杯','高脚杯']},
 C375:{group:'特酷杯',ml:375,names:['特酷杯']},
 C400:{group:'直杯',ml:400,names:['标准杯','直杯','直身杯']},
};
export function pricingCupTemplateGroup(id:unknown):CupTemplateGroup|null{return typeof id==='string'&&Object.hasOwn(CUP_LINKS,id)?CUP_LINKS[id as StoreCupId].group:null;}

/** Match an explicit shape alias, never a capacity alone. A capacity in the name
 * is an extra consistency check, not evidence that two cup shapes are equal. */
export function catalogCupPricingId(cup:CatalogCupRef):StoreCupId|null {
 const name=cup.name.normalize('NFKC').replace(/\s+/g,''),capacity=name.match(/(\d+(?:\.\d+)?)(?:mL|ml|ML|毫升)$/),shape=capacity?name.slice(0,-capacity[0].length):name;
 for(const [id,link] of Object.entries(CUP_LINKS) as [StoreCupId,typeof CUP_LINKS[StoreCupId]][]){
  if(link.names.some(alias=>shape===alias||shape===`合成${alias}`)&&(!capacity||Number(capacity[1])===link.ml))return id;
 }
 return null;
}
type LinkedCup={status:'linked';pricingCupId:StoreCupId;group:CupTemplateGroup;cup:CatalogCupRef;message:string};
type UnlinkedCup={status:'missing'|'ambiguous';pricingCupId:string;group:CupTemplateGroup|null;cup?:undefined;message:string};
export type PricingCupLink=LinkedCup|UnlinkedCup;
export function resolvePricingCup(pricingCupId:string,cups:readonly CatalogCupRef[],preferredId?:string):PricingCupLink {
 const group=pricingCupTemplateGroup(pricingCupId);
 if(!group)return {status:'missing',pricingCupId,group:null,message:'请先选择一张价格与杯型卡片。'};
 const matches=cups.filter(cup=>catalogCupPricingId(cup)===pricingCupId);
 const preferred=matches.find(cup=>cup.id===preferredId);
 if(preferred)return {status:'linked',pricingCupId:pricingCupId as StoreCupId,group,cup:preferred,message:''};
 if(matches.length!==1)return {status:matches.length?'ambiguous':'missing',pricingCupId,group,message:matches.length?`${group}对应多个资料杯型，请先在工作表中整理杯型对应关系。`:`尚无明确对应的${group}资料杯型，请先在工作表中维护；系统不会按容量猜选。`};
 return {status:'linked',pricingCupId:pricingCupId as StoreCupId,group,cup:matches[0],message:''};
}
/** A card is an explicit shape selection; capacity alone never creates a link. */
export function pricingCupCatalogDefault(id:string):CatalogCupRef|null {
 const group=pricingCupTemplateGroup(id);if(!group)return null;
 const link=CUP_LINKS[id as StoreCupId];
 return {id:`preparation-cup-${id}`,name:`${group} ${link.ml}mL`};
}
export function posterTemplateFitsCup(cup:{pricingCupId:string;catalogCupId:string;catalogCupName:string},template:{group:string},specialSelected=false):boolean {
 const group=pricingCupTemplateGroup(cup.pricingCupId);
 if(!group||catalogCupPricingId({id:cup.catalogCupId,name:cup.catalogCupName})!==cup.pricingCupId)return false;
 return template.group===group||(template.group==='合酿'&&specialSelected);
}
