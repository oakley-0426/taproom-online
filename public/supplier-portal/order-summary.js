/** Sum every source line using integer cents. Payment totals may cover only confirmed lines. */
export function supplierOrderQuoteTotal(items){
 if(!Array.isArray(items)||!items.length)return null;let total=0;
 for(const item of items){const price=String(item.fields?.quotedPrice??'').trim(),match=/^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(price),count=Number(item.fields?.orderedCount);if(!match||!Number.isSafeInteger(count)||count<1)return null;const cents=Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'));total+=cents*count;if(!Number.isSafeInteger(total))return null;}
 return total;
}
