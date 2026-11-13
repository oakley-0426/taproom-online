/** Compatibility implementation of the approved pricing Page, independent of stock or published prices.
 * All money enters as a decimal string; arithmetic uses integers, including the final floor.
 */
export const PRICING_RULE_VERSION = 'taproom-pricing-v2-2026-10-23';
export type PricingMode = 'standard'|'special';
export type StoreCupId = 'C330'|'C355'|'C375'|'C400';
export type ReferenceCupId = StoreCupId|'C440';
export type PriceId = ReferenceCupId|'CAN';
export type ContainerId = '20L'|'30L'|'29.3L';
export type PricingErrorCode = 'INVALID_PURCHASE_PRICE'|'UNSUPPORTED_CONTAINER'|'PRICE_OUT_OF_RANGE'|'PRICE_NOT_FOUND'|'INVALID_CUP_SELECTION'|'INVALID_PRICING_COEFFICIENT'|'INVALID_MANUAL_PRICE'|'MISSING_PRICE_CONFIGURATION'|'INVALID_PRICING_MODE';
export class PricingError extends Error {
  constructor(public readonly code:PricingErrorCode,message:string) {super(message);this.name='PricingError';}
}
export type CupConfiguration = {id:ReferenceCupId;name:string;nominalMl:number;standardPourMl:number|null;coefficient:string;selectable:boolean};
export type PricingRuleSet = {
  version:string;
  cups:Record<ReferenceCupId,CupConfiguration>;
  containers:Record<ContainerId,{id:'RULE20'|'RULE30';multiplier:string;minimumCost:string;maximumCost:string;costStep:string}>;
  lowCostStandard?:{maximumCost:Record<ContainerId,string>;defaultPrice:string};
  cupPrice:{lowerThan:number;addition:number;plateauThrough:number;plateauPrice:number};
  canPrice:{coefficient:string;factorNumerator:string;factorDenominator:string;lowerThan:number;addition:number;plateauThrough:number;plateauPrice:number;nominalMl:null};
  upgradeTarget:Record<StoreCupId,ReferenceCupId>;
  special:{multiplier:string;secondNumerator:string;secondDenominator:string};
};
const rule30={id:'RULE30' as const,multiplier:'2',minimumCost:'944.5',maximumCost:'3680',costStep:'0.5'};
const RULES:PricingRuleSet = {
  version:PRICING_RULE_VERSION,
  cups:{
    C330:{id:'C330',name:'世涛杯',nominalMl:330,standardPourMl:null,coefficient:'60',selectable:true},
    C355:{id:'C355',name:'直筒高脚杯',nominalMl:355,standardPourMl:null,coefficient:'55',selectable:true},
    C375:{id:'C375',name:'特酷杯',nominalMl:375,standardPourMl:null,coefficient:'50',selectable:true},
    C400:{id:'C400',name:'标准杯',nominalMl:400,standardPourMl:null,coefficient:'45',selectable:true},
    C440:{id:'C440',name:'参考杯',nominalMl:440,standardPourMl:null,coefficient:'42',selectable:false},
  },
  containers:{'20L':{id:'RULE20',multiplier:'3',minimumCost:'629',maximumCost:'3680',costStep:'0.5'},'30L':{...rule30},'29.3L':{...rule30}},
  lowCostStandard:{maximumCost:{'20L':'630','30L':'945','29.3L':'945'},defaultPrice:'45'},
  cupPrice:{lowerThan:76,addition:3,plateauThrough:79,plateauPrice:79},
  canPrice:{coefficient:'60',factorNumerator:'88',factorDenominator:'100',lowerThan:66,addition:3,plateauThrough:69,plateauPrice:69,nominalMl:null},
  upgradeTarget:{C330:'C375',C355:'C400',C375:'C440',C400:'C440'},
  special:{multiplier:'3',secondNumerator:'85',secondDenominator:'100'},
};
/** Each caller gets a copy: UI labels/configuration cannot mutate an existing preview or shared rules. */
export function pricingConfiguration():PricingRuleSet {return structuredClone(RULES);}
export const storeCupIds:readonly StoreCupId[] = ['C330','C355','C375','C400'];
export const priceIds:readonly PriceId[] = ['C330','C355','C375','C400','C440','CAN'];

