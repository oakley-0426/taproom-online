import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const page=new URL('../app/preview-guide/page.tsx',import.meta.url).href;
const childCode=`
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
globalThis.React=React;
globalThis.fetch=()=>{throw Error('Synthetic render must not call external services');};
const {default:PreviewGuide}=await import(${JSON.stringify(page)});
const {BUILD_INFO}=await import(${JSON.stringify(new URL('../lib/build-info.ts',import.meta.url).href)});
assert.equal(BUILD_INFO.environment,process.env.NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV);
const hidden=process.env.EXPECT_PREVIEW_HIDDEN==='true';
if(hidden){
 assert.throws(()=>renderToStaticMarkup(React.createElement(PreviewGuide)),error=>error?.digest==='NEXT_HTTP_ERROR_FALLBACK;404');
}else{
 const html=renderToStaticMarkup(React.createElement(PreviewGuide));
 assert(html.includes('把一笔货从头到尾顺着办完'));
 assert(html.includes('打开订购单'));
 assert(html.includes('打开准备中心'));
 assert(html.includes('独立运营测试'));
}
`;

for(const [build,runtime,hidden] of [
 ['production','production',true],
 ['production','test',true],
 ['test','production',true],
 ['test','test',false],
 ['development','development',false],
 ['staging','staging',false],
] as const){
 const os=Object.fromEntries(['PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','SYSTEMROOT','COMSPEC'].flatMap(key=>process.env[key]===undefined?[]:[[key,process.env[key]!]]));
 const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','--eval',childCode],{
  cwd:root,encoding:'utf8',timeout:30000,
  env:{...os,NODE_ENV:'test',APP_DEPLOYMENT_ENV:runtime,NEXT_PUBLIC_TAPROOM_DEPLOYMENT_ENV:build,EXPECT_PREVIEW_HIDDEN:String(hidden),SYSTEM_ASSISTANT_ENABLED:'false',TAP_CONTROL_TENCENT_ENABLED:'false',FEISHU_APPROVAL_ENABLED:'false',FEEDBACK_WECOM_ENABLED:'false'},
 });
 assert.equal(result.status,0,`preview guide build=${build}, runtime=${runtime}: ${result.stderr||result.error?.message||result.stdout}`);
}
console.log('PASS: production preview guide returns 404 before rendering; test/development/staging guide behavior and build/runtime mismatch protection remain explicit.');
