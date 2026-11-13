import {catalogSearchState} from '@/lib/catalog-search-state';
import type {CatalogRow} from '@/lib/catalog';
export default function CatalogResearchResultStatus({row}:{row:CatalogRow}){
 const state=catalogSearchState(row);
 return <div className="catalog-review-hint" role="status" data-search-state={state.kind}><strong>{state.label}</strong><p>{state.message}</p><small>{state.timeLabel}</small></div>;
}
