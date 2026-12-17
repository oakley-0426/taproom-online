import {readStoreWithRelated} from '../db/store';
import {buildOverview,overviewRange} from './overview';
import {readSalesSource} from './youzan-sales-source';

export async function readOverview(userId:string,query:URLSearchParams) {
  const now=Date.now(),period=overviewRange(query,now);
  const {state,related}=await readStoreWithRelated(userId,(db,session,{state})=>
    readSalesSource(db,session,state.sessions,period.first,now));
  return buildOverview({state,now,...related},period);
}
