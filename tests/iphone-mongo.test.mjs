import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateIphoneMongoIdentity, validateIphoneMongoServer} from '../scripts/iphone-mongo.mjs';

const voiceRoot = '/synthetic/outputs/v08-lifecycle-voice', localRoot = '/synthetic/outputs/v08-lifecycle-local';
const hash = root => createHash('sha256').update(root).digest('hex');
const uri = 'mongodb://127.0.0.1:27049/?replicaSet=taproom-lifecycle-local';
const voice = {version: 1, root: voiceRoot, owner: hash(voiceRoot), id: '558217b5-8df7-401b-91c6-cfdbb4cb2c21',
  appPort: 3135, database: 'taproom_lifecycle_voice_demo_00000000000000000000000000000001', uri};
const local = {version: 1, root: localRoot, owner: hash(localRoot).slice(0, 12), id: '109678e1-4440-41f9-a4c9-4251f46b452b',
  appPort: 3134, database: 'taproom_lifecycle_local_00000000000000000000000000000002', uri,
  mongoPort: 27049, replicaSet: 'taproom-lifecycle-local', mongoBin: '/synthetic/.runtime/mongodb/mongodb-macos-x86_64--8.0.32/bin/mongod'};
const identity = () => validateIphoneMongoIdentity({voiceRoot, voice: structuredClone(voice), local: structuredClone(local)});
const server = () => {
  const known = identity();
  return {options: {argv: [known.executable], parsed: {storage: {dbPath: known.dbPath}, net: {port: 27049, bindIp: '127.0.0.1'},
    replication: {replSet: 'taproom-lifecycle-local'}, processManagement: {pidFilePath: known.pidFile, fork: true},
    systemLog: {destination: 'file', path: known.logFile}}}, hello: {setName: 'taproom-lifecycle-local', isWritablePrimary: true},
  config: {config: {_id: 'taproom-lifecycle-local', members: [{_id: 0, host: '127.0.0.1:27049'}]}}};
};

test('both explicit manifests must identify the same fixed existing synthetic Mongo', () => {
  assert.equal(identity().dbPath, `${localRoot}/.runtime/lifecycle-local/mongo-data`);
  for (const update of [{uri: uri.replace('127.0.0.1', 'localhost')}, {uri: uri.replace('27049', '27050')},
    {uri: 'mongodb://credential:secret@127.0.0.1:27049/'}, {root: '/other'}, {owner: hash('/other')}, {appPort: 3134}, {database: 'business'}]) {
    assert.throws(() => validateIphoneMongoIdentity({voiceRoot, voice: {...voice, ...update}, local}), /IPHONE_MONGO_/);
  }
  for (const update of [{mongoPort: 27050}, {replicaSet: 'other'}, {mongoBin: '/other/mongod'}, {root: voiceRoot},
    {owner: voice.owner}, {appPort: 3135}, {database: 'business'}, {uri: uri + '&authSource=admin'}]) {
    assert.throws(() => validateIphoneMongoIdentity({voiceRoot, voice, local: {...local, ...update}}), /IPHONE_MONGO_/);
  }
});

test('read-only server identity rejects another binary/data path, network exposure or replica config', () => {
  assert.equal(validateIphoneMongoServer(identity(), server()), true);
  for (const mutate of [
    value => {value.options.argv[0] = '/other/mongod';},
    value => {value.options.parsed.storage.dbPath = '/other/data';},
    value => {value.options.parsed.net.bindIp = '0.0.0.0';},
    value => {value.options.parsed.net.port = 27018;},
    value => {value.options.parsed.replication.replSet = 'other';},
    value => {value.options.parsed.processManagement.pidFilePath = '/other/pid';},
    value => {value.options.parsed.processManagement.fork = false;},
    value => {value.options.parsed.systemLog.path = '/other/log';},
    value => {value.hello.setName = 'other';},
    value => {delete value.hello.setName;},
    value => {value.config.config.members.push({_id: 1, host: '127.0.0.1:27050'});},
    value => {value.config.config.members[0].host = 'other:27049';},
  ]) {
    const value = server(); mutate(value);
    assert.throws(() => validateIphoneMongoServer(identity(), value), /IPHONE_MONGO_/);
  }
});

test('an owned existing replica awaiting election is distinguished from an uninitialized replica', () => {
  const value = server(); value.hello.isWritablePrimary = false;
  assert.equal(validateIphoneMongoServer(identity(), value), false);
  delete value.config.config;
  assert.throws(() => validateIphoneMongoServer(identity(), value), /REPLICA_IDENTITY_MISMATCH/);
});
