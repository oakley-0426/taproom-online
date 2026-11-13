import {AssistantToolError,parseAssistantIntent,type AssistantContext} from './system-assistant-tools';
import {prepareAssistantReceipt,type ReceiptDraft,type ReceiptPreparation,type ReceiptSelection} from './system-assistant-receipt';

export type ReceiptClarificationMemory=Pick<ReceiptPreparation,'draft'|'receipt'|'choices'|'summary'>;
/** Keep explicit user receipt facts when the model asks which order to use.
 * This projection deliberately cannot return an executable intent or proposal.
 */
export function receiptClarificationMemory(text:string,turns:string[],context:AssistantContext,prior?:ReceiptDraft,selection?:ReceiptSelection):ReceiptClarificationMemory|undefined{
 if(!context.permissions.includes('inventory.receive')||!prior&&!/(?:实收|收到|到了|到货了)/.test(text))return;
 try{
  // A clarification is still a new user turn. Revalidate signed draft facts
  // so a denied quantity cannot survive in the UI or the next conversation.
  const prepared=prepareAssistantReceipt({tool:'prepare_receipt',args:{}},prior,context,{turns,selection});
  if(!prior&&prepared.draft.count===undefined)return;
  const {draft,receipt,choices,summary}=prepared;
  return {draft,receipt,choices,summary};
 }catch(error){if(error instanceof AssistantToolError&&error.code==='FORBIDDEN')return;throw error;}
}


/** Preserve one validated receipt operation as data for the next turn, never as execution authority. */
export function singleReceiptOperationMemory(intent:unknown,context:AssistantContext,{turns,prior,selection}:{turns:string[];prior?:ReceiptDraft;selection?:ReceiptSelection}):ReceiptClarificationMemory|undefined{
 if(!context.permissions.includes('inventory.receive'))return;
 const parsed=parseAssistantIntent(intent);if(parsed.tool!=='plan_operations')return;
 const operations=parsed.args.operations as Record<string,unknown>[];
 if(operations.length!==1||operations[0].action!=='receive')return;
 const operation=operations[0],fields=['beer','purchase','source','count','liters','purchasePrice','produced','expires','arrived','batch'] as const;
 // Slot, tap, reason, sameBeer and wholeOrder carry semantics a receipt draft cannot retain.
 if(Object.keys(operation).some(key=>key!=='action'&&!(fields as readonly string[]).includes(key)))return;
 const args=Object.fromEntries(fields.filter(key=>Object.hasOwn(operation,key)).map(key=>[key,operation[key]]));
 try{
  // Recompute from user turns and authoritative objects. Model fields and wholeOrder do not grant new facts.
  const prepared=prepareAssistantReceipt({tool:'prepare_receipt',args},prior,context,{turns,selection});
  const {draft,receipt,choices,summary}=prepared;
  return {draft,receipt,choices,summary};
 }catch(error){if(error instanceof AssistantToolError&&error.code==='FORBIDDEN')return;throw error;}
}
