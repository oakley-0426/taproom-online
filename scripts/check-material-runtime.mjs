import {checkMaterialRuntime} from '../lib/material-extraction.ts';
try{
 const result=await checkMaterialRuntime();
 console.log(`PASS: Python 3与${result.backend==='native'?'macOS':'可移植'}PDF／图片识别组件检查通过。`);
 console.log('此检查不连接数据库，不代表云端资料流程或真实设备验收通过。');
}catch(error){console.error(error instanceof Error?error.message:'资料提取组件检查失败');process.exitCode=1;}
