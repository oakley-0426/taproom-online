import {paidUnitPrice} from './paid-unit-price';
import {createHash} from 'node:crypto';
import type {Beer} from './domain';
import type {Purchase} from './procurement';
import {previewPricing,pricingConfiguration,priceIds,PricingError,type PriceId,type StoreCupId} from './pricing';
import type {LifecyclePlan} from './lifecycle-types';
import {resolvePricingCup} from './cup-template-link';

function sorted(value:unknown):unknown {if(Array.isArray(value))return value.map(sorted);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!['_id','order','authorizationFence','lifecycleFence'].includes(key)).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,sorted(item)]));return value;}
export const lifecycleHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex');
export const lifecyclePlanId=(purchaseId:string,beerId:string)=>'lifecycle-'+lifecycleHash([purchaseId,beerId]);
/** Preparation depends on this order's identity, cost and capacity. Payment,
 * transit and append-only receipts are independent facts and cannot invalidate
 * an already confirmed poster when the physical order arrives. */
export const lifecyclePurchaseVersion=(purchase:Purchase)=>lifecycleHash({id:purchase.id,beerId:purchase.beerId,supplierId:purchase.supplierId,supplierVersion:purchase.supplierVersion,liters:purchase.liters,count:purchase.count,purchasePrice:paidUnitPrice(purchase),createdAt:purchase.createdAt});
export const lifecycleBeerVersion=(beer:Beer)=>lifecycleHash(beer);
export const lifecycleContainer=(liters:number)=>[20,30,29.3].includes(liters)?`${liters}L`:null;
/** Only the six stable price IDs may enter a saved standard-price override. */
export function lifecycleManualPrices(value:unknown):Partial<Record<PriceId,string>>|null{
 if(value===undefined||value===null)return null;
 if(typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new PricingError('INVALID_MANUAL_PRICE','人工杯价格式无效');
 const prices:Partial<Record<PriceId,string>>={};
 for(const key of Reflect.ownKeys(value)){
  const descriptor=Object.getOwnPropertyDescriptor(value,key)!;
  if(typeof key!=='string'||!priceIds.includes(key as PriceId)||!('value' in descriptor)||typeof descriptor.value!=='string')throw new PricingError('INVALID_MANUAL_PRICE','人工杯价仅支持六个稳定杯型或易拉罐编号及金额文字');
  prices[key as PriceId]=descriptor.value;
 }
 return prices;
}
export function lifecyclePricing(purchase:Purchase,selectedCupId:unknown,costAdjustment:unknown,manualPrices?:unknown){
 if(costAdjustment!=null&&costAdjustment!=='none')throw new PricingError('INVALID_PURCHASE_PRICE','实付价已包含折扣，请刷新后按本单实付价重新选杯。');
 if(!paidUnitPrice(purchase))throw new PricingError('INVALID_PURCHASE_PRICE','此订购单缺少有效的每桶实付价，请先补充订购明细。');
 return previewPricing({pricingMode:'standard',ruleSetVersion:pricingConfiguration().version,purchaseCost:paidUnitPrice(purchase),containerId:lifecycleContainer(purchase.liters)||`${purchase.liters}L`,selectedCupId:typeof selectedCupId==='string'?selectedCupId:'',costAdjustment:'none',manualPrices:lifecycleManualPrices(manualPrices)});
}
/** Supply-list additions change the editable supplier version but leave previously approved pricing inputs intact. */
export function lifecycleSupplierVersion(supplier:Record<string,unknown>|null|undefined){
 if(typeof supplier?.version!=='number')return -1;
 return supplier.version-(typeof supplier.purchaseLinkRevisions==='number'?supplier.purchaseLinkRevisions:0);
}
export function lifecycleValidity(plan:LifecyclePlan,purchase:Purchase|undefined,beer:Beer|undefined,cups:{id:string;name:string}[],supplierVersion?:number){
 return {purchaseCurrent:!!purchase&&plan.pricing?.inputSnapshot?.costAdjustment!=='85-percent'&&purchase.beerId===plan.beerId&&lifecyclePurchaseVersion(purchase)===plan.purchaseVersion&&(supplierVersion===undefined||supplierVersion===plan.supplierVersion),beerCurrent:!!beer&&!!plan.beerConfirmation&&lifecycleBeerVersion(beer)===(plan.beerConfirmation.sourceHash??plan.beerConfirmation.snapshotHash),cupCurrent:!!plan.cup&&cups.some(cup=>cup.id===plan.cup.catalogCupId&&cup.name===plan.cup.catalogCupName)};
}
export function lifecycleText(value:unknown,label:string,max=200){if(typeof value!=='string'||!value.trim()||value.length>max)throw Error(`${label}格式无效`);return value.trim();}
export function lifecycleInteger(value:unknown,label:string,min=0){if(!Number.isSafeInteger(value)||Number(value)<min)throw Error(`${label}格式无效`);return Number(value);}
export function lifecyclePosterDraft(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value)||JSON.stringify(value).length>250000)throw Error('海报草稿格式无效或超过250KB');
 const draft=value as Record<string,unknown>;
 if(draft.templateConfirmed!==true)throw Error('请人工核对海报模板与杯型后确认');
 const inspect=(item:unknown,depth=0)=>{if(depth>20)throw Error('海报草稿嵌套过深');if(typeof item==='string'&&(/(?:data|blob):/i.test(item)||item.length>20000))throw Error('海报草稿只接受原件引用，请先将图片保存到系统图库');if(Array.isArray(item))item.forEach(part=>inspect(part,depth+1));else if(item&&typeof item==='object')for(const part of Object.values(item))inspect(part,depth+1);};inspect(draft);
 return structuredClone(draft);
}
export function lifecycleCup(selectedCupId:unknown,catalogCupId:unknown,cups:{id:string;name:string}[]){
 if(!['C330','C355','C375','C400'].includes(String(selectedCupId)))throw Error('请人工选择有效定价杯型');
 const id=lifecycleText(catalogCupId,'资料杯型ID'),cup=cups.find(c=>c.id===id);if(!cup)throw Error('请选择现有资料杯型，并明确对应定价杯型');
 const link=resolvePricingCup(String(selectedCupId),cups,id);if(link.status!=='linked')throw Error(link.message);
 if(link.cup.id!==id)throw Error('所选价格与实际杯型不对应，请重新选择价格卡片');
 return {pricingCupId:selectedCupId as StoreCupId,catalogCupId:cup.id,catalogCupName:cup.name};
}
