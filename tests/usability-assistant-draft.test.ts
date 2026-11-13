import assert from 'node:assert/strict';
import {receiptConversationUsable,receiptDraftRecoveryText} from '../lib/assistant-receipt-draft';

const purchase=receiptDraftRecoveryText({source:'purchase',purchaseId:'P-SYNTH-A',beerName:'同名测试酒',actualCount:99,liters:50},'2','20');
assert.match(purchase,/选择已有采购 P-SYNTH-A 收货/);
assert.match(purchase,/本次实际收到2桶/);
assert.match(purchase,/每桶容量20升/);
assert(!purchase.includes('99')&&!purchase.includes('50'));
const incomplete=receiptDraftRecoveryText({beerName:'合成酒',actualCount:99,liters:20},'','');
assert(!incomplete.includes('直接入库')&&!incomplete.includes('桶')&&!incomplete.includes('20'));
for(const count of ['0','-1','2.5','101','Infinity','NaN'])assert(!receiptDraftRecoveryText({source:'direct'},count,'').includes('桶'));
for(const liters of ['0','-1','1001','Infinity','NaN'])assert(!receiptDraftRecoveryText({},'',liters).includes('容量'));
assert.match(receiptDraftRecoveryText({source:'direct',beerName:'合成酒'},'3','0.33'),/直接入库，确认酒款 合成酒，本次实际收到3桶，每桶容量0.33升/);
assert(receiptConversationUsable({token:'signed-draft',expiresAt:1001},1000));
assert(!receiptConversationUsable({token:'signed-draft',expiresAt:1000},1000));
assert(!receiptConversationUsable({token:'',expiresAt:1001},1000));
assert(!receiptConversationUsable(null,1000));
console.log('assistant draft recovery: source/identity/facts retained, missing facts and expired credentials rejected');
