/** A personal work in progress. Stages and form text never prove a business confirmation. */
export const preparationStages=['information','pricing','poster','ready'] as const;
export type PreparationStage=typeof preparationStages[number];
export const preparationFormLimits={
  menuName:180,menuGroup:120,menuMemberPrice:10,
  board:30,originalBeerDescription:500,beerName:500,beerEnglishName:500,brewery:500,breweryEnglishName:500,rating:80,style:500,abv:80,ibu:80,origin:500,description:8000,ingredients:2000,
  imageUrl:2000,labelUrl:2000,supplierId:200,supplierName:500,count:80,liters:80,purchasePrice:80,
  plannedArrival:80,note:8000,salePrice:80,cupName:500,cupMl:80,pricingNotes:2000,
  posterTitle:500,posterSubtitle:2000,posterNotes:8000,
  orderReview:100000,selectedPurchaseId:200,selectedFileId:200,selectedCupId:200,catalogCupId:200,costAdjustment:200,manualPrices:16000,manualPricesSource:100,
  informationLocalTime:60,informationOccurredAt:60,informationBusinessDay:60,informationCorrectionReason:500,
  beerConfirmedHash:100,beerBaseHash:100,posterDraft:250000,styleLabel:500,originLabel:500,catalogValues:120000,beerInfoAdoptions:180000,
} as const;
export type PreparationForms=Partial<Record<keyof typeof preparationFormLimits,string>>;
/** Personal provenance for explicitly adopted text; never a business confirmation or master ID change. */
export type BeerInfoAdoption={field:'beerName'|'beerEnglishName'|'brewery'|'breweryEnglishName'|'rating'|'style'|'origin'|'abv'|'ibu'|'description';value:string;sourceUrl:string;sourceLabel:string;referenceId:string;referenceName:string;referenceBrewery:string;referenceVersion?:number;ratingCount?:number;ratingIdentity?:string;searchDraftKey?:string;savedDraftId?:string;quote?:string;adoptedAt:string;manualReview:boolean};
export type PreparationDraftPayload={
  activeStage:PreparationStage;purchaseId?:string;beerId?:string;sourceId?:string;sourceVersionId?:string;
  forms:PreparationForms;
};
export type PreparationDraft={key:string;version:number;payload:PreparationDraftPayload;updatedAt:string};
export type PreparationSyncStatus={
  enabled:boolean;state:'disabled'|'idle'|'running'|'succeeded'|'failed';message:string;
  lastAttemptAt?:string;lastSuccessAt?:string;nextAttemptAt?:string;synced?:number;failures?:number;
};
