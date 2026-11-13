#!/usr/bin/env node
// Explicit synthetic acceptance only. This entry never selects paid service sources.
const args=process.argv.slice(2);
if(args[0]!=='qa')throw Error('0.9.2本轮仅提供隔离合成验收入口：qa prepare|start|status|stop|stop-db');
args.shift();
if(process.env.TAPROOM_PREPARATION_PROFILE&&process.env.TAPROOM_PREPARATION_PROFILE!=='v092-qa')throw Error('0.9.2入口拒绝接管其他实例。');
if(args[0]==='start'&&!args.includes('--synthetic-services'))throw Error('QA启动须明确 --synthetic-services，不读取真实联网来源。');
process.env.TAPROOM_PREPARATION_PROFILE='v092-qa';
try{const {runV084}=await import('./v084-development.mjs');await runV084(args);}
catch(error){console.error(error?.name?.startsWith('Mongo')?'0.9.2数据库连接或归属检查未完成；现有数据未覆盖。':error?.code==='ENOENT'?'0.9.2运行文件不存在，请先核对本实例的准备与构建。':error.message);process.exitCode=1;}
