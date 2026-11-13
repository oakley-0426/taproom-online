import {getClient} from './mongo.mjs';
import {readBackup, validateBackup, validateTarget, restoreBackup} from './backup-store.mjs';

const help = '用法：npm run restore -- --file backups/备份文件 [--check | --target 新数据库名]\n支持v3流式.jsonl及历史v1/v2.json。--check仅校验文件，不连接或写入数据库。恢复必须明确指定一个新库名。';
let client;
try {
  const args = process.argv.slice(2), options = {};
  if (args.length === 1 && args[0] === '--help') console.log(help);
  else {
    for (let i = 0; i < args.length; i++) {
      const key = args[i];
      if (!['--file', '--target', '--check'].includes(key) || Object.hasOwn(options, key)) throw Error(help);
      if (key === '--check') options[key] = true;
      else {
        if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error(help);
        options[key] = args[++i];
      }
    }
    if (!options['--file'] || Boolean(options['--check']) === Boolean(options['--target'])) throw Error(help);
    const payload = await readBackup(options['--file']);
    const summary = validateBackup(payload);
    if (summary.legacy) console.log('注意：v1旧备份没有 SHA-256 清单，只能校验结构和业务关联。');
    if (summary.missing.length) console.log('旧备份未包含的新增集合：' + summary.missing.join('、'));
    if (summary.missingFixedIds.length) console.log('注意：来源数据未包含全部固定酒款；按原数据恢复，不自动补建主档。');
    if (options['--check']) console.log(JSON.stringify({checked: true, ...summary}, null, 2));
    else {
      validateTarget(options['--target'], payload.database);
      client = await getClient();
      const result = await restoreBackup(client, payload, options['--target']);
      console.log(JSON.stringify({restored: true, ...result}, null, 2));
      console.log('数据逐集合核对通过，业务索引已重建。需要重新登录；应用尚未切换数据库。');
    }
  }
} catch (error) {
  // Mongo errors can embed sensitive documents; do not print raw messages.
  console.error(error?.name?.startsWith('Mongo') ? '恢复失败：数据库连接、权限、事务或唯一索引检查未通过。请检查目标库 restore_status 状态。' : error instanceof Error ? error.message : '恢复失败');
  process.exitCode = 1;
} finally { await client?.close(); }
