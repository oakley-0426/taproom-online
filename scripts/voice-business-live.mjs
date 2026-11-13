#!/usr/bin/env node
/**
 * Real V0.8 provider/business acceptance. No .env/private-file discovery, mock
 * adapters, provider preload, production database name, service restart or TTS.
 *
 * Preflight: node --import tsx scripts/voice-business-live.mjs --check
 * Fixtures: MONGODB_URI=<explicit loopback replica set> node --import tsx scripts/voice-business-live.mjs --fixture-check
 * After verifying the cloud network policy permits the three Tencent endpoints:
 * Real text: node --import tsx scripts/voice-business-live.mjs --run --network-verified --text-only
 * Real voice: node --import tsx scripts/voice-business-live.mjs --run --network-verified --audio-dir /workspace/recordings
 * Supply credentials through the cloud environment's secret configuration.
 * Audio files 01.wav ... 10.wav must contain the corresponding manifest text,
 * PCM16 / 16 kHz / mono, at most 60 seconds. Audio is never put in the report.
 */
import {createHash, randomUUID} from 'node:crypto';
import {execFile as execFileCallback} from 'node:child_process';
import {lstat, mkdir, readFile, realpath, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual, promisify} from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, 'outputs', 'voice-business');
const reportPath = path.join(directory, 'live-report.json');
const manifestPath = path.join(directory, 'audio-source-manifest.json');
const execFile = promisify(execFileCallback);
const argv = process.argv.slice(2);
const audioIndex = argv.indexOf('--audio-dir');
const audioDirectory = audioIndex >= 0 ? argv[audioIndex + 1] : undefined;
const textOnly = argv.includes('--text-only');
const run = argv.includes('--run');
const networkVerified = argv.includes('--network-verified');
const fixtureOnly = argv.includes('--fixture-check');
const allowed = new Set(['--check', '--run', '--text-only', '--fixture-check', '--audio-dir', '--network-verified']);
const argumentError = argv.some((arg, index) => !(index === audioIndex + 1 && audioIndex >= 0) && !allowed.has(arg)) || audioIndex >= 0 && (!audioDirectory || audioDirectory.startsWith('--') || !path.isAbsolute(audioDirectory)) || run && fixtureOnly || textOnly && audioDirectory;

class AcceptanceFailure extends Error { constructor(code) { super(code); this.name = 'AcceptanceFailure'; this.code = code; } }
const expect = (condition, code) => { if (!condition) throw new AcceptanceFailure(code); };
const hash = value => createHash('sha256').update(value).digest('hex');
const secretNames = ['SYSTEM_ASSISTANT_TOKENHUB_API_KEY', 'TENCENT_TOKENHUB_API_KEY', 'TAP_CONTROL_ASR_SECRET_ID', 'TAP_CONTROL_ASR_SECRET_KEY', 'TAP_CONTROL_ASR_SESSION_TOKEN', 'TENCENT_SEARCHPRO_API_KEY', 'TENCENTCLOUD_WSA_APIKEY'];
const secretValues = secretNames.map(name => process.env[name]).filter(Boolean);
function scrub(value) {
  if (typeof value === 'string') return secretValues.reduce((text, secret) => text.split(secret).join('[REDACTED]'), value);
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !/token|cookie|password|authorization|secret|header/i.test(key)).map(([key, entry]) => [key, scrub(entry)]));
}

