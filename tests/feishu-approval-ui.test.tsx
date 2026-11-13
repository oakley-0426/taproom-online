import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Permission} from '../lib/permissions';

// The Node renderer does not load browser styles. No network or database is used.
const require=createRequire(import.meta.url);
const originalCss=require.extensions['.css'];
require.extensions['.css']=()=>{};
const {default:FeishuApprovalImport,feishuDateRange}=require('../app/feishu-approval-import.tsx') as typeof import('../app/feishu-approval-import');
const permissions:Permission[]=['purchase.view','purchase.edit','supplier.view','beer.view'];
const me={id:'synthetic-ui-owner',permissions};
let requests=0;
const originalFetch=globalThis.fetch;
globalThis.fetch=async()=>{requests++;throw Error('Rendering must never contact Feishu or a local API.');};
try{
 const html=renderToStaticMarkup(<FeishuApprovalImport me={me} busy={false}/>);
 assert.match(html,/展开飞书审批资料/);
 assert.match(html,/aria-expanded="false"/);
 assert.doesNotMatch(html,/审批创建日期|App Secret|tenantKey/);
 assert.equal(requests,0,'the collapsed entry makes no reads or provider requests');
 for(const missing of permissions){
  assert.equal(renderToStaticMarkup(<FeishuApprovalImport me={{...me,permissions:permissions.filter(item=>item!==missing)}} busy={false}/>),'',`missing ${missing} hides the entire entry`);
 }
 assert.equal(renderToStaticMarkup(<FeishuApprovalImport me={{...me,mustChangePassword:true}} busy={false}/>),'');
 assert.match(renderToStaticMarkup(<FeishuApprovalImport me={me} busy/>),/disabled=""/);
 const range=feishuDateRange('2026-10-01','2026-10-30');
 assert.equal(new Date(range.from).getDate(),1);
 assert.equal(new Date(range.to).getDate(),31,'the upper bound is exclusive at the next midnight');
 assert.equal(new Date(range.from).getHours(),0);
 assert.equal(new Date(range.to).getHours(),0);
 assert.equal(range.to-range.from,30*86400000);
 assert.throws(()=>feishuDateRange('2026-10-01','2026-10-31'),/最多选择 30/);
 assert.throws(()=>feishuDateRange('2026-10-20','2026-10-19'),/早于/);
 assert.throws(()=>feishuDateRange('2026-02-30','2026-03-01'),/有效/);
 assert.throws(()=>feishuDateRange('','2026-10-20'),/有效/);
 assert.ok(feishuDateRange('2026-01-01','2026-01-01').to>0,'historical dates are accepted');
 assert.equal(requests,0);
 console.log('feishu approval UI: permission gate, inert initial render, busy entry and calendar ranges passed');
}finally{globalThis.fetch=originalFetch;if(originalCss)require.extensions['.css']=originalCss;else delete require.extensions['.css'];}
