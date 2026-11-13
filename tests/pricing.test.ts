import assert from 'node:assert/strict';
import {createManualPrice,discountedPurchaseCost,previewPricing,previewStandardPrices,previewPricingBatch,priceIds,pricingConfiguration,PRICING_RULE_VERSION,PricingError,switchPricingMode,type PricingErrorCode,type SpecialPricingInput,type StandardPricingInput,type StandardPriceComparisonInput} from '../lib/pricing';

const standard=(purchaseCost='1000',containerId='20L',selectedCupId='C330'):StandardPricingInput=>({pricingMode:'standard',ruleSetVersion:PRICING_RULE_VERSION,purchaseCost,containerId,selectedCupId});
const special=(purchaseCost='2448',specialDivisor='75'):SpecialPricingInput=>({pricingMode:'special',ruleSetVersion:PRICING_RULE_VERSION,purchaseCost,specialDivisor,salesSpecification:'合成测试销售规格'});
const prices=(cost:string,container='20L')=>priceIds.map(id=>previewPricing(standard(cost,container)).prices![id]);
const fails=(fn:()=>unknown,code:PricingErrorCode)=>assert.throws(fn,error=>error instanceof PricingError&&error.code===code);

// A comparison is deliberately not a selected-cup quote. The original strict contract is unchanged.
const compareInput:StandardPriceComparisonInput={pricingMode:'standard',ruleSetVersion:PRICING_RULE_VERSION,purchaseCost:'1520',containerId:'20L'};
const beforeCup=previewStandardPrices(compareInput);
assert.deepEqual(beforeCup.prices,previewPricing({...compareInput,selectedCupId:'C330'}).prices);
for(const key of ['selectedCupId','storePrice','expiredMemberPrice','expiredMemberCupId','canPrice'] as const)assert.equal(beforeCup[key],null,`cup comparison must not preselect ${key}`);
assert.equal(beforeCup.inputSnapshot.selectedCupId,null);assert.equal(beforeCup.prices!.C330,'79');
assert.equal(previewStandardPrices({...compareInput,selectedCupId:'C440'} as StandardPriceComparisonInput).selectedCupId,null,'extra input cannot smuggle a cup selection into comparison');
fails(()=>previewPricing({...compareInput,selectedCupId:''}),'INVALID_CUP_SELECTION');
fails(()=>previewPricing({...compareInput,selectedCupId:'C440'}),'INVALID_CUP_SELECTION');
fails(()=>previewStandardPrices({...compareInput,purchaseCost:''}),'INVALID_PURCHASE_PRICE');
fails(()=>previewStandardPrices({...compareInput,containerId:'10L'}),'UNSUPPORTED_CONTAINER');
fails(()=>previewStandardPrices({...compareInput,purchaseCost:'1000.1'}),'PRICE_NOT_FOUND');
assert.deepEqual(priceIds.map(id=>previewStandardPrices({...compareInput,purchaseCost:'628.5'}).prices![id]),Array(6).fill('45'));
const discountedComparison=previewStandardPrices({...compareInput,purchaseCost:'800',costAdjustment:'85-percent'});
assert.equal(discountedComparison.effectivePurchaseCost,'680');assert.equal(discountedComparison.prices!.C330,'37');assert.equal(discountedComparison.selectedCupId,null);
const compared293=previewStandardPrices({...compareInput,containerId:'29.3L'});assert.equal(compared293.requestedContainerId,'29.3L');assert.equal(compared293.appliedContainerRule,'RULE30');
const chosenAfterComparison=previewPricing({...compareInput,selectedCupId:'C355'});assert.equal(chosenAfterComparison.inputSnapshot.selectedCupId,'C355');assert.equal(chosenAfterComparison.storePrice,beforeCup.prices!.C355);assert.equal(beforeCup.inputSnapshot.selectedCupId,null,'selection does not mutate the earlier comparison');

// Published examples outside the approved low-cost exception retain their original values.
for(const [container,cost,expected] of [
  ['20L','629',['45','45','45','45','45','45']],
  ['20L','1000',['53','57','63','69','74','47']],
  ['30L','944.5',['45','45','45','45','45','45']],
  ['30L','1000',['36','39','43','47','50','32']],
  ['29.3L','1000',['36','39','43','47','50','32']],
  ['30L','1500',['53','57','63','69','74','47']],
  ['20L','3680',['184','200','220','245','262','161']],
] as const)assert.deepEqual(prices(cost,container),expected);

