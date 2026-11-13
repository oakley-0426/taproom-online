export type SupplierNotificationReadState={through?:{cursor:string;readAt:string};entries:{id:string;at:string}[]};
/** Read holes are bounded; a contiguous cursor retains older reads without an ever-growing ID list. */
export function compactSupplierNotificationReads(rows:{id:string;cursor:string;readAt:string|null}[],current:SupplierNotificationReadState|undefined,selectedIds:readonly string[],at:string):SupplierNotificationReadState|null{
 const entries=new Map((current?.entries||[]).map(entry=>[entry.id,entry.at]));for(const row of rows)if(selectedIds.includes(row.id)&&!row.readAt)entries.set(row.id,at);let through=current?.through;
 for(const row of rows){if(through?.cursor&&row.cursor<=through.cursor)continue;if(!entries.has(row.id))break;through={cursor:row.cursor,readAt:entries.get(row.id)!};entries.delete(row.id);}
 if(entries.size>512)return null;return {...(through?{through}:{}),entries:[...entries].map(([id,at])=>({id,at}))};
}
