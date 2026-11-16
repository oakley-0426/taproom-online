/** The canonical sales-position board. Invalid/repeated slot IDs never enter an editor. */
export function validSalesSlot(value:unknown):value is string {
 return typeof value==='string'&&/^[ABCD][1-5]$/.test(value);
}
export function salesBoardHref(slotId?:unknown){
 const query=new URLSearchParams({view:'boards'});
 if(validSalesSlot(slotId))query.set('slotId',slotId);
 return '/?'+query.toString();
}
