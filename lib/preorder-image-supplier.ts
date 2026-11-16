/** A recognized document name is only a hint; IDs always come from visible active masters. */
export type PreorderImageSupplierMatch = {
  kind:'empty'|'matched'|'unmatched'|'ambiguous';
  name:string;
  supplierId?:string;
};
type SupplierOption={_id:string;name:string;status:string};
const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase();

export function matchPreorderImageSupplier(name:string,suppliers:SupplierOption[]):PreorderImageSupplierMatch {
  const display=typeof name==='string'?name.trim():'';
  if(!display||display.length>200||/[\u0000-\u001f\u007f]/.test(display))return {kind:'empty',name:''};
  const normalized=normalize(display);
  const matches=suppliers.filter(supplier=>supplier.status==='active'&&normalize(supplier.name)===normalized);
  if(matches.length===1)return {kind:'matched',name:display,supplierId:matches[0]._id};
  return {kind:matches.length?'ambiguous':'unmatched',name:display};
}
