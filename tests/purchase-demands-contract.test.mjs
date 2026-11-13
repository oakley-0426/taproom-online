import test from 'node:test';
import assert from 'node:assert/strict';
import {validStoredPurchaseDemand,PURCHASE_DEMAND_SCHEMA} from '../lib/purchase-demands-contract.mjs';
import {catalogProductFields} from '../lib/supplier-catalog-store.ts';

const fields=catalogProductFields({beerName:'合成酒款',brewery:'合成酒厂',liters:'20',packageSpec:'一次性桶',abv:'5.2',contactPhone:'13800000000',quotedPrice:'650',attachments:[{dataBase64:'private'}]});
function demand(){return {_id:'purchase-demand-'+'a'.repeat(64),schemaVersion:PURCHASE_DEMAND_SCHEMA,number:'PD-SYNTHETIC',supplierId:'synthetic-a',supplierNameSnapshot:'合成供应商',version:1,status:'sent',createdBy:'synthetic-owner',createdAt:new Date(),updatedAt:new Date(),requestKey:'b'.repeat(64),requestFingerprint:'c'.repeat(64),expectedArrivalDate:'',notes:'',items:[{id:'demand-item-0',libraryId:'supplier-library-00000000-0000-4000-8000-000000000000',libraryVersion:1,count:2,fields:structuredClone(fields)}]};}
function replied(count=1){const row=demand();row.status='replied';row.version=2;row.reply={by:'synthetic-supplier-member',at:new Date(),notes:'',items:[{id:'demand-item-0',availableCount:count,quotedPrice:count?'650.00':'',expectedArrivalDate:'',libraryVersion:2,fields:structuredClone(fields)}]};row.replyMutation={key:'d'.repeat(64),fingerprint:'e'.repeat(64)};if(count)row.submissionId='supplier-submission-00000000-0000-4000-8000-000000000000';return row;}

test('catalog snapshots preserve supplier quote separately and exclude contacts, private bytes and order quantities',()=>{
 assert(!('contactPhone' in fields));assert.equal(fields.quotedPrice,'650');assert(!('attachments' in fields));assert(!('orderedCount' in fields));
 assert.equal(fields.beerName,'合成酒款');assert.equal(fields.liters,'20');
});
test('demand snapshots preserve both UUID and explicitly materialized historical IDs',()=>{
 assert(validStoredPurchaseDemand(demand()));
 const row=demand();row.items[0].libraryId='supplier-library-history-'+'f'.repeat(64);assert(validStoredPurchaseDemand(row));row.items[0].libraryId='supplier-library-import-'+'e'.repeat(64);assert(validStoredPurchaseDemand(row));
});
test('sent demand cannot pretend a supplier reply or formal source exists',()=>{
 const row=demand();row.submissionId='supplier-submission-00000000-0000-4000-8000-000000000000';assert(!validStoredPurchaseDemand(row));
 row.submissionId=undefined;row.version=2;assert(!validStoredPurchaseDemand(row));
});
test('partial supply requires a source; no supply has no source and no artificial price',()=>{
 assert(validStoredPurchaseDemand(replied(1)));assert(validStoredPurchaseDemand(replied(0)));
 const missing=replied(1);delete missing.submissionId;assert(!validStoredPurchaseDemand(missing));
 const unavailable=replied(0);unavailable.reply.items[0].quotedPrice='0';assert(!validStoredPurchaseDemand(unavailable));
 const excess=replied(3);assert(!validStoredPurchaseDemand(excess));
 const corrupt=replied(1);corrupt.reply.items=[null];assert(!validStoredPurchaseDemand(corrupt));
});
test('corrupt backups cannot add authority, private fields, duplicate lines or impossible product values',()=>{
 for(const change of [
  row=>{row.permissions=['purchase.edit'];},
  row=>{row.items[0].fields.contactPhone='13800000000';},
  row=>{row.items[0].inventory=10;},
  row=>{row.items.push(structuredClone(row.items[0]));},
  row=>{row.items[0].fields.abv='101';},
  row=>{row.items[0].fields.liters='-20';},
  row=>{row.expectedArrivalDate='2026-02-30';},
 ]){const row=demand();change(row);assert(!validStoredPurchaseDemand(row));}
});