type Decimal={units:bigint;scale:bigint;value:string};
function decimal(value:unknown,code:PricingErrorCode,label:string,allowZero=false):Decimal {
  // A decimal string is deliberately required; exponent notation/NaN/Infinity and float coercion are rejected.
  if(typeof value!=='string'||!/^\d+(?:\.\d+)?$/.test(value)||value.length>2000)throw new PricingError(code,`${label}须为有效十进制金额`);
  const [whole,fraction='']=value.split('.'),units=BigInt(whole+fraction),scale=10n**BigInt(fraction.length);
  if(units<0n||(!allowZero&&units===0n))throw new PricingError(code,`${label}须大于0`);
  const normalizedWhole=BigInt(whole).toString(),normalizedFraction=fraction.replace(/0+$/,'');
  return {units,scale,value:normalizedWhole+(normalizedFraction?'.'+normalizedFraction:'')};
}
function fractionToDecimal(units:bigint,scale:bigint):string {
  const digits=scale.toString().length-1,whole=units/scale,remainder=units%scale;
  return whole.toString()+(remainder?'.'+remainder.toString().padStart(digits,'0').replace(/0+$/,''):'');
}
function compare(a:Decimal,b:Decimal){const left=a.units*b.scale,right=b.units*a.scale;return left<right?-1:left>right?1:0;}
function configDecimal(value:unknown,label:string){return decimal(value,'MISSING_PRICE_CONFIGURATION',label);}
function floorProduct(numerators:Decimal[],denominators:Decimal[]):bigint {
  let top=1n,bottom=1n;
  for(const d of numerators){top*=d.units;bottom*=d.scale;}
  for(const d of denominators){top*=d.scale;bottom*=d.units;}
  return top/bottom;
}
function priceCurve(base:bigint,curve:PricingRuleSet['cupPrice']):string {
  if(!curve||![curve.lowerThan,curve.addition,curve.plateauThrough,curve.plateauPrice].every(Number.isSafeInteger)||curve.lowerThan<1||curve.addition<0||curve.plateauThrough<curve.lowerThan)throw new PricingError('MISSING_PRICE_CONFIGURATION','价格阈值配置无效');
  return (base<BigInt(curve.lowerThan)?base+BigInt(curve.addition):base<=BigInt(curve.plateauThrough)?BigInt(curve.plateauPrice):base).toString();
}
export type ManualPrice = {value:string;modifiedBy:string;modifiedAt:string;reason?:string};
export type StandardPricingInput = {pricingMode:'standard';ruleSetVersion:string;purchaseCost:string;containerId:string;selectedCupId:string;costAdjustment?:'none'|'85-percent';manualPrices?:Partial<Record<PriceId,string>>|null};
export type StandardPriceComparisonInput = Omit<StandardPricingInput,'selectedCupId'>;
export type SpecialPricingInput = {pricingMode:'special';ruleSetVersion:string;purchaseCost:string;specialDivisor:string;salesSpecification:string;manualPrice1?:ManualPrice|null;manualPrice2?:ManualPrice|null};
export type PricingInput = StandardPricingInput|SpecialPricingInput;
type SnapshotInput = {pricingMode:PricingMode;ruleSetVersion:string;purchaseCost:string;effectivePurchaseCost:string;costAdjustment:'none'|'85-percent';containerId:string|null;selectedCupId:StoreCupId|null;specialDivisor:string|null;salesSpecification:string|null;manualPrice1:ManualPrice|null;manualPrice2:ManualPrice|null;manualPrices?:Partial<Record<PriceId,string>>|null};
export type PricingPreview = {
  pricingMode:PricingMode;ruleSetVersion:string;effectivePurchaseCost:string;
  requestedContainerId:ContainerId|null;appliedContainerRule:'RULE20'|'RULE30'|null;
  standardPriceSource?:'formula'|'low-cost'|null;
  prices:Record<PriceId,string>|null;selectedCupId:StoreCupId|null;storePrice:string|null;expiredMemberPrice:string|null;expiredMemberCupId:ReferenceCupId|null;canPrice:string|null;
  price1:string|null;price2:string|null;formulaPrice1:string|null;formulaPrice2:string|null;price1Source:'formula'|'manual'|null;price2Source:'formula'|'manual'|null;
  inputSnapshot:SnapshotInput;ruleSnapshot:PricingRuleSet;
};

