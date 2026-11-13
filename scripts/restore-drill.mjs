import {randomUUID} from 'node:crypto';
import {getClient, getDb} from './mongo.mjs';
import {captureBackup, writeBackup, readBackup, restoreBackup, validateBackup} from './backup-store.mjs';

let client, completed = false;
const target = 'taproom_restore_drill_' + randomUUID().replaceAll('-', '');
try {
  client = await getClient();
  const payload = await captureBackup(await getDb(), client);
  const backupPath = await writeBackup(payload);
  console.log('演练备份已保存：' + backupPath);
  if (validateBackup(payload).missingFixedIds.length) console.log('注意：当前数据未包含全部固定酒款，演练保留现有 ID，不补建主档。');
  const result = await restoreBackup(client, await readBackup(backupPath), target);
  completed = true;
  await client.db(target).dropDatabase();
  console.log(JSON.stringify({verified: true, counts: result.counts, temporaryDatabaseRemoved: true}, null, 2));
  console.log(`恢复演练通过：${Object.keys(result.counts).length}个业务集合逐记录一致，索引已重建。原数据库和应用配置未修改。`);
} catch (error) {
  console.error(error?.name?.startsWith('Mongo') ? '恢复演练失败：数据库连接、事务、唯一索引或临时库清理未通过。' : error instanceof Error ? error.message : '恢复演练失败');
  console.error('如已创建演练库，请检查 ' + target + ' 的 restore_status；失败库不会自动删除。');
  if (completed) console.error('数据核对已通过，但临时数据库未能清理。');
  process.exitCode = 1;
} finally { await client?.close(); }