for(const [cost,expected] of [['1050','78'],['1064','79'],['1106','79'],['1120','80']])assert.equal(previewPricing(standard(cost)).prices!.C440,expected);
for(const [cost,expected] of [['1477.5','68'],['1500','69'],['1568.5','69'],['1591','70'],['636.5','31']])assert.equal(previewPricing(standard(cost)).canPrice,expected);
assert.equal(previewPricing(standard('1520')).storePrice,'79');
for(const [cup,store,expired] of [['C330','53','63'],['C355','57','69'],['C375','63','74'],['C400','69','74']]){
  const preview=previewPricing(standard('1000','20L',cup));assert.equal(preview.storePrice,store);assert.equal(preview.expiredMemberPrice,expired);assert(BigInt(expired)>BigInt(store),'upgrade may cost more; never impose a discount cap');
}

const retained293=previewPricing(standard('1000','29.3L'));
assert.equal(retained293.requestedContainerId,'29.3L');assert.equal(retained293.appliedContainerRule,'RULE30');assert.equal(retained293.inputSnapshot.containerId,'29.3L');
assert.notDeepEqual(previewPricing(standard('1000','20L')).prices,previewPricing(standard('1000','30L')).prices,'container change recalculates');
fails(()=>previewPricing(standard('1000','10L')),'UNSUPPORTED_CONTAINER');
fails(()=>previewPricing(standard('','10L')),'INVALID_PURCHASE_PRICE');
fails(()=>previewPricing(standard('628.5','20L','C440')),'INVALID_CUP_SELECTION');
fails(()=>previewPricing(standard('1000.1','20L','C440')),'PRICE_NOT_FOUND');
fails(()=>previewPricing(standard('1000','20L','C440')),'INVALID_CUP_SELECTION');
fails(()=>previewPricing(standard('3680.5')),'PRICE_OUT_OF_RANGE');
assert.deepEqual(prices('944','30L'),Array(6).fill('45'));
for(const value of ['','0','-1','1e3','NaN','Infinity',' 1000','1000 ','.5','1000.1'])fails(()=>previewPricing(standard(value)),value==='1000.1'?'PRICE_NOT_FOUND':'INVALID_PURCHASE_PRICE');
fails(()=>previewPricing({...standard(),purchaseCost:1000} as unknown as StandardPricingInput),'INVALID_PURCHASE_PRICE');
assert.equal(previewPricing(standard('01000.5000')).effectivePurchaseCost,'1000.5','valid decimal formatting normalizes without changing value');

const renamed=pricingConfiguration();renamed.cups.C330.name='改名的实物杯';renamed.cups.C330.nominalMl=329;renamed.cups.C330.standardPourMl=300;
assert.deepEqual(previewPricing(standard(),renamed).prices,previewPricing(standard()).prices,'ID and coefficient, not names, ml or positions, determine pricing');
const snap=previewPricing(standard(),renamed);renamed.cups.C330.coefficient='999';assert.equal(snap.ruleSnapshot.cups.C330.coefficient,'60','snapshot independent of later config edits');
assert.equal(snap.ruleSetVersion,PRICING_RULE_VERSION);assert.equal(snap.inputSnapshot.purchaseCost,'1000');
const nextVersion=pricingConfiguration();nextVersion.version='synthetic-new-version';fails(()=>previewPricing(standard(),nextVersion),'MISSING_PRICE_CONFIGURATION');assert.equal(snap.ruleSetVersion,PRICING_RULE_VERSION,'existing snapshots keep their version');
for(const field of ['containers','cups','canPrice','upgradeTarget','cupPrice'] as const){const incomplete=pricingConfiguration();delete (incomplete as any)[field];fails(()=>previewPricing(standard(),incomplete),'MISSING_PRICE_CONFIGURATION');const partial=previewPricingBatch([standard(),standard('1000','10L')],incomplete);assert.deepEqual(partial.map(row=>row.ok),[false,false]);}
const missingCup=pricingConfiguration();delete (missingCup.cups as any).C330;fails(()=>previewPricing(standard(),missingCup),'MISSING_PRICE_CONFIGURATION');
const missingSpecial=pricingConfiguration();delete (missingSpecial as any).special;fails(()=>previewPricing(special(),missingSpecial),'MISSING_PRICE_CONFIGURATION');

