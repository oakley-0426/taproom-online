import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync, realpathSync, writeFileSync, readFileSync, chmodSync, mkdirSync, statSync, symlinkSync, linkSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseModelConfiguration, loadApprovedModelConfiguration, parseVoiceConfiguration, loadApprovedVoiceConfiguration, parseAsrConfiguration, loadApprovedAsrConfiguration, overlayAsrConfiguration, unreadModelStatus, modelConfigurationKeys, voiceConfigurationKeys, asrConfigurationKeys} from '../scripts/local-trial-config.mjs';
import {parseTrialArguments, loadApprovedTrialConfiguration, validateTrialManifest, trialEnvironment, readinessReport, startOrReuse, stopOwned, saveReady, prepareRuntimeDirectories} from '../scripts/local-trial.mjs';

const synthetic = [
  'SYSTEM_ASSISTANT_ENABLED=true', 'SYSTEM_ASSISTANT_MODEL_SOURCE=dedicated',
  'SYSTEM_ASSISTANT_TOKENHUB_REGION=ap-guangzhou', 'SYSTEM_ASSISTANT_MODEL=deepseek/deepseek-v4-flash-vision-exp',
  'SYSTEM_ASSISTANT_TOKENHUB_API_KEY=synthetic-only-test-key', 'TAP_CONTROL_TENCENT_ENABLED=false', '',
].join('\n');
const syntheticVoice = synthetic.replace('TAP_CONTROL_TENCENT_ENABLED=false', 'TAP_CONTROL_TENCENT_ENABLED=true') + [
  'TAP_CONTROL_ASR_SECRET_ID=SYNTHETIC_ASR_ID', 'TAP_CONTROL_ASR_SECRET_KEY=SYNTHETIC_ASR_SECRET',
  'TAP_CONTROL_ASR_SESSION_TOKEN=SYNTHETIC_ASR_SESSION', 'BEER_SEARCH_PROVIDER=searchpro',
  'TENCENT_SEARCHPRO_API_KEY=SYNTHETIC_SEARCHPRO_KEY', 'TENCENT_TOKENHUB_API_KEY=SYNTHETIC_RESEARCH_KEY', 'TENCENT_RESEARCH_MODEL=hy3', '',
].join('\n');
const syntheticAsr = [
  'TAP_CONTROL_TENCENT_ENABLED=true', 'TAP_CONTROL_ASR_SECRET_ID=SYNTHETIC_NEW_ASR_ID',
  'TAP_CONTROL_ASR_SECRET_KEY=SYNTHETIC_NEW_ASR_SECRET', '',
].join('\n');
const manifest = {schema: 'taproom-local-trial-v1', root: '/synthetic/source', sourceCommit: 'a'.repeat(40), buildId: 'synthetic-build',
  nodeExecutable: '/synthetic/bin/node', appPort: 31999,
  mongo: {port: 27999, replicaSet: 'synthetic-rs', database: 'synthetic_only', executable: '/synthetic/bin/mongod', dbPath: '/synthetic/db', pidFile: '/synthetic/mongo.pid', pid: 54321, startedAt: 'Mon Oct 19 01:02:03 2026'}};
const record = {pid: 54322, startedAt: 'Mon Oct 19 01:03:04 2026', modelConfiguration: unreadModelStatus()};
const observations = setup => ({health: {status: 200, value: {app: 'taproom-internal', ready: true, version: '0.7.0'}},
  auth: {status: 200, value: {user: null, setup}}, page: {status: 200, value: `<body data-build-commit="${manifest.sourceCommit}" data-build-state="clean" data-deployment-environment="test">`}});
const report = setup => readinessReport(manifest, record, observations(setup), '0.7.0');

test('explicit manifest and approved source flags; no plan/status/stop private reads', () => {
  assert.deepEqual(parseTrialArguments(['start', '--manifest', '/known/public.json', '--approved-model-config', '/known/private.env']), {action: 'start', manifest: '/known/public.json', approvedModelConfig: '/known/private.env', approvedVoiceConfig: undefined, approvedAsrConfig: undefined, enableModel: false});
  assert.deepEqual(parseTrialArguments(['start', '--manifest', '/known/public.json', '--approved-voice-config', '/known/private.env']), {action: 'start', manifest: '/known/public.json', approvedModelConfig: undefined, approvedVoiceConfig: '/known/private.env', approvedAsrConfig: undefined, enableModel: false});
  for (const args of [[], ['start'], ['start', '--manifest', './relative.json'], ['plan', '--manifest', '/known/public.json', '--approved-model-config', '/known/private.env'], ['status', '--manifest', '/known/public.json', '--approved-model-config', '/known/private.env'], ['stop', '--manifest', '/known/public.json', '--approved-model-config', '/known/private.env'], ['start', '--manifest', '/known/public.json', '--manifest', '/other.json'], ['start', '--manifest', '/known/public.json', '--unknown', '/other.json']]) assert.throws(() => parseTrialArguments(args));
  for (const action of ['plan', 'status', 'stop']) assert.throws(() => parseTrialArguments([action, '--manifest', '/known/public.json', '--approved-voice-config', '/known/private.env']));
  assert.throws(() => parseTrialArguments(['start', '--manifest', '/known/public.json', '--approved-model-config', '/known/model.env', '--approved-voice-config', '/known/voice.env']), /APPROVED_CONFIG_SOURCES_CONFLICT/);
  assert.throws(() => parseTrialArguments(['start', '--manifest', '/known/public.json', '--approved-voice-config', '/known/voice.env', '--approved-voice-config', '/known/other.env']));
});

test('explicit ASR source is start-only, supports one model or voice base, and rejects duplicate sources', () => {
  const args = ['start', '--manifest', '/known/public.json', '--approved-asr-config', '/known/asr.env'];
  const only = parseTrialArguments(args);
  assert.equal(only.approvedAsrConfig, '/known/asr.env');
  assert.equal(only.approvedModelConfig, undefined);assert.equal(only.approvedVoiceConfig, undefined);
  for (const flag of ['--approved-model-config', '--approved-voice-config']) {
    const combined = parseTrialArguments([...args, flag, '/known/base.env']);
    assert.equal(combined.approvedAsrConfig, '/known/asr.env');
    assert.equal(combined[flag === '--approved-model-config' ? 'approvedModelConfig' : 'approvedVoiceConfig'], '/known/base.env');
  }
  for (const action of ['plan', 'status', 'stop']) assert.throws(() => parseTrialArguments([action, ...args.slice(1)]), /OPTION_DENIED_OR_DUPLICATE/);
  assert.throws(() => parseTrialArguments([...args, '--approved-asr-config', '/known/other.env']), /OPTION_DENIED_OR_DUPLICATE/);
  assert.throws(() => parseTrialArguments([...args, '--approved-model-config', '/known/model.env', '--approved-voice-config', '/known/voice.env']), /APPROVED_CONFIG_SOURCES_CONFLICT/);
});

