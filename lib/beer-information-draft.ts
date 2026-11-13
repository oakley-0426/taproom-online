import {isOperatingRole,operatingRoles,type Beer} from './domain';
export type BeerInformationForm=Beer&{imageUrl:string};
export function beerInformationForm(beer:Beer):BeerInformationForm{
 return {...(beer.operatingRole!==undefined?{operatingRole:beer.operatingRole}:{}),id:beer.id,name:beer.name,brewery:beer.brewery,breweryEnglishName:beer.breweryEnglishName||'',style:beer.style,origin:beer.origin,abv:beer.abv,...(beer.ibu!==undefined?{ibu:beer.ibu}:{}),tags:[...beer.tags],imageUrl:beer.imageUrl||'',...(beer.catalog?{catalog:{...beer.catalog}}:{}),...(beer.catalogCupId?{catalogCupId:beer.catalogCupId}:{}),...(beer.styleLabel?{styleLabel:beer.styleLabel}:{}),...(beer.originLabel?{originLabel:beer.originLabel}:{})};
}
export type BeerInformationDraft={format:'taproom-beer-information-v1';userId:string;form:BeerInformationForm;baseline:string;savedAt:string};
const formIsValid=(input:unknown):input is BeerInformationForm=>{
 if(!input||typeof input!=='object'||Array.isArray(input))return false;
 const value=input as Record<string,unknown>,keys=['operatingRole','id','name','brewery','breweryEnglishName','style','origin','abv','ibu','tags','imageUrl','catalog','catalogCupId','styleLabel','originLabel'];
 if(Object.keys(value).some(key=>!keys.includes(key)))return false;
 if(['id','name','brewery','style','origin','abv','imageUrl'].some(key=>typeof value[key]!=='string'||(value[key] as string).length>4000))return false;
 if(['ibu','breweryEnglishName','catalogCupId','styleLabel','originLabel'].some(key=>value[key]!==undefined&&(typeof value[key]!=='string'||(value[key] as string).length>500)))return false;
 if(value.operatingRole!==undefined&&!isOperatingRole(value.operatingRole))return false;
 if(!Array.isArray(value.tags)||value.tags.some(tag=>typeof tag!=='string'||!['果泥','酸','偏酸','偏甜',...operatingRoles].includes(tag)))return false;
 return value.catalog===undefined||!!value.catalog&&typeof value.catalog==='object'&&!Array.isArray(value.catalog)&&Object.entries(value.catalog).every(([key,text])=>['2','3','5','6','7','8','10','11','12','13','26'].includes(key)&&typeof text==='string'&&text.length<=4000);
};
export function decodeBeerInformationDraft(raw:string,userId:string):BeerInformationDraft|null{
 try{if(raw.length>100000)return null;const draft=JSON.parse(raw);if(draft.format!=='taproom-beer-information-v1'||draft.userId!==userId||typeof draft.savedAt!=='string'||!Number.isFinite(Date.parse(draft.savedAt))||typeof draft.baseline!=='string'||!formIsValid(draft.form)||!formIsValid(JSON.parse(draft.baseline)))return null;return draft;}catch{return null;}
}
export function encodeBeerInformationDraft(userId:string,form:BeerInformationForm,baseline:string){return JSON.stringify({format:'taproom-beer-information-v1',userId,form:beerInformationForm(form),baseline,savedAt:new Date().toISOString()} satisfies BeerInformationDraft);}

/** Preserve catalog-only remote artwork unless this upload/removal control changed. */
export function beerInformationSave(form:BeerInformationForm,baseline:string){
 const original=JSON.parse(baseline) as BeerInformationForm;
 return {...form,imageUrl:form.imageUrl===original.imageUrl?undefined:form.imageUrl};
}
