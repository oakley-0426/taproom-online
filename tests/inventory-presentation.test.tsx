import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {command,current,initial, type Keg, type Session} from '../lib/domain';
import {kegLocationLabel, kegMissingFirstMountLabel, kegStatusTone,kegMountBlockers} from '../lib/keg-presentation';

const require = createRequire(import.meta.url);
const originalCss = require.extensions['.css'];
require.extensions['.css'] = () => {};
const {default: StockGroups} = require('../app/stock-groups.tsx') as typeof import('../app/stock-groups');
const {default: BeersPanel} = require('../app/beers-panel.tsx') as typeof import('../app/beers-panel');
const {KegOperationBody} = require('../app/keg-operation-forms.tsx') as typeof import('../app/keg-operation-forms');
const state = initial('synthetic-presentation-owner', '2026-10-21T08:00:00.000Z');
const statuses: Keg['status'][] = ['ready', 'partial', 'hold', 'active', 'empty', 'discarded', 'returned'];
state.beers[0].tags = ['果泥', '偏酸'];
state.kegs = statuses.map((status, index) => ({id: `K-${String(index + 1).padStart(6, '0')}`, beerId: 'fixed-normal', liters: 20, slot: 'A1', produced: '', expires: '2027-01-01', arrived: '', status, firstAt: status === 'active' ? '2026-10-19T08:00:00.000Z' : null, remaining: '未知', batch: ''}));
const binding: Session = {id: 'synthetic-paused-binding', kegId: 'K-000004', tap: 8, slot: 'A1', start: '2026-10-19T08:00:00.000Z', end: null, paused: true};
state.sessions = [binding];
const before = JSON.stringify(state);
let externalCalls = 0, commands = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {externalCalls++; throw Error('Presentation checks must not call APIs or external services.');};

