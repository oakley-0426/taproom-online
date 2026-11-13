import {optionalBeerBoard} from './beer-board';
import type {NameEvidence} from './catalog-identity';
import {catalogSourceUrl} from './catalog-source-url';
import {validCatalogNameAdoptions} from './catalog-name-adoption';
import {mergeDraftResearch,type SearchDraftRow} from './catalog-search-draft';
import type {SearchOutcome} from './catalog-search';
import {catalogFields, operationalFields,linkChangedCatalogPurchasePrices,mergeCatalogPurchasePriceDraft,type CatalogRow} from './catalog';

export type DraftField = `value:${number}` | 'beerId' | 'supplierId' | 'cupId' | 'quantity' | 'brewery' | 'breweryEnglishName' | 'style' | 'origin' | 'styleLabel' | 'originLabel' | 'ibu' | 'tags' | 'board' | `label:${19 | 20}`;
export type DraftConflict = {field: DraftField; local: string | number; server: string | number};
export type EditableCatalogRow = SearchDraftRow & {
 dirty?: boolean; fresh?: boolean; createBeer?: boolean; reason?: string;
 linkedBeerId?: string; draftBase?: CatalogRow | null; draftConflicts?: DraftConflict[]; serverMissing?: boolean;
};
export type CatalogDraft = {format: 'taproom-catalog-draft-v1'; userId: string; savedAt: string; revision: number; rows: EditableCatalogRow[]};
export type StoredCatalogDraft = {key: string; raw: string; draft: CatalogDraft};
const metaFields = ['beerId', 'supplierId', 'cupId', 'quantity', 'brewery', 'breweryEnglishName', 'style', 'origin', 'styleLabel', 'originLabel','ibu','tags','board'] as const;
const editableFields: DraftField[] = [
 ...catalogFields.flatMap((_, i): DraftField[] => operationalFields.includes(i) ? [] : [`value:${i}`]), ...metaFields, 'label:19', 'label:20',
];
export const draftPrefix = (userId: string) => `taproom:catalog-draft:v1:${encodeURIComponent(userId)}:`;
export function draftFieldLabel(field: DraftField) {
 return field.startsWith('label:') ? catalogFields[Number(field.slice(6))] + '资料标签' : field.startsWith('value:') ? catalogFields[Number(field.slice(6))] : ({beerId: '关联酒款', supplierId: '关联供应商', cupId: '关联杯型', quantity: '订购数量', brewery: '酒厂', breweryEnglishName: '英文酒厂／品牌', style: '酒型', origin: '产地分类', styleLabel: '酒型名称', originLabel: '产地名称',board:'所属酒板',ibu:'苦度 IBU',tags:'门店风味标签'} as Record<string, string>)[field];
}
function value(row: CatalogRow, field: DraftField): string | number {
 if(field==='tags')return JSON.stringify(row.tags||[]);
 return field.startsWith('label:') ? row.referenceLabels?.[field.slice(6)] || '' : field.startsWith('value:') ? row.values[Number(field.slice(6))] : (row as any)[field] ?? '';
}
function put(row: EditableCatalogRow, field: DraftField, next: string | number) {
 if (field.startsWith('label:')) row.referenceLabels = {...row.referenceLabels, [field.slice(6)]: String(next)};
 else if (field.startsWith('value:')) row.values[Number(field.slice(6))] = String(next);
 else if(field==='tags')row.tags=JSON.parse(String(next));
 else if (field === 'quantity') row.quantity = typeof next === 'number' ? next : undefined;
 else (row as any)[field] = String(next);
}
export function draftBase(row: CatalogRow): CatalogRow {
 const base: CatalogRow = {id: row.id, version: row.version, values: [...row.values]};
 for (const field of metaFields) if (row[field] !== undefined) (base as any)[field] = field==='tags'?[...(row.tags||[])]:row[field];
 if (row.referenceLabels) base.referenceLabels = {...row.referenceLabels};
 return base;
}
export function editCatalogRow(row: EditableCatalogRow, patch: Partial<EditableCatalogRow>): EditableCatalogRow {
 const next={...row, ...patch,...(patch.values?{values:linkChangedCatalogPurchasePrices(patch.values,row.values)}:{}), dirty: true, draftBase: row.draftBase === undefined ? row.fresh ? null : draftBase(row) : row.draftBase};
 if(row.draftConflicts)next.draftConflicts=row.draftConflicts.map(conflict=>({...conflict,local:value(next,conflict.field)})).filter(conflict=>conflict.local!==conflict.server);
 return next;
}