test('model enable opt-in requires a model or voice source even with an ASR overlay, independent of flag order', () => {
  for (const source of ['--approved-model-config', '--approved-voice-config']) {
    for (const overlay of [[], ['--approved-asr-config','/known/asr.env']]) {
      for (const flags of [['--enable-model','--manifest','/known/public.json',source,'/known/private.env',...overlay], ['--manifest','/known/public.json',...overlay,source,'/known/private.env','--enable-model']]) {
        const parsed = parseTrialArguments(['start',...flags]);
        assert.equal(parsed.enableModel,true);assert.equal(parsed[source === '--approved-model-config' ? 'approvedModelConfig' : 'approvedVoiceConfig'],'/known/private.env');
        assert.equal(parsed.approvedAsrConfig,overlay.length?'/known/asr.env':undefined);
      }
    }
  }
  assert.throws(() => parseTrialArguments(['start','--manifest','/known/public.json','--enable-model']), /ENABLE_MODEL_REQUIRES_APPROVED_CONFIG/);
  assert.throws(() => parseTrialArguments(['start','--manifest','/known/public.json','--approved-asr-config','/known/asr.env','--enable-model']), /ENABLE_MODEL_REQUIRES_APPROVED_CONFIG/);
  assert.throws(() => parseTrialArguments(['start','--manifest','/known/public.json','--approved-model-config','/known/private.env','--enable-model','--enable-model']), /OPTION_DENIED_OR_DUPLICATE/);
  for (const action of ['plan','status','stop']) assert.throws(() => parseTrialArguments([action,'--manifest','/known/public.json','--enable-model']), /OPTION_DENIED_OR_DUPLICATE/);
});

test('complete app and Mongo identity required, without credentials or defaults', () => {
  assert.equal(validateTrialManifest(structuredClone(manifest), '/synthetic/source').mongo.database, 'synthetic_only');
  for (const field of Object.keys(manifest)) {const value = structuredClone(manifest); delete value[field]; assert.throws(() => validateTrialManifest(value, manifest.root));}
  for (const field of Object.keys(manifest.mongo)) {const value = structuredClone(manifest); delete value.mongo[field]; assert.throws(() => validateTrialManifest(value, manifest.root));}
  for (const change of [{root: '/different'}, {sourceCommit: 'short'}, {nodeExecutable: './node'}, {appPort: 80}, {buildId: '<unsafe>'}, {unexpectedSecret: 'never-accepted'}]) assert.throws(() => validateTrialManifest({...manifest, ...change}, manifest.root));
  for (const change of [{port: manifest.appPort}, {database: 'business?auth=secret'}, {executable: './mongod'}, {pid: 1}]) assert.throws(() => validateTrialManifest({...manifest, mongo: {...manifest.mongo, ...change}}, manifest.root));
});

test('shared runtime may be 0755 while launcher state stays 0700; unsafe permissions are not changed', () => {
  const temporary = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'taproom-trial-directory-test-')));
  try {
    const shared = path.join(temporary, '.runtime'), state = path.join(shared, 'local-trial-31999');
    mkdirSync(shared, {mode: 0o755}); chmodSync(shared, 0o755);
    prepareRuntimeDirectories(shared, state);
    assert.equal(statSync(shared).mode & 0o777, 0o755);
    assert.equal(statSync(state).mode & 0o777, 0o700);
    prepareRuntimeDirectories(shared, state);
    chmodSync(state, 0o755);
    assert.throws(() => prepareRuntimeDirectories(shared, state), /RUNTIME_DIRECTORY_UNSAFE/);
    assert.equal(statSync(state).mode & 0o777, 0o755);
    chmodSync(state, 0o700);
    for (const mode of [0o775, 0o757, 0o777]) {
      chmodSync(shared, mode);
      assert.throws(() => prepareRuntimeDirectories(shared, state), /RUNTIME_DIRECTORY_UNSAFE/);
      assert.equal(statSync(shared).mode & 0o777, mode);
      assert.equal(statSync(state).mode & 0o777, 0o700);
    }
    const created = path.join(temporary, 'new-runtime'), newState = path.join(created, 'local-trial-31998');
    prepareRuntimeDirectories(created, newState);
    assert.equal(statSync(created).mode & 0o777, 0o700);
    assert.equal(statSync(newState).mode & 0o777, 0o700);
  } finally {rmSync(temporary, {recursive: true, force: true});}
});

test('closed child environment preserves HOME and excludes inherited credentials', () => {
  const blocked = new Set(['NODE_OPTIONS', 'TENCENT_TOKENHUB_API_KEY', 'MONGODB_URI', 'SYSTEM_ASSISTANT_TOKENHUB_API_KEY', 'TAP_CONTROL_TENCENT_ENABLED', 'TAP_CONTROL_ASR_SECRET_KEY']);
  const source = new Proxy({HOME: '/original/home', PATH: '/known/bin', TMPDIR: '/original/tmp', LANG: 'en_US.UTF-8'}, {get(target, key) {if (blocked.has(key)) throw Error('unapproved environment read'); return target[key];}});
  const env = trialEnvironment(source, manifest);
  assert.equal(env.HOME, '/original/home');
  assert.equal(env.MONGODB_DB, 'synthetic_only');
  assert.equal(env.APP_DEPLOYMENT_ENV, 'test');
  assert.equal(env.SYSTEM_ASSISTANT_ENABLED, 'false');
  assert.equal(env.TAP_CONTROL_TENCENT_ENABLED, 'false');
  for (const name of ['NODE_OPTIONS', 'TENCENT_TOKENHUB_API_KEY', 'SYSTEM_ASSISTANT_TOKENHUB_API_KEY', 'TAP_CONTROL_ASR_SECRET_KEY']) assert.equal(Object.hasOwn(env, name), false);
  const configured = trialEnvironment(source, manifest, parseModelConfiguration(synthetic).env);
  assert.equal(configured.SYSTEM_ASSISTANT_ENABLED, 'true');
  assert.equal(configured.TAP_CONTROL_TENCENT_ENABLED, 'false');
});

