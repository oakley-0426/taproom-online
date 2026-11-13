import {optionalBeerBoard} from './beer-board';
import {preparationFormLimits,preparationStages,type PreparationDraftPayload,type BeerInfoAdoption} from './preparation-types';
import {catalogSourceUrl} from './catalog-source-url';
import {beerIbuIssue} from './beer-information';
import {priceIds,type PriceId} from './pricing';

export class PreparationError extends Error{constructor(message:string,public status=400){super(message);this.name='PreparationError';}}
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function preparationBeerInfoAdoptions(text:string):BeerInfoAdoption[]{
 let rows:unknown;try{rows=JSON.parse(text);}catch{throw new PreparationError('资料采纳来源格式无效');}
 if(!Array.isArray(rows)||rows.length>30)throw new PreparationError('资料采纳来源最多保留30项');
 const limits={ratingIdentity:2100,value:4000,sourceUrl:2000,sourceLabel:300,referenceId:200,referenceName:500,referenceBrewery:500,searchDraftKey:120,savedDraftId:64,quote:300,adoptedAt:40};
 for(const row of rows){
  if(!object(row)||Object.keys(row).some(key=>!['field','manualReview','referenceVersion','ratingCount',...Object.keys(limits)].includes(key))||!['beerName','beerEnglishName','brewery','breweryEnglishName','rating','style','origin','abv','ibu','description'].includes(String(row.field))||typeof row.manualReview!=='boolean')throw new PreparationError('资料采纳来源结构无效');
  for(const [field,limit] of Object.entries(limits)){
   const value=row[field];if(value===undefined&&['searchDraftKey','savedDraftId','quote','ratingIdentity'].includes(field))continue;
   if(typeof value!=='string'||value.length>limit||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))throw new PreparationError('资料采纳来源过长或格式无效');
  }
  if(!(row.value as string).trim()||!(row.referenceId as string).trim()||!Number.isFinite(Date.parse(row.adoptedAt as string)))throw new PreparationError('资料采纳来源缺少必要内容');
  if(row.savedDraftId!==undefined&&(!/^[a-f0-9]{64}$/.test(String(row.savedDraftId))||row.searchDraftKey!==undefined))throw new PreparationError('已保存搜索结果标识无效');
  if(row.field==='ibu'&&beerIbuIssue(row.value))throw new PreparationError('苦度采纳值无效');
  if(row.ratingIdentity!==undefined&&row.field!=='rating')throw new PreparationError('评分身份上下文只能关联评分来源');
  if(row.ratingCount!==undefined&&(row.field!=='rating'||!Number.isSafeInteger(row.ratingCount)||(row.ratingCount as number)<=0))throw new PreparationError('Untappd 评分人数无效');
  if(row.referenceVersion!==undefined&&(!Number.isSafeInteger(row.referenceVersion)||(row.referenceVersion as number)<0))throw new PreparationError('资料采纳来源版本无效');
  if(row.sourceUrl){if(!catalogSourceUrl(row.sourceUrl as string))throw new PreparationError('资料来源地址无效');if((row.sourceUrl as string).startsWith('https:')){const url=new URL(row.sourceUrl as string);if(url.username||url.password)throw new PreparationError('资料来源地址不能包含凭据');}}
 }
 return rows as BeerInfoAdoption[];
}
export function preparationKey(value:unknown,label='草稿标识'){
  if(typeof value!=='string'||!value||value.length>200||/[\u0000-\u001f\u007f]/.test(value))throw new PreparationError(`${label}无效`);
  return value;
}
export function preparationPayload(value:unknown):PreparationDraftPayload{
  if(!object(value)||Object.keys(value).some(key=>!['activeStage','purchaseId','beerId','sourceId','sourceVersionId','forms'].includes(key))||!preparationStages.includes(value.activeStage as any)||!object(value.forms))throw new PreparationError('草稿内容格式无效');
  const result:PreparationDraftPayload={activeStage:value.activeStage as PreparationDraftPayload['activeStage'],forms:{}};
  for(const key of ['purchaseId','beerId','sourceId','sourceVersionId'] as const){
    if(value[key]!==undefined){const id=preparationKey(value[key]);if((key==='sourceId'||key==='sourceVersionId')&&!/^[a-f0-9]{64}$/.test(id))throw new PreparationError('审批来源标识无效');result[key]=id;}
  }
  for(const key of Object.keys(value.forms).sort()){
    if(!Object.hasOwn(preparationFormLimits,key))throw new PreparationError('草稿包含不支持的表单字段');
    const text=value.forms[key],limit=preparationFormLimits[key as keyof typeof preparationFormLimits];
    if(typeof text!=='string'||text.length>limit||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))throw new PreparationError('草稿表单内容过长或格式无效');
    if(key==='board')optionalBeerBoard(text);
    if(key==='beerBaseHash'&&text&&!/^[a-f0-9]{64}$/.test(text))throw new PreparationError('草稿酒款基线标识格式无效');
    if(key==='beerInfoAdoptions'&&text)preparationBeerInfoAdoptions(text);
    if(key==='manualPrices'&&text){
      let prices:unknown;try{prices=JSON.parse(text);}catch{throw new PreparationError('人工杯价草稿须为有效JSON');}
      // Preserve in-progress amount text, including an unfinished decimal, so
      // draft recovery never masquerades as an adopted business price.
      if(!object(prices)||Object.entries(prices).some(([id,amount])=>!priceIds.includes(id as PriceId)||typeof amount!=='string'||amount.length>2000))throw new PreparationError('人工杯价草稿仅支持六个稳定价格编号及金额文字');
    }
    if(['orderReview','posterDraft','catalogValues'].includes(key)&&text){
      let data:unknown;try{data=JSON.parse(text);}catch{throw new PreparationError('草稿结构化表单格式无效');}
      let nodes=0;
      const inspect=(item:unknown,depth:number)=>{
        if(depth>24||++nodes>20000)throw new PreparationError('草稿结构化表单过于复杂');
        if(typeof item==='string'&&key==='posterDraft'&&/(?:^|[\s"'=])(?:data|blob|javascript|vbscript):/i.test(item))throw new PreparationError('海报草稿只保存可恢复的素材引用');
        if(Array.isArray(item))for(const child of item)inspect(child,depth+1);
        else if(object(item))for(const [name,child] of Object.entries(item)){if(['__proto__','prototype','constructor'].includes(name))throw new PreparationError('草稿包含不支持的结构字段');inspect(child,depth+1);}
      };
      if(!object(data)&&!Array.isArray(data))throw new PreparationError('草稿结构化表单须为对象或数组');inspect(data,0);
    }
    result.forms[key as keyof typeof preparationFormLimits]=text;
  }
  if((result.sourceId===undefined)!==(result.sourceVersionId===undefined))throw new PreparationError('请同时保留审批来源及其版本');
  if(Buffer.byteLength(JSON.stringify(result),'utf8')>550000)throw new PreparationError('草稿内容超过本次保存上限',413);
  return result;
}
export function preparationSaveInput(value:unknown){
  if(!object(value)||Object.keys(value).some(key=>!['key','expectedVersion','payload'].includes(key))||!Number.isSafeInteger(value.expectedVersion)||(value.expectedVersion as number)<0||(value.expectedVersion as number)>=Number.MAX_SAFE_INTEGER)throw new PreparationError('草稿保存格式无效');
  return {key:preparationKey(value.key),expectedVersion:value.expectedVersion as number,payload:preparationPayload(value.payload)};
}
