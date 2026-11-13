// Literal, server-only configuration. Never use dotenv, a shell, or process.env here.
import {parseBookingSubmissionConfig} from '../lib/booking-submission-config.mjs';
import {openSync, closeSync, constants, fstatSync, lstatSync, readSync, realpathSync} from 'node:fs';
import path from 'node:path';

export class TrialError extends Error {
  constructor(code) {super(code); this.name = 'TrialError'; this.code = code;}
}
export function requireTrial(value, code) {if (!value) throw new TrialError(code);}
export const supportedModelNames = Object.freeze(['hy3', 'deepseek/deepseek-v4-flash-vision-exp', 'deepseek-v4-flash-0731', 'deepseek-v4-flash-202605', 'deepseek/deepseek-flash', 'deepseek-v4-pro']);
export const supportedImageModelNames = Object.freeze(['deepseek/deepseek-v4-flash-vision-exp', 'deepseek/deepseek-flash', 'kimi-k3.1-pro']);
export const modelConfigurationKeys = Object.freeze([
  'SYSTEM_ASSISTANT_ENABLED', 'SYSTEM_ASSISTANT_MODEL_SOURCE', 'SYSTEM_ASSISTANT_TOKENHUB_REGION',
  'SYSTEM_ASSISTANT_MODEL', 'SYSTEM_ASSISTANT_IMAGE_MODEL', 'SYSTEM_ASSISTANT_TOKENHUB_API_KEY', 'TAP_CONTROL_TENCENT_ENABLED',
]);
export const voiceConfigurationKeys = Object.freeze([...modelConfigurationKeys,
  'TAP_CONTROL_ASR_SECRET_ID', 'TAP_CONTROL_ASR_SECRET_KEY', 'TAP_CONTROL_ASR_SESSION_TOKEN',
  'BEER_SEARCH_PROVIDER', 'TENCENT_SEARCHPRO_API_KEY', 'TENCENTCLOUD_WSA_APIKEY',
  'TENCENT_TOKENHUB_API_KEY', 'TENCENT_RESEARCH_MODEL',
]);
/** An explicitly approved ASR-only source cannot grant model, search or database settings. */
export const asrConfigurationKeys = Object.freeze([
  'TAP_CONTROL_TENCENT_ENABLED', 'TAP_CONTROL_ASR_SECRET_ID', 'TAP_CONTROL_ASR_SECRET_KEY', 'TAP_CONTROL_ASR_SESSION_TOKEN',
]);
/** An independent approved search source cannot grant model, ASR or database access. */
export const searchConfigurationKeys = Object.freeze([
  'BEER_SEARCH_PROVIDER', 'TENCENT_SEARCHPRO_API_KEY', 'TENCENTCLOUD_WSA_APIKEY',
  'TENCENT_TOKENHUB_API_KEY', 'TENCENT_RESEARCH_MODEL',
]);
const feishuIdentityKeys = [
  'FEISHU_APP_ID', 'FEISHU_TENANT_KEY', 'FEISHU_PURCHASE_APPROVAL_CODE', 'FEISHU_PAYMENT_APPROVAL_CODE',
];
const feishuManualKeys = [
  ...feishuIdentityKeys, 'FEISHU_APP_SECRET', 'FEISHU_APPROVAL_ENABLED',
  'FEISHU_APPROVAL_ALLOW_SIGNED_CDN', 'FEISHU_APPROVAL_DNS', 'FEISHU_APPROVAL_DOWNLOAD_HOSTS', 'FEISHU_PAYMENT_SUBMISSION_CONFIG',
];
export function unreadModelStatus() {
  return {configurationRead: false, configured: false, enabled: false, text: false, image: false,
    asrEnabled: false, providerVerified: false,
    keys: Object.fromEntries(modelConfigurationKeys.map(key => [key, 'not-read']))};
}
function literalConfiguration(text, allowedKeys, prefix) {
  requireTrial(typeof text === 'string' && Buffer.byteLength(text) > 0 && Buffer.byteLength(text) <= 16384 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text), prefix + '_CONFIG_ENCODING_OR_SIZE');
  const values = Object.create(null);
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)[ \t]*=[ \t]*(.*)$/.exec(line);
    requireTrial(match && allowedKeys.includes(match[1]), prefix + '_CONFIG_ASSIGNMENT_DENIED');
    const name = match[1];
    requireTrial(!Object.hasOwn(values, name), prefix + '_CONFIG_DUPLICATE');
    let value = match[2].trim();
    if (/^["']/.test(value)) {
      const quoted = /^(["'])([^"']*)\1[ \t]*(?:#.*)?$/.exec(value);
      requireTrial(quoted, prefix + '_CONFIG_LITERAL_REQUIRED');
      value = quoted[2];
    } else value = value.replace(/[ \t]+#.*$/, '').trim();
    // Deliberately disallow substitution syntax even though nothing is evaluated.
    requireTrial(!/[\u0000-\u001f\u007f$`\\]/.test(value), prefix + '_CONFIG_LITERAL_REQUIRED');
    values[name] = value;
  }
  return values;
}
export function parseModelConfiguration(text) {
  const values = literalConfiguration(text, modelConfigurationKeys, 'MODEL');
  requireTrial(['true', 'false'].includes(values.SYSTEM_ASSISTANT_ENABLED), 'MODEL_CONFIG_ENABLED_REQUIRED');
  requireTrial(values.SYSTEM_ASSISTANT_MODEL_SOURCE === 'dedicated', 'MODEL_CONFIG_SOURCE_DENIED');
  requireTrial(values.SYSTEM_ASSISTANT_TOKENHUB_REGION === undefined || values.SYSTEM_ASSISTANT_TOKENHUB_REGION === 'ap-guangzhou', 'MODEL_CONFIG_REGION_DENIED');
  requireTrial(supportedModelNames.includes(values.SYSTEM_ASSISTANT_MODEL), 'MODEL_CONFIG_MODEL_DENIED');
  requireTrial(values.SYSTEM_ASSISTANT_IMAGE_MODEL === undefined || supportedImageModelNames.includes(values.SYSTEM_ASSISTANT_IMAGE_MODEL), 'MODEL_CONFIG_IMAGE_MODEL_DENIED');
  const key = values.SYSTEM_ASSISTANT_TOKENHUB_API_KEY;
  requireTrial(typeof key === 'string' && key.length > 0 && key.length <= 500 && !/\s/.test(key), 'MODEL_CONFIG_KEY_INVALID');
  requireTrial(values.TAP_CONTROL_TENCENT_ENABLED === undefined || values.TAP_CONTROL_TENCENT_ENABLED === 'false', 'MODEL_CONFIG_ASR_DENIED');
  const enabled = values.SYSTEM_ASSISTANT_ENABLED === 'true';
  return {
    env: {SYSTEM_ASSISTANT_ENABLED: values.SYSTEM_ASSISTANT_ENABLED, SYSTEM_ASSISTANT_MODEL_SOURCE: 'dedicated',
      SYSTEM_ASSISTANT_TOKENHUB_REGION: 'ap-guangzhou', SYSTEM_ASSISTANT_MODEL: values.SYSTEM_ASSISTANT_MODEL,
      ...(values.SYSTEM_ASSISTANT_IMAGE_MODEL === undefined ? {} : {SYSTEM_ASSISTANT_IMAGE_MODEL: values.SYSTEM_ASSISTANT_IMAGE_MODEL}),
      SYSTEM_ASSISTANT_TOKENHUB_API_KEY: key, TAP_CONTROL_TENCENT_ENABLED: 'false'},
    status: {configurationRead: true, configured: true, enabled, provider: 'tencent-tokenhub',
      model: values.SYSTEM_ASSISTANT_MODEL, region: 'ap-guangzhou', text: enabled,
      image: enabled && (values.SYSTEM_ASSISTANT_IMAGE_MODEL === undefined ? values.SYSTEM_ASSISTANT_MODEL === 'deepseek/deepseek-v4-flash-vision-exp' : supportedImageModelNames.includes(values.SYSTEM_ASSISTANT_IMAGE_MODEL)),
      asrEnabled: false, providerVerified: false,
      keys: Object.fromEntries(modelConfigurationKeys.map(name => [name, Object.hasOwn(values, name) ? 'present' : 'default']))},
  };
}

/** A separate explicit source grants only these additional voice/search settings to a new child. */
export function parseVoiceConfiguration(text) {
  const values = literalConfiguration(text, voiceConfigurationKeys, 'VOICE');
  // Keep the existing dedicated model validation and its conservative region/model list.
  // The old flag and parser still reject ASR=true and every extra voice/search key.
  const modelText = modelConfigurationKeys.filter(name => name !== 'TAP_CONTROL_TENCENT_ENABLED' && Object.hasOwn(values, name)).map(name => name + '=' + values[name]).join('\n');
  const model = parseModelConfiguration(modelText);
  requireTrial(values.TAP_CONTROL_TENCENT_ENABLED === undefined || ['true', 'false'].includes(values.TAP_CONTROL_TENCENT_ENABLED), 'VOICE_CONFIG_ASR_SWITCH_INVALID');
  const secretId = values.TAP_CONTROL_ASR_SECRET_ID, secretKey = values.TAP_CONTROL_ASR_SECRET_KEY, sessionToken = values.TAP_CONTROL_ASR_SESSION_TOKEN;
  const presentAsr = secretId !== undefined || secretKey !== undefined || sessionToken !== undefined;
  const asrConfigured = typeof secretId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(secretId) && typeof secretKey === 'string' && /^[A-Za-z0-9+/=_-]{1,256}$/.test(secretKey);
  requireTrial(!presentAsr || asrConfigured, 'VOICE_CONFIG_ASR_CREDENTIALS_INVALID');
  const keyValid = (value, max = 500) => typeof value === 'string' && value.length > 0 && value.length <= max && !/\s/.test(value);
  requireTrial(sessionToken === undefined || keyValid(sessionToken, 4000), 'VOICE_CONFIG_ASR_TOKEN_INVALID');
  const asrEnabled = values.TAP_CONTROL_TENCENT_ENABLED === 'true';
  requireTrial(!asrEnabled || asrConfigured, 'VOICE_CONFIG_ASR_CREDENTIALS_REQUIRED');
  requireTrial(values.BEER_SEARCH_PROVIDER === undefined || values.BEER_SEARCH_PROVIDER === 'searchpro', 'VOICE_CONFIG_SEARCH_PROVIDER_DENIED');
  for (const name of ['TENCENT_SEARCHPRO_API_KEY', 'TENCENTCLOUD_WSA_APIKEY', 'TENCENT_TOKENHUB_API_KEY']) requireTrial(values[name] === undefined || keyValid(values[name]), 'VOICE_CONFIG_SERVICE_KEY_INVALID');
  requireTrial(values.TENCENT_RESEARCH_MODEL === undefined || supportedModelNames.includes(values.TENCENT_RESEARCH_MODEL), 'VOICE_CONFIG_RESEARCH_MODEL_DENIED');
  requireTrial(values.TENCENT_RESEARCH_MODEL === undefined || values.TENCENT_TOKENHUB_API_KEY !== undefined, 'VOICE_CONFIG_RESEARCH_KEY_REQUIRED');
  const searchConfigured = !!(values.TENCENT_SEARCHPRO_API_KEY || values.TENCENTCLOUD_WSA_APIKEY);
  const extra = Object.fromEntries(voiceConfigurationKeys.filter(name => !modelConfigurationKeys.includes(name) && Object.hasOwn(values, name)).map(name => [name, values[name]]));
  return {env: {...model.env, ...extra, TAP_CONTROL_TENCENT_ENABLED: asrEnabled ? 'true' : 'false'},
    status: {...model.status, configurationScope: 'voice', asrConfigured, asrEnabled, searchConfigured, searchEnabled: searchConfigured,
      researchConfigured: !!values.TENCENT_TOKENHUB_API_KEY,
      keys: Object.fromEntries(voiceConfigurationKeys.map(name => [name, Object.hasOwn(values, name) ? 'present' : 'default']))}};
}

export function parseAsrConfiguration(text) {
  const values = literalConfiguration(text, asrConfigurationKeys, 'ASR');
  requireTrial(['true', 'false'].includes(values.TAP_CONTROL_TENCENT_ENABLED), 'ASR_CONFIG_SWITCH_REQUIRED');
  const secretId = values.TAP_CONTROL_ASR_SECRET_ID, secretKey = values.TAP_CONTROL_ASR_SECRET_KEY, sessionToken = values.TAP_CONTROL_ASR_SESSION_TOKEN;
  const anyCredentials = secretId !== undefined || secretKey !== undefined || sessionToken !== undefined;
  const configured = typeof secretId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(secretId) && typeof secretKey === 'string' && /^[A-Za-z0-9+/=_-]{1,256}$/.test(secretKey);
  requireTrial(!anyCredentials || configured, 'ASR_CONFIG_CREDENTIALS_INVALID');
  requireTrial(sessionToken === undefined || typeof sessionToken === 'string' && sessionToken.length > 0 && sessionToken.length <= 4000 && !/\s/.test(sessionToken), 'ASR_CONFIG_TOKEN_INVALID');
  const enabled = values.TAP_CONTROL_TENCENT_ENABLED === 'true';
  requireTrial(!enabled || configured, 'ASR_CONFIG_CREDENTIALS_REQUIRED');
  return {env: Object.fromEntries(asrConfigurationKeys.filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]])),
    status: {configurationRead: true, configurationScope: 'asr', configured: false, enabled: false, text: false, image: false, asrConfigured: configured, asrEnabled: enabled, searchConfigured: false, searchEnabled: false, researchConfigured: false, providerVerified: false,
      keys: Object.fromEntries(asrConfigurationKeys.map(key => [key, Object.hasOwn(values, key) ? 'present' : 'default']))}};
}

/** A separate manual approval source cannot grant scheduled sync or changes to other services. */
export function parseFeishuManualConfiguration(text) {
  const env = literalConfiguration(text, feishuManualKeys, 'FEISHU');
  requireTrial(env.FEISHU_APPROVAL_ENABLED === 'true', 'FEISHU_MANUAL_DISABLED');
  requireTrial(feishuIdentityKeys.every(key => /^[A-Za-z0-9_-]{1,160}$/.test(env[key] ?? '')), 'FEISHU_IDENTITY_INVALID');
  requireTrial(env.FEISHU_APP_SECRET?.length > 0 && env.FEISHU_APP_SECRET.length <= 4096, 'FEISHU_SECRET_INVALID');
  requireTrial(env.FEISHU_PURCHASE_APPROVAL_CODE !== env.FEISHU_PAYMENT_APPROVAL_CODE, 'FEISHU_APPROVAL_CODES_NOT_DISTINCT');
  requireTrial(['true','false'].includes(env.FEISHU_APPROVAL_ALLOW_SIGNED_CDN ?? 'false'), 'FEISHU_SIGNED_CDN_INVALID');
  requireTrial(['system','cloudflare'].includes(env.FEISHU_APPROVAL_DNS ?? 'system'), 'FEISHU_DNS_INVALID');
  requireTrial(env.FEISHU_PAYMENT_SUBMISSION_CONFIG === undefined || !!parseBookingSubmissionConfig(env.FEISHU_PAYMENT_SUBMISSION_CONFIG), 'FEISHU_PAYMENT_SUBMISSION_CONFIG_INVALID');
  const hosts = (env.FEISHU_APPROVAL_DOWNLOAD_HOSTS ?? '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
  requireTrial(hosts.every(host => host.length <= 253 && /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)), 'FEISHU_DOWNLOAD_HOST_INVALID');
  return {env};
}

export function parseSearchConfiguration(text) {
  const values = literalConfiguration(text, searchConfigurationKeys, 'SEARCH');
  requireTrial(values.BEER_SEARCH_PROVIDER === undefined || values.BEER_SEARCH_PROVIDER === 'searchpro', 'SEARCH_CONFIG_PROVIDER_DENIED');
  const validKey = value => typeof value === 'string' && value.length > 0 && value.length <= 500 && !/\s/.test(value);
  for (const key of ['TENCENT_SEARCHPRO_API_KEY', 'TENCENTCLOUD_WSA_APIKEY', 'TENCENT_TOKENHUB_API_KEY']) requireTrial(values[key] === undefined || validKey(values[key]), 'SEARCH_CONFIG_KEY_INVALID');
  // Research keeps its explicitly approved service ID. Assistant model aliases
  // are a separate scope; every research request still uses the fixed endpoint.
  requireTrial(values.TENCENT_RESEARCH_MODEL === undefined || values.TENCENT_RESEARCH_MODEL.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/.test(values.TENCENT_RESEARCH_MODEL), 'SEARCH_CONFIG_MODEL_DENIED');
  requireTrial(values.TENCENT_RESEARCH_MODEL === undefined || values.TENCENT_TOKENHUB_API_KEY !== undefined, 'SEARCH_CONFIG_RESEARCH_KEY_REQUIRED');
  const searchConfigured = !!(values.TENCENT_SEARCHPRO_API_KEY || values.TENCENTCLOUD_WSA_APIKEY), researchConfigured = !!values.TENCENT_TOKENHUB_API_KEY;
  requireTrial(searchConfigured || researchConfigured, 'SEARCH_CONFIG_CREDENTIALS_REQUIRED');
  return {env: {...values}, status: {configurationRead: true, configurationScope: 'search', searchConfigured, searchEnabled: searchConfigured, researchConfigured, providerVerified: false}};
}

/** Explicit combined-source opt-in; unrelated assignments never enter a parser/env. */
export function parseSearchEnvironmentConfiguration(text) {
  requireTrial(typeof text === 'string' && Buffer.byteLength(text)>0 && Buffer.byteLength(text)<=16384 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text),'SEARCH_ENVIRONMENT_ENCODING_OR_SIZE');
  const selected=[];
  for(const raw of text.replace(/^\uFEFF/,'').split(/\r?\n/)){
    const line=raw.trim();if(!line||line.startsWith('#'))continue;
    const assignment=/^([A-Z][A-Z0-9_]*)[ \t]*=[ \t]*(.*)$/.exec(line);
    requireTrial(assignment,'SEARCH_ENVIRONMENT_LITERAL_REQUIRED');
    // Refuse multiline dotenv values so a line inside an unrelated quoted
    // value cannot masquerade as a permitted search assignment.
    if(/^["']/.test(assignment[2]))requireTrial(/^(["'])[^"']*\1[ \t]*(?:#.*)?$/.test(assignment[2]),'SEARCH_ENVIRONMENT_LITERAL_REQUIRED');
    if(searchConfigurationKeys.includes(assignment[1])&&assignment[1]!=='BEER_SEARCH_PROVIDER')selected.push(line);
  }
  // Catalog lookups have one fixed provider, including legacy combined files.
  selected.push('BEER_SEARCH_PROVIDER=searchpro');
  return parseSearchConfiguration(selected.join('\n'));
}

/** Replace the complete ASR scope, including an absent old STS token, in memory only. */
export function overlayAsrConfiguration(base, asr) {
  if (!base || base.status.configurationRead === false) return asr;
  const env = Object.fromEntries(Object.entries(base.env).filter(([key]) => !asrConfigurationKeys.includes(key)));
  return {env: {...env, ...asr.env}, status: {
    ...base.status, configurationScope: 'voice', asrConfigured: asr.status.asrConfigured, asrEnabled: asr.status.asrEnabled,
    searchConfigured: base.status.searchConfigured ?? false, searchEnabled: base.status.searchEnabled ?? false,
    researchConfigured: base.status.researchConfigured ?? false,
    keys: Object.fromEntries(voiceConfigurationKeys.map(name => [name, (asrConfigurationKeys.includes(name) ? asr.status.keys : base.status.keys)[name] === 'present' ? 'present' : 'default'])),
  }};
}

// Call only after the human has approved this exact source -> child environment.
// No copy, rewrite, persistent secret, logging, network request, or env mutation.
function loadApprovedConfiguration(file, parse, prefix) {
  let descriptor;
  const buffer = Buffer.alloc(16385);
  try {
    requireTrial(typeof file === 'string' && path.isAbsolute(file) && path.resolve(file) === file && realpathSync(file) === file, prefix + '_CONFIG_PATH_UNSAFE');
    const parent = path.dirname(file), directory = lstatSync(parent);
    requireTrial(directory.isDirectory() && !directory.isSymbolicLink() && realpathSync(parent) === parent && directory.uid === process.getuid() && !(directory.mode & 0o022), prefix + '_CONFIG_DIRECTORY_UNSAFE');
    descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(descriptor, {bigint: true});
    const safe = info => info.isFile() && info.uid === BigInt(process.getuid()) && (info.mode & 0o7777n) === 0o600n && info.nlink === 1n && info.size > 0n && info.size <= 16384n;
    requireTrial(safe(before), prefix + '_CONFIG_FILE_UNSAFE');
    const count = readSync(descriptor, buffer, 0, buffer.length, 0), after = fstatSync(descriptor, {bigint: true}), current = lstatSync(file, {bigint: true});
    requireTrial(safe(after) && safe(current) && count === Number(before.size) && ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'mode', 'uid', 'nlink'].every(key => before[key] === after[key] && after[key] === current[key]), prefix + '_CONFIG_CHANGED');
    let text;
    try {text = new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, count));}
    catch {throw new TrialError(prefix + '_CONFIG_ENCODING_OR_SIZE');}
    return parse(text);
  } catch (error) {
    if (error instanceof TrialError) throw error;
    throw new TrialError(prefix + '_CONFIG_READ_FAILED');
  } finally {
    buffer.fill(0);
    if (descriptor !== undefined) closeSync(descriptor);
  }
}
export function loadApprovedModelConfiguration(file) {return loadApprovedConfiguration(file, parseModelConfiguration, 'MODEL');}
export function loadApprovedVoiceConfiguration(file) {return loadApprovedConfiguration(file, parseVoiceConfiguration, 'VOICE');}
export function loadApprovedAsrConfiguration(file) {return loadApprovedConfiguration(file, parseAsrConfiguration, 'ASR');}
export function loadApprovedFeishuManualConfiguration(file) {return loadApprovedConfiguration(file, parseFeishuManualConfiguration, 'FEISHU');}
export function loadApprovedSearchConfiguration(file) {return loadApprovedConfiguration(file, parseSearchConfiguration, 'SEARCH');}
export function loadApprovedSearchEnvironmentConfiguration(file) {return loadApprovedConfiguration(file, parseSearchEnvironmentConfiguration, 'SEARCH');}
