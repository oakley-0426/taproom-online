'use client';
import {Input} from '@/components/ui/input';
import {dayOf,type Store} from '@/lib/domain';
import {purchaseCorrection,type PurchaseCorrection} from '@/lib/purchase-correction';
export type PurchaseCorrectionDraft=PurchaseCorrection&{localTime?:string};
export function purchaseCorrectionIssue(state:Pick<Store,'businessDay'|'closedDays'>,draft:PurchaseCorrectionDraft,allowed:boolean){
 const closed=state.closedDays.includes(draft.businessDay&&draft.occurredAt?draft.businessDay:state.businessDay);
 if((closed||draft.occurredAt)&&!allowed)return '当前账号没有历史补录权限，请联系管理员。';
 if((closed||draft.occurredAt)&&!draft.correctionReason?.trim())return '请填写本次操作的补录原因。';
 if(draft.occurredAt&&(!Number.isFinite(Date.parse(draft.occurredAt))||Date.parse(draft.occurredAt)>Date.now()))return '补录时间不能晚于现在。';
 if(draft.occurredAt&&(!draft.businessDay||draft.businessDay>dayOf(draft.occurredAt)))return '请核对归属营业日，不得晚于实际操作日期。';
 return '';
}
export function correctionPayload(draft:PurchaseCorrectionDraft){return purchaseCorrection(draft as Record<string,unknown>);}
export default function PurchaseCorrectionFields({state,value,onChange,allowed,disabled=false}:{state:Pick<Store,'businessDay'|'closedDays'>;value:PurchaseCorrectionDraft;onChange:(value:PurchaseCorrectionDraft)=>void;allowed:boolean;disabled?:boolean}){
 const closed=state.closedDays.includes(state.businessDay);
 if(!allowed)return closed?<p className="info-box" role="status">营业已结束，补录需要历史补录权限，请联系管理员。</p>:null;
 return <details className="correction" open={closed||undefined}><summary>{closed?'营业已结束，请填写补录原因':'补录先前操作（可选）'}</summary><label>实际操作时间<Input aria-label="实际操作时间" type="datetime-local" value={value.localTime||''} disabled={disabled} onChange={event=>{const localTime=event.target.value;onChange({...value,localTime,occurredAt:localTime?new Date(localTime).toISOString():'',businessDay:localTime?(value.businessDay||state.businessDay):''});}}/></label>{value.localTime&&<label>归属营业日<Input aria-label="归属营业日" type="date" required value={value.businessDay||state.businessDay} disabled={disabled} onChange={event=>onChange({...value,businessDay:event.target.value})}/></label>}<label>补录原因<Input aria-label="补录原因" required={closed||!!value.localTime} maxLength={500} value={value.correctionReason||''} disabled={disabled} onChange={event=>onChange({...value,correctionReason:event.target.value})}/></label></details>;
}