assert.equal(discountedPurchaseCost('800'),'680');assert.equal(discountedPurchaseCost('1001'),'850.85');
const discounted=previewPricing({...standard('800'),costAdjustment:'85-percent'});assert.equal(discounted.effectivePurchaseCost,'680');assert.deepEqual(priceIds.slice(0,4).map(id=>discounted.prices![id]),['37','40','43','48']);
assert.equal(discounted.inputSnapshot.purchaseCost,'800');assert.equal(discounted.inputSnapshot.effectivePurchaseCost,'680');assert.equal(discounted.inputSnapshot.costAdjustment,'85-percent');
assert.deepEqual(previewPricing({...standard('800'),costAdjustment:'85-percent'}),discounted,'repeating preview does not repeatedly discount an effective cost');
fails(()=>previewPricing({...standard('1001'),costAdjustment:'85-percent'}),'PRICE_NOT_FOUND');
assert.deepEqual(priceIds.map(id=>previewPricing({...standard('629'),costAdjustment:'85-percent'}).prices![id]),Array(6).fill('45'));

// Low-cost thresholds use the effective cost, keep every positive decimal, and default all six prices.
for(const [container,threshold,above] of [['20L','630','630.000000000000000000001'],['30L','945','945.000000000000000000001'],['29.3L','945','945.000000000000000000001']] as const){
  for(const value of ['0.000000000000000000001','1','628.51',threshold]){
    const input=standard(value,container),result=previewPricing(input),comparison=previewStandardPrices(input);
    assert.equal(result.standardPriceSource,'low-cost');assert.equal(result.effectivePurchaseCost,value);
    assert.deepEqual(priceIds.map(id=>result.prices![id]),Array(6).fill('45'));assert.deepEqual(comparison.prices,result.prices);
    assert.equal(result.storePrice,'45');assert.equal(result.expiredMemberPrice,'45');assert.equal(result.canPrice,'45');
    assert.equal(comparison.selectedCupId,null);assert.equal(comparison.storePrice,null);assert.equal(comparison.expiredMemberPrice,null);assert.equal(comparison.canPrice,null);
  }
  fails(()=>previewPricing(standard(above,container)),'PRICE_NOT_FOUND');
}
assert.equal(previewPricing(standard('630.5')).standardPriceSource,'formula');assert.equal(previewPricing(standard('945.5','30L')).standardPriceSource,'formula');
const convertedLow=previewPricing({...standard('741.176470588235294117'),costAdjustment:'85-percent'});assert.equal(convertedLow.standardPriceSource,'low-cost');
assert.equal(previewPricing({...standard('1111.5','30L'),costAdjustment:'85-percent'}).standardPriceSource,'low-cost');
fails(()=>previewPricing({...standard('742'),costAdjustment:'85-percent'}),'PRICE_NOT_FOUND');
const allManual={C330:'46.50',C355:'47',C375:'48.75',C400:'49',C440:'50.125',CAN:'51.25'};
const lowInput={...standard('629.123'),manualPrices:allManual},lowCustom=previewPricing(lowInput);
assert.deepEqual(lowCustom.prices,{C330:'46.5',C355:'47',C375:'48.75',C400:'49',C440:'50.125',CAN:'51.25'});
assert.equal(lowCustom.storePrice,'46.5');assert.equal(lowCustom.expiredMemberPrice,'48.75');assert.equal(lowCustom.canPrice,'51.25');
assert.deepEqual(lowCustom.inputSnapshot.manualPrices,lowCustom.prices);assert.equal(allManual.C330,'46.50','preview does not mutate input strings');
assert.deepEqual(previewStandardPrices(lowInput).prices,lowCustom.prices);
for(const cup of ['C375','C400'])assert.equal(previewPricing({...lowInput,selectedCupId:cup}).expiredMemberPrice,'50.125','C440 overrides also supply the existing expired-member upgrade mapping');
const partialLow=previewPricing({...standard('630'),manualPrices:{CAN:'12.3400',C440:'9.9'}});
assert.deepEqual(priceIds.map(id=>partialLow.prices![id]),['45','45','45','45','9.9','12.34']);
assert.deepEqual(previewPricing({...lowInput,manualPrices:null}).prices,previewPricing(standard('629.123')).prices,'explicit clear restores all low-cost defaults');
assert.deepEqual(previewPricing({...standard('630.5'),manualPrices:null}).prices,previewPricing(standard('630.5')).prices,'leaving low-cost with cleared overrides restores the formula');
fails(()=>previewPricing({...lowInput,purchaseCost:'630.5'}),'INVALID_MANUAL_PRICE');
fails(()=>previewStandardPrices({...compareInput,manualPrices:{C330:'45'}}),'INVALID_MANUAL_PRICE');
for(const manualPrices of [{UNKNOWN:'45'},{C330:'0'},{C330:'-1'},{C330:''},{C330:' 45'},{C330:'1e2'},{C330:'NaN'},{C330:45},['45'],'45',JSON.parse('{"__proto__":{"C330":"45"}}')]){
  fails(()=>previewPricing({...standard('630'),manualPrices} as unknown as StandardPricingInput),'INVALID_MANUAL_PRICE');
}
const mutableManual={C330:'12'},independentManual=previewPricing({...standard('630'),manualPrices:mutableManual});mutableManual.C330='99';assert.equal(independentManual.inputSnapshot.manualPrices?.C330,'12','snapshots do not retain a mutable override reference');

