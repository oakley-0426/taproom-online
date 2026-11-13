import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {initial, type Count} from '../lib/domain';
import type {Permission} from '../lib/permissions';

const require = createRequire(import.meta.url);
const originalCss = require.extensions['.css'];
require.extensions['.css'] = () => {};
const {default: InventoryCountPanel} = require('../app/inventory-count-panel.tsx') as typeof import('../app/inventory-count-panel');
let externalCalls = 0, commands = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {externalCalls++; throw Error('No API, database or external calls are allowed in count render tests.');};
const now = '2026-10-21T08:00:00.000Z';
const state = initial('synthetic-count-owner', now);
state.kegs = [{id: 'K-000001', beerId: 'fixed-normal', liters: 20, slot: 'A1', produced: '', expires: '', arrived: '', status: 'ready', firstAt: null, remaining: '未知', batch: ''}];
const count: Count = {id: 'synthetic-count', start: now, end: null, expected: [{id: 'K-000001', status: 'active', tap: 5}], seen: [{id: 'K-000001', at: '2026-10-21T08:01:00.000Z', tap: null}], summary: '', actor: '合成盘点员'};
const allowed = (permission: Permission) => ['count.participate', 'count.end'].includes(permission);
const act = async () => {commands++; return {message: 'test'};};
try {
  const html = renderToStaticMarkup(<InventoryCountPanel s={{...state, counts: [count]}} busy={false} act={act} allowed={allowed} onOpenKeg={() => {}}/>);
  assert.match(html, /不会自动调整库存或酒头绑定/);
  assert.match(html, /本桶实物位置/);
  assert.match(html, /尚未选择/);
  assert.match(html, /不会沿用上一桶位置/);
  assert.match(html, /请重新选择本桶位置/);
  assert.match(html, /账面：5号酒头/);
  assert.match(html, /实见：冷库/);
  assert.match(html, /位置不符/);
  assert.match(html, /查看酒桶详情/);
  assert.match(html, /新增实见/);
  assert.match(html, /期间变动/);
  assert.doesNotMatch(html, /checked=""/, 'a new observation never inherits confirmation');
  assert.match(html, /disabled=""[^>]*>记录本桶实物核对/, 'recording is disabled before a location is selected and confirmed');

  const readonly = renderToStaticMarkup(<InventoryCountPanel s={{...state, counts: [count]}} busy={false} act={act} allowed={() => false} onOpenKeg={() => {}}/>);
  assert.doesNotMatch(readonly, /本桶实物所在位置|相机扫码/);
  assert.match(readonly, /记录实物核对需获得/);
  assert.match(readonly, /结束盘点需获得/);
  assert.match(readonly, /账面：5号酒头/);

  const history = renderToStaticMarkup(<InventoryCountPanel s={{...state, counts: [{...count, end: '2026-10-21T09:00:00.000Z', summary: '原保存摘要示例'}]}} busy={false} act={act} allowed={() => false} onOpenKeg={() => {}}/>);
  assert.match(history, /查看逐桶差异/);
  assert.match(history, /实见：冷库/);
  assert.match(history, /原保存摘要示例/);
  assert.match(history, /开始盘点需获得/);
  assert.equal(externalCalls, 0);
  assert.equal(commands, 0, 'rendering and reviewing never execute a stock or count command');
  console.log('PASS inventory count panel: explicit empty observation, readable old/new positions, history and permissions without API reads');
} finally {
  globalThis.fetch = originalFetch;
  if (originalCss) require.extensions['.css'] = originalCss;
  else delete require.extensions['.css'];
}
