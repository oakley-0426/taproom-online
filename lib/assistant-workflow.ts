type ScopedAction={tool:string;lifecycle?:{purchaseId:string;action:string};target?:unknown;receiptReview?:{purchaseId?:string};actions?:ScopedAction[];command?:{type:string;payload:Record<string,unknown>}};
/** Keep an uncertain receipt from becoming a second confirmation for the same object. */
export function assistantActionScopes(action:ScopedAction):string[]{
 if(action.command?.type==='assistantBatch'&&Array.isArray(action.command.payload.commands))return [...new Set(action.command.payload.commands.flatMap((command:{type:string;payload:Record<string,unknown>})=>assistantActionScopes({tool:command.type,command})))];
 if(action.actions?.length)return [...new Set(action.actions.flatMap(assistantActionScopes))];
 if(action.lifecycle)return [`purchase:${action.lifecycle.purchaseId}:${action.lifecycle.action}`];
 if(action.receiptReview?.purchaseId)return [`purchase:${action.receiptReview.purchaseId}:receive`];
 const target=action.command?.payload??(action.target&&typeof action.target==='object'?action.target as Record<string,unknown>:{});
 const operation=action.command?.type??({mount_keg:'mount',tap_finish:'finish',tap_temporary:'temporary',tap_abnormal:'abnormal',tap_pause:'pause',tap_resume:'resume',receive_purchase:'purchaseReceive',receive_stock:'receive'} as Record<string,string>)[action.tool]??action.tool;
 if(operation==='purchaseReceive'&&typeof target.purchaseId==='string')return [`purchase:${target.purchaseId}:receive`];
 const id=target.kegId??target.purchaseId??target.tap??target.beerId??target.id;
 return [`${operation}:${id===undefined?JSON.stringify(target):String(id)}`];
}
export function assistantConflictsWithUnknown(action:ScopedAction,unknown:ScopedAction[]):boolean {
 const scopes=new Set(unknown.flatMap(assistantActionScopes));return assistantActionScopes(action).some(scope=>scopes.has(scope));
}
