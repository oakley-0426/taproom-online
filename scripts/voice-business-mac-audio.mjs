#!/usr/bin/env node
/**
 * macOS-only, offline synthetic speech fixtures for REAL ASR acceptance.
 * Generate the ten-command manifest first with voice-business-live.mjs --check.
 *
 * Inspect:  node --import tsx scripts/voice-business-mac-audio.mjs --check
 * Generate: node --import tsx scripts/voice-business-mac-audio.mjs
 * Select an already installed Chinese voice: append --voice Tingting
 *
 * No voice downloads, provider calls, credential/config reads or recording
 * overwrites. All artifacts stay in ignored outputs/voice-business/mac-audio.
 * A generated input is synthetic speech, not a human microphone recording and
 * not evidence that ASR, the model or business execution has passed.
 */
import {constants} from 'node:fs';
import {access, copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile as execFileCallback} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const execFile = promisify(execFileCallback);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const subprocessOptions = {shell: false, timeout: 65_000, maxBuffer: 1024 * 1024, env: {PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8'}};
class AudioFixtureError extends Error { constructor(code) { super(code); this.code = code; } }
function requireCondition(condition, code) { if (!condition) throw new AudioFixtureError(code); }
const safeFailure = error => error instanceof AudioFixtureError ? error.code : 'local_audio_generation_failed_no_sensitive_detail';

/** say -v ? lists names, locale, then a sample after #. Names can contain spaces. */
export function parseInstalledVoices(output) {
  return String(output).split(/\r?\n/).flatMap(line => {
    const match = line.match(/^(.+?)\s+([a-z]{2,3}[_-][A-Za-z]{2,4}(?:[_-][A-Za-z]{2,4})?)\s+(?:#|$)/);
    return match ? [{name: match[1].trim(), locale: match[2]}] : [];
  }).filter((voice, index, voices) => voice.name && !/[\u0000-\u001f\u007f]/.test(voice.name) && voices.findIndex(candidate => candidate.name === voice.name) === index);
}

export function selectInstalledChineseVoice(voices, requested) {
  const chinese = voices.filter(voice => /^zh[_-]/i.test(voice.locale));
  if (requested) {
    const selected = chinese.find(voice => voice.name === requested);
    requireCondition(selected, 'requested_voice_is_not_an_installed_chinese_voice');
    return selected;
  }
  const selected = chinese.find(voice => /^Tingting$/i.test(voice.name)) || chinese.find(voice => /^zh[_-]CN$/i.test(voice.locale)) || chinese[0];
  requireCondition(selected, 'no_installed_chinese_voice_no_download_attempted');
  return selected;
}

/**
 * afconvert may add metadata chunks. Keep its PCM bytes unchanged and write a
 * canonical RIFF header so the production ASR validator accepts only real PCM.
 * This does no resampling, synthesis, recognition or provider simulation.
 */
export function canonicalPcm16Wave(source) {
  requireCondition(source instanceof Uint8Array && source.byteLength >= 44 && source.byteLength <= 2_250_000, 'converted_wav_size_invalid');
  const bytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
  requireCondition(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE' && bytes.readUInt32LE(4) + 8 === bytes.length, 'converted_wav_container_invalid');
  let offset = 12, chunks = 0, format = false, pcm;
  while (offset < bytes.length) {
    requireCondition(++chunks <= 64 && offset + 8 <= bytes.length, 'converted_wav_chunk_invalid');
    const type = bytes.toString('ascii', offset, offset + 4), length = bytes.readUInt32LE(offset + 4), start = offset + 8, end = start + length;
    requireCondition(end <= bytes.length, 'converted_wav_chunk_invalid');
    if (type === 'fmt ') {
      requireCondition(!format && !pcm && (length === 16 || length === 18), 'converted_wav_format_invalid');
      requireCondition(bytes.readUInt16LE(start) === 1 && bytes.readUInt16LE(start + 2) === 1 && bytes.readUInt32LE(start + 4) === 16_000 && bytes.readUInt32LE(start + 8) === 32_000 && bytes.readUInt16LE(start + 12) === 2 && bytes.readUInt16LE(start + 14) === 16 && (length === 16 || bytes.readUInt16LE(start + 16) === 0), 'afconvert_did_not_produce_pcm16_mono_16000hz');
      format = true;
    } else if (type === 'data') {
      requireCondition(format && !pcm && length > 0 && length % 2 === 0 && length <= 16_000 * 2 * 60, 'converted_wav_pcm_or_duration_invalid');
      pcm = bytes.subarray(start, end);
    }
    offset = end + length % 2;
    requireCondition(offset <= bytes.length, 'converted_wav_chunk_padding_invalid');
  }
  requireCondition(format && pcm && offset === bytes.length, 'converted_wav_missing_pcm');
  const result = Buffer.alloc(44 + pcm.length);
  result.write('RIFF', 0); result.writeUInt32LE(result.length - 8, 4); result.write('WAVE', 8);
  result.write('fmt ', 12); result.writeUInt32LE(16, 16); result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22);
  result.writeUInt32LE(16_000, 24); result.writeUInt32LE(32_000, 28); result.writeUInt16LE(2, 32); result.writeUInt16LE(16, 34);
  result.write('data', 36); result.writeUInt32LE(pcm.length, 40); pcm.copy(result, 44);
  return result;
}

async function absent(file) {
  try { await lstat(file); return false; } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
}
async function safeOutputDirectory(realRoot, create) {
  let directory = realRoot;
  for (const part of ['outputs', 'voice-business', 'mac-audio']) {
    directory = path.join(directory, part);
    if (await absent(directory)) { if (!create) continue; await mkdir(directory, {mode: 0o700}); }
    const info = await lstat(directory);
    requireCondition(info.isDirectory() && !info.isSymbolicLink(), 'output_directory_must_not_follow_symlinks');
  }
  return directory;
}

export async function runMacAudioHelper(args = process.argv.slice(2)) {
  const checkOnly = args.includes('--check'), voiceIndex = args.indexOf('--voice'), requestedVoice = voiceIndex < 0 ? undefined : args[voiceIndex + 1];
  const validArgs = args.every((arg, index) => arg === '--check' || arg === '--voice' || voiceIndex >= 0 && index === voiceIndex + 1) && (voiceIndex < 0 || requestedVoice && !requestedVoice.startsWith('--'));
  requireCondition(validArgs, 'usage_check_or_voice_installed_chinese_name_only');
  // Keep Linux checks strictly read-only, including the manifest and output dir.
  if (process.platform !== 'darwin') {
    console.log(JSON.stringify({status: 'unsupported_platform', required: 'darwin', actual: process.platform, writes: 0, providerCalls: 0, realAsrVerified: false}));
    return;
  }
  await Promise.all(['/usr/bin/say', '/usr/bin/afconvert'].map(binary => access(binary, constants.X_OK)));
  const {stdout} = await execFile('/usr/bin/say', ['-v', '?'], subprocessOptions);
  const voices = parseInstalledVoices(stdout), voice = selectInstalledChineseVoice(voices, requestedVoice);
  const realRoot = await realpath(root), manifestFile = path.join(realRoot, 'outputs', 'voice-business', 'audio-source-manifest.json');
  const output = await safeOutputDirectory(realRoot, false);
  const manifestInfo = await lstat(manifestFile);
  requireCondition(manifestInfo.isFile() && !manifestInfo.isSymbolicLink() && manifestInfo.size <= 128_000, 'audio_manifest_must_be_a_small_regular_file');
  const manifestBytes = await readFile(manifestFile);
  requireCondition(manifestBytes.length <= 128_000, 'audio_manifest_too_large');
  let manifest;
  try { manifest = JSON.parse(manifestBytes.toString('utf8')); } catch { throw new AudioFixtureError('audio_manifest_json_invalid_run_live_check_first'); }
  requireCondition(manifest?.schemaVersion === 1 && Array.isArray(manifest.files) && manifest.files.length === 10, 'audio_manifest_requires_ten_cases_run_live_check_first');
  const entries = manifest.files.map((entry, index) => {
    const id = String(index + 1).padStart(2, '0');
    requireCondition(entry?.caseId === id && entry.file === id + '.wav' && typeof entry.expectedText === 'string' && entry.expectedText.trim() && entry.expectedText.length <= 2000 && !/^[\s-]*-/.test(entry.expectedText) && !/[\u0000-\u001f\u007f]/.test(entry.expectedText), 'audio_manifest_case_or_text_invalid');
    return {id, file: entry.file, text: entry.expectedText};
  });
  for (const entry of entries) requireCondition(await absent(path.join(output, entry.file)), 'existing_recording_preserved_move_or_choose_a_clean_checkout');
  const provenanceFile = path.join(output, 'audio-source-provenance.json');
  requireCondition(await absent(provenanceFile), 'existing_provenance_preserved_move_or_choose_a_clean_checkout');
  if (checkOnly) {
    console.log(JSON.stringify({status: 'ready', mode: 'check_only', writes: 0, providerCalls: 0, sourceType: 'synthetic-speech', voice, caseCount: entries.length, outputDirectory: output, realAsrVerified: false}));
    return;
  }
  const {validateTencentAsrWav} = await import('../lib/tap-control-tencent-asr.ts');
  await safeOutputDirectory(realRoot, true);
  const provenance = {schemaVersion: 1, sourceType: 'synthetic-speech', humanRecording: false, generator: 'installed macOS say + afconvert', voice, pcmFormat: 'PCM16 little endian / mono / 16000 Hz / RIFF WAVE', metadataNormalization: 'canonical RIFF header; afconvert PCM bytes unchanged', manifestSha256: sha256(manifestBytes), createdAt: new Date().toISOString(), status: 'generating', providerCalls: 0, realAsrVerified: false, files: []};
  // Exclusive reservation prevents concurrent helpers and preserves old data.
  const handle = await open(provenanceFile, 'wx', 0o600);
  let temporary;
  try {
    temporary = await mkdtemp(path.join(output, '.generation-'));
    for (const entry of entries) {
      const aiff = path.join(temporary, entry.id + '.aiff'), converted = path.join(temporary, entry.id + '-converted.wav'), canonical = path.join(temporary, entry.file);
      await execFile('/usr/bin/say', ['-v', voice.name, '-r', '190', '-o', aiff, entry.text], subprocessOptions);
      await execFile('/usr/bin/afconvert', [aiff, converted, '-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1'], subprocessOptions);
      const wav = canonicalPcm16Wave(await readFile(converted));
      const verified = validateTencentAsrWav({data: wav, mimeType: 'audio/wav', durationMs: 60_000});
      const staging = await open(canonical, 'wx', 0o600);
      try { await staging.writeFile(wav); } finally { await staging.close(); }
      await copyFile(canonical, path.join(output, entry.file), constants.COPYFILE_EXCL);
      provenance.files.push({caseId: entry.id, file: entry.file, sourceType: 'synthetic-speech', voice: voice.name, inputTextSha256: sha256(entry.text), sha256: sha256(wav), bytes: wav.length, durationMs: verified.durationMs, formatValidation: 'passed'});
      console.log(JSON.stringify({caseId: entry.id, status: 'synthetic_input_generated', durationMs: verified.durationMs, realAsrVerified: false}));
    }
    provenance.status = 'generated';
  } catch (error) { provenance.status = 'partial_or_failed'; provenance.failure = safeFailure(error); throw error; }
  finally {
    provenance.finishedAt = new Date().toISOString();
    try { await handle.truncate(0); await handle.writeFile(JSON.stringify(provenance, null, 2) + '\n'); } finally { await handle.close(); }
    if (temporary) await rm(temporary, {recursive: true, force: true});
  }
  console.log(JSON.stringify({status: 'generated', sourceType: 'synthetic-speech', caseCount: provenance.files.length, outputDirectory: output, provenance: provenanceFile, providerCalls: 0, realAsrVerified: false}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await runMacAudioHelper(); }
  catch (error) { console.error(JSON.stringify({status: 'blocked', reason: safeFailure(error), providerCalls: 0, realAsrVerified: false})); process.exitCode = 1; }
}
