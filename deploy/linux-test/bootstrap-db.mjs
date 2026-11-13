// Run once on a fresh, loopback-only test database before enabling authorization.
import { MongoClient } from 'mongodb';
import { randomBytes } from 'node:crypto';
import { writeFileSync, existsSync } from 'node:fs';
if (existsSync('.env.local')) throw new Error('Refusing to replace existing configuration');
const client = await new MongoClient('mongodb://127.0.0.1:27018/?directConnection=true').connect();
try {
  const admin = client.db('admin');
  await admin.command({ replSetInitiate: { _id: 'taproom-rs', members: [{ _id: 0, host: '127.0.0.1:27018' }] } });
  for (let i = 0; ; i++) {
    if ((await admin.command({ hello: 1 })).isWritablePrimary) break;
    if (i > 60) throw new Error('Primary election timed out');
    await new Promise(r => setTimeout(r, 500));
  }
  const rootPassword = randomBytes(32).toString('hex');
  const appPassword = randomBytes(32).toString('hex');
  await admin.command({ createUser: 'taproom_ops', pwd: rootPassword, roles: ['root'] });
  const db = client.db('taproom_cloud_test');
  await db.command({ createUser: 'taproom_app', pwd: appPassword, roles: [{ role: 'readWrite', db: db.databaseName }] });
  const options = '?replicaSet=taproom-rs';
  writeFileSync('.env.db-admin', `MONGODB_URI=mongodb://taproom_ops:${rootPassword}@127.0.0.1:27018/admin${options}\nMONGODB_DB=taproom_cloud_test\n`, { mode: 0o600 });
  writeFileSync('.env.local', `MONGODB_URI=mongodb://taproom_app:${appPassword}@127.0.0.1:27018/taproom_cloud_test${options}\nMONGODB_DB=taproom_cloud_test\nAPP_SECURE_COOKIES=false\n`, { mode: 0o600 });
  console.log('Replica set and authenticated database users prepared. Credentials saved locally.');
} finally { await client.close(); }