// Persisted rule snapshots without the new opt-in rule continue the original calculation and boundaries.
const legacyRules=pricingConfiguration();legacyRules.version='taproom-pricing-v1-2026-10-18';delete legacyRules.lowCostStandard;
const legacyInput=(cost='629',container='20L')=>({...standard(cost,container),ruleSetVersion:legacyRules.version});
assert.deepEqual(priceIds.map(id=>previewPricing(legacyInput(),legacyRules).prices![id]),['34','37','40','44','47','30']);
assert.equal(previewPricing(legacyInput(),legacyRules).standardPriceSource,'formula');
fails(()=>previewPricing(legacyInput('628.5'),legacyRules),'PRICE_OUT_OF_RANGE');fails(()=>previewPricing(legacyInput('944','30L'),legacyRules),'PRICE_OUT_OF_RANGE');
fails(()=>previewPricing({...legacyInput(),manualPrices:{C330:'45'}},legacyRules),'INVALID_MANUAL_PRICE');

const formula=previewPricing(special());assert.equal(formula.price1,'97');assert.equal(formula.price2,'83');assert.equal(formula.price1Source,'formula');assert.equal(formula.price2Source,'formula');
// Price2 uses the unrounded original quotient, not floor(price1)*.85 (97*.85 floors to 82).
assert.equal(previewPricing(special('2448','75')).price2,'83');
const manual1=createManualPrice('76','synthetic-editor','2026-10-18T10:00:00.000Z','合成测试覆盖'),manual2=createManualPrice('66','synthetic-editor','2026-10-18T10:01:00.000Z');
const overriddenInput={...special(),manualPrice1:manual1,manualPrice2:manual2};
const overridden=previewPricing(overriddenInput);assert.equal(overridden.price1,'76');assert.equal(overridden.price2,'66');assert.equal(overridden.price1Source,'manual');assert.equal(overridden.price2Source,'manual');
const changed=previewPricing({...overriddenInput,purchaseCost:'2500.123456789123456789',specialDivisor:'75.123456789'});assert.equal(changed.price1,'76');assert.equal(changed.price2,'66');assert.deepEqual(changed.inputSnapshot.manualPrice1,manual1);
const cancelled1=previewPricing({...overriddenInput,manualPrice1:null});assert.equal(cancelled1.price1,'97');assert.equal(cancelled1.price1Source,'formula');assert.equal(cancelled1.price2,'66');
const cancelled2=previewPricing({...overriddenInput,manualPrice2:null});assert.equal(cancelled2.price1,'76');assert.equal(cancelled2.price2,'83');assert.equal(cancelled2.price2Source,'formula');
assert.equal(previewPricing({...special(),manualPrice1:createManualPrice('76.50','synthetic-editor','2026-10-18T10:00:00.000Z')}).price1,'76.5','manual decimal amount is not silently floored');
const zero={...manual1,value:'0'};fails(()=>previewPricing({...special(),manualPrice1:zero}),'INVALID_MANUAL_PRICE');
fails(()=>createManualPrice('0','synthetic-editor','2026-10-18T10:00:00.000Z'),'INVALID_MANUAL_PRICE');
fails(()=>previewPricing({...special(),manualPrice1:{...manual1,value:'-1'}}),'INVALID_MANUAL_PRICE');
fails(()=>previewPricing({...special(),manualPrice1:{...manual1,modifiedBy:''}}),'INVALID_MANUAL_PRICE');
for(const value of ['0','-1','NaN','Infinity',''])fails(()=>previewPricing(special('100',value)),'INVALID_PRICING_COEFFICIENT');
assert.equal(previewPricing(special('1.125','0.003')).price1,'1125','special mode has no standard range, step or invented coefficient limit');
const huge=previewPricing(special('900719925474099312345678901.25','3'));assert.equal(huge.price1,'900719925474099312345678901','no unsafe JS-number conversion');
const precise=previewPricing(special('0.999999999999999999999999999999','3'));assert.equal(precise.price1,'0','exact formula floor, not a binary float rounded up to one');assert.equal(precise.formulaPrice1,'0','an actual formula value is distinct from an error placeholder');

