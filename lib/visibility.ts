import {can,type PermissionSubject} from './permissions';
import {canManageSource} from './source-data';
import {dailySupplyGaps,presentDailyReport} from './daily-board-report';
export function visibleSupplier(s:any,user:PermissionSubject){if(can(user,'supplier.contacts'))return s;const {contact,phone,wechat,notes,...publicData}=s;return publicData;}
/** Whitelist catalog metadata without source access: evidence can contain entire original excerpts. */
export function visibleCatalog(row:any,user:PermissionSubject){
 const result:any=can(user,'files.read')?{...row}:{id:row.id,version:row.version,beerId:row.beerId,cupId:row.cupId,status:row.status,brewery:row.brewery,breweryEnglishName:row.breweryEnglishName,style:row.style,origin:row.origin,styleLabel:row.styleLabel,originLabel:row.originLabel,tags:row.tags,ibu:row.ibu,board:row.board,imageInfo:row.imageInfo};
 if(can(user,'inventory.view')&&row.catalogInventory){
  result.catalogInventory=can(user,'purchase.view')&&can(user,'supplier.view')?row.catalogInventory:{...row.catalogInventory,reservedOutside:null,transitOutstanding:null,lines:[],needsReview:false};
 }else delete result.catalogInventory;
 result.values=[...row.values];
 if(!can(user,'inventory.view'))for(const i of [16,17,18,19,20,21,22,28,29])result.values[i]='';
 if(!can(user,'supplier.view')){result.values[9]='';delete result.supplierId;}
 if(!can(user,'files.read'))for(const i of [23,24,27])result.values[i]='';
 return result;
}

export function visibleStore(s:any,user:PermissionSubject){
 const {processed,owner,...state}=s;
 if(!can(user,'purchase.view')){state.kegs=state.kegs.map(({purchasePrice,...keg}:any)=>keg);state.purchases=[];state.events=state.events.filter((event:any)=>typeof event.type!=='string'||!event.type.startsWith('purchase'));}
 else if(!can(user,'supplier.view'))state.purchases=state.purchases.map(({supplierName,supplierId,supplierVersion,defaultSettlementTerms,...purchase}:any)=>purchase);
 if(!can(user,'beer.view')||!can(user,'history.write')||!canManageSource(user)){
  state.events=state.events.map((event:any)=>{if(!event.sourceChanges)return event;const {sourceChanges,...safe}=event;return safe;});
 }
 if(!can(user,'inventory.view')){state.kegs=[];state.sessions=[];state.events=[];state.counts=[];state.nextKeg=0;delete state.mountArrangements;}
 if(!can(user,'report.view'))state.reports=[];
 else {
  state.reportSupplyGaps=dailySupplyGaps(s,new Date().toISOString());
  state.reports=state.reports.map((stored:any)=>{
  const {publicText,...report}=presentDailyReport(stored);
  if(can(user,'purchase.view'))return report;
  const text=publicText??report.text.split('\n').filter((line:string)=>
   !/^\s*•?\s*(?:(?:登记|更新|更正|取消)采购|采购|供应商付款|订购付款|付款登记)/.test(line)).join('\n');
  return {...report,text};
  });
 };
 if(!can(user,'beer.view'))state.beers=can(user,'inventory.view')?state.beers.map(({catalog,...beer}:any)=>beer):[];
 return state;
}
