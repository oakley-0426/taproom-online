import assert from 'node:assert/strict';
import {test} from 'node:test';
import {catalogFields,catalogPurchasePriceState,linkCatalogPurchasePrice,reconcileCatalogPurchasePrices,type CatalogRow} from '../lib/catalog';
import {editCatalogRow,mergeCatalogDrafts,resolveDraftConflict,encodeCatalogDraft,decodeCatalogDraft,type EditableCatalogRow} from '../lib/catalog-drafts';
const fields=(left='',right='')=>{const values=Array(30).fill('');values[0]='合成成本别名酒款';values[15]=left;values[25]=right;values[11]='79';values[12]='66';values[13]='既有会员规则';return values;};
const row=(left='100',right='200'):CatalogRow=>({id:'synthetic',version:1,values:fields(left,right)});
test('both original headers remain; one edited alias mirrors exactly and server validates optional decimal amounts',()=>{
 assert.equal(catalogFields.length,30);assert.equal(catalogFields[15],'采购价格');assert.equal(catalogFields[25],'进店价');
 const base=fields('100','200');for(const field of [15,25]){const typed=linkCatalogPurchasePrice(base,field,'125.50'),saved=reconcileCatalogPurchasePrices(typed,base);assert.deepEqual([typed[15],typed[25]],['125.50','125.50']);assert.deepEqual([saved.values[15],saved.values[25]],['125.5','125.5']);assert.equal(saved.purchasePrice,'125.5');for(const published of [11,12,13])assert.equal(saved.values[published],base[published]);}
 const oldClient=[...base];oldClient[25]='0.00';assert.equal(reconcileCatalogPurchasePrices(oldClient,base).purchasePrice,'0');oldClient[25]='';assert.deepEqual(reconcileCatalogPurchasePrices(oldClient,base).values.slice(25,26),['']);assert.equal(reconcileCatalogPurchasePrices(oldClient,base).values[15],'');
 const conflicting=[...base];conflicting[15]='10';conflicting[25]='20';assert.throws(()=>reconcileCatalogPurchasePrices(conflicting,base),/本次修改不一致/);
 const equivalent=[...base];equivalent[15]='10';equivalent[25]='10.00';assert.equal(reconcileCatalogPurchasePrices(equivalent,base).purchasePrice,'10');
 for(const invalid of ['-1','1.001','NaN','¥100','1e2'])assert.throws(()=>reconcileCatalogPurchasePrices(linkCatalogPurchasePrice(base,15,invalid),base),/实付价/);
});
test('unmodified historical conflicts and nonnumeric notes never get silently selected or block another edit',()=>{
 for(const base of [fields('100','200'),fields('议价后结算','含运费另计'),fields(' 100 ','100')]){const incoming=[...base];incoming[27]='只补备注';const result=reconcileCatalogPurchasePrices(incoming,base);assert.equal(result.changed,false);assert.deepEqual([result.values[15],result.values[25]],[base[15],base[25]]);assert.equal(result.purchasePrice,null);assert.equal(catalogPurchasePriceState(result.values).conflict,true);}
});
test('draft round-trip preserves a chosen existing legacy value, empty price and in-progress typing with both aliases linked',()=>{
 for(const selected of ['100','','12.']){const original=row(),edited=editCatalogRow(original,{values:linkCatalogPurchasePrice(original.values,15,selected)});const decoded=decodeCatalogDraft(encodeCatalogDraft('synthetic-user',[edited],1),'synthetic-user');assert(decoded);const [restored]=mergeCatalogDrafts([original],decoded.rows);assert.deepEqual([restored.values[15],restored.values[25]],[selected,selected]);assert.deepEqual(restored.draftConflicts,[]);assert.equal(restored.dirty,true);}
 const original=row(),oldDraft:EditableCatalogRow={...original,values:[...original.values],draftBase:original,dirty:true};oldDraft.values[25]='120';const [restored]=mergeCatalogDrafts([original],[oldDraft]);assert.deepEqual([restored.values[15],restored.values[25]],['120','120']);
});
test('three-way merge resolves the cost as a pair and never restores half a selected price',()=>{
 const original=row(),local=editCatalogRow(original,{values:linkCatalogPurchasePrice(original.values,25,'100')}),server={...row('130','130'),version:2};const [merged]=mergeCatalogDrafts([server],[local]);assert.deepEqual([merged.values[15],merged.values[25]],['100','100']);assert.deepEqual(merged.draftConflicts?.map(item=>item.field),['value:15','value:25']);
 for(const choice of ['local','server'] as const){const resolved=resolveDraftConflict(merged,'value:25',choice),expected=choice==='local'?'100':'130';assert.deepEqual([resolved.values[15],resolved.values[25]],[expected,expected]);assert.equal(resolved.draftConflicts?.length,0);}
 const unrelated=editCatalogRow(original,{reason:'只补说明'}),[latest]=mergeCatalogDrafts([server],[unrelated]);assert.deepEqual([latest.values[15],latest.values[25]],['130','130']);assert.equal(latest.draftConflicts?.length,0);
 const unmodified=editCatalogRow(original,{reason:'只补说明'}),[historical]=mergeCatalogDrafts([original],[unmodified]);assert.deepEqual([historical.values[15],historical.values[25]],['100','200']);
});
