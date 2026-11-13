import {beerBoard,optionalBeerBoard} from './beer-board';
import {purchaseCorrection} from './purchase-correction';
import type {Beer,Store} from './domain';
import type {PreparationDraftPayload,PreparationForms} from './preparation-types';

export function preparationBeerForm(beer?:Beer,store?:Pick<Store,'kegs'|'sessions'>):PreparationForms{
 return beer?{board:beerBoard(beer,store)||'',beerName:beer.name,beerEnglishName:beer.catalog?.['5']||'',brewery:beer.brewery,breweryEnglishName:beer.breweryEnglishName||'',rating:beer.catalog?.['3']||'',style:beer.style,origin:beer.origin,abv:beer.abv,ibu:beer.ibu||'',imageUrl:beer.catalog?.['7']||beer.imageUrl||'',description:beer.catalog?.['2']||'',labelUrl:beer.catalog?.['6']||'',styleLabel:beer.styleLabel||'',originLabel:beer.originLabel||''}:{style:'待分类',origin:'未知'};
}

/** An unchanged image is omitted from beerSave. The worksheet supports saved
 * HTTPS catalog images, whereas the upload command accepts local image IDs.
 * This page has an upload control and no removal control: an empty legacy draft
 * must never clear a current master image while saving unrelated text. */
export function preparationBeerCorrection(forms:PreparationForms){return {localTime:forms.informationLocalTime||'',occurredAt:forms.informationOccurredAt||'',businessDay:forms.informationBusinessDay||'',correctionReason:forms.informationCorrectionReason||''};}
export function preparationBeerSave(beer:Beer,forms:PreparationForms){
 const {imageUrl,operatingRole:_unmodifiedRole,...shared}=beer,currentImage=beer.catalog?.['7']||imageUrl||'',selected=forms.imageUrl;
 const catalog:Record<string,string>={...beer.catalog,'2':forms.description||'','3':forms.rating??beer.catalog?.['3']??'','5':forms.beerEnglishName??beer.catalog?.['5']??'',...(forms.labelUrl?{'6':forms.labelUrl}:{})};
 return {...shared,...(forms.board!==undefined?{board:optionalBeerBoard(forms.board)}:{}),...purchaseCorrection(preparationBeerCorrection(forms)),name:forms.beerName||'',brewery:forms.brewery||'',breweryEnglishName:forms.breweryEnglishName??beer.breweryEnglishName??'',style:forms.style||'待分类',origin:forms.origin||'未知',abv:forms.abv||'',ibu:forms.ibu??beer.ibu??'',styleLabel:forms.styleLabel||'',originLabel:forms.originLabel||'',catalog,...(selected&&selected!==currentImage?{imageUrl:selected}:{})};
}

/** Complete shared edit baseline, including optional bilingual identity. */
export function preparationBeerVersion(beer:Beer){const fields:unknown[]=[beer.id,beer.catalogCupId,beer.name,beer.brewery,beer.breweryEnglishName||'',beer.style,beer.styleLabel||'',beer.origin,beer.originLabel||'',beer.abv,beer.tags,beer.imageUrl||'',Object.entries(beer.catalog||{}).sort(([a],[b])=>a.localeCompare(b))];if(beer.ibu)fields.push({ibu:beer.ibu});if(beer.board!==undefined)fields.push({board:beer.board});return JSON.stringify(fields);}

/** The first identity association may fill untouched information, never another draft field. */
export function bindPreparationBeer(payload:PreparationDraftPayload,purchaseId:string,beer:Beer,hash:string):PreparationDraftPayload{
 if(payload.purchaseId!==purchaseId||payload.beerId)return payload;
 const master=preparationBeerForm(beer),empty=preparationBeerForm();
 const untouched=Object.keys(master).every(key=>(payload.forms[key as keyof PreparationForms]||'')===(empty[key as keyof PreparationForms]||''));
 return {...payload,beerId:beer.id,forms:untouched?{...payload.forms,...master,originalBeerDescription:payload.forms.originalBeerDescription||beer.name,beerBaseHash:hash,beerConfirmedHash:''}:payload.forms};
}
