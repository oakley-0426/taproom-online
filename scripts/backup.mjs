import {getClient, getDb} from './mongo.mjs';
import {captureBackup, writeBackup, validateBackup, backupCollections} from './backup-store.mjs';

let client;
try {
  client = await getClient();
  const payload = await captureBackup(await getDb(), client);
  console.log('备份已保存：' + await writeBackup(payload));
  console.log(`已按记录流式保存${backupCollections.length}个业务集合及 SHA-256 完整性校验；不包含活跃登录会话及未发布的文件分块。`);
  if (validateBackup(payload).missingFixedIds.length) console.log('注意：当前数据未包含全部固定酒款，备份保留现有 ID，不补建主档。');
} catch (error) {
  console.error(error?.name?.startsWith('Mongo') ? '备份失败：数据库连接或快照事务不可用。' : error instanceof Error ? error.message : '备份失败');
  process.exitCode = 1;
} finally { await client?.close(); }