function committedNameAdoptions(server:CatalogRow,local:EditableCatalogRow){
 const pending=local.nameAdoptions;if(!pending)return true;
 if(server.version<=local.version)return false;
 const persisted=server as CatalogRow&{reason?:string;nameSource?:{searchDraftKey?:string;savedDraftId?:string;rowId?:string;version?:number}};
 if(local.reason!==undefined&&persisted.reason!==local.reason)return false;
 const source=persisted.nameSource;
 if(pending.source.kind==='draft'?source?.searchDraftKey!==pending.source.draftKey:pending.source.kind==='saved-draft'?source?.savedDraftId!==pending.source.draftId:source?.rowId!==pending.source.rowId||source?.version!==pending.source.version)return false;
 return pending.selections.every(selection=>{
  const choice=local.review?.nameEvidence?.[selection.index];if(!choice||choice.field!==selection.field)return false;
  const final=selection.field==='beerName'?local.values[0]:selection.field==='beerEnglishName'?local.values[5]:local[selection.field]||'';
  return server.review?.applied?.some(item=>item.rowVersion===server.version&&item.nameField===selection.field&&item.sourceValue===choice.value&&item.sourceUrl===choice.url&&item.value===final);
 });
}

// Merge editable fields separately. Inventory projections always come from the server.
export function mergeCatalogDrafts(serverRows: CatalogRow[], localRows: EditableCatalogRow[]): EditableCatalogRow[] {
 const locals = new Map(localRows.filter(row => row.dirty).map(row => [row.id, {...row,values:row.draftBase?linkChangedCatalogPurchasePrices(row.values,row.draftBase.values):row.fresh?linkChangedCatalogPurchasePrices(row.values,Array(30).fill('')):[...row.values]}]));
 const merged = serverRows.map(server => {
  const local = locals.get(server.id); locals.delete(server.id);
  if (!local) return server;
  const base = local.draftBase ?? null;
  // A save may have committed immediately before the browser closed.
  const comparable = editableFields.filter(field => !(local.createBeer && field === 'beerId'));
  if (comparable.every(field => value(local, field) === value(server, field)) && (!local.createBeer || !!server.beerId) && (!local.searchDraftKey || server.version > local.version) && (!local.reason || server.version > local.version) && committedNameAdoptions(server,local)) return server;
  const row: EditableCatalogRow = {...server, ...researchMetadata(local), linkedBeerId: server.beerId, values: [...server.values], autoSearch: local.autoSearch, status: local.status, reason: local.reason, createBeer: !server.beerId && local.createBeer, dirty: true, fresh: false, draftBase: draftBase(server), draftConflicts: []};
  for (const field of editableFields) {
   const mine = value(local, field), latest = value(server, field), before = base ? value(base, field) : '';
   const unresolved = local.draftConflicts?.some(conflict => conflict.field === field);
   if (mine === latest) continue;
   if (!unresolved && base && mine === before) continue;
   if (field === 'beerId' && local.createBeer && server.beerId && !base) continue;
   put(row, field, mine);
   if (unresolved || !base || latest !== before) row.draftConflicts!.push({field, local: mine, server: latest});
  }
  const priceMerge=mergeCatalogPurchasePriceDraft(server.values,local.values,base?.values||null),unresolvedPrice=local.draftConflicts?.some(item=>['value:15','value:25'].includes(item.field));
  row.draftConflicts=row.draftConflicts!.filter(item=>!['value:15','value:25'].includes(item.field));
  for(const index of [15,25]){row.values[index]=priceMerge.values[index];if((priceMerge.conflict||unresolvedPrice)&&row.values[index]!==server.values[index])row.draftConflicts.push({field:`value:${index}`,local:row.values[index],server:server.values[index]});}
  row.dirty = !!row.createBeer || !!local.reason || !!local.nameAdoptions || !!local.searchDraftKey && local.searchDraftKey !== (server as EditableCatalogRow).searchDraftKey || editableFields.some(field => value(row, field) !== value(server, field));
  return row;
 });
 for (const local of locals.values()) {
  const row = {...local, values: [...local.values], serverMissing: !local.fresh};
  delete row.catalogInventory;
  for (const i of operationalFields) row.values[i] = '';
  merged.push(row);
 }
 return merged;
}
export function resolveDraftConflict(row: EditableCatalogRow, field: DraftField, use: 'local' | 'server') {
 const conflict = row.draftConflicts?.find(item => item.field === field);
 if (!conflict) return row;
 // Existing persisted links cannot be rebound by the API.
 if (field === 'beerId' && conflict.server && use === 'local') return row;
 if(field==='value:15'||field==='value:25'){const source=use==='server'&&row.draftBase?row.draftBase.values:row.values,next={...row,values:[...row.values],draftConflicts:row.draftConflicts!.filter(item=>!['value:15','value:25'].includes(item.field))};for(const index of [15,25])next.values[index]=source[index];return next;}
 const groups:DraftField[][]=[['origin','originLabel','value:4'],['style','styleLabel'],['supplierId','value:9'],['cupId','value:10']];
 const related=groups.find(group=>group.includes(field))??[field];
 const next = {...row, values: [...row.values], draftConflicts: row.draftConflicts!.filter(item => !related.includes(item.field))};
 for(const target of related){
  const difference=row.draftConflicts!.find(item=>item.field===target);
  const selected=difference?(use==='local'?difference.local:difference.server):use==='server'&&row.draftBase?value(row.draftBase,target):value(row,target);
  put(next,target,selected);
 }
 return next;
}
function researchMetadata(row: EditableCatalogRow): Partial<EditableCatalogRow> {
 return {sources: row.sources, mediaCandidates: row.mediaCandidates, review: row.review, searchPro: row.searchPro,
  searchDraftKey: row.searchDraftKey, searchFilled: row.searchFilled && {...row.searchFilled}, searchBrewery: row.searchBrewery, searchBreweryEnglishName:row.searchBreweryEnglishName,
  nameAdoptions:row.nameAdoptions&&{source:{...row.nameAdoptions.source},selections:row.nameAdoptions.selections.map(selection=>({...selection}))}};
}
function validResearch(row: EditableCatalogRow) {
 const str = (v: unknown) => typeof v === 'string';
 const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
 const list = (v: unknown, check: (v: any) => boolean) => v === undefined || Array.isArray(v) && v.every(item => record(item) && check(item));
 const image = (v: any) => [6,7,8].includes(v.field) && str(v.url) && str(v.sourceUrl) && str(v.label) && ['brewery-logo','product-art','product-photo','poster'].includes(v.kind) && v.status === 'needs_review';
 return (row.searchDraftKey === undefined || str(row.searchDraftKey)) && (row.searchBrewery === undefined || str(row.searchBrewery)) && (row.searchBreweryEnglishName === undefined || str(row.searchBreweryEnglishName))
  && (row.searchFilled === undefined || record(row.searchFilled) && Object.entries(row.searchFilled).every(([k,v]) => /^\d+$/.test(k) && Number(k) < 30 && str(v)))
  && list(row.sources, v => str(v.label) && str(v.url)) && list(row.mediaCandidates, image)
  && (row.searchPro === undefined || record(row.searchPro) && str(row.searchPro.version) && str(row.searchPro.requestId) && Array.isArray(row.searchPro.pages) && list(row.searchPro.pages, v => str(v.url) && str(v.label) && str(v.snippet) && Array.isArray(v.images) && list(v.images, p => str(p.url) && str(p.caption))))
  && (row.review === undefined || record(row.review) && str(row.review.identity) && str(row.review.warning) && Array.isArray(row.review.evidence) && list(row.review.evidence, v => Number.isInteger(v.field) && v.field >= 0 && v.field < 30 && str(v.value) && str(v.url) && str(v.quote) && ['needs_review','conflict','rejected'].includes(v.state) && list(v.citations, c => str(c.url) && str(c.quote))) && list(row.review.images, image) && list(row.review.nameEvidence, v => ['beerName','beerEnglishName','brewery','breweryEnglishName'].includes(v.field) && str(v.value) && v.value.length<=500 && str(v.url) && str(v.quote)));
}
function parseRow(input: unknown): EditableCatalogRow | null {
 if (!input || typeof input !== 'object') return null;
 const row = input as EditableCatalogRow;
 if (typeof row.id !== 'string' || !row.id || row.id.length > 150 || !Number.isSafeInteger(row.version) || row.version < 0 || !Array.isArray(row.values) || row.values.length !== 30 || row.values.some(v => typeof v !== 'string' || v.length > 4000)) return null;
 for (const field of metaFields) if (row[field] != null && (field==='tags'?!Array.isArray(row.tags)||row.tags.some(tag=>!['果泥','酸','偏酸','偏甜'].includes(tag)):field === 'quantity' ? !Number.isInteger(row.quantity) || row.quantity! < 1 || row.quantity! > 10000 : typeof row[field] !== 'string' || String(row[field]).length > 4000)) return null;
 try{optionalBeerBoard(row.board);}catch{return null;}
 if (row.reason !== undefined && (typeof row.reason !== 'string' || row.reason.length > 500)) return null;
 if (row.referenceLabels && (typeof row.referenceLabels !== 'object' || Object.entries(row.referenceLabels).some(([k,v]) => !['19','20'].includes(k) || typeof v !== 'string' || v.length > 100))) return null;
 if (!validResearch(row)||row.nameAdoptions!==undefined&&!validCatalogNameAdoptions(row.nameAdoptions)) return null;
 const safe = {...draftBase(row), ...researchMetadata(row), status: typeof row.status === 'string' ? row.status : undefined, linkedBeerId: typeof row.linkedBeerId === 'string' ? row.linkedBeerId : undefined, autoSearch: false, searchComposing: false} as EditableCatalogRow;
 safe.dirty = true; safe.fresh = row.fresh === true; safe.createBeer = row.createBeer === true; safe.reason = row.reason;
 if (row.draftBase === null) safe.draftBase = null;
 else if (row.draftBase) {
  const base = parseRow({...row.draftBase, draftBase: undefined}); if (!base || base.id !== row.id) return null;
  safe.draftBase = draftBase(base);
 }
 if (row.draftConflicts !== undefined) {
  if (!Array.isArray(row.draftConflicts) || row.draftConflicts.some(c => !editableFields.includes(c.field) || !['string', 'number'].includes(typeof c.local) || !['string', 'number'].includes(typeof c.server))) return null;
  safe.draftConflicts = row.draftConflicts.map(c => ({field: c.field, local: c.local, server: c.server}));
 }
 return safe;
}
export function decodeCatalogDraft(raw: string, userId: string): CatalogDraft | null {
 try {
  const input = JSON.parse(raw) as CatalogDraft;
  if (input.format !== 'taproom-catalog-draft-v1' || input.userId !== userId || !Number.isFinite(Date.parse(input.savedAt)) || !Number.isSafeInteger(input.revision) || input.revision < 0 || !Array.isArray(input.rows) || input.rows.length > 2000) return null;
  const rows = input.rows.map(parseRow); if (rows.some(row => !row)) return null;
  if (new Set(rows.map(row => row!.id)).size !== rows.length) return null;
  return {...input, rows: rows as EditableCatalogRow[]};
 } catch { return null; }
}
export function encodeCatalogDraft(userId: string, rows: EditableCatalogRow[], revision: number): string {
 return JSON.stringify({format: 'taproom-catalog-draft-v1', userId, revision, savedAt: new Date().toISOString(), rows: rows.filter(row => row.dirty).map(row=>{const {catalogInventory,...personal}=row;return personal;})} satisfies CatalogDraft);
}