/** The helper only converts the ORIGINAL cost. Callers must explicitly opt in for each preview. */
export function discountedPurchaseCost(originalCost:string):string {
  const original=decimal(originalCost,'INVALID_PURCHASE_PRICE','原进货价');
  return fractionToDecimal(original.units*85n,original.scale*100n);
}
function manualPrice(value:ManualPrice|null|undefined):ManualPrice|null {
  if(value===undefined||value===null)return null;
  if(typeof value!=='object')throw new PricingError('INVALID_MANUAL_PRICE','人工售价格式错误');
  const parsed=decimal(value.value,'INVALID_MANUAL_PRICE','人工售价',true);
  // Zero is an explicit input, never an unset override. Its business policy has not been approved.
  if(parsed.units===0n)throw new PricingError('INVALID_MANUAL_PRICE','人工售价0元是否允许尚待业务确认，请保留输入并核对；未按未设置处理');
  if(typeof value.modifiedBy!=='string'||!value.modifiedBy||typeof value.modifiedAt!=='string'||!Number.isFinite(Date.parse(value.modifiedAt))||value.reason!==undefined&&typeof value.reason!=='string')throw new PricingError('INVALID_MANUAL_PRICE','人工售价须记录修改人和有效时间');
  return {...value,value:parsed.value};
}
export function createManualPrice(value:string,modifiedBy:string,modifiedAt:string,reason?:string):ManualPrice {
  return manualPrice({value,modifiedBy,modifiedAt,...(reason?{reason}:{})})!;
}
function standardManualPrices(value:StandardPricingInput['manualPrices']):Partial<Record<PriceId,string>>|null {
  if(value===undefined||value===null)return null;
  if(typeof value!=='object'||Array.isArray(value))throw new PricingError('INVALID_MANUAL_PRICE','标准模式人工售价格式错误');
  const normalized:Partial<Record<PriceId,string>>={};
  for(const key of Object.keys(value)){
    if(!priceIds.includes(key as PriceId))throw new PricingError('INVALID_MANUAL_PRICE',`不支持的人工售价项：${key}`);
    const id=key as PriceId;
    normalized[id]=decimal(value[id],'INVALID_MANUAL_PRICE',`${id}人工售价`).value;
  }
  return Object.keys(normalized).length?normalized:null;
}

/** No database writes, membership changes, inferred cup recommendation, or historical repricing. */
export function previewPricing(input:PricingInput,rules:PricingRuleSet=pricingConfiguration()):PricingPreview {
  return calculatePricing(input,rules,false);
}

/** Compare all cup prices BEFORE choosing a cup. No cup is inferred or selected in this output.
 * The existing previewPricing contract still requires an explicit, valid store cup.
 */
export function previewStandardPrices(input:StandardPriceComparisonInput,rules:PricingRuleSet=pricingConfiguration()):PricingPreview {
  if(!input||input.pricingMode!=='standard')throw new PricingError('INVALID_PRICING_MODE','杯价比较仅适用于标准桶装酒');
  return calculatePricing({...input,selectedCupId:''},rules,true);
}

