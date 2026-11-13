#!/usr/bin/env node
// The operations trial shares the verified launcher, with a fixed independent
// profile. Its first prepare restores an explicit transactional backup into an
// empty database; subsequent starts preserve that database and never re-seed.
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {savedOperationsArguments} from './v09-start-options.mjs';
if(process.env.TAPROOM_PREPARATION_PROFILE&&process.env.TAPROOM_PREPARATION_PROFILE!=='operations')throw Error('0.9入口拒绝切换或接管其他运行profile。');
process.env.TAPROOM_PREPARATION_PROFILE='operations';
const {runV084,parseV084Arguments}=await import('./v084-development.mjs');
try{
 let args=process.argv.slice(2);
 if(args.includes('--use-saved-service-sources')){
  if(args.length!==2||args[0]!=='start'||args[1]!=='--use-saved-service-sources')throw Error('已保存服务来源仅适用于单独start，不与恢复或其他参数混用。');
  const root=realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')),file=path.join(root,'.runtime','v09-operations-test','start-options.json'),stat=lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.uid!==process.getuid()||(stat.mode&0o077)||stat.size>20000||realpathSync(file)!==file)throw Error('0.9服务来源记录权限或归属无效。');
  args=savedOperationsArguments(JSON.parse(readFileSync(file,'utf8')));parseV084Arguments(args,'operations');
 }
 await runV084(args);
}catch(error){console.error(error?.name?.startsWith('Mongo')?'0.9运行未完成：数据库连接、事务或恢复核对失败；现有数据未被覆盖。':error.code==='ENOENT'?'本机0.9受控服务来源记录尚未建立，请按交接说明显式启动。':error.message);process.exitCode=1;}