try {
  for (const keg of state.kegs) {
    const html = renderToStaticMarkup(<StockGroups state={state} filter="all" query={keg.id} today="2026-10-21" onOpen={() => {}}/>);
    assert.match(html, new RegExp(keg.id));
    if (['empty', 'discarded', 'returned'].includes(keg.status)) {
      assert.match(html, /历史记录/);
      assert.match(html, /原销售位/);
      assert.doesNotMatch(html, /<small>冷库<\/small>/, 'historical unbound kegs never claim a current cold-room location');
    } else if (keg.status === 'active') {
      assert.match(html, /暂停供应/);
      assert.match(html, /酒板 A1/, 'a paused keg keeps its sales position');
    } else {
      assert.match(html, /<small>冷库<\/small>/, 'unbound physical reserves and held kegs keep the existing cold-room display');
    }
  }
  assert.equal(kegLocationLabel({status: 'active'}), '绑定待核查', 'an active keg without a binding cannot be presented as cold-room stock');
  assert.equal(kegLocationLabel({status: 'returned'}, binding), '历史记录', 'an inconsistent leftover historical binding cannot imply a current physical location');
  assert.equal(kegStatusTone('hold'), 'amber');
  assert.equal(kegStatusTone('active'), 'green');
  for (const status of ['empty', 'discarded', 'returned'] as const) assert.equal(kegStatusTone(status), 'neutral');

  const act = async () => {commands++; return null;};
  const mountedWithoutFirstTime = {...state.kegs[3], firstAt: null};
  const liveState = {...state, kegs: state.kegs.map(keg => keg.id === mountedWithoutFirstTime.id ? mountedWithoutFirstTime : keg), sessions: [{...binding, paused: false}]};
  const renderDetails = (s: typeof state, id: string, allowed: (permission: string) => boolean = () => true) =>
    renderToStaticMarkup(<KegOperationBody s={s} modal={{type:'detail', id}} allowed={allowed} admin={false} busy={false} act={act} show={() => {}} print={async () => {}} labels={[]}/>);
  const liveDetail = renderDetails(liveState, mountedWithoutFirstTime.id);
  const takedowns = liveDetail.match(/<section[^>]*aria-label="下枪"[^>]*>.*?<\/section>/)?.[0] ?? '';
  assert.match(takedowns, /售罄下枪.*临时下枪（可再售）.*异常下枪（停售）/);
  assert.doesNotMatch(takedowns, /暂停酒枪/);
  assert.match(liveDetail, /aria-label="供应操作"[^>]*>.*?暂停酒枪/);
  assert(liveDetail.indexOf(takedowns) < liveDetail.indexOf('生产日期'), 'active controls precede dates and cost');
  assert.match(liveDetail, /供应中.*首次上枪<b>时间未记录<\/b>/);
  assert.doesNotMatch(liveDetail, /尚未上枪/);
  assert.match(renderDetails(state, binding.kegId), /暂停供应.*恢复供应.*首次上枪<b>2026/, 'paused binding and its actual date are retained');
  assert.match(renderDetails(liveState, binding.kegId, permission => permission !== 'tap.abnormal'), /<button[^>]*disabled=""[^>]*>异常下枪（停售）<\/button>/, 'unauthorized action remains disabled');
  assert.match(renderDetails(state, state.kegs[0].id), /首次上枪<b>尚未上枪<\/b>/);
  assert.doesNotMatch(renderDetails(state, state.kegs[0].id), /aria-label="下枪"/, 'unbound ready keg cannot be taken down');

  const ready = state.kegs[0];
  const prior = {...binding, kegId: ready.id, end: '2026-10-21T08:00:00.000Z'};
  const event = {id:'test-mount-event', type:'receive', kegId:ready.id, summary:'合成操作', actor:'测试', occurredAt:prior.start, recordedAt:prior.start, day:'2026-10-19', reason:''};
  assert.equal(kegMissingFirstMountLabel({sessions: [], events: [event]}, ready), '尚未上枪', 'receipt alone is not evidence of mounting');
  assert.equal(kegMissingFirstMountLabel({sessions: [prior], events: []}, ready), '时间未记录', 'closed binding is evidence of prior mounting');
  assert.equal(kegMissingFirstMountLabel({sessions: [], events: [{...event, type:'temporary'}]}, ready), '时间未记录', 'historical takedown is evidence even without a saved binding');
  assert.equal(kegMissingFirstMountLabel({sessions: [], events: []}, {...ready, openingInventory:true}), '时间未记录', 'opening inventory does not prove that it has never been mounted');
  assert.equal(kegMissingFirstMountLabel({sessions: [], events: []}, mountedWithoutFirstTime), '时间未记录', 'active status is evidence regardless of binding import');
  const beerHtml = renderToStaticMarkup(<BeersPanel s={state} initialBeerId="fixed-normal" admin={false} busy={false} act={act} stockAllowed purchaseAllowed/>);
  assert.match(beerHtml, /aria-label="风味标签"/);
  assert.match(beerHtml, /aria-label="店内与店外库存汇总"/);
  assert.match(beerHtml, /店内实物 4 桶 · 整桶 1 桶/, 'presentation keeps physical inventory separate from historical records');
  assert.match(beerHtml, /店外预定 0 桶/);
  assert.match(beerHtml, /href="\/\?view=stock&amp;beerId=fixed-normal">查看本款实物库存/);
  const purchaseOnly = renderToStaticMarkup(<BeersPanel s={state} initialBeerId="fixed-normal" admin={false} busy={false} act={act} purchaseAllowed/>);
  assert.doesNotMatch(purchaseOnly, /查看本款实物库存|店内实物 4 桶/);
  const restricted = renderToStaticMarkup(<BeersPanel s={state} initialBeerId="fixed-normal" admin={false} busy={false} act={act}/>);
  assert.match(restricted, /aria-label="风味标签"/);
  assert.doesNotMatch(restricted, /店内与店外库存汇总|店内实物 4 桶/, 'flavor grouping does not expose unauthorized inventory totals');
  const empty = renderToStaticMarkup(<BeersPanel s={{...state, beers: []}} admin={false} busy={false} act={act}/>);
  assert.match(empty, /未找到匹配的酒款/);
  const at='2026-10-24T08:00:00.000Z',actor={id:'mount-hint-owner',name:'合成管理员'};
  let mountState=initial(actor.id,at);
  mountState=command(mountState,'receive',{beerId:'fixed-normal',count:2,liters:20,slot:'A1',expires:'2027-01-01'},actor,at).state;
  const reserve=mountState.kegs[1],mountBefore=JSON.stringify(mountState);
  assert.deepEqual(kegMountBlockers(mountState,reserve,'2026-10-24',true),[]);
  assert.match(kegMountBlockers(mountState,reserve,'2026-10-24',false).join(' '),/没有上枪权限/);
  assert.deepEqual(kegMountBlockers(mountState,{...reserve,slot:''},'2026-10-24',true),[],'unarranged physical mount remains available');
  assert.deepEqual(kegMountBlockers(mountState,{...reserve,expires:''},'2026-10-24',true),[],'optional expiry remains unknown without blocking mount');
  assert.match(kegMountBlockers(mountState,{...reserve,expires:'2026-10-23'},'2026-10-24',true).join(' '),/已过期/);
  assert.equal(JSON.stringify(mountState),mountBefore,'read-only mount explanations never change stock, bindings or dates');
  mountState=command(mountState,'mount',{kegId:mountState.kegs[0].id,tap:8,scannedCode:mountState.kegs[0].id,connectionConfirmed:true},actor,at).state;
  mountState=command(mountState,'pause',{kegId:mountState.kegs[0].id,sessionId:current(mountState,mountState.kegs[0].id)!.id,reason:'合成维修'},actor,at).state;
  assert.match(kegMountBlockers(mountState,reserve,'2026-10-24',true).join(' '),/同款酒已在枪 · A1（暂停中）/);
  assert.throws(()=>command(mountState,'mount',{kegId:reserve.id,tap:9,scannedCode:reserve.id,connectionConfirmed:true},actor,at),/销售位|同款酒/,'UI explains an existing domain restriction without relaxing it');
  assert.match(kegMountBlockers(mountState,{...reserve,beerId:'fixed-chat'},'2026-10-24',true).join(' '),/销售位 A1 已有酒桶（暂停中）/);
  mountState=command(mountState,'temporary',{kegId:mountState.kegs[0].id,sessionId:current(mountState,mountState.kegs[0].id)!.id,reason:'合成临时下枪'},actor,at).state;
  assert.deepEqual(kegMountBlockers(mountState,reserve,'2026-10-24',true),[],'ended bindings release the same-beer and slot prerequisites');
  const occupied={...mountState,sessions:Array.from({length:20},(_,index)=>({id:`full-${index}`,kegId:'another-beer',slot:`slot-${index}`,tap:index+1,start:at,end:null,paused:index%2===0}))};
  assert.match(kegMountBlockers(occupied,reserve,'2026-10-24',true).join(' '),/已有 20 桶在枪/);
  assert.equal(JSON.stringify(state), before, 'display grouping never mutates the stock, stable IDs or paused binding');
  assert.equal(commands, 0);
  assert.equal(externalCalls, 0);
  console.log('PASS inventory presentation: historical locations, paused bindings, state tones and permission-scoped flavor/stock sections without writes');
} finally {
  globalThis.fetch = originalFetch;
  if (originalCss) require.extensions['.css'] = originalCss;
  else delete require.extensions['.css'];
}
