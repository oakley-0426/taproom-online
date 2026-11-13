import type {LifecyclePlan,LifecyclePoster} from './lifecycle-types';
import {editFor,POSTER_WIDTH,POSTER_HEIGHT,type PosterEdits,type PosterTemplate} from './poster-renderer';
import {effectivePosterField} from './poster-typography';

/** The confirmed order plan is the only source of the printed cup and price. */
export function lifecyclePosterPriceText(plan:Pick<LifecyclePlan,'cup'|'pricing'>):string {
 const cup=plan.pricing.ruleSnapshot.cups[plan.cup.pricingCupId],price=plan.pricing.storePrice;
 if(!cup||!price||plan.pricing.selectedCupId!==plan.cup.pricingCupId)throw Error('准备方案的杯型或价格不完整，请返回定价核对');
 const name=plan.cup.catalogCupName.trim(),hasCapacity=new RegExp(`${cup.nominalMl}\\s*(?:mL|ml|ML|毫升)\\s*$`).test(name);
 return `${name}${hasCapacity?'':` ${cup.nominalMl}mL`} ¥${price}`;
}

export function lifecyclePosterPriceIncluded(plan:Pick<LifecyclePlan,'cup'|'pricing'>,template:PosterTemplate,edits:PosterEdits,priceField:unknown):boolean {
 if(typeof priceField!=='string'||template.layoutVersion&&priceField!=='price')return false;
 const field=template.fields.find(item=>item.key===priceField);if(!field)return false;
 const edit=editFor(field,edits);if(!edit||edit.text!==lifecyclePosterPriceText(plan)||edit.hidden||(edit.opacity??1)<=0||edit.scale<=0)return false;
 const placed=effectivePosterField(field,edit),affine=edit.affine??placed.typography?.cacheAffine??[1,0,0,1,0,0];
 if(affine.length!==6||!affine.every(Number.isFinite)||Math.abs(affine[0]*affine[3]-affine[1]*affine[2])<.01)return false;
 const cx=placed.x+placed.width/2,cy=placed.y+placed.height/2;
 const corners=[[placed.x,placed.y],[placed.x+placed.width,placed.y],[placed.x,placed.y+placed.height],[placed.x+placed.width,placed.y+placed.height]].map(([x,y])=>({x:cx+affine[4]+affine[0]*(x-cx)+affine[2]*(y-cy),y:cy+affine[5]+affine[1]*(x-cx)+affine[3]*(y-cy)}));
 // The whole price region must remain on the exported page. Merely intersecting
 // the canvas accepted a one-pixel sliver while almost all of the price was cut
 // off. Allow only the small rounding tolerance used by the text layout.
 const tolerance=2;
 return Math.min(...corners.map(p=>p.x))>=-tolerance&&Math.max(...corners.map(p=>p.x))<=POSTER_WIDTH+tolerance&&Math.min(...corners.map(p=>p.y))>=-tolerance&&Math.max(...corners.map(p=>p.y))<=POSTER_HEIGHT+tolerance;
}

/** Never silently rebuild a saved version with a different layout under the same ID. */
export function lifecyclePosterTemplateMatches(archive:Pick<LifecyclePoster,'templateSnapshot'|'templateId'>,template:PosterTemplate|undefined):boolean {
 if(!template||!archive.templateSnapshot||archive.templateId!==template.id)return false;
 const sorted=(value:unknown):unknown=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([left],[right])=>left.localeCompare(right)).map(([key,item])=>[key,sorted(item)])):value;
 return JSON.stringify(sorted(archive.templateSnapshot))===JSON.stringify(sorted(template));
}