test('literal whitelist supports valid CRLF/comments; disabled remains disabled', () => {
  for (const input of [synthetic, synthetic.replace(/\n/g, '\r\n'), '\uFEFF# comment\n' + synthetic.replace('=synthetic-only-test-key', '="synthetic-only-test-key" # comment')]) {
    const parsed = parseModelConfiguration(input);
    assert.equal(parsed.env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY, 'synthetic-only-test-key');
    assert.equal(parsed.status.text, true); assert.equal(parsed.status.image, true);
    assert.equal(parsed.status.asrEnabled, false); assert.equal(parsed.status.providerVerified, false);
    assert.equal(JSON.stringify(parsed.status).includes('synthetic-only-test-key'), false);
  }
  const disabled = parseModelConfiguration(synthetic.replace('SYSTEM_ASSISTANT_ENABLED=true', 'SYSTEM_ASSISTANT_ENABLED=false'));
  assert.equal(disabled.env.SYSTEM_ASSISTANT_ENABLED, 'false');
  assert.equal(disabled.status.configured, true); assert.equal(disabled.status.text, false); assert.equal(disabled.status.image, false);
  assert.equal(parseModelConfiguration(synthetic.replace('deepseek/deepseek-v4-flash-vision-exp', 'hy3')).status.image, false);
  for (const model of ['deepseek-v4-flash-0731', 'deepseek-v4-flash-202605', 'deepseek/deepseek-flash']) {
    const flash = parseModelConfiguration(synthetic.replace('deepseek/deepseek-v4-flash-vision-exp', model));
    assert.equal(flash.env.SYSTEM_ASSISTANT_MODEL, model);assert.equal(flash.status.model, model);assert.equal(flash.status.text, true);assert.equal(flash.status.image, false);assert.equal(flash.status.providerVerified, false);assert(!JSON.stringify(flash.status).includes('synthetic-only-test-key'));
  }
  for (const model of ['deepseek-v4-flash', 'deepseek/deepseek-v4-flash-0731', 'deepseek-v4-flash-202605-extra', 'deepseek-v4-flash-0731-extra', 'deepseek-flash', 'deepseek/deepseek-flash-extra', 'deepseek-v4.1-flash'])assert.throws(() => parseModelConfiguration(synthetic.replace('deepseek/deepseek-v4-flash-vision-exp', model)), error => error.code === 'MODEL_CONFIG_MODEL_DENIED');
  const noOptional = parseModelConfiguration(synthetic.replace('SYSTEM_ASSISTANT_TOKENHUB_REGION=ap-guangzhou\n', '').replace('TAP_CONTROL_TENCENT_ENABLED=false\n', ''));
  assert.equal(noOptional.env.TAP_CONTROL_TENCENT_ENABLED, 'false'); assert.equal(noOptional.status.keys.TAP_CONTROL_TENCENT_ENABLED, 'default');
});

test('explicit voice source loads only model ASR and SearchPro whitelist, without changing old model-only semantics', () => {
  const parsed = parseVoiceConfiguration(syntheticVoice);
  assert.equal(parsed.status.configurationScope, 'voice');assert.equal(parsed.status.asrConfigured, true);assert.equal(parsed.status.asrEnabled, true);
  assert.equal(parsed.status.searchConfigured, true);assert.equal(parsed.status.searchEnabled, true);assert.equal(parsed.status.researchConfigured, true);assert.equal(parsed.status.providerVerified, false);
  assert.equal(parsed.env.TAP_CONTROL_ASR_SECRET_KEY, 'SYNTHETIC_ASR_SECRET');assert.equal(parsed.env.TENCENT_SEARCHPRO_API_KEY, 'SYNTHETIC_SEARCHPRO_KEY');
  for (const model of ['deepseek-v4-flash-0731', 'deepseek-v4-flash-202605', 'deepseek/deepseek-flash']) {const flashResearch = parseVoiceConfiguration(syntheticVoice.replace('TENCENT_RESEARCH_MODEL=hy3', 'TENCENT_RESEARCH_MODEL=' + model));assert.equal(flashResearch.env.TENCENT_RESEARCH_MODEL, model);assert.equal(flashResearch.status.researchConfigured, true);}
  assert.throws(() => parseVoiceConfiguration(syntheticVoice.replace('TENCENT_RESEARCH_MODEL=hy3', 'TENCENT_RESEARCH_MODEL=deepseek-v4-flash')), error => error.code === 'VOICE_CONFIG_RESEARCH_MODEL_DENIED');
  assert.deepEqual(Object.keys(parsed.status.keys), voiceConfigurationKeys);
  for (const secret of ['synthetic-only-test-key', 'SYNTHETIC_ASR_SECRET', 'SYNTHETIC_ASR_SESSION', 'SYNTHETIC_SEARCHPRO_KEY', 'SYNTHETIC_RESEARCH_KEY']) assert(!JSON.stringify(parsed.status).includes(secret));
  assert.throws(() => parseModelConfiguration(syntheticVoice));
  const onlyModel = parseVoiceConfiguration(synthetic);
  assert.equal(onlyModel.status.text, true);assert.equal(onlyModel.status.asrConfigured, false);assert.equal(onlyModel.status.asrEnabled, false);assert.equal(onlyModel.status.searchConfigured, false);assert.equal(onlyModel.status.searchEnabled, false);assert.equal(onlyModel.status.researchConfigured, false);
  const standby = parseVoiceConfiguration(syntheticVoice.replace('TAP_CONTROL_TENCENT_ENABLED=true', 'TAP_CONTROL_TENCENT_ENABLED=false'));
  assert.equal(standby.status.asrConfigured, true);assert.equal(standby.status.asrEnabled, false);
  const alias = parseVoiceConfiguration(syntheticVoice.replace('TENCENT_SEARCHPRO_API_KEY=', 'TENCENTCLOUD_WSA_APIKEY='));assert.equal(alias.status.searchEnabled, true);
});

test('voice credentials reach only the new child scope and cannot be inherited or applied with the old flag', () => {
  const parsed = parseVoiceConfiguration(syntheticVoice), source = new Proxy({HOME:'/original/home'}, {get(target, key) {if (voiceConfigurationKeys.includes(key)) throw Error('must not inspect inherited credentials');return target[key];}});
  const env = trialEnvironment(source, manifest, parsed.env, parsed.status.configurationScope);
  assert.equal(env.HOME, '/original/home');assert.equal(env.TAP_CONTROL_TENCENT_ENABLED, 'true');assert.equal(env.TAP_CONTROL_ASR_SECRET_KEY, 'SYNTHETIC_ASR_SECRET');assert.equal(env.TENCENT_SEARCHPRO_API_KEY, 'SYNTHETIC_SEARCHPRO_KEY');assert.equal(env.MONGODB_DB, 'synthetic_only');
  assert.throws(() => trialEnvironment(source, manifest, parsed.env), /MODEL_ENV_KEY_DENIED/);
  assert.throws(() => trialEnvironment(source, manifest, {...parsed.env,NODE_OPTIONS:'--inspect'},'voice'), /MODEL_ENV_KEY_DENIED/);
  assert.throws(() => trialEnvironment(source, manifest, parsed.env, 'arbitrary'), /CONFIGURATION_SCOPE_DENIED/);
  const empty = trialEnvironment(source, manifest);assert.equal(empty.TAP_CONTROL_TENCENT_ENABLED, 'false');assert.equal(Object.hasOwn(empty, 'TAP_CONTROL_ASR_SECRET_KEY'), false);assert.equal(Object.hasOwn(empty, 'TENCENT_SEARCHPRO_API_KEY'), false);
});