const matrix = [
  {id: '01', name: '空酒头上枪', text: '1号上枪正常人', mounts: [[1, 'fixed-normal']]},
  {id: '02', name: '已有绑定售罄下枪', text: '2号酒头已经卖完了，售罄下枪', mounted: [[2, 'fixed-chat']], finishes: [2]},
  {id: '03', name: '指定换酒', text: '2号聊天记录已经卖完，下枪换跳东湖', mounted: [[2, 'fixed-chat']], mounts: [[2, 'fixed-east']], finishes: [2]},
  {id: '04', name: '订购单整单到货', text: '正常人的订购单剩下两桶全部到了，按原订购单整单收货入库', purchase: ['fixed-normal', 2], added: {'fixed-normal': 2}, received: 2},
  {id: '05', name: '订购单部分到货', text: '正常人订购的五桶里这次到了两桶，先把这两桶按订购单入库，其余三桶还没到', purchase: ['fixed-normal', 5], added: {'fixed-normal': 2}, received: 2},
  {id: '06', name: '多酒款直接入库', text: '正常人到了两桶，聊天记录到了一桶，都是每桶20升，到期2099年1月1日，直接入库，不关联订购单', added: {'fixed-normal': 2, 'fixed-chat': 1}},
  {id: '07', name: '多个酒头动作', text: '1号上枪正常人，3号上枪跳东湖', mounts: [[1, 'fixed-normal'], [3, 'fixed-east']]},
  {id: '08', name: '到货后上枪', text: '跳东湖到了1桶，每桶20升，到期2099年1月1日，直接入库放A3销售位，然后3号上枪这桶跳东湖，不关联订购单', noEastStock: true, added: {'fixed-east': 1}, mounts: [[3, 'fixed-east']]},
  {id: '09', name: '缺失信息集中补齐', text: '正常人到货了', clarificationRequired: true, followup: '直接入库两桶正常人，每桶20升，到期2099年1月1日，不关联订购单', added: {'fixed-normal': 2}},
  {id: '10', name: '同款换桶与丢响应重试', text: '1号正常人已经卖完了，换一桶新的正常人继续上1号', mounted: [[1, 'fixed-normal']], mounts: [[1, 'fixed-normal']], finishes: [1]},
];
const report = {
  schemaVersion: 1, version: '0.8.0', startedAt: new Date().toISOString(),
  mode: fixtureOnly ? 'fixture-only' : textOnly ? 'real-text' : 'real-voice',
  status: 'blocked', isolation: {database: null, loopbackRequired: true, productionDataAccessed: false, databaseDropped: false},
  scope: {business: 'default server handlers and actual MongoDB transactions', pageSync: 'not_run: verify rendered pages separately with the V0.8 browser suite', audioInput: 'explicitly supplied WAV; per-file provenance when matched; no paid TTS'},
  readiness: {}, network: [], search: {status: 'not_run', verified: false}, boundaries: {}, fixtureChecks: [],
  cases: matrix.map(item => ({id: item.id, name: item.name, input: item.text, followup: item.followup, status: 'blocked', realModel: false, realAsr: false, understood: 'not_run', confirmedWrite: 'not_run', apiSync: 'not_run', refreshPersistence: 'not_run', idempotency: 'not_run', pageSync: 'not_run', blockers: []})),
};
const manifests = [];
let nativeFetch;
let client;
let db;
let modelHalted = false;
let asrHalted = false;
let database;
let originalDatabase;

async function persist() {
  await mkdir(directory, {recursive: true});
  await writeFile(reportPath, JSON.stringify(scrub(report), null, 2) + '\n', {mode: 0o600});
  await writeFile(manifestPath, JSON.stringify({schemaVersion: 1, requiredFormat: 'RIFF WAV PCM16 mono 16000Hz, <=60 seconds', files: manifests}, null, 2) + '\n', {mode: 0o600});
}
function stopReason(error) {
  if (error instanceof AcceptanceFailure) return error.code;
  if (/^Mongo(?:Network|ServerSelection)/.test(error?.name || '')) return 'isolated_mongodb_unavailable';
  return 'unexpected_runtime_failure_no_sensitive_detail';
}
function runtimeLocation(error) {
  return {name: /^[A-Za-z]+(?:Error|Failure)$/.test(error?.name || '') ? error.name : 'Error', frames: String(error?.stack || '').split('\n').filter(line => line.trim().startsWith('at ') && line.includes(root + '/')).slice(0, 4).map(line => line.replaceAll(root + '/', 'repository/').trim())};
}
const audioProvenance = new Map();
async function readAudioProvenance(sourceRoot) {
  if (!audioProvenance.has(sourceRoot)) audioProvenance.set(sourceRoot, (async () => {
    try {
      const file = path.join(sourceRoot, 'audio-source-provenance.json');
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 128_000) return undefined;
      const bytes = await readFile(file);
      if (bytes.length > 128_000) return undefined;
      const provenance = JSON.parse(bytes.toString('utf8'));
      if (provenance?.schemaVersion !== 1 || provenance.sourceType !== 'synthetic-speech' || provenance.humanRecording !== false || !Array.isArray(provenance.files) || provenance.files.length > 10) return undefined;
      return provenance;
    } catch { return undefined; }
  })());
  return audioProvenance.get(sourceRoot);
}
async function audioSource(item) {
  const entry = {caseId: item.id, file: item.id + '.wav', expectedText: item.text, status: 'missing', source: 'user-supplied; provenance not asserted', sha256: null};
  manifests.push(entry);
  if (!audioDirectory) return undefined;
  try {
    expect(path.isAbsolute(audioDirectory), 'audio_directory_must_be_explicit_absolute_path');
    const sourceRoot = await realpath(audioDirectory);
    const audioPath = await realpath(path.join(sourceRoot, entry.file));
    expect(path.dirname(audioPath) === sourceRoot, 'audio_file_must_not_escape_supplied_directory');
    const info = await stat(audioPath);
    expect(info.isFile() && info.size <= 2_250_000, 'audio_file_invalid_size');
    const bytes = await readFile(audioPath);
    const {validateTencentAsrWav} = await import('../lib/tap-control-tencent-asr.ts');
    const metadata = validateTencentAsrWav({data: bytes, mimeType: 'audio/wav', durationMs: 60_000});
    Object.assign(entry, {status: 'ready', sha256: hash(bytes), bytes: bytes.length, durationMs: metadata.durationMs});
    const provenance = await readAudioProvenance(sourceRoot);
    const matched = provenance?.files.find(file => file?.caseId === item.id && file.file === entry.file && file.sourceType === 'synthetic-speech' && file.sha256 === entry.sha256 && file.inputTextSha256 === hash(item.text));
    if (matched) {
      Object.assign(entry, {source: 'synthetic-speech; matched local file and input-text provenance', sourceType: 'synthetic-speech', humanRecording: false, provenanceMatch: 'wav_sha256_and_input_text_sha256'});
      if (typeof matched.voice === 'string' && matched.voice.length <= 100 && !/[\u0000-\u001f\u007f]/.test(matched.voice)) entry.voice = matched.voice;
    }
    return {data: bytes.toString('base64'), mimeType: 'audio/wav', durationMs: metadata.durationMs};
  } catch (error) { entry.status = 'invalid_or_missing'; entry.reason = stopReason(error); return undefined; }
}

