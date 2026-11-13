import type {ClientSession,Db} from 'mongodb';

// Supplier products have their own identity and version. A beerId is only an
// optional link to the store master; it never grants ownership of that master.
export const SUPPLIER_CATALOG_COLLECTION='supplier_library';
export const CATALOG_PRODUCT_FIELDS=[
 'beerName','englishName','brewery','style','origin','abv','ibu','description',
 'ingredients','productVersion','storageAdvice','packageSpec','liters',
 'quotedPrice','quoteCurrency','quoteBasis','quoteSource','untappdRating','untappdRatingCount','untappdSource','packagedDate','bestBefore','availability','labelVolume',
] as const;

export function catalogProductFields(input:Record<string,unknown>={}){
 return Object.fromEntries(CATALOG_PRODUCT_FIELDS.map(key=>[key,typeof input[key]==='string'?input[key]:'']));
}

export async function supplierCatalogReference(db:Db,supplierId:string,id:string,session?:ClientSession){
 if(!supplierId||!id)return null;
 return db.collection(SUPPLIER_CATALOG_COLLECTION).findOne({_id:id as any,supplierId,version:{$gte:1}},{session});
}