/** Explicit source choice replaces one editor field and never writes a master. */
export function applyCatalogNameEvidence(row:EditableCatalogRow,choice:NameEvidence,acknowledged=false):EditableCatalogRow|null{
 if(!catalogSourceUrl(choice.url)||!choice.quote.trim()||!choice.value.trim()||choice.value.length>500||!row.review?.nameEvidence?.some(item=>item.field===choice.field&&item.value===choice.value&&item.url===choice.url&&item.quote===choice.quote))return null;
 const field=choice.field==='beerName'?0:choice.field==='beerEnglishName'?5:undefined,searchFilled={...row.searchFilled};if(field!==undefined)delete searchFilled[field];
 if(row.review?.identity!=='matched'&&!acknowledged)return null;
 const source=row.nameAdoptions?.source||(row.searchDraftKey?{kind:'draft' as const,draftKey:row.searchDraftKey}:{kind:'row' as const,rowId:row.id,version:row.version});
 const selection={field:choice.field,index:row.review!.nameEvidence!.findIndex(item=>item.field===choice.field&&item.value===choice.value&&item.url===choice.url&&item.quote===choice.quote),acknowledged:row.review?.identity==='matched'||acknowledged};
 const nameAdoptions={source,selections:[...(row.nameAdoptions?.selections||[]).filter(item=>item.field!==choice.field),selection]};
 return editCatalogRow(row,{...(field!==undefined?{values:row.values.map((value,index)=>index===field?choice.value:value)}:{[choice.field]:choice.value}),nameAdoptions,searchFilled,autoSearch:false,...(choice.field==='beerName'?{searchDraftKey:undefined}:{}),...(choice.field==='brewery'?{searchBrewery:undefined}:{}),...(choice.field==='breweryEnglishName'?{searchBreweryEnglishName:undefined}:{})});
}

/** Restoring a personal server cache stages evidence; it preserves all current input. */
export function restoreSavedCatalogResearch(row:EditableCatalogRow,outcome:SearchOutcome,draftId:string):EditableCatalogRow|null{
 if(!/^[a-f0-9]{64}$/.test(draftId)||!Array.isArray(outcome?.values)||outcome.values.length!==30||outcome.values.some(value=>typeof value!=='string'))return null;
 const staged=mergeDraftResearch(row,outcome,'restoring-cache');
 return editCatalogRow(row,{sources:staged.sources,mediaCandidates:staged.mediaCandidates,review:staged.review,searchPro:staged.searchPro,
  searchDraftKey:undefined,searchFilled:{},searchBrewery:undefined,searchBreweryEnglishName:undefined,autoSearch:false,
  nameAdoptions:{source:{kind:'saved-draft',draftId},selections:[]}});
}