function calculatePricing(input:PricingInput,rules:PricingRuleSet,comparisonOnly:boolean):PricingPreview {
  if(!input||typeof input!=='object'||!['standard','special'].includes(input.pricingMode))throw new PricingError('INVALID_PRICING_MODE','请选择定价模式');
  if(!rules?.version||input.ruleSetVersion!==rules.version)throw new PricingError('MISSING_PRICE_CONFIGURATION','定价规则版本不可用，请重新选择规则');
  const original=decimal(input.purchaseCost,'INVALID_PURCHASE_PRICE','进货价');
  const adjustment=input.pricingMode==='standard'?(input.costAdjustment??'none'):'none';
  if(!['none','85-percent'].includes(adjustment))throw new PricingError('INVALID_PURCHASE_PRICE','请选择有效的成本转换方式');
  const cost=adjustment==='85-percent'?decimal(discountedPurchaseCost(original.value),'INVALID_PURCHASE_PRICE','有效进货价'):original;
  const snapshot:SnapshotInput={pricingMode:input.pricingMode,ruleSetVersion:rules.version,purchaseCost:original.value,effectivePurchaseCost:cost.value,costAdjustment:adjustment,containerId:null,selectedCupId:null,specialDivisor:null,salesSpecification:null,manualPrice1:null,manualPrice2:null};
  const result:PricingPreview={pricingMode:input.pricingMode,ruleSetVersion:rules.version,effectivePurchaseCost:cost.value,requestedContainerId:null,appliedContainerRule:null,standardPriceSource:null,prices:null,selectedCupId:null,storePrice:null,expiredMemberPrice:null,expiredMemberCupId:null,canPrice:null,price1:null,price2:null,formulaPrice1:null,formulaPrice2:null,price1Source:null,price2Source:null,inputSnapshot:snapshot,ruleSnapshot:structuredClone(rules)};
  if(input.pricingMode==='standard'){
    // Low-cost eligibility precedes the original formula range and half-yuan step checks.
    if(!['20L','30L','29.3L'].includes(input.containerId))throw new PricingError('UNSUPPORTED_CONTAINER','10L及其他未配置规格首版不支持；请选择20L、30L或29.3L');
    if(!rules.containers||!rules.containers[input.containerId as ContainerId]||!rules.cups||!rules.canPrice||!rules.upgradeTarget)throw new PricingError('MISSING_PRICE_CONFIGURATION','标准模式价格规则配置不完整');
    const containerId=input.containerId as ContainerId,container=rules.containers[containerId];
    const lowCost=rules.lowCostStandard!==undefined&&compare(cost,configDecimal(rules.lowCostStandard?.maximumCost?.[containerId],'低价适用成本上限'))<=0;
    if(!lowCost){
      const minimum=configDecimal(container.minimumCost,'成本下限'),maximum=configDecimal(container.maximumCost,'成本上限');
      if(compare(cost,minimum)<0||compare(cost,maximum)>0)throw new PricingError('PRICE_OUT_OF_RANGE',`${containerId}有效进货价须在${minimum.value}～${maximum.value}元之间`);
      const step=configDecimal(container.costStep,'成本档位');
      if((cost.units*step.scale)%(cost.scale*step.units)!==0n)throw new PricingError('PRICE_NOT_FOUND','标准有效进货价须为0.5元档位；不会自动取整或邻近查价');
    }
    const manualPrices=standardManualPrices(input.manualPrices);
    if(!lowCost&&manualPrices)throw new PricingError('INVALID_MANUAL_PRICE','原公式计算的标准售价不允许人工修改');
    if(!comparisonOnly){
      if(!storeCupIds.includes(input.selectedCupId as StoreCupId))throw new PricingError('INVALID_CUP_SELECTION','请人工选择C330、C355、C375或C400；C440仅供参考和提档');
      if(!rules.cups[input.selectedCupId as StoreCupId])throw new PricingError('MISSING_PRICE_CONFIGURATION','缺少所选杯型价格配置');
      if(!rules.cups[input.selectedCupId as StoreCupId].selectable)throw new PricingError('INVALID_CUP_SELECTION','当前杯型未启用为门店可选杯型');
    }
    const prices={} as Record<PriceId,string>,standardPriceSource=lowCost?'low-cost':'formula';
    if(lowCost){
      const defaultPrice=configDecimal(rules.lowCostStandard!.defaultPrice,'低价默认售价').value;
      for(const id of priceIds){
        if(id!=='CAN'&&rules.cups[id]?.id!==id)throw new PricingError('MISSING_PRICE_CONFIGURATION',`缺少${id}稳定杯型配置`);
        prices[id]=manualPrices?.[id]??defaultPrice;
      }
    }else{
      const multiplier=configDecimal(container.multiplier,'桶规格倍率');
      for(const id of priceIds.filter(id=>id!=='CAN') as ReferenceCupId[]){const cup=rules.cups[id];if(cup?.id!==id)throw new PricingError('MISSING_PRICE_CONFIGURATION',`缺少${id}稳定杯型配置`);prices[id]=priceCurve(floorProduct([cost,multiplier],[configDecimal(cup.coefficient,`${id}系数`)]),rules.cupPrice);}
      const can=rules.canPrice;
      prices.CAN=priceCurve(floorProduct([cost,multiplier,configDecimal(can.factorNumerator,'易拉罐折算分子')],[configDecimal(can.coefficient,'易拉罐系数'),configDecimal(can.factorDenominator,'易拉罐折算分母')]),can);
    }
    Object.assign(snapshot,{containerId,manualPrices});
    if(comparisonOnly)return {...result,requestedContainerId:containerId,appliedContainerRule:container.id,standardPriceSource,prices};
    const selectedCupId=input.selectedCupId as StoreCupId,upgraded=rules.upgradeTarget[selectedCupId];
    if(!upgraded||!Object.hasOwn(prices,upgraded))throw new PricingError('MISSING_PRICE_CONFIGURATION','缺少过期会员杯型映射');
    Object.assign(snapshot,{containerId,selectedCupId});
    return {...result,requestedContainerId:containerId,appliedContainerRule:container.id,standardPriceSource,prices,selectedCupId,storePrice:prices[selectedCupId],expiredMemberPrice:prices[upgraded],expiredMemberCupId:upgraded,canPrice:prices.CAN};
  }
  if(!rules.special)throw new PricingError('MISSING_PRICE_CONFIGURATION','特殊模式价格规则配置不完整');
  const divisor=decimal(input.specialDivisor,'INVALID_PRICING_COEFFICIENT','特殊计价系数');
  if(typeof input.salesSpecification!=='string')throw new PricingError('INVALID_PRICING_COEFFICIENT','销售规格须为文字记录');
  const override1=manualPrice(input.manualPrice1),override2=manualPrice(input.manualPrice2),multiplier=configDecimal(rules.special.multiplier,'特殊模式倍率');
  const formulaPrice1=floorProduct([cost,multiplier],[divisor]).toString(),formulaPrice2=floorProduct([cost,multiplier,configDecimal(rules.special.secondNumerator,'特殊售价2分子')],[divisor,configDecimal(rules.special.secondDenominator,'特殊售价2分母')]).toString();
  Object.assign(snapshot,{specialDivisor:divisor.value,salesSpecification:input.salesSpecification,manualPrice1:override1,manualPrice2:override2});
  return {...result,price1:override1?.value??formulaPrice1,price2:override2?.value??formulaPrice2,formulaPrice1,formulaPrice2,price1Source:override1?'manual':'formula',price2Source:override2?'manual':'formula'};
}

/** Explicitly builds a fresh payload; fields belonging to the other mode cannot leak into output. */
export function switchPricingMode(input:PricingInput,mode:PricingMode):PricingInput {
  if(mode===input.pricingMode)return structuredClone(input);
  const common={ruleSetVersion:input.ruleSetVersion,purchaseCost:input.purchaseCost};
  return mode==='standard'?{...common,pricingMode:'standard',containerId:'20L',selectedCupId:'',costAdjustment:'none'}:{...common,pricingMode:'special',specialDivisor:'',salesSpecification:'',manualPrice1:null,manualPrice2:null};
}
export function previewPricingBatch(inputs:PricingInput[],rules:PricingRuleSet=pricingConfiguration()) {
  return inputs.map((input,index)=>{try{return {index,ok:true as const,preview:previewPricing(input,rules)};}catch(error){if(!(error instanceof PricingError))throw error;return {index,ok:false as const,error:{code:error.code,message:error.message}};}});
}