test('voice source rejects incomplete ASR, unsupported providers and nonliteral secret configuration with fixed codes', () => {
  for (const input of [syntheticVoice + 'MONGODB_URI=forbidden\n', syntheticVoice + 'NEXT_PUBLIC_SECRET=forbidden\n', syntheticVoice + 'TENCENT_SEARCHPRO_API_KEY=duplicate\n', syntheticVoice.replace('SYNTHETIC_ASR_ID','bad id'), syntheticVoice.replace('SYNTHETIC_ASR_SECRET',''), syntheticVoice.replace('TAP_CONTROL_ASR_SECRET_KEY=SYNTHETIC_ASR_SECRET\n',''), syntheticVoice.replace('SYNTHETIC_ASR_SESSION','bad session token'), syntheticVoice.replace('BEER_SEARCH_PROVIDER=searchpro','BEER_SEARCH_PROVIDER=arbitrary'), syntheticVoice.replace('SYNTHETIC_SEARCHPRO_KEY','$UNAPPROVED'), syntheticVoice.replace('SYNTHETIC_RESEARCH_KEY','`unapproved`'), syntheticVoice.replace('TENCENT_RESEARCH_MODEL=hy3','TENCENT_RESEARCH_MODEL=arbitrary'), syntheticVoice.replace('TENCENT_TOKENHUB_API_KEY=SYNTHETIC_RESEARCH_KEY\n','')]) {
    assert.throws(() => parseVoiceConfiguration(input), error => /^(?:VOICE|MODEL)_CONFIG_[A-Z_]+$/.test(error.message) && !error.message.includes('SYNTHETIC_'));
  }
  assert.throws(() => parseVoiceConfiguration(synthetic.replace('TAP_CONTROL_TENCENT_ENABLED=false','TAP_CONTROL_TENCENT_ENABLED=true')), /VOICE_CONFIG_ASR_CREDENTIALS_REQUIRED/);
});

test('ASR-only configuration has no model dependency or inherited settings, and reports no credential values', () => {
  const parsed = parseAsrConfiguration(syntheticAsr);
  assert.deepEqual(Object.keys(parsed.env), asrConfigurationKeys.filter(name => name !== 'TAP_CONTROL_ASR_SESSION_TOKEN'));
  assert.equal(parsed.status.configurationScope, 'asr');assert.equal(parsed.status.asrConfigured, true);assert.equal(parsed.status.asrEnabled, true);
  for (const key of ['configured', 'enabled', 'text', 'image', 'searchConfigured', 'searchEnabled', 'researchConfigured', 'providerVerified']) assert.equal(parsed.status[key], false);
  assert(!JSON.stringify(parsed.status).includes('SYNTHETIC_NEW_ASR'));
  const source = new Proxy({HOME:'/original/home'}, {get(target, key) {if (voiceConfigurationKeys.includes(key)) throw Error('inherited credentials must not be read');return target[key];}});
  const env = trialEnvironment(source, manifest, parsed.env, parsed.status.configurationScope);
  assert.equal(env.SYSTEM_ASSISTANT_ENABLED, 'false');assert.equal(env.TAP_CONTROL_TENCENT_ENABLED, 'true');assert.equal(env.TAP_CONTROL_ASR_SECRET_KEY, 'SYNTHETIC_NEW_ASR_SECRET');
  assert.equal(Object.hasOwn(env, 'SYSTEM_ASSISTANT_TOKENHUB_API_KEY'), false);assert.equal(Object.hasOwn(env, 'TENCENT_SEARCHPRO_API_KEY'), false);
  assert.throws(() => trialEnvironment(source, manifest, {...parsed.env,SYSTEM_ASSISTANT_ENABLED:'true'}, 'asr'), /MODEL_ENV_KEY_DENIED/);
  assert.throws(() => parseModelConfiguration(syntheticAsr));assert.throws(() => parseVoiceConfiguration(syntheticAsr));
  const disabled = parseAsrConfiguration('TAP_CONTROL_TENCENT_ENABLED=false\n');
  assert.equal(disabled.status.asrEnabled, false);assert.equal(disabled.status.asrConfigured, false);
  const standby = parseAsrConfiguration(syntheticAsr.replace('=true', '=false'));
  assert.equal(standby.status.asrConfigured, true);assert.equal(standby.status.asrEnabled, false);
  assert.equal(parseAsrConfiguration(syntheticAsr + 'TAP_CONTROL_ASR_SESSION_TOKEN=SYNTHETIC_NEW_STS\n').env.TAP_CONTROL_ASR_SESSION_TOKEN, 'SYNTHETIC_NEW_STS');
});

test('ASR overlay preserves model/search configuration and clears the entire previous ASR scope', () => {
  for (const base of [parseModelConfiguration(synthetic), parseModelConfiguration(synthetic.replace('SYSTEM_ASSISTANT_ENABLED=true','SYSTEM_ASSISTANT_ENABLED=false')), parseVoiceConfiguration(syntheticVoice)]) {
    const before = structuredClone(base), asr = parseAsrConfiguration(syntheticAsr), combined = overlayAsrConfiguration(base, asr);
    assert.deepEqual(base, before, 'source configuration must remain untouched');
    for (const [key, value] of Object.entries(base.env)) if (!asrConfigurationKeys.includes(key)) assert.equal(combined.env[key], value);
    assert.equal(combined.status.configurationScope, 'voice');assert.equal(combined.status.text, base.status.text);assert.equal(combined.status.image, base.status.image);
    assert.equal(combined.status.searchEnabled, base.status.searchEnabled ?? false);assert.equal(combined.status.researchConfigured, base.status.researchConfigured ?? false);
    assert.equal(combined.env.TAP_CONTROL_ASR_SECRET_ID, asr.env.TAP_CONTROL_ASR_SECRET_ID);assert.equal(combined.env.TAP_CONTROL_ASR_SECRET_KEY, asr.env.TAP_CONTROL_ASR_SECRET_KEY);
    assert.equal(Object.hasOwn(combined.env, 'TAP_CONTROL_ASR_SESSION_TOKEN'), false, 'permanent credentials must not retain old STS token');
    assert.equal(combined.status.keys.TAP_CONTROL_ASR_SESSION_TOKEN, 'default');assert.equal(combined.status.asrEnabled, true);
    assert(!JSON.stringify(combined.status).includes('SYNTHETIC_'));
    const disabled = overlayAsrConfiguration(base, parseAsrConfiguration('TAP_CONTROL_TENCENT_ENABLED=false\n'));
    assert.equal(disabled.status.asrEnabled, false);assert.equal(disabled.status.text, base.status.text);
    for (const key of asrConfigurationKeys.slice(1)) assert.equal(Object.hasOwn(disabled.env, key), false);
  }
});

test('strict ASR-only parser rejects unrelated, incomplete and nonliteral settings using fixed codes', () => {
  const invalid = [syntheticAsr + 'SYSTEM_ASSISTANT_ENABLED=true\n', syntheticAsr + 'TENCENT_SEARCHPRO_API_KEY=SYNTHETIC_FORBIDDEN\n', syntheticAsr + 'MONGODB_URI=SYNTHETIC_FORBIDDEN\n',
    syntheticAsr + 'TAP_CONTROL_ASR_SECRET_ID=duplicate\n', syntheticAsr.replace('SYNTHETIC_NEW_ASR_ID', 'bad id'), syntheticAsr.replace('SYNTHETIC_NEW_ASR_SECRET', ''),
    syntheticAsr.replace('TAP_CONTROL_ASR_SECRET_KEY=SYNTHETIC_NEW_ASR_SECRET\n', ''), syntheticAsr.replace('SYNTHETIC_NEW_ASR_SECRET', '$UNAPPROVED'), syntheticAsr.replace('SYNTHETIC_NEW_ASR_SECRET', '`unapproved`'),
    syntheticAsr + 'TAP_CONTROL_ASR_SESSION_TOKEN=bad token\n', syntheticAsr.replace('=true', '=yes'), syntheticAsr.replace('TAP_CONTROL_TENCENT_ENABLED=true\n', ''), 'TAP_CONTROL_TENCENT_ENABLED=true\n'];
  for (const input of invalid) assert.throws(() => parseAsrConfiguration(input), error => /^ASR_CONFIG_[A-Z_]+$/.test(error.message) && !error.message.includes('SYNTHETIC_'));
});

