/** In-memory UI draft only. It deliberately contains no executable proposal. */
export type ReceiptDraftFacts={source?:'purchase'|'direct';purchaseId?:string;beerName?:string;actualCount?:number;liters?:number};
export type ReceiptDraftMemory<Conversation>={conversation:Conversation;text:string;count:string;liters:string};

/** Rebuild a fresh description when the signed conversation can no longer continue.
 * Identity and permissions are resolved again by the existing server route.
 * Missing/invalid values stay missing; order quantity never becomes actual receipt.
 */
export function receiptDraftRecoveryText(receipt:ReceiptDraftFacts,count:string,liters:string){
 const facts=['重新核对实际收货'];
 if(receipt.source==='purchase')facts.push(receipt.purchaseId?`选择已有采购 ${receipt.purchaseId} 收货`:'关联采购收货');
 else if(receipt.source==='direct')facts.push('直接入库');
 if(receipt.beerName)facts.push(`确认酒款 ${receipt.beerName}`);
 const actual=count.trim()?Number(count):undefined,capacity=liters.trim()?Number(liters):undefined;
 if(actual!==undefined&&Number.isInteger(actual)&&actual>=1&&actual<=100)facts.push(`本次实际收到${actual}桶`);
 if(capacity!==undefined&&Number.isFinite(capacity)&&capacity>0&&capacity<=1000)facts.push(`每桶容量${capacity}升`);
 return facts.join('，');
}

export function receiptConversationUsable(conversation:{token:string;expiresAt:number}|null|undefined,now=Date.now()){
 return !!conversation?.token&&conversation.expiresAt>now;
}
