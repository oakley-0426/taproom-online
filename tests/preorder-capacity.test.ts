import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Store} from '../lib/domain';
import {preorderCapacityHistory} from '../lib/preorder-capacity';

test('chooses same-ID purchases by business date, then stable order, ahead of receipts',()=>{
  const purchase=(id:string,beerId:string,liters:number,orderDate:string,cancelled=0)=>
    ({id,beerId,liters,count:2,createdAt:'2026-12-09T02:00:00Z',booking:{orderDate,cancelled}} as Store['purchases'][number]);
  const keg=(id:string,beerId:string,liters:number,arrived:string,status='ready')=>
    ({id,beerId,liters,arrived,status} as Store['kegs'][number]);
  const state={
    purchases:[
      purchase('older','beer',25,'2026-12-01'),
      purchase('early-tie','beer',19,'2026-12-02'),
      purchase('latest','beer',20,'2026-12-02'),
      purchase('cancelled','beer',40,'2026-12-05',2),
      purchase('invalid','beer',0,'2026-12-06'),
      purchase('unknown','beer',NaN,'2026-12-06'),
      purchase('same-name-other-id','other-beer',30,'2026-12-08')
    ],
    kegs:[
      keg('ignored-as-fallback','beer',30,'2026-12-09'),
      keg('received','fallback',20.375,'2026-12-08'),
      keg('voided','fallback',42,'2026-12-09','voided'),
      keg('missing-arrival','fallback',50,'')
    ]
  };
  assert.deepEqual(preorderCapacityHistory(state,'beer'),{kind:'purchase',date:'2026-12-02',reference:'latest',liters:20});
  state.purchases.reverse();
  assert.equal(preorderCapacityHistory(state,'beer')?.liters,20);
  assert.equal(preorderCapacityHistory(state,'other-beer')?.liters,30);
  assert.equal(preorderCapacityHistory(state,'fallback')?.liters,20.375);
  assert.equal(preorderCapacityHistory(state,'unseen'),undefined);
});
