import assert from 'node:assert/strict';
import {settlementMonth,previousSettlementMonth,monthlyGenerationDue,newSettlement,settlementMoney,createSettlementApproval,approvalTransition,settlementPublicView,settlementPaymentProofIds,settlementHash} from '../lib/supplier-settlement';
import type {Purchase} from '../lib/procurement';
const p={id:'p',count:10,purchasePrice:'1000.00',paymentStatus:'unpaid',paymentOpeningBalanceCents:600000,paymentRecords:[]} as unknown as Purchase;
const line={purchaseId:'p',submissionId:'s',itemId:'i',orderNumber:'O',submittedAt:'2026-10-31T15:59:59Z',beerName:'中文长酒名',liters:20,count:10,unitCents:100000,amountCents:1000000};
const s=newSettlement('test','supplier','供应商','2026-10','monthly',[line],'2026-11-05T00:00:00Z');
assert.equal(settlementMonth('2026-10-31T15:59:59Z'),'2026-10');assert.equal(settlementMonth('2026-10-31T16:00:00Z'),'2026-11');assert.equal(previousSettlementMonth(new Date('2027-01-04T00:00:00Z')),'2026-12');assert(monthlyGenerationDue(new Date('2026-11-04T16:00:00Z')));
const first=createSettlementApproval(s,[p],{name:'原供应商'},'owner','2026-11-05T00:00:00Z');first.amountCents=300000;first.snapshot.amountCents=300000;first.status='pending';s.approvals.push(first);
assert.deepEqual(settlementMoney(s,[p]),{goodsCents:1000000,adjustmentCents:0,dueCents:1000000,paidCents:600000,reservedCents:300000,availableCents:100000,outstandingCents:400000,refundDueCents:0});
const extra=createSettlementApproval(s,[p],{},'owner','2026-11-05T01:00:00Z');s.approvals.push(extra);assert.equal(settlementMoney(s,[p]).availableCents,0);assert.throws(()=>createSettlementApproval(s,[p],{},'owner','2026-11-05T02:00:00Z'),/没有待申请/);
first.status='approved';first.paidCents=300000;p.paymentOpeningBalanceCents=900000;assert.equal(settlementMoney(s,[p]).reservedCents,100000);assert.equal(settlementMoney(s,[p]).availableCents,0);
s.lines[0].beerName='已改名';s.adjustments.push({amountCents:-200000});assert.equal(first.snapshot.lines[0].beerName,'中文长酒名');assert.equal(settlementMoney(s,[p]).refundDueCents,100000);
first.status='rejected';extra.status='withdrawn';assert.equal(settlementMoney(s,[p]).reservedCents,0);assert.equal(approvalTransition('approved','pending'),'approved');assert.equal(approvalTransition('rejected','approved'),'rejected');
const external=JSON.stringify(settlementPublicView(s,[p]));assert(!external.includes('reservedCents'));assert(!external.includes('availableCents'));assert(!external.includes('approvals'));assert(external.includes('outstandingCents'));
console.log('PASS settlement Shanghai month boundary, 10000/6000/3000 amount partition, concurrent reservation guard, frozen snapshots, late status and external financial crop');

assert.throws(()=>settlementPaymentProofIds({proofs:[]}),/先上传/);const proofData=Buffer.from('synthetic-proof').toString('base64'),proof={id:'settlement-proof-00000000-0000-0000-0000-000000000001',type:'image/png',size:15,dataBase64:proofData,sha256:settlementHash(proofData)};assert.deepEqual(settlementPaymentProofIds({proofs:[proof]}),[proof.id]);assert.throws(()=>settlementPaymentProofIds({proofs:[{...proof,size:1}]}),/可用/);assert.throws(()=>settlementPaymentProofIds({proofs:[{...proof,sha256:'bad'}]}),/可用/);
