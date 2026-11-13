import {searchProQuery} from './tencent-searchpro';
// Old provider settings cannot reactivate Google/SerpApi requests.
export const catalogSearchProvider=(_kind:'text'|'images')=>'searchpro' as const;
export const catalogWebQuery=(query:string,signal?:AbortSignal,_kind:'text'|'images'='text')=>searchProQuery(query,signal);