const changedToSpecial=switchPricingMode(standard(),'special');assert.equal(changedToSpecial.pricingMode,'special');assert(!Object.hasOwn(changedToSpecial,'containerId'));assert(!Object.hasOwn(changedToSpecial,'selectedCupId'));
const changedLowToSpecial=switchPricingMode(lowInput,'special');assert(!Object.hasOwn(changedLowToSpecial,'manualPrices'));assert.equal(previewPricing({...special(),manualPrices:{C330:'99'}} as SpecialPricingInput).standardPriceSource??null,null);assert.equal(formula.inputSnapshot.manualPrices??null,null);
const changedToStandard=switchPricingMode(overriddenInput,'standard');assert.equal(changedToStandard.pricingMode,'standard');assert(!Object.hasOwn(changedToStandard,'manualPrice1'));assert(!Object.hasOwn(changedToStandard,'specialDivisor'));
for(const key of ['prices','selectedCupId','storePrice','canPrice','expiredMemberPrice','requestedContainerId','appliedContainerRule'] as const)assert.equal(formula[key],null,`special output clears ${key}`);
for(const key of ['price1','price2','formulaPrice1','formulaPrice2','price1Source','price2Source'] as const)assert.equal(discounted[key],null,`standard output clears ${key}`);
assert.equal(formula.inputSnapshot.costAdjustment,'none');assert.equal(formula.inputSnapshot.containerId,null);assert.equal(discounted.inputSnapshot.manualPrice1,null);
const batch=previewPricingBatch([standard(),standard('1000','10L'),special(),standard('1000.1')]);assert.deepEqual(batch.map(row=>row.ok),[true,false,true,false]);assert.equal(batch[1].ok?undefined:batch[1].error.code,'UNSUPPORTED_CONTAINER');assert(!Object.hasOwn(batch[1],'preview'),'failed rows never contain a fabricated zero-price preview');

// Exhaustive SYNTHETIC half-yuan inputs against an independent integer reference for both rule versions.
// This intentionally does not claim comparison with the unavailable original Excel/CSV files.
let syntheticCostRows=0;
const curve=(n:number,isCan=false)=>n<(isCan?66:76)?n+3:n<=(isCan?69:79)?(isCan?69:79):n;
for(const [container,minHalf,multiplier] of [['20L',1258,3],['30L',1889,2]] as const){
  for(let half=minHalf;half<=7360;half++){
    const result=previewPricing(standard(String(half/2),container));
    const comparison=previewStandardPrices({pricingMode:'standard',ruleSetVersion:PRICING_RULE_VERSION,purchaseCost:String(half/2),containerId:container});
    assert.deepEqual(comparison.prices,result.prices,'comparison and selected-cup paths agree for every supported cost');assert.equal(comparison.selectedCupId,null);
    const expected=[60,55,50,45,42].map(coefficient=>String(curve(Math.floor(half*multiplier/(2*coefficient)))));
    expected.push(String(curve(Math.floor(half*multiplier*88/(2*60*100)),true)));
    const isLow=half<=(container==='20L'?1260:1890);assert.deepEqual(priceIds.map(id=>result.prices![id]),isLow?Array(6).fill('45'):expected);assert.equal(result.standardPriceSource,isLow?'low-cost':'formula');
    const legacyResult=previewPricing(legacyInput(String(half/2),container),legacyRules);assert.deepEqual(priceIds.map(id=>legacyResult.prices![id]),expected,'legacy snapshots retain every original formula result');
    if(container==='30L')assert.deepEqual(previewPricing(standard(String(half/2),'29.3L')).prices,result.prices);
    syntheticCostRows++;
  }
}
assert.equal(syntheticCostRows,11575);
console.log(`PASS pricing: low-cost defaults and six independent editable prices, precise thresholds and discounts, unchanged formula and legacy snapshots, comparison/selection/mode isolation, and ${syntheticCostRows} synthetic standard cost rows per rule version; original Excel/CSV regression remains unavailable.`);
