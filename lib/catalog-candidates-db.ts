import type {ClientSession,Db} from 'mongodb';
/** Hidden catalog rows retain their shared masters for historical business references. */
export async function hiddenCatalogBeerIds(db:Db,session?:ClientSession){
 const rows=await db.collection('catalog_hidden_beers').find({},{session,projection:{_id:1}}).toArray();return new Set(rows.map(row=>String(row._id)));
}
export async function visibleCatalogBeerCandidates<T extends {id:string}>(db:Db,beers:T[],session?:ClientSession){
 const hidden=await hiddenCatalogBeerIds(db,session);return beers.filter(beer=>!hidden.has(beer.id));
}
export async function catalogBeerCandidateAvailable(db:Db,id:string,session?:ClientSession){
 return !await db.collection('catalog_hidden_beers').findOne({_id:id as any},{session,projection:{_id:1}});
}
