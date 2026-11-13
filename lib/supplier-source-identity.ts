/** Compare only a stable supplier-library reference. Names alone never establish identity. */
const normalized=(value:unknown)=>String(value??'').normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase();
export function supplierSourceIdentityMatches(library:any,fields:any){
 if(!library?.fields||!fields)return false;
 const sourceNames=[fields.beerName,fields.englishName].map(normalized).filter(Boolean),libraryNames=[library.fields.beerName,library.fields.englishName].map(normalized).filter(Boolean);
 return sourceNames.some(name=>libraryNames.includes(name))&&['brewery','liters','packageSpec','productVersion'].every(key=>normalized(library.fields[key])===normalized(fields[key]));
}