test('unsafe or unsupported config fails with fixed codes, never raw secret values', () => {
  const bad = [synthetic + 'NODE_OPTIONS=--inspect\n', synthetic + 'NEXT_PUBLIC_KEY=synthetic\n', synthetic + 'SYSTEM_ASSISTANT_MODEL=hy3\n', synthetic.replace('dedicated', 'research'), synthetic.replace('ap-guangzhou', 'ap-singapore'), synthetic.replace('SYSTEM_ASSISTANT_ENABLED=true', 'SYSTEM_ASSISTANT_ENABLED=1'), synthetic.replace('synthetic-only-test-key', ''), synthetic.replace('synthetic-only-test-key', 'bad key'), synthetic.replace('synthetic-only-test-key', '$UNAPPROVED'), synthetic.replace('synthetic-only-test-key', '`unapproved`'), synthetic.replace('TAP_CONTROL_TENCENT_ENABLED=false', 'TAP_CONTROL_TENCENT_ENABLED=true'), synthetic.replace('SYSTEM_ASSISTANT_MODEL_SOURCE=', 'export SYSTEM_ASSISTANT_MODEL_SOURCE='), synthetic + '\0', synthetic + 'x'.repeat(16385), synthetic.replace('=synthetic-only-test-key', '="unterminated')];
  for (const input of bad) assert.throws(() => parseModelConfiguration(input), error => /^MODEL_CONFIG_[A-Z_]+$/.test(error.message) && !error.message.includes('synthetic-only-test-key'));
  assert.deepEqual(Object.values(unreadModelStatus().keys), modelConfigurationKeys.map(() => 'not-read'));
});

test('secure explicit loader reads only synthetic 0600 file and rejects unsafe files', () => {
  const temporary = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'taproom-trial-config-test-')));
  try {
    chmodSync(temporary, 0o700);
    const file = path.join(temporary, 'synthetic.env');
    writeFileSync(file, synthetic, {mode: 0o600});
    const original = readFileSync(file);
    assert.equal(loadApprovedModelConfiguration(file).status.configured, true);
    assert.deepEqual(readFileSync(file), original);
    assert.throws(() => loadApprovedModelConfiguration(path.join(temporary, 'absent.env')), /MODEL_CONFIG_READ_FAILED/);
    chmodSync(file, 0o644); assert.throws(() => loadApprovedModelConfiguration(file), /MODEL_CONFIG_FILE_UNSAFE/); chmodSync(file, 0o600);
    const symbolic = path.join(temporary, 'symlink.env'); symlinkSync(file, symbolic);
    assert.throws(() => loadApprovedModelConfiguration(symbolic), /MODEL_CONFIG_PATH_UNSAFE/);
    const hard = path.join(temporary, 'hardlink.env'); linkSync(file, hard);
    assert.throws(() => loadApprovedModelConfiguration(file), /MODEL_CONFIG_FILE_UNSAFE/); rmSync(hard);
    chmodSync(temporary, 0o722); assert.throws(() => loadApprovedModelConfiguration(file), /MODEL_CONFIG_DIRECTORY_UNSAFE/); chmodSync(temporary, 0o700);
    writeFileSync(file, Buffer.from([0xff, 0xfe, 0xfd])); assert.throws(() => loadApprovedModelConfiguration(file), /MODEL_CONFIG_ENCODING_OR_SIZE/);
  } finally {rmSync(temporary, {recursive: true, force: true});}
});

test('voice loader reuses private-file checks and never copies or rewrites the explicit source', () => {
  const temporary=realpathSync(mkdtempSync(path.join(os.tmpdir(),'taproom-trial-voice-config-test-')));
  try {
    chmodSync(temporary,0o700);const file=path.join(temporary,'synthetic-voice.env');writeFileSync(file,syntheticVoice,{mode:0o600});const before=readFileSync(file);
    assert.equal(loadApprovedVoiceConfiguration(file).status.asrEnabled,true);assert.deepEqual(readFileSync(file),before);
    chmodSync(file,0o644);assert.throws(()=>loadApprovedVoiceConfiguration(file),/VOICE_CONFIG_FILE_UNSAFE/);chmodSync(file,0o600);
    const symbolic=path.join(temporary,'linked.env');symlinkSync(file,symbolic);assert.throws(()=>loadApprovedVoiceConfiguration(symbolic),/VOICE_CONFIG_PATH_UNSAFE/);
    const hard=path.join(temporary,'hard.env');linkSync(file,hard);assert.throws(()=>loadApprovedVoiceConfiguration(file),/VOICE_CONFIG_FILE_UNSAFE/);rmSync(hard);
    chmodSync(temporary,0o722);assert.throws(()=>loadApprovedVoiceConfiguration(file),/VOICE_CONFIG_DIRECTORY_UNSAFE/);chmodSync(temporary,0o700);
  } finally {rmSync(temporary,{recursive:true,force:true});}
});

test('ASR loader and selected-source composition read only explicit protected files without copying or rewriting them', () => {
  const temporary = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'taproom-trial-asr-config-test-')));
  try {
    chmodSync(temporary, 0o700);
    const modelFile = path.join(temporary, 'model.env'), voiceFile = path.join(temporary, 'voice.env'), asrFile = path.join(temporary, 'asr.env');
    for (const [file, text] of [[modelFile,synthetic], [voiceFile,syntheticVoice], [asrFile,syntheticAsr]]) writeFileSync(file, text, {mode:0o600});
    const before = [modelFile,voiceFile,asrFile].map(file => readFileSync(file));
    const only = loadApprovedTrialConfiguration({approvedAsrConfig:asrFile});
    assert.equal(only.status.configurationScope, 'asr');assert.equal(only.status.asrEnabled, true);assert.equal(only.status.text, false);
    for (const base of [{approvedModelConfig:modelFile}, {approvedVoiceConfig:voiceFile}]) {
      const combined = loadApprovedTrialConfiguration({...base,approvedAsrConfig:asrFile});
      assert.equal(combined.status.asrEnabled, true);assert.equal(combined.status.text, true);assert.equal(combined.env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY, 'synthetic-only-test-key');
      assert.equal(combined.env.TAP_CONTROL_ASR_SECRET_KEY, 'SYNTHETIC_NEW_ASR_SECRET');assert.equal(Object.hasOwn(combined.env,'TAP_CONTROL_ASR_SESSION_TOKEN'),false);
      if (base.approvedVoiceConfig) assert.equal(combined.env.TENCENT_SEARCHPRO_API_KEY,'SYNTHETIC_SEARCHPRO_KEY');
    }
    assert.deepEqual(loadApprovedTrialConfiguration({}), {env:{},status:unreadModelStatus()});
    assert.throws(() => loadApprovedTrialConfiguration({approvedModelConfig:modelFile,approvedVoiceConfig:voiceFile,approvedAsrConfig:asrFile}), /APPROVED_CONFIG_SOURCES_CONFLICT/);
    [modelFile,voiceFile,asrFile].forEach((file,index) => assert.deepEqual(readFileSync(file),before[index]));
    chmodSync(asrFile,0o644);assert.throws(() => loadApprovedAsrConfiguration(asrFile), /ASR_CONFIG_FILE_UNSAFE/);chmodSync(asrFile,0o600);
    const linked = path.join(temporary,'linked.env');symlinkSync(asrFile,linked);assert.throws(() => loadApprovedAsrConfiguration(linked), /ASR_CONFIG_PATH_UNSAFE/);
    const hard = path.join(temporary,'hard.env');linkSync(asrFile,hard);assert.throws(() => loadApprovedAsrConfiguration(asrFile), /ASR_CONFIG_FILE_UNSAFE/);rmSync(hard);
    chmodSync(temporary,0o722);assert.throws(() => loadApprovedAsrConfiguration(asrFile), /ASR_CONFIG_DIRECTORY_UNSAFE/);chmodSync(temporary,0o700);
    assert.throws(() => loadApprovedAsrConfiguration(path.join(temporary,'SYNTHETIC_PRIVATE_ABSENT.env')), error => error.message === 'ASR_CONFIG_READ_FAILED');
    writeFileSync(asrFile,Buffer.from([0xff,0xfe]));assert.throws(() => loadApprovedAsrConfiguration(asrFile), /ASR_CONFIG_ENCODING_OR_SIZE/);
  } finally {rmSync(temporary,{recursive:true,force:true});}
});