async function main() {
  const {systemAssistantModelStatus} = await import('../lib/system-assistant-tencent.ts');
  const {createTapTencentRuntime} = await import('../lib/tap-control-tencent-runtime.ts');
  const modelReady = systemAssistantModelStatus().configured;
  const audioReady = createTapTencentRuntime().capabilities.audio;
  const searchReady = !!(process.env.TENCENT_SEARCHPRO_API_KEY || process.env.TENCENTCLOUD_WSA_APIKEY);
  report.readiness = {
    explicitRun: run, systemAssistantEnabled: process.env.SYSTEM_ASSISTANT_ENABLED === 'true',
    tapTencentEnabled: process.env.TAP_CONTROL_TENCENT_ENABLED === 'true',
    modelCredentialPresent: !!(process.env.SYSTEM_ASSISTANT_MODEL_SOURCE === 'research' ? process.env.TENCENT_TOKENHUB_API_KEY : process.env.SYSTEM_ASSISTANT_TOKENHUB_API_KEY),
    asrIdPresent: !!process.env.TAP_CONTROL_ASR_SECRET_ID, asrKeyPresent: !!process.env.TAP_CONTROL_ASR_SECRET_KEY,
    searchCredentialPresent: searchReady, modelReady, audioReady, credentialsReady: modelReady && (textOnly || audioReady), networkPolicyVerified: networkVerified,
    syntheticPreloadAbsent: !process.env.TAPROOM_SYNTHETIC_MODEL_HARNESS_URL && !/preload|synthetic/i.test(process.env.NODE_OPTIONS || '') && !process.execArgv.some(value => /preload|synthetic/i.test(value)),
  };
  try {
    const [commit, branch] = await Promise.all([execFile('git', ['rev-parse', 'HEAD'], {cwd: root}), execFile('git', ['branch', '--show-current'], {cwd: root})]);
    report.source = {commit: commit.stdout.trim(), branch: branch.stdout.trim()};
  } catch { report.source = {status: 'unavailable'}; }
  const sources = new Map();
  for (const item of matrix) sources.set(item.id, await audioSource(item));
  if (argumentError) throw new AcceptanceFailure('invalid_arguments');
  const blockers = [];
  if (!run && !fixtureOnly) blockers.push('check_only_no_provider_or_database_calls');
  if (run && !networkVerified) blockers.push('runtime_network_policy_not_yet_verified_for_provider_endpoints');
  if (!modelReady && !fixtureOnly) blockers.push('model_safe_configuration_not_bound');
  if (!audioReady && !textOnly && !fixtureOnly) blockers.push('asr_safe_configuration_not_bound');
  if (!report.readiness.syntheticPreloadAbsent) blockers.push('synthetic_preload_cannot_be_used_for_real_acceptance');
  for (const item of report.cases) item.blockers = [...blockers, ...(!textOnly && !sources.get(item.id) && !fixtureOnly ? ['matching_recording_missing_or_invalid'] : [])];
  if (blockers.length) { await persist(); return; }
  const uri = process.env.MONGODB_URI;
  let parsed;
  try { parsed = new URL(uri || ''); } catch { throw new AcceptanceFailure('explicit_loopback_mongodb_uri_required'); }
  expect(parsed.protocol === 'mongodb:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) && !parsed.host.includes(','), 'explicit_single_loopback_mongodb_required');
  database = 'taproom_v08_voice_live_' + randomUUID().replaceAll('-', '');
  originalDatabase = process.env.MONGODB_DB;
  process.env.MONGODB_DB = database;
  report.isolation.database = database;
  const mongo = await import('./mongo.mjs');
  const domain = await import('../lib/domain.ts');
  const {readStore, saveStore} = await import('../db/store.ts');
  const {createSession, passwordHash, actor} = await import('../lib/auth.ts');
  const {createSystemAssistantHandlers, buildSystemAssistantPreview, systemAssistantProposalLifetimeMs} = await import('../lib/system-assistant.ts');
  const store = await import('../app/api/store/route.ts');
  const {MongoClient} = await import('mongodb');
  client = await mongo.getClient(); db = await mongo.getDb();
  expect(db.databaseName === database && /^taproom_v08_voice_live_[a-f0-9]{32}$/.test(database), 'isolation_database_identity_mismatch');
  const hello = await db.admin().command({hello: 1});
  expect(hello.isWritablePrimary && hello.setName, 'writable_replica_set_required');
  await mongo.createIndexes(db);
  let tokens = {};
  const base = 'http://127.0.0.1:39808'; // Requests are in-process: no port is bound or existing service contacted.
  function request(body, who = 'worker', media) {
    return new Request(base + '/api/system-assistant', {method: body === undefined ? 'GET' : 'POST', headers: {Origin: base, Host: '127.0.0.1:39808', Cookie: 'taproom_session=' + tokens[who], 'Content-Type': 'application/json', 'X-System-Assistant-User-Id': who, 'X-System-Assistant-Request-Id': randomUUID(), ...(media ? {'X-System-Assistant-Media': media} : {})}, ...(body === undefined ? {} : {body: JSON.stringify(body)}), signal: AbortSignal.timeout(70_000)});
  }
  async function output(response) { const data = await response.json(); return {status: response.status, ok: response.ok, data}; }
  async function snapshot() { return readStore('worker'); }
  const publicSummary = snap => ({revision: snap.revision, kegs: snap.state.kegs.map(({id, beerId, status, slot, purchaseId}) => ({id, beerId, status, slot, purchaseId})), activeBindings: snap.state.sessions.filter(session => !session.end).map(session => ({tap: session.tap, kegId: session.kegId, beerId: snap.state.kegs.find(keg => keg.id === session.kegId)?.beerId})), purchases: snap.state.purchases.map(({id, beerId, count, logistics, receiptIds}) => ({id, beerId, count, logistics, receiptIds})), ...(snap.state.processed ? {processedCount: snap.state.processed.length} : {})});
  function executeBody(proposal) {
    const physical = (proposal.confirmations || []).filter(item => item.kind === 'physical_connection');
    return {mode: 'execute', token: proposal.token, confirmed: true,
      ...(proposal.confirmation?.kind === 'physical_connection' ? {scannedCode: proposal.confirmation.kegId, connectionConfirmed: true} : {}),
      ...(proposal.command.type === 'assistantBatch' ? {confirmations: physical.map(item => ({actionId: item.actionId, scannedCode: item.kegId, connectionConfirmed: true}))} : {})};
  }
  async function fixture(item) {
    expect(db.databaseName === database, 'isolation_lost_before_fixture');
    for (const collection of await db.collections()) await collection.deleteMany({});
    let state = domain.initial('owner');
    const owner = {id: 'owner', name: '隔离合成管理员'};
    const slots = {'fixed-normal': 'A1', 'fixed-chat': 'A2', 'fixed-east': 'A3', 'fixed-maao': 'B3'};
    for (const beer of state.beers) if (!(item.noEastStock && beer.id === 'fixed-east')) state = domain.command(state, 'receive', {beerId: beer.id, count: beer.id === 'fixed-normal' ? 3 : 1, liters: 20, produced: state.businessDay, arrived: state.businessDay, expires: '2099-01-01', slot: slots[beer.id], batch: '隔离合成样本'}, owner).state;
    if (item.purchase) state = domain.command(state, 'purchaseCreate', {beerId: item.purchase[0], supplierId: 'synthetic-supplier', supplierName: '隔离合成供应商', supplierVersion: 1, defaultSettlementTerms: 'monthly', settlementTerms: 'monthly', liters: 20, count: item.purchase[1], logistics: 'transit', purchasePrice: '', produced: '', expires: '2099-01-01'}, owner).state;
    for (const [tap, beerId] of item.mounted || []) {
      const keg = state.kegs.find(candidate => candidate.beerId === beerId);
      state = domain.command(state, 'mount', {tap, kegId: keg.id, scannedCode: keg.id, connectionConfirmed: true}, owner).state;
    }
    await db.collection('store_meta').insertOne({_id: 'main', owner: 'owner', businessDay: state.businessDay, closedDays: [], nextKeg: 1, revision: 0});
    expect(await saveStore(state, 0), 'fixture_transaction_failed');
    tokens = {};
    const permissions = ['inventory.view', 'inventory.receive', 'inventory.assign', 'inventory.dates', 'beer.view', 'beer.edit', 'tap.mount', 'tap.finish', 'tap.pause', 'purchase.view', 'purchase.receive', 'supplier.view', 'model.call'];
    const hashedPassword = passwordHash(randomUUID());
    for (const id of ['owner', 'worker', 'readonly']) {
      await db.collection('users').insertOne({_id: id, username: 'voice_live_' + id, displayName: '隔离合成' + id, role: id === 'owner' ? 'admin' : 'staff', templateId: 'readonly', allow: id === 'worker' ? permissions : [], deny: [], permissionVersion: 0, passwordVersion: 0, passwordHash: hashedPassword});
      tokens[id] = await createSession(id);
    }
    await db.collection('suppliers').insertOne({_id: 'synthetic-supplier', name: '隔离合成供应商', status: 'active', version: 1, settlementTerms: 'monthly', beerIds: state.beers.map(beer => beer.id)});
    return snapshot();
  }

  if (!fixtureOnly) {
    nativeFetch = globalThis.fetch;
    const targets = new Map([['https://tokenhub.tencentmaas.com/v1/chat/completions', 'model'], ['https://tokenhub-intl.tencentmaas.com/v1/chat/completions', 'model'], ['https://asr.tencentcloudapi.com/', 'asr'], ['https://api.wsa.cloud.tencent.com/SearchPro', 'search']]);
    globalThis.fetch = async (input, options) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const service = targets.get(target);
      expect(service, 'unapproved_external_network_target');
      expect(!(service === 'model' && modelHalted || service === 'asr' && asrHalted), 'provider_stopped_after_first_auth_budget_or_transport_failure');
      const entry = {service, startedAt: new Date().toISOString(), status: null, realTransport: true}; report.network.push(entry);
      try {
        const response = await nativeFetch(input, options);
        entry.status = response.status;
        if ([401, 402, 403, 429].includes(response.status)) { if (service === 'model') modelHalted = true; if (service === 'asr') asrHalted = true; }
        return response;
      } catch { entry.transportFailed = true; if (service === 'model') modelHalted = true; if (service === 'asr') asrHalted = true; throw new AcceptanceFailure('real_provider_transport_failed'); }
    };
    if (searchReady) {
      try {
        const {searchProQuery} = await import('../lib/tencent-searchpro.ts');
        const result = await searchProQuery('BrewDog Punk IPA beer brewery ABV');
        report.search = {status: result.pages.length ? 'passed' : 'failed', verified: result.pages.length > 0, provider: 'tencent-searchpro', resultCount: result.pages.length, requestIdPresent: !!result.requestId, resultHosts: [...new Set(result.pages.map(page => new URL(page.url).hostname))].slice(0, 10)};
      } catch { report.search = {status: 'failed', verified: false, reason: 'real_search_request_failed_no_retry'}; }
    } else report.search = {status: 'blocked', verified: false, reason: 'search_safe_configuration_not_bound'};
  }
  const api = createSystemAssistantHandlers(); // Deliberately no adapters, fixtures, status overrides or fake provider.
  let latestRawPlan;
  for (const item of matrix) {
    const evidence = report.cases.find(value => value.id === item.id);
    if (modelHalted && !fixtureOnly) { evidence.blockers = ['model_stopped_after_first_auth_budget_or_transport_failure']; await persist(); continue; }
    try {
      const before = await fixture(item);
      if (fixtureOnly) { report.fixtureChecks.push({id: item.id, status: 'passed', summary: publicSummary(before)}); evidence.blockers = ['fixture_only_no_real_provider_or_business_confirmation']; continue; }
      evidence.before = publicSummary(before);
      let text = item.text;
      if (!textOnly) {
        if (asrHalted) { evidence.blockers = ['asr_stopped_after_first_auth_budget_or_transport_failure']; continue; }
        const audio = sources.get(item.id);
        if (!audio) { evidence.blockers = ['matching_recording_missing_or_invalid']; continue; }
        const asrNetworkStart = report.network.length;
        const asr = await output(await api.POST(request({mode: 'transcribe', audio}, 'worker', 'audio')));
        evidence.asrStatus = asr.status;
        if (!asr.ok) { asrHalted = true; throw new AcceptanceFailure('real_asr_failed_no_retry'); }
        expect(typeof asr.data.text === 'string' && asr.data.text.trim(), 'asr_empty_transcript');
        expect(report.network.slice(asrNetworkStart).some(entry => entry.service === 'asr' && entry.status === 200), 'asr_not_verified_by_real_transport');
        evidence.realAsr = true; evidence.transcript = asr.data.text; evidence.asrProvider = asr.data.provider; text = asr.data.text;
      } else evidence.voiceBlocker = 'text_only_run_does_not_verify_asr';
      const attempts = [];
      const modelNetworkStart = report.network.length;
      let understood = await output(await api.POST(request({mode: 'recognize', text})));
      attempts.push({status: understood.status, provider: understood.data.provider, questions: understood.data.questions, diagnostic: understood.data.diagnostic});
      if (!understood.ok) {
        if (understood.data.reasonCode === 'provider_failed' || [401, 402, 403, 429].includes(understood.data.diagnostic?.httpStatus)) modelHalted = true;
        evidence.attempts = attempts; throw new AcceptanceFailure('real_model_recognition_failed');
      }
      expect(understood.data.provider === 'tencent-tokenhub', 'default_real_model_provider_required');
      expect(report.network.slice(modelNetworkStart).some(entry => entry.service === 'model' && entry.status === 200), 'model_not_verified_by_real_transport');
      evidence.realModel = true;
      if (item.clarificationRequired) expect(!understood.data.proposal && understood.data.questions?.length, 'missing_information_must_require_clarification');
      if (!understood.data.proposal && item.followup && understood.data.conversation?.token) {
        understood = await output(await api.POST(request({mode: 'recognize', text: item.followup, conversationToken: understood.data.conversation.token})));
        attempts.push({status: understood.status, provider: understood.data.provider, questions: understood.data.questions, diagnostic: understood.data.diagnostic});
      }
      evidence.attempts = attempts;
      expect(understood.ok && understood.data.proposal, 'no_executable_signed_preview_after_bounded_clarification');
      const proposal = understood.data.proposal;
      expect(proposal.token && proposal.summary && proposal.impact?.length, 'preview_must_show_signed_objects_and_changes');
      const claims = JSON.parse(Buffer.from(proposal.token.split('.')[0], 'base64url').toString('utf8'));
      evidence.rawPlan = claims.intent; latestRawPlan = claims.intent;
      evidence.preview = scrub(proposal);
      expect(isDeepStrictEqual(await snapshot(), before), 'preview_or_clarification_wrote_before_confirmation');
      const execution = executeBody(proposal);
      if (item.id === '01') {
        const cancelled = await output(await api.POST(request({...execution, confirmed: false})));
        expect(cancelled.status === 400 && isDeepStrictEqual(await snapshot(), before), 'cancelled_confirmation_must_not_write');
        report.boundaries.cancelled = 'passed';
        const expiredApi = createSystemAssistantHandlers({now: () => Date.now() + systemAssistantProposalLifetimeMs + 1000});
        const expired = await output(await expiredApi.POST(request(execution)));
        expect(expired.status === 409 && isDeepStrictEqual(await snapshot(), before), 'expired_preview_must_not_write');
        report.boundaries.expired = 'passed';
        const networkBefore = report.network.length;
        const denied = await output(await api.POST(request({mode: 'recognize', text: item.text}, 'readonly')));
        expect(denied.status === 403 && report.network.length === networkBefore && isDeepStrictEqual(await snapshot(), before), 'permission_denial_must_not_call_provider_or_write');
        report.boundaries.permissions = 'passed';
      }
      const executed = await output(await api.POST(request(execution)));
      evidence.executionStatus = executed.status; evidence.receipt = executed.data.result;
      expect(executed.ok && executed.data.result, 'explicit_confirmation_did_not_execute');
      const after = await snapshot(); evidence.after = publicSummary(after);
      expect(after.revision > before.revision, 'confirmation_did_not_write_revision');
      expect(isDeepStrictEqual(after.state.beers, before.state.beers), 'business_execution_must_not_modify_or_duplicate_beer_master');
      expect(after.state.kegs.length - before.state.kegs.length === Object.values(item.added || {}).reduce((sum, count) => sum + count, 0), 'unexpected_additional_or_missing_inventory');
      expect(after.state.purchases.length === before.state.purchases.length, 'unexpected_order_creation_or_deletion');
      expect(after.state.sessions.length === before.state.sessions.length + (item.mounts || []).length, 'unexpected_additional_or_missing_tap_session');
      const expectedBindings = new Map(before.state.sessions.filter(session => !session.end).map(session => [session.tap, before.state.kegs.find(keg => keg.id === session.kegId)?.beerId]));
      for (const tap of item.finishes || []) expectedBindings.delete(tap);
      for (const [tap, beerId] of item.mounts || []) expectedBindings.set(tap, beerId);
      const actualBindings = new Map(after.state.sessions.filter(session => !session.end).map(session => [session.tap, after.state.kegs.find(keg => keg.id === session.kegId)?.beerId]));
      expect(isDeepStrictEqual(actualBindings, expectedBindings), 'unexpected_active_tap_binding');
      for (const [beerId, count] of Object.entries(item.added || {})) expect(after.state.kegs.filter(keg => keg.beerId === beerId).length - before.state.kegs.filter(keg => keg.beerId === beerId).length === count, 'understanding_incorrect_received_quantity_or_beer');
      for (const [tap, beerId] of item.mounts || []) {
        const session = after.state.sessions.find(candidate => !candidate.end && candidate.tap === tap);
        expect(session && after.state.kegs.find(keg => keg.id === session.kegId)?.beerId === beerId, 'understanding_incorrect_mount_target');
      }
      for (const tap of item.finishes || []) {
        const session = before.state.sessions.find(candidate => !candidate.end && candidate.tap === tap);
        expect(session && after.state.sessions.find(candidate => candidate.id === session.id)?.end && after.state.kegs.find(keg => keg.id === session.kegId)?.status === 'empty', 'understanding_incorrect_finished_binding');
      }
      if (item.purchase) {
        const purchase = after.state.purchases[0];
        expect(purchase.receiptIds.length === item.received && purchase.logistics === (item.received === item.purchase[1] ? 'arrived' : 'transit'), 'understanding_incorrect_order_or_remaining_quantity');
        expect(after.state.kegs.filter(keg => keg.purchaseId === purchase.id).length === item.received, 'received_kegs_not_linked_to_order');
      }
      evidence.understood = 'passed'; evidence.confirmedWrite = 'passed';
      const apiState = await output(await store.GET(request()));
      const {processedCount: _processedCount, ...visibleAfter} = publicSummary(after);
      expect(apiState.ok && isDeepStrictEqual(publicSummary({state: apiState.data.state, revision: apiState.data.revision}), visibleAfter), 'store_api_did_not_sync_after_execution');
      evidence.apiSync = 'passed';
      const freshClient = new MongoClient(uri, {serverSelectionTimeoutMS: 5000});
      try {
        await freshClient.connect(); const fresh = freshClient.db(database);
        const [meta, kegs, sessions, purchases, processed] = await Promise.all([fresh.collection('store_meta').findOne({_id: 'main'}), fresh.collection('kegs').find().sort({order: 1}).toArray(), fresh.collection('tap_sessions').find().sort({order: 1}).toArray(), fresh.collection('purchases').find().sort({order: 1}).toArray(), fresh.collection('idempotency_requests').countDocuments()]);
        expect(meta.revision === after.revision && kegs.length === after.state.kegs.length && sessions.length === after.state.sessions.length && purchases.length === after.state.purchases.length && processed === after.state.processed.length, 'new_database_connection_did_not_read_persisted_result');
        expect(kegs.every(keg => after.state.kegs.some(expected => expected.id === keg.id && expected.beerId === keg.beerId && expected.status === keg.status && expected.slot === keg.slot && expected.purchaseId === keg.purchaseId)), 'fresh_read_kegs_differ_from_confirmed_state');
        expect(sessions.every(session => after.state.sessions.some(expected => expected.id === session.id && expected.end === session.end && expected.kegId === session.kegId && expected.tap === session.tap)), 'fresh_read_bindings_differ_from_confirmed_state');
        expect(purchases.every(purchase => after.state.purchases.some(expected => expected.id === purchase.id && expected.logistics === purchase.logistics && expected.paymentStatus === purchase.paymentStatus && isDeepStrictEqual(expected.receiptIds, purchase.receiptIds))), 'fresh_read_order_progress_differs_from_confirmed_state');
        evidence.refreshPersistence = 'passed';
      } finally { await freshClient.close(); }
      // Reuse exactly the signed body: the first response may have been lost.
      const [replay, repeatedClick] = await Promise.all([api.POST(request(execution)).then(output), api.POST(request(execution)).then(output)]);
      expect(replay.ok && repeatedClick.ok && isDeepStrictEqual(await snapshot(), after), 'repeated_confirmation_or_lost_response_retry_duplicated_write');
      evidence.idempotency = 'passed'; evidence.replayStatuses = [replay.status, repeatedClick.status];
      evidence.status = textOnly ? 'passed_business_voice_not_run' : 'passed_business_voice'; evidence.blockers = [];
      if (item.id === '10') {
        const user = await actor(request());
        const related = await db.collection('suppliers').find().toArray();
        const stale = buildSystemAssistantPreview(after.state, after.revision, user, latestRawPlan, related);
        if (stale.proposal) {
          expect(await saveStore(after.state, after.revision), 'isolated_revision_advance_failed');
          const advanced = await snapshot();
          const rejected = await output(await api.POST(request(executeBody(stale.proposal))));
          expect(rejected.status === 409 && isDeepStrictEqual(await snapshot(), advanced), 'stale_preview_must_not_write');
          report.boundaries.staleRevision = 'passed_reused_real_model_intent';
        } else report.boundaries.staleRevision = 'not_run_real_model_intent_no_longer_executable';
      }
    } catch (error) { evidence.status = 'failed'; evidence.failure = stopReason(error); evidence.runtimeLocation = runtimeLocation(error); }
    finally { await persist(); }
  }
  const passed = report.cases.filter(item => item.status.startsWith('passed')).length;
  report.summary = {total: matrix.length, passedBusiness: passed, passedRealVoice: report.cases.filter(item => item.realAsr && item.status.startsWith('passed')).length, failed: report.cases.filter(item => item.status === 'failed').length, blocked: report.cases.filter(item => item.status === 'blocked').length, realModelRequests: report.network.filter(entry => entry.service === 'model').length, realAsrRequests: report.network.filter(entry => entry.service === 'asr').length, realSearchRequests: report.network.filter(entry => entry.service === 'search').length};
  report.status = fixtureOnly ? (report.fixtureChecks.length === 10 ? 'fixtures_verified_real_providers_not_run' : 'failed') : passed === 10 ? (textOnly ? 'business_verified_voice_and_rendered_pages_outstanding' : 'voice_and_business_verified_rendered_pages_outstanding') : 'incomplete';
}

try { await main(); }
catch (error) { report.failure = stopReason(error); report.runtimeLocation = runtimeLocation(error); report.status = 'blocked'; for (const item of report.cases) if (item.status === 'blocked') item.blockers.push(report.failure); }
finally {
  if (nativeFetch) globalThis.fetch = nativeFetch;
  if (db && database && db.databaseName === database && /^taproom_v08_voice_live_[a-f0-9]{32}$/.test(database)) {
    try { await db.dropDatabase(); report.isolation.databaseDropped = true; } catch { report.isolation.cleanupFailed = true; }
  }
  if (client) await client.close().catch(() => {});
  if (originalDatabase === undefined) delete process.env.MONGODB_DB; else process.env.MONGODB_DB = originalDatabase;
  report.finishedAt = new Date().toISOString();
  await persist();
  console.log(JSON.stringify({status: report.status, summary: report.summary || {total: 10, passedBusiness: 0, passedRealVoice: 0, realRequests: report.network.length}, report: reportPath, audioManifest: manifestPath}));
  if (report.status === 'incomplete' || report.status === 'failed' || report.failure) process.exitCode = 1;
}
