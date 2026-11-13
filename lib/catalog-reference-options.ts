import type {CatalogRow} from './catalog';

// Creation responses carry both identity and display name. They must be applied
// together before React has rendered the updated option list.
export function referenceOptionPatch(row:CatalogRow,field:9|10,id:string,name:string){
 return {...(field===9?{supplierId:id}:{cupId:id}),values:row.values.map((value,index)=>index===field?name:value)};
}