test('both first setup and existing accounts are ready with accurate password guidance', () => {
  const first = report(true), existing = report(false);
  assert.equal(first.ready, true); assert.equal(first.firstSetup, true); assert.match(first.accountAction, /set a password/);
  assert.equal(existing.ready, true); assert.equal(existing.firstSetup, false); assert.match(existing.accountAction, /existing account and password/);
  for (const result of [first, existing]) {assert.equal(result.passwordKnownByLauncher, false); assert.equal(result.accountsCreatedByLauncher, false); assert.equal(result.databaseWritesByLauncher, false); assert.equal(result.asrEnabled, false);}
  const disabled = parseModelConfiguration(synthetic.replace('SYSTEM_ASSISTANT_ENABLED=true', 'SYSTEM_ASSISTANT_ENABLED=false'));
  const disabledReport = readinessReport(manifest, {...record, modelConfiguration: disabled.status}, observations(false), '0.7.0');
  assert.equal(disabledReport.ready, true); assert.equal(disabledReport.modelConfiguration.configured, true);
  assert.equal(disabledReport.modelConfiguration.enabled, false); assert.equal(disabledReport.modelConfiguration.text, false);
  assert.equal(disabledReport.modelConfiguration.image, false); assert.equal(disabledReport.modelConfiguration.asrEnabled, false);
});

test('ready metadata distinguishes voice configuration from actual external provider verification', () => {
  const voice=parseVoiceConfiguration(syntheticVoice), result=readinessReport(manifest,{...record,modelConfiguration:voice.status},observations(false),'0.7.0');
  assert.equal(result.ready,true);assert.equal(result.asrEnabled,true);assert.equal(result.searchEnabled,true);assert.equal(result.providerVerified,false);assert.equal(result.modelConfiguration.configurationScope,'voice');
  assert(!JSON.stringify(result).includes('SYNTHETIC_ASR_SECRET'));assert(!JSON.stringify(result).includes('SYNTHETIC_SEARCHPRO_KEY'));
  const onlyModel=readinessReport(manifest,{...record,modelConfiguration:parseVoiceConfiguration(synthetic).status},observations(false),'0.7.0');assert.equal(onlyModel.asrEnabled,false);assert.equal(onlyModel.searchEnabled,false);
  assert.throws(()=>readinessReport(manifest,{...record,modelConfiguration:{...voice.status,asrConfigured:false}},observations(false),'0.7.0'),/APP_MODEL_RECORD_INVALID/);
});

test('ASR-only readiness is independent of model readiness and rejects contradictory safe metadata', () => {
  const asr = parseAsrConfiguration(syntheticAsr), result = readinessReport(manifest,{...record,modelConfiguration:asr.status},observations(false),'0.7.0');
  assert.equal(result.ready,true);assert.equal(result.asrEnabled,true);assert.equal(result.searchEnabled,false);assert.equal(result.providerVerified,false);
  assert.equal(result.modelConfiguration.configurationScope,'asr');assert.equal(result.modelConfiguration.configured,false);assert.equal(result.modelConfiguration.enabled,false);
  assert.equal(result.modelConfiguration.text,false);assert.equal(result.modelConfiguration.image,false);
  for (const key of ['model','provider','region']) assert.equal(Object.hasOwn(result.modelConfiguration,key),false);
  assert(!JSON.stringify(result).includes('SYNTHETIC_NEW_ASR'));
  for (const change of [{configured:true},{enabled:true},{text:true},{image:true},{asrConfigured:false},{searchEnabled:true},{providerVerified:true}]) {
    assert.throws(() => readinessReport(manifest,{...record,modelConfiguration:{...asr.status,...change}},observations(false),'0.7.0'), /APP_MODEL_RECORD_INVALID/);
  }
  for (const base of [parseModelConfiguration(synthetic),parseVoiceConfiguration(syntheticVoice)]) {
    const combined = overlayAsrConfiguration(base,asr), ready = readinessReport(manifest,{...record,modelConfiguration:combined.status},observations(false),'0.7.0');
    assert.equal(ready.asrEnabled,true);assert.equal(ready.modelConfiguration.text,true);assert.equal(ready.searchEnabled,base.status.searchEnabled??false);
  }
});

test('current Flash model selection survives readiness for model, voice and ASR-composed configuration', () => {
  for (const model of ['deepseek-v4-flash-0731', 'deepseek-v4-flash-202605', 'deepseek/deepseek-flash']) {
    for (const enabled of [true, false]) {
      const modelText = synthetic.replace('deepseek/deepseek-v4-flash-vision-exp', model).replace('SYSTEM_ASSISTANT_ENABLED=true', `SYSTEM_ASSISTANT_ENABLED=${enabled}`);
      const voiceText = syntheticVoice.replace('deepseek/deepseek-v4-flash-vision-exp', model).replace('SYSTEM_ASSISTANT_ENABLED=true', `SYSTEM_ASSISTANT_ENABLED=${enabled}`);
      for (const base of [parseModelConfiguration(modelText), parseVoiceConfiguration(voiceText)]) {
        for (const configuration of [base, overlayAsrConfiguration(base, parseAsrConfiguration(syntheticAsr))]) {
          const result = readinessReport(manifest, {...record, modelConfiguration: configuration.status}, observations(false), '0.7.0');
          assert.equal(result.ready, true);assert.equal(result.modelConfiguration.model, model);
          assert.equal(result.modelConfiguration.text, enabled);assert.equal(result.modelConfiguration.image, false);
          assert.equal(result.asrEnabled, configuration.status.asrEnabled);assert.equal(result.providerVerified, false);
          assert(!JSON.stringify(result).includes('synthetic-only-test-key'));
        }
      }
    }
  }
  const configured = parseModelConfiguration(synthetic).status;
  for (const model of ['deepseek-v4-flash', 'deepseek/deepseek-v4-flash-0731', 'deepseek/deepseek-flash-extra']) {
    assert.throws(() => readinessReport(manifest, {...record, modelConfiguration: {...configured, model}}, observations(false), '0.7.0'), /APP_MODEL_RECORD_INVALID/);
  }
});

