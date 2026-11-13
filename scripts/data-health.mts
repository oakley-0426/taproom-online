import {analyzeDataHealth,formatDataHealth} from '../lib/data-health';
import {assertHealthConfiguration,captureDataHealth} from '../lib/data-health-db';

const help='用法：显式设置 MONGODB_URI 和 MONGODB_DB 后运行 node --import tsx scripts/data-health.mts [--json] [--max-records=整数]\n只读检查，不读取 .env，不选择默认库，不修改数据／索引。退出码：0无确定错误，1发现确定错误，2配置／采集失败或结果不完整。';
let close:(()=>Promise<void>)|undefined;
try{
 const args=process.argv.slice(2);if(args.length===1&&args[0]==='--help')console.log(help);
 else{
  let json=false,maxRecords=10000;const seen=new Set<string>();
  for(const arg of args){const key=arg.split('=')[0];if(seen.has(key))throw Error('参数重复。');seen.add(key);if(arg==='--json')json=true;else if(/^--max-records=\d+$/.test(arg))maxRecords=Number(arg.split('=')[1]);else throw Error('参数无效；使用 --help 查看只读检查说明。');}
  if(!Number.isSafeInteger(maxRecords)||maxRecords<1||maxRecords>100000)throw Error('记录上限必须为 1–100000 的整数。');
  assertHealthConfiguration(process.env);
  const {getDb,getClient}=await import('./mongo.mjs');
  const client=await getClient();close=()=>client.close();
  const report=analyzeDataHealth(await captureDataHealth(await getDb(),client,{maxRecords}));
  console.log(json?JSON.stringify(report,null,2):formatDataHealth(report).trimEnd());
  process.exitCode=!report.complete?2:report.summary.errors?1:0;
 }
}catch{
 // Driver and parsing errors can embed connection credentials or document data.
 // Never print arbitrary error messages, stack traces or environment values.
 console.error('只读检查未完成：请核对显式 MongoDB 配置、参数、只读权限及副本集连接；未执行数据或索引修复。');process.exitCode=2;
}finally{if(close)try{await close();}catch{process.exitCode=2;}}
