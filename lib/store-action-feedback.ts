export type StoreActionFailure={kind:'rejected'|'unknown';message:string};

/** Only the server can prove that a request stopped before any write attempt. */
export function storeActionFailure(data:unknown):StoreActionFailure {
 const value=data as {executionStatus?:unknown;message?:unknown}|null;
 return {kind:value?.executionStatus==='rejected'?'rejected':'unknown',message:typeof value?.message==='string'?value.message:'未取得可核对的保存结果，请核对原操作。'};
}

export function nextBusinessDayDefault(previous:string,today:string){return today>previous?today:'';}

export function dayAfter(day:string){const date=new Date(day+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+1);return date.toISOString().slice(0,10);}