test('readiness requires health, anonymous auth metadata and exact compiled identity', () => {
  for (const mutate of [value => value.health.status = 503, value => value.health.value.ready = false, value => value.health.value.version = 'wrong', value => value.auth.value.setup = undefined, value => value.auth.value.user = {id: 'unexpected'}, value => value.page.value = value.page.value.replace(manifest.sourceCommit, 'b'.repeat(40)), value => value.page.value = value.page.value.replace('clean', 'dirty')]) {
    const observation = observations(false); mutate(observation);
    assert.throws(() => readinessReport(manifest, record, observation, '0.7.0'));
  }
});

function fakeRuntime() {
  let stored = null;
  const calls = [];
  const runtime = {
    readRecord: () => {calls.push('read'); return stored;},
    status: async () => {calls.push('status'); return report(false);},
    saveReady: () => calls.push('ready'), available: async () => calls.push('available'),
    loadConfiguration: () => {calls.push('load'); return parseModelConfiguration(synthetic);},
    spawn: async configuration => {calls.push('spawn'); assert.equal(configuration.status.asrEnabled, false); return record;},
    saveRecord: value => {calls.push('record'); stored = value;},
    abortUnrecordedSpawn: async () => calls.push('abort-unrecorded'),
    waitReady: async () => {calls.push('wait'); return report(false);},
  };
  return {runtime, calls, setRecord: value => stored = value};
}
test('repeated start reuses verified ready process and never rereads config or respawns', async () => {
  const {runtime, calls} = fakeRuntime();
  const first = await startOrReuse(runtime, '/explicit/synthetic.env');
  assert.equal(first.reused, false); assert.equal(first.configurationRequestApplied, true);
  assert.deepEqual(calls, ['read', 'available', 'load', 'spawn', 'record', 'wait', 'ready']);
  calls.length = 0;
  const second = await startOrReuse(runtime, '/different/source-must-not-be-read.env');
  assert.equal(second.reused, true); assert.equal(second.configurationRequestApplied, false);
  assert.deepEqual(calls, ['read', 'status', 'ready']);
});

test('requesting an explicit voice source never changes the configuration of an existing ready process', async () => {
  const {runtime,calls,setRecord}=fakeRuntime();setRecord(record);
  runtime.loadConfiguration=()=>{throw Error('running process must not read new voice source');};
  const result=await startOrReuse(runtime,'/explicit/must-not-read-voice.env');
  assert.equal(result.reused,true);assert.equal(result.configurationRequestApplied,false);assert.equal(result.asrEnabled,false);assert.equal(result.searchEnabled,false);assert.deepEqual(calls,['read','status','ready']);
});

test('ASR overlay is loaded only for a new start and cannot reconfigure an existing process', async () => {
  const {runtime,calls,setRecord} = fakeRuntime();setRecord(record);
  runtime.loadConfiguration = () => {throw Error('ASR private source must not be read for a reused process');};
  const reused = await startOrReuse(runtime,'/explicit/asr-must-not-be-read.env');
  assert.equal(reused.reused,true);assert.equal(reused.configurationRequestApplied,false);assert.deepEqual(calls,['read','status','ready']);
  setRecord(null);calls.length=0;
  let spawned;
  runtime.loadConfiguration = () => {calls.push('load-asr');return parseAsrConfiguration(syntheticAsr);};
  runtime.spawn = async configuration => {calls.push('spawn');spawned=configuration;return {...record,modelConfiguration:configuration.status};};
  runtime.waitReady = async value => {calls.push('wait');return readinessReport(manifest,value,observations(false),'0.7.0');};
  const started = await startOrReuse(runtime,'/explicit/synthetic-asr.env');
  assert.equal(started.reused,false);assert.equal(started.asrEnabled,true);assert.equal(started.modelConfiguration.text,false);assert.equal(spawned.env.TAP_CONTROL_ASR_SECRET_KEY,'SYNTHETIC_NEW_ASR_SECRET');
  assert.deepEqual(calls,['read','available','load-asr','spawn','record','wait','ready']);
});

test('explicit enable changes only a new child model, preserving an optional ASR overlay and source files', async () => {
  for (const [parse,input] of [[parseModelConfiguration,synthetic],[parseVoiceConfiguration,synthetic],[parseVoiceConfiguration,syntheticVoice]]) {
    for (const model of ['deepseek/deepseek-v4-flash-vision-exp', 'hy3', 'deepseek-v4-flash-0731', 'deepseek-v4-flash-202605', 'deepseek/deepseek-flash']) {
      for (const withAsr of [false,true]) {
        const temporary = realpathSync(mkdtempSync(path.join(os.tmpdir(),'taproom-trial-enable-test-')));
        try {
          chmodSync(temporary,0o700);
          const file = path.join(temporary,'synthetic.env'), asrFile = path.join(temporary,'synthetic-asr.env');
          const disabled = input.replace('SYSTEM_ASSISTANT_ENABLED=true','SYSTEM_ASSISTANT_ENABLED=false').replace('deepseek/deepseek-v4-flash-vision-exp',model);
          writeFileSync(file,disabled,{mode:0o600});writeFileSync(asrFile,syntheticAsr,{mode:0o600});
          const options = {[parse === parseVoiceConfiguration ? 'approvedVoiceConfig' : 'approvedModelConfig']:file,...(withAsr?{approvedAsrConfig:asrFile}:{})};
          const original = withAsr ? overlayAsrConfiguration(parse(disabled),parseAsrConfiguration(syntheticAsr)) : parse(disabled);
          const before = [readFileSync(file),readFileSync(asrFile)];
          const {runtime} = fakeRuntime();let loaded,launched;
          runtime.loadConfiguration = () => loaded = loadApprovedTrialConfiguration(options);
          runtime.spawn = async value => {launched=value;return {...record,modelConfiguration:value.status};};
          runtime.waitReady = async value => readinessReport(manifest,value,observations(false),'0.7.0');
          const result = await startOrReuse(runtime,file,true);
          assert.equal(launched.env.SYSTEM_ASSISTANT_ENABLED,'true');assert.equal(result.modelConfiguration.enabled,true);assert.equal(result.modelConfiguration.text,true);
          assert.equal(result.modelConfiguration.image,model==='deepseek/deepseek-v4-flash-vision-exp');assert.equal(result.providerVerified,false);
          assert.equal(result.asrEnabled,original.status.asrEnabled);assert.equal(result.searchEnabled,original.status.searchEnabled??false);
          assert.deepEqual({...launched.env,SYSTEM_ASSISTANT_ENABLED:'false'},original.env);
          assert.deepEqual({...launched.status,enabled:false,text:false,image:false},original.status);
          assert.deepEqual(readFileSync(file),before[0]);assert.deepEqual(readFileSync(asrFile),before[1]);assert.deepEqual(loaded,original);
        } finally {rmSync(temporary,{recursive:true,force:true});}
      }
    }
  }
});

