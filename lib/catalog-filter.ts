export type ColumnFilter={mode:'contains'|'equals'|'empty'|'filled';value:string};
export type ColumnFilters=Record<number,ColumnFilter>;
export function matchesCatalogFilters(row:{values:string[];referenceLabels?:Record<string,string>},filters:ColumnFilters){
 return Object.entries(filters).every(([key,filter])=>{
  const field=Number(key),raw=(row.values[field]||'').trim(),tag=(row.referenceLabels?.[key]||'').trim();
  if(filter.mode==='empty')return !raw&&!tag;
  if(filter.mode==='filled')return !!raw||!!tag;
  const value=filter.value.trim().toLocaleLowerCase();if(!value)return true;
  if(filter.mode==='equals')return raw.toLocaleLowerCase()===value||tag.toLocaleLowerCase()===value;
  return (raw+' '+tag).toLocaleLowerCase().includes(value);
 });
}
