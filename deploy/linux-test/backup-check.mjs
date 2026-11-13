// Administrative manual backup and isolated restore drill. Never restores over source.
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const source = process.env.MONGODB_DB;
if (source !== 'taproom_cloud_test') throw new Error('Expected isolated cloud test database');
mkdirSync('backups', { recursive: true, mode: 0o700 });
const id = randomUUID().replaceAll('-', '');
const archive = `backups/cloud-test-${Date.now()}.archive.gz`;
const config = `backups/.tools-${id}.yaml`;
const uri = new URL(process.env.MONGODB_URI);
const password = decodeURIComponent(uri.password);
uri.password = '';
uri.pathname = '/';
uri.searchParams.set('authSource', 'admin');
writeFileSync(config, `uri: ${JSON.stringify(uri.toString())}\npassword: ${JSON.stringify(password)}\n`, { mode: 0o600 });
const client = await new MongoClient(process.env.MONGODB_URI).connect();
const target = `taproom_restore_drill_${id}`;
function run(command, args) {
  const result = spawnSync(command, [`--config=${config}`, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} failed; backup retained for investigation`);
}
try {
  run('mongodump', [`--db=${source}`, `--archive=${archive}`, '--gzip']);
  run('mongorestore', [`--archive=${archive}`, '--gzip', `--nsInclude=${source}.*`, `--nsFrom=${source}.*`, `--nsTo=${target}.*`]);
  for (const { name } of await client.db(source).listCollections().toArray()) {
    const before = await client.db(source).collection(name).countDocuments();
    const after = await client.db(target).collection(name).countDocuments();
    if (before !== after) throw new Error(`Restore count mismatch: ${name}`);
  }
  console.log('Backup and isolated restore collection counts verified:', archive);
} finally {
  // Only the random database created by this drill is removed.
  await client.db(target).dropDatabase();
  await client.close();
  unlinkSync(config);
}