test('omitting model enable opt-in preserves a disabled approved model after ASR composition', async () => {
  const disabled = parseModelConfiguration(synthetic.replace('SYSTEM_ASSISTANT_ENABLED=true','SYSTEM_ASSISTANT_ENABLED=false'));
  for (const configuration of [disabled,overlayAsrConfiguration(disabled,parseAsrConfiguration(syntheticAsr))]) {
    const {runtime} = fakeRuntime();
    runtime.loadConfiguration = () => configuration;
    runtime.spawn = async value => {assert.equal(value.env.SYSTEM_ASSISTANT_ENABLED,'false');return {...record,modelConfiguration:value.status};};
    runtime.waitReady = async value => readinessReport(manifest,value,observations(false),'0.7.0');
    const result = await startOrReuse(runtime,'/explicit/synthetic.env');
    assert.equal(result.modelConfiguration.enabled,false);assert.equal(result.modelConfiguration.text,false);assert.equal(result.modelConfiguration.image,false);
    assert.equal(result.asrEnabled,configuration.status.asrEnabled);
  }
});

test('combined model enable and ASR request never loads or changes an existing ready process', async () => {
  const {runtime,calls,setRecord} = fakeRuntime();setRecord(record);
  runtime.loadConfiguration = () => {throw Error('existing process must not load either enable or ASR request');};
  const result = await startOrReuse(runtime,'/explicit/must-not-read.env',true);
  assert.equal(result.reused,true);assert.equal(result.configurationRequestApplied,false);assert.equal(result.asrEnabled,false);
  assert.equal(result.modelConfiguration.enabled,false);assert.equal(result.modelConfiguration.text,false);assert.equal(result.modelConfiguration.image,false);
  assert.deepEqual(calls,['read','status','ready']);
});

test('model enable cannot claim readiness without an approved model source or from ASR-only loaded settings', async () => {
  const {runtime,calls} = fakeRuntime();
  await assert.rejects(startOrReuse(runtime,undefined,true), /ENABLE_MODEL_REQUIRES_APPROVED_CONFIG/);assert.deepEqual(calls,[]);
  runtime.loadConfiguration = () => {calls.push('load-asr');return parseAsrConfiguration(syntheticAsr);};
  await assert.rejects(startOrReuse(runtime,'/explicit/synthetic-asr.env',true), /ENABLE_MODEL_REQUIRES_LOADED_CONFIG/);
  assert.deepEqual(calls,['read','available','load-asr']);
});

test('unknown/not-ready record, occupied port and bad config never become duplicate spawn', async () => {
  for (const failure of ['status', 'available', 'loadConfiguration', 'waitReady']) {
    const {runtime, calls, setRecord} = fakeRuntime();
    if (failure === 'status') setRecord(record);
    runtime[failure] = () => {throw Error('synthetic failure');};
    await assert.rejects(startOrReuse(runtime, '/explicit/synthetic.env'), /synthetic failure/);
    if (failure !== 'waitReady') assert.equal(calls.includes('spawn'), false);
    assert.equal(calls.includes('ready'), false);
  }
  const {runtime, calls, setRecord} = fakeRuntime(); setRecord(record);
  runtime.status = async () => ({running: false, ready: false});
  await assert.rejects(startOrReuse(runtime), /RECORDED_APP_NOT_READY_REFUSE_DUPLICATE/);
  assert.equal(calls.includes('spawn'), false);
});

test('no approved config leaves capabilities disabled and performs no file loading', async () => {
  const {runtime, calls} = fakeRuntime();
  runtime.spawn = async configuration => {assert.deepEqual(configuration.env, {}); assert.equal(configuration.status.configurationRead, false); return record;};
  await startOrReuse(runtime);
  assert.equal(calls.includes('load'), false);
});

test('record persistence failure stops only the newly spawned, fingerprinted child', async () => {
  const {runtime, calls} = fakeRuntime();
  runtime.saveRecord = () => {throw Error('record-write-failed');};
  await assert.rejects(startOrReuse(runtime), /record-write-failed/);
  assert.equal(calls.includes('abort-unrecorded'), true);
  assert.equal(calls.includes('wait'), false); assert.equal(calls.includes('ready'), false);
});

test('stop uses record and process identity without depending on source/build/Mongo availability', async () => {
  const calls = []; let live = true;
  const runtime = {readRecord: () => record, verifyRecord: () => calls.push('record'), alive: () => live,
    verifyProcess: () => calls.push('pid/start/cwd/executable/optional-listener'), signal: () => {calls.push('SIGTERM'); live = false;},
    waitStopped: async () => calls.push('wait'), clearRecords: () => calls.push('clear')};
  assert.equal((await stopOwned(runtime)).stoppedOwnApp, true);
  assert.deepEqual(calls, ['record', 'pid/start/cwd/executable/optional-listener', 'SIGTERM', 'wait', 'clear']);
  calls.length = 0;
  assert.equal((await stopOwned(runtime)).alreadyExited, true);
  assert.deepEqual(calls, ['record', 'clear']);
  live = true; calls.length = 0;
  runtime.verifyProcess = () => {throw Error('PID-reused-or-wrong-executable');};
  await assert.rejects(stopOwned(runtime), /PID-reused-or-wrong-executable/);
  assert.deepEqual(calls, ['record']);
});

test('ready receipts may refresh for the same identity and never replace unknown receipt', () => {
  const temporary = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'taproom-trial-ready-test-')));
  try {
    const file = path.join(temporary, 'app-ready.json');
    saveReady(file, report(true)); saveReady(file, report(false));
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).firstSetup, false);
    const before = readFileSync(file, 'utf8');
    assert.throws(() => saveReady(file, {...report(false), pid: 99999}), /READY_RECEIPT_IDENTITY_MISMATCH/);
    assert.equal(readFileSync(file, 'utf8'), before);
  } finally {rmSync(temporary, {recursive: true, force: true});}
});

test('CLI errors are redacted even for malformed synthetic manifests', () => {
  const temporary = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'taproom-trial-cli-test-')));
  try {
    const file = path.join(temporary, 'malformed.json');
    writeFileSync(file, '{"secret":"synthetic-only-test-key",broken}', {mode: 0o600});
    const result = spawnSync(process.execPath, ['scripts/local-trial.mjs', 'plan', '--manifest', file], {encoding: 'utf8'});
    assert.equal(result.status, 1); assert.equal(result.stdout, '');
    assert.equal(result.stderr.includes('synthetic-only-test-key'), false);
    assert.equal(JSON.parse(result.stderr).status, 'failed');
  } finally {rmSync(temporary, {recursive: true, force: true});}
});
