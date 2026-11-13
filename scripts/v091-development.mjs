#!/usr/bin/env node
// Separate 0.9.1 databases, cookies and process ownership. No configuration reads here.
const args=process.argv.slice(2),qa=args[0]==='qa';
if(qa)args.shift();
const marker=qa?'v091-qa':'v091';
if(process.env.TAPROOM_PREPARATION_PROFILE&&process.env.TAPROOM_PREPARATION_PROFILE!==marker)throw Error('0.9.1入口拒绝接管其他实例。');
if(args[0]==='start'&&(qa?!args.includes('--synthetic-services'):args.includes('--synthetic-services')))throw Error(qa?'QA启动须明确 --synthetic-services，禁止加载真实服务。':'本机完整版本不能以合成模式启动，请使用qa入口。');
process.env.TAPROOM_PREPARATION_PROFILE=marker;
try{const {runV084}=await import('./v084-development.mjs');await runV084(args);}
catch(error){console.error(error?.name?.startsWith('Mongo')?'0.9.1数据库连接或归属检查未完成；现有数据未覆盖。':error?.code==='ENOENT'?'0.9.1运行文件不存在，请先核对本实例的准备与构建。':error.message);process.exitCode=1;}
