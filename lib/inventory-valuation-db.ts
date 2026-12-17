import {readDisplayProjection} from '../db/store';
import type {ImportedPrices} from './inventory-import-cost';
import {inventoryValuation} from './inventory-valuation';
import type {InventoryValue} from './inventory-value';

export async function readInventoryValuation(accountId:string):Promise<InventoryValue>{
  const {state,revision,related}=await readDisplayProjection(accountId,async(db,session,snapshot)=>{
    // Select only ledger imports, and do not guess if more than one is present.
    const imports=await db.collection<ImportedPrices>('feishu_bitable_snapshots')
      .find({kind:'feishu.bitable.records.search',importedToLedger:true},{session,projection:{
        _id:0,kind:1,importedToLedger:1,sourceTime:1,rowCount:1,'source.table':1,'source.at':1,
        'source.views.name':1,'source.views.viewId':1,'source.views.rows.record_id':1,
        'source.views.rows.fields.酒名':1,'source.views.rows.fields.订货规格':1,
        'source.views.rows.fields.采购价格':1,'source.views.rows.fields.整桶库存':1,
      }}).limit(2).toArray();
    return {...snapshot,related:imports.length===1?imports[0]:null};
  });
  return {accountId,revision,...inventoryValuation(state,related)};
}
