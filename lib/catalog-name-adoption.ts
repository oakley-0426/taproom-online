import type {NameEvidence} from './catalog-identity';

/** Pending editor intent only. The save transaction resolves all source bytes. */
export type CatalogNameAdoptions = {
 source: {kind:'draft';draftKey:string} | {kind:'saved-draft';draftId:string} | {kind:'row';rowId:string;version:number};
 selections: {field:NameEvidence['field'];index:number;acknowledged:boolean}[];
};
export function catalogNameAcknowledgementKey(row:{id:string;searchDraftKey?:string;nameAdoptions?:CatalogNameAdoptions;review?:{testedAt:string}},choice:NameEvidence){
 const source=row.nameAdoptions?.source,draftKey=source?.kind==='saved-draft'?source.draftId:source?.kind==='draft'?source.draftKey:row.searchDraftKey;
 return JSON.stringify([row.id,draftKey,row.review?.testedAt,choice]);
}
export function validCatalogNameAdoptions(value:unknown):value is CatalogNameAdoptions {
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const item=value as CatalogNameAdoptions;
 if(Object.keys(item).some(key=>!['source','selections'].includes(key))||!item.source||typeof item.source!=='object'||Array.isArray(item.source))return false;
 const source=item.source;
 if(source.kind==='draft'){
  if(Object.keys(source).some(key=>!['kind','draftKey'].includes(key))||typeof source.draftKey!=='string'||!source.draftKey||source.draftKey.length>120)return false;
 }else if(source.kind==='saved-draft'){
  if(Object.keys(source).some(key=>!['kind','draftId'].includes(key))||typeof source.draftId!=='string'||!/^[a-f0-9]{64}$/.test(source.draftId))return false;
 }else if(source.kind==='row'){
  if(Object.keys(source).some(key=>!['kind','rowId','version'].includes(key))||typeof source.rowId!=='string'||!source.rowId||source.rowId.length>150||!Number.isSafeInteger(source.version)||source.version<0)return false;
 }else return false;
 return Array.isArray(item.selections)&&item.selections.length<=4&&new Set(item.selections.map(selection=>selection?.field)).size===item.selections.length&&item.selections.every(selection=>
  !!selection&&typeof selection==='object'&&!Array.isArray(selection)&&!Object.keys(selection).some(key=>!['field','index','acknowledged'].includes(key))&&['beerName','beerEnglishName','brewery','breweryEnglishName'].includes(selection.field)&&Number.isInteger(selection.index)&&selection.index>=0&&selection.index<20&&typeof selection.acknowledged==='boolean');
}
