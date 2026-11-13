export type SuggestibleOrder={id:string;number:string;lines:{purchaseId:string;beerId:string;beerName:string}[]};
export type AssistantOrderSuggestion<T extends SuggestibleOrder=SuggestibleOrder>={order:T;purchaseId?:string;reason:'purchase'|'order'|'beer'};
const normalized=(value:string)=>value.normalize('NFKC').replace(/\s+/g,'').toLocaleLowerCase('zh-CN');
const escaped=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function referenceIn(text:string,reference:string){
 const key=normalized(reference);
 // Short numeric labels can also be a capacity or count; they do not identify an order.
 return key.length>=3&&new RegExp(`(^|[^a-z0-9])${escaped(key)}($|[^a-z0-9])`,'u').test(text);
}
/** Suggestions only use orders already visible to this actor and never select or mutate them. */
export function assistantOrderSuggestions<T extends SuggestibleOrder>(orders:T[],requestText:string,suggestedPurchaseId?:string|null):AssistantOrderSuggestion<T>[] {
 const text=normalized(requestText.trim().slice(0,6000));
 if(!text&&!suggestedPurchaseId)return [];
 // An explicit independent intake or refusal to associate an order takes
 // precedence over names/IDs appearing inside that same instruction.
 if(/(?:直接|独立)入库|(?:不(?:用|要|必)?|无需|无须)(?:再)?(?:关联|按|走|使用)(?:这张|这笔|本张|本笔|当前|原有|已有|任何|原|这|该)?(?:订购单|采购单|订单|订购|采购)/u.test(text))return [];
 const purchase=orders.flatMap(order=>order.lines.filter(line=>line.purchaseId===suggestedPurchaseId||!!text&&referenceIn(text,line.purchaseId)).map(line=>({order,purchaseId:line.purchaseId,reason:'purchase' as const})));
 if(purchase.length)return orders.flatMap(order=>{const matches=purchase.filter(item=>item.order.id===order.id);return matches.length?[matches.length===1?matches[0]:{order,reason:'order' as const}]:[];});
 const byOrder=orders.filter(order=>referenceIn(text,order.number)||referenceIn(text,order.id)).map(order=>({order,reason:'order' as const}));
 if(byOrder.length)return byOrder;
 const hasTask=/(?:办理|处理|订购|采购|收货|到货|实收|测价|算价|定价|杯型|海报|补价|准备|资料|付款|查询|查看|进度|上枪|下枪|到.{0,8}[桶升])/u.test(text);
 if(!hasTask)return [];
 return orders.flatMap(order=>{
  const matches=order.lines.filter(line=>{const name=normalized(line.beerName);return name.length>=2&&text.includes(name);});
  return matches.length?[{order,...(matches.length===1?{purchaseId:matches[0].purchaseId}:{}),reason:'beer' as const}]:[];
 });
}

/** Opening an order keeps an in-progress demand; only an empty form gets a starter. */
export function assistantOrderTaskText(requestText:string,order:SuggestibleOrder):string {
 return requestText.trim()?requestText:`请逐款列出订购单 ${order.number} 的全部 ${order.lines.length} 款酒的准备状态与待办，逐款列出动作、参数和缺项。`;
}
