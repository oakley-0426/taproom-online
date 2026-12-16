import type {Beer} from './domain';
import type {PreparationArrivalProjection} from './preparation-arrival';
import type {Purchase} from './procurement';
import type {PricingPreview,PricingRuleSet,StoreCupId} from './pricing';
import type {PosterTemplate} from './poster-renderer';
import type {PurchaseOrderGroup} from './purchase-orders';

export type LifecycleAsset={id:string;url:string;mimeType:'image/png'|'image/vnd.adobe.photoshop';size:number;sha256:string;filename:string};
export type LifecyclePoster={archiveId:string;exportVersion:number;templateId:string;templateSnapshot:PosterTemplate;templateVersion:string;contentHash:string;draft:Record<string,unknown>;originalRefs:string[];assets:{png?:LifecycleAsset;psd?:LifecycleAsset};archivedAt:string;archivedBy:string;beerSnapshotHash:string;pricingVersion:number};
export type LifecyclePlan={
 id:string;version:number;pricingVersion:number;purchaseId:string;beerId:string;purchaseVersion:string;supplierVersion:number;
 purchaseSnapshot:Purchase;pricing:PricingPreview;cup:{pricingCupId:StoreCupId;catalogCupId:string;catalogCupName:string};
 beerConfirmation:null|{beerId:string;snapshot:Beer;snapshotHash:string;sourceHash?:string;confirmedAt:string;confirmedBy:string};
 poster:LifecyclePoster|null;createdAt:string;createdBy:string;updatedAt:string;updatedBy:string;
 validity?:{purchaseCurrent:boolean;beerCurrent:boolean;cupCurrent:boolean};posterArchives?:LifecyclePoster[];
};
export type LifecycleSource={arrival?:PreparationArrivalProjection;purchaseId:string;beerId:string;beerVersion:string;purchaseVersion:string;supplierVersion:number;purchaseCost:string;liters:number;containerId:string|null;beerName:string};
export type LifecycleResponse={plans:LifecyclePlan[];cups:{id:string;name:string}[];revision:number;sources:LifecycleSource[];orderGroups:PurchaseOrderGroup[];ruleSet:PricingRuleSet};
