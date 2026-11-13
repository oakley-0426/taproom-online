// Pure snapshot validation shared by storage, backups and regression checks.
import {validateSupplierFields} from './supplier-intake-contract.mjs';
export const PURCHASE_DEMAND_SCHEMA='supplier-purchase-demand.v1';
export const purchaseDemandDate=value=>value===''||typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
export const purchaseDemandPrice=value=>typeof value==='string'&&/^\d{1,9}(?:\.\d{1,2})?$/.test(value)&&Number(value)>0;
const text=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
const date=value=>value instanceof Date&&Number.isFinite(value.getTime());
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const libraryId=value=>typeof value==='string'&&/^(?:supplier-library-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|supplier-library-(?:history|import)-[a-f0-9]{64})$/.test(value);
const only=(value,allowed)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>allowed.includes(key));
const keys=['beerName','englishName','brewery','style','origin','abv','ibu','description','ingredients','productVersion','storageAdvice','packageSpec','liters'];
const optionalKeys=['quotedPrice','quoteCurrency','quoteBasis','quoteSource','untappdRating','untappdRatingCount','untappdSource','packagedDate','bestBefore','availability','labelVolume','notes'];
const fields=value=>only(value,[...keys,...optionalKeys])&&keys.every(key=>typeof value[key]==='string')&&validateSupplierFields(value,{partial:true}).ok;

/** Shape only: relation validation must also check supplier, library, actor and source ownership. */
export function validStoredPurchaseDemand(row){
 if(!only(row,['_id','schemaVersion','number','supplierId','supplierNameSnapshot','version','status','createdBy','createdAt','updatedAt','requestKey','requestFingerprint','expectedArrivalDate','notes','items','reply','replyMutation','submissionId'])||row.schemaVersion!==PURCHASE_DEMAND_SCHEMA||typeof row._id!=='string'||!/^purchase-demand-[a-f0-9]{64}$/.test(row._id)||!text(row.number,120)||!text(row.supplierId,200)||!row.supplierId||!text(row.supplierNameSnapshot,200)||!row.supplierNameSnapshot||!text(row.createdBy,200)||!row.createdBy||!date(row.createdAt)||!date(row.updatedAt)||!digest(row.requestKey)||!digest(row.requestFingerprint)||!purchaseDemandDate(row.expectedArrivalDate)||!text(row.notes,2000)||!['sent','replied'].includes(row.status)||!Number.isSafeInteger(row.version)||row.version<1||!Array.isArray(row.items)||!row.items.length||row.items.length>20)return false;
 const ids=new Set(),libraries=new Set();
 for(const item of row.items){if(!only(item,['id','libraryId','libraryVersion','count','fields'])||!/^demand-item-\d{1,2}$/.test(item.id)||ids.has(item.id)||!libraryId(item.libraryId)||libraries.has(item.libraryId)||!Number.isSafeInteger(item.libraryVersion)||item.libraryVersion<1||!Number.isSafeInteger(item.count)||item.count<1||item.count>100||!fields(item.fields))return false;ids.add(item.id);libraries.add(item.libraryId);}
 if(row.status==='sent')return row.version===1&&row.reply===undefined&&row.replyMutation===undefined&&row.submissionId===undefined;
 if(row.version!==2||!only(row.reply,['by','at','notes','items'])||!only(row.replyMutation,['key','fingerprint'])||!text(row.reply.by,200)||!row.reply.by||!date(row.reply.at)||!text(row.reply.notes,2000)||!Array.isArray(row.reply.items)||row.reply.items.length!==row.items.length||!digest(row.replyMutation?.key)||!digest(row.replyMutation?.fingerprint))return false;
 const replied=new Set();
 for(const item of row.reply.items){if(!only(item,['id','availableCount','quotedPrice','expectedArrivalDate','libraryVersion','fields']))return false;const requested=row.items.find(line=>line.id===item.id);if(!requested||replied.has(item.id)||!Number.isSafeInteger(item.availableCount)||item.availableCount<0||item.availableCount>requested.count||!(item.availableCount>0?purchaseDemandPrice(item.quotedPrice):item.quotedPrice==='')||!purchaseDemandDate(item.expectedArrivalDate)||!Number.isSafeInteger(item.libraryVersion)||item.libraryVersion<1||!fields(item.fields))return false;replied.add(item.id);}
 return row.reply.items.some(item=>item.availableCount>0)?typeof row.submissionId==='string'&&/^supplier-submission-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(row.submissionId):row.submissionId===undefined;
}
