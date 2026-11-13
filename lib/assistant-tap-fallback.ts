import type {TapProposal} from './tap-control';

/** UI projection only: execution keeps the original tap API and signed token. */
export function assistantTapFallback(proposal:TapProposal){
 if(!proposal||!['mount','finish','temporary','abnormal'].includes(proposal.action)||typeof proposal.token!=='string'||typeof proposal.kegId!=='string'||!Number.isInteger(proposal.revision)||!Number.isFinite(proposal.expiresAt))throw Error('上下枪预览无效，请重新核对。');
 return {id:proposal.id,token:proposal.token,revision:proposal.revision,expiresAt:proposal.expiresAt,tapRule:true,tool:proposal.action==='mount'?'mount_keg':'tap_'+proposal.action,summary:`${proposal.label}：${proposal.beerName} · ${proposal.kegId} · ${proposal.slot||'待安排销售位'}${proposal.automaticTap?'':' · '+proposal.tap+'号酒头'}`,impact:proposal.impact,target:{beerName:proposal.beerName,kegId:proposal.kegId,...(proposal.automaticTap?{}:{tap:proposal.tap}),slot:proposal.slot,currentStatus:proposal.currentStatus,nextStatus:proposal.nextStatus},command:{type:proposal.action,payload:{kegId:proposal.kegId,...(proposal.automaticTap?{automaticTap:true}:{})}},...(proposal.action==='mount'?{confirmation:{kind:'physical_connection' as const,kegId:proposal.kegId}}:{})};
}
