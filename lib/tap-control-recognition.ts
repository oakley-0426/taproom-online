/**
 * Recognition produces proposals only. It has no Store, credentials, network
 * client or execution command. All input, including transcripts and OCR, is data.
 */
export type TapIntent = {
  action: 'mount' | 'finish' | 'temporary' | 'abnormal';
  kegId?: string;
  tap?: number;
  beerName?: string;
  reason?: string;
};

export type RecognitionResult = {intent?: TapIntent; questions: string[]; provider: string};
export const TAP_RECOGNITION_LIMITS = Object.freeze({
  textCharacters: 2_000,
  audioBytes: 10 * 1024 * 1024,
  audioDurationMs: 60_000,
  imageBytes: 5 * 1024 * 1024,
  timeoutMs: 15_000,
});

export type RecognitionOptions = {signal?: AbortSignal; timeoutMs?: number};
export type AdapterOptions = {signal: AbortSignal};
export type TapAudioInput = {data: Uint8Array; mimeType: string; durationMs: number};
export type TapImageInput = {data: Uint8Array; mimeType: string};
/** Adapter output is deliberately unknown until the shared boundary validates it. */
export interface TapTextAdapter {
  readonly provider: string;
  recognizeText(text: string, options: AdapterOptions): Promise<unknown>;
}
export interface TapTranscriptionAdapter {
  readonly provider: string;
  transcribe(input: TapAudioInput, options: AdapterOptions): Promise<unknown>;
}
export interface TapImageAdapter {
  readonly provider: string;
  recognizeImage(input: TapImageInput, options: AdapterOptions): Promise<unknown>;
}

type RecognitionErrorCode = 'disabled' | 'invalid_input' | 'invalid_output' | 'timeout' | 'adapter_failed';
export class TapRecognitionError extends Error {
  constructor(readonly code: RecognitionErrorCode, message: string) {
    super(message);
    this.name = 'TapRecognitionError';
  }
}

const intentKeys = new Set(['action', 'kegId', 'tap', 'beerName', 'reason']);
const actions = new Set(['mount', 'finish', 'temporary', 'abnormal']);
const ownRecord = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new TapRecognitionError('invalid_output', '识别结果必须是普通对象');
  }
  // Reject accessors and symbols rather than evaluating untrusted getters.
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)!;
    if (typeof key !== 'string' || !('value' in descriptor)) {
      throw new TapRecognitionError('invalid_output', '识别结果包含无效字段');
    }
    result[key] = descriptor.value;
  }
  return result;
};

const boundedText = (input: unknown, max: number, label: string): string => {
  if (typeof input !== 'string' || !input.trim() || input.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input)) {
    throw new TapRecognitionError('invalid_output', `${label}无效或过长`);
  }
  return input.trim();
};

/** Reject extra fields: models cannot request permissions, inventory edits or execution. */
export function validateTapIntent(input: unknown): TapIntent {
  const record = ownRecord(input);
  if (Object.keys(record).some(key => !intentKeys.has(key)) || typeof record.action !== 'string' || !actions.has(record.action)) {
    throw new TapRecognitionError('invalid_output', '仅支持上枪、售罄下枪、临时下枪和异常下枪建议');
  }
  const intent: TapIntent = {action: record.action as TapIntent['action']};
  if ('kegId' in record) {
    if (typeof record.kegId !== 'string' || !/^K-\d{6,12}$/.test(record.kegId)) {
      throw new TapRecognitionError('invalid_output', '请提供准确酒桶编号，例如 K-000001');
    }
    intent.kegId = record.kegId;
  }
  if ('tap' in record) {
    if (typeof record.tap !== 'number' || !Number.isInteger(record.tap) || record.tap < 1 || record.tap > 20) {
      throw new TapRecognitionError('invalid_output', '请选择 01–20 号酒头');
    }
    intent.tap = record.tap;
  }
  if ('beerName' in record) intent.beerName = boundedText(record.beerName, 120, '酒款名称');
  if ('reason' in record) intent.reason = boundedText(record.reason, 300, '操作原因');
  return intent;
}

/** Editable description of validated image fields; this is not an OCR transcript or authority. */
export function tapImageReviewText(result:RecognitionResult):string{
  if(!result.intent)return '';
  const intent=validateTapIntent(result.intent);
  const identity=[intent.kegId,intent.beerName?JSON.stringify(intent.beerName):undefined].filter(Boolean).join(' ');
  const target=[identity,intent.tap?`${intent.tap}号酒头`:undefined].filter(Boolean).join(' ');
  const action={mount:'上枪',finish:'售罄下枪',temporary:'临时下枪',abnormal:'异常下枪'}[intent.action];
  const command=intent.action==='mount'?`${identity}${identity?' ':''}${action}${intent.tap?`到${intent.tap}号酒头`:''}`:`${target}${target?' ':''}${action}`;
  return command+(intent.reason?`，原因：${intent.reason}`:'');
}

export function questionsForTapIntent(intent: TapIntent): string[] {
  const questions: string[] = [];
  if (!intent.kegId && !intent.beerName && (intent.action === 'mount' || !intent.tap)) questions.push('请提供准确酒桶编号或酒款名称。');
  if (intent.action !== 'mount' && !intent.reason) questions.push('请补充下枪原因，例如“原因：已售完”。');
  return questions;
}

function parseTarget(text: string): Partial<Pick<TapIntent, 'kegId' | 'tap' | 'beerName'>> | undefined {
  if (!text) return {};
  const keg = /^(K-\d{6,12})$/.exec(text);
  if (keg) return {kegId: keg[1]};
  const tap = /^(?:(\d{1,2})\s*号?\s*酒头|酒头\s*(\d{1,2})\s*号?)$/.exec(text);
  if (tap) return {tap: Number(tap[1] || tap[2])};
  const both = /^(K-\d{6,12})\s*(?:从|的)?\s*((?:\d{1,2}\s*号?\s*酒头|酒头\s*\d{1,2}\s*号?))$/.exec(text);
  if (both) return {kegId: both[1], ...parseTarget(both[2])};
  const named = /^(?:酒款\s*)?[“"]([^”"\n]{1,120})[”"]$/.exec(text);
  if (named) return {beerName: named[1].trim()};
  return undefined;
}

const localProvider = 'local-rules-v1';
const clarify = (question: string): RecognitionResult => ({questions: [question], provider: localProvider});

/** Anchored, deliberately small grammar. Ambiguous/free-form commands are never guessed. */
export async function recognizeTapText(text: string): Promise<RecognitionResult> {
  if (typeof text !== 'string' || !text.trim() || text.length > TAP_RECOGNITION_LIMITS.textCharacters) {
    return clarify('请输入 1–2000 字的单个上下枪需求。');
  }
  const normalized = text.normalize('NFKC').trim().replace(/[。！!]$/, '').trim();
  if (/[\r\n\u0000-\u001f\u007f]/.test(normalized)) return clarify('请每次只输入一个完整的上下枪需求。');
  const reasonParts = normalized.split(/\s*[,，;；]?\s*原因\s*[:：]\s*/);
  if (reasonParts.length > 2) return clarify('请每次只输入一个操作及一个原因。');
  const [command, reason] = reasonParts;
  const kegReferences = normalized.match(/K-\d+/gi) || [];
  const tapReferences = normalized.match(/\d+\s*号?\s*酒头|酒头\s*\d+\s*号?/g) || [];
  if (kegReferences.length > 1 || tapReferences.length > 1) return clarify('涉及多个酒桶或酒头，请拆成单个操作分别确认。');
  const mount = /^(?:请\s*)?(?:将|把)?\s*(.*?)\s*上枪(?:到|至)?\s*(.*?)$/.exec(command);
  const unmount = /^(?:请\s*)?(?:将|把)?\s*(.*?)\s*(售罄下枪|临时下枪|异常下枪)$/.exec(command);
  let proposal: Partial<TapIntent> | undefined;
  if (mount) {
    const target = parseTarget(mount[1]);
    const destination = parseTarget(mount[2]);
    if (target && !target.tap && destination && !destination.kegId && !destination.beerName) {
      proposal = {action: 'mount', ...target, ...destination};
    }
  } else if (unmount) {
    const target = parseTarget(unmount[1]);
    if (target) proposal = {action: ({售罄下枪: 'finish', 临时下枪: 'temporary', 异常下枪: 'abnormal'} as const)[unmount[2] as '售罄下枪' | '临时下枪' | '异常下枪'], ...target};
  }
  if (!proposal) return clarify('请明确单个操作：上枪、售罄下枪、临时下枪或异常下枪，上枪可填写完整桶号或用引号标明酒名；酒头号选填。');
  if (reason !== undefined) proposal.reason = reason;
  try {
    const intent = validateTapIntent(proposal);
    return {intent, questions: questionsForTapIntent(intent), provider: localProvider};
  } catch (error) {
    if (error instanceof TapRecognitionError) return clarify(error.message);
    throw error;
  }
}

function abortError(): Error {
  const error = new Error('已取消识别');
  error.name = 'AbortError';
  return error;
}

async function callAdapter<T>(call: (options: AdapterOptions) => Promise<T>, options: RecognitionOptions): Promise<T> {
  if (options.signal?.aborted) throw abortError();
  const timeoutMs = options.timeoutMs ?? TAP_RECOGNITION_LIMITS.timeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TAP_RECOGNITION_LIMITS.timeoutMs) {
    throw new TapRecognitionError('invalid_input', '识别超时设置无效');
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      cancelled = () => {reject(abortError()); controller.abort();};
      options.signal?.addEventListener('abort', cancelled, {once: true});
      timer = setTimeout(() => {
        reject(new TapRecognitionError('timeout', '识别超时，请重新发起；未执行任何操作'));
        controller.abort();
      }, timeoutMs);
      Promise.resolve().then(() => {
        if (controller.signal.aborted) throw abortError();
        return call({signal: controller.signal});
      }).then(resolve, reject);
    });
  } catch (error) {
    if (error instanceof TapRecognitionError) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw abortError();
    // Provider errors may contain credentials or private business text.
    throw new TapRecognitionError('adapter_failed', '识别服务异常，请重试或改用文字输入；未执行任何操作');
  } finally {
    if (timer) clearTimeout(timer);
    if (cancelled) options.signal?.removeEventListener('abort', cancelled);
  }
}

function validateAdapterResult(input: unknown, provider: string): RecognitionResult {
  const record = ownRecord(input);
  if (Object.keys(record).some(key => !['intent', 'questions'].includes(key)) || !Array.isArray(record.questions)
      || record.questions.length > 5 || record.questions.some(q => typeof q !== 'string' || !q.trim() || q.length > 300)) {
    throw new TapRecognitionError('invalid_output', '识别服务返回了无效建议');
  }
  const intent = 'intent' in record ? validateTapIntent(record.intent) : undefined;
  const questions = [...new Set([...(record.questions as string[]).map(q => q.trim()), ...(intent ? questionsForTapIntent(intent) : [])])];
  if (!intent && !questions.length) throw new TapRecognitionError('invalid_output', '识别服务未提供可核对建议');
  return {...(intent ? {intent} : {}), questions, provider: providerSlug(provider)};
}

function providerSlug(value: string, max = 80): string {
  const name = boundedText(value, max, '识别服务名称');
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new TapRecognitionError('invalid_output', '识别服务名称无效');
  return name;
}

/** Replacement model boundary. No adapter is selected by environment or input text. */
export async function recognizeTapTextWithAdapter(text: string, adapter: TapTextAdapter, options: RecognitionOptions = {}): Promise<RecognitionResult> {
  if (typeof text !== 'string' || !text.trim() || text.length > TAP_RECOGNITION_LIMITS.textCharacters) {
    throw new TapRecognitionError('invalid_input', '请输入 1–2000 字的单个上下枪需求');
  }
  return validateAdapterResult(await callAdapter(o => adapter.recognizeText(text, o), options), adapter.provider);
}

export const disabledTapTranscriptionAdapter: TapTranscriptionAdapter = {
  provider: 'disabled',
  async transcribe() {throw new TapRecognitionError('disabled', '语音转写尚未接入；录音不会发送到外部服务，请改用文字输入');},
};
export const disabledTapImageAdapter: TapImageAdapter = {
  provider: 'disabled',
  async recognizeImage() {throw new TapRecognitionError('disabled', '图片识别尚未接入；图片不会发送到外部服务，请改用文字输入');},
};

function validateMedia(data: Uint8Array, limit: number): void {
  if (!(data instanceof Uint8Array) || !data.byteLength || data.byteLength > limit) {
    throw new TapRecognitionError('invalid_input', `文件为空或超过 ${limit / 1024 / 1024} MiB 限制`);
  }
}

/** Transcription is text only. The user must edit/confirm it before recognition or a business preview. */
export async function transcribeTapAudio(input: TapAudioInput, adapter: TapTranscriptionAdapter = disabledTapTranscriptionAdapter, options: RecognitionOptions = {}): Promise<{text:string;provider:string}> {
  validateMedia(input.data, TAP_RECOGNITION_LIMITS.audioBytes);
  if (!['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/mpeg'].includes(input.mimeType)
      || !Number.isFinite(input.durationMs) || input.durationMs <= 0 || input.durationMs > TAP_RECOGNITION_LIMITS.audioDurationMs) {
    throw new TapRecognitionError('invalid_input', '仅支持 webm/ogg/wav/mp4/mp3 音频，录音最长 60 秒');
  }
  const raw = ownRecord(await callAdapter(o => adapter.transcribe(input, o), options));
  if (Object.keys(raw).some(key => key !== 'text')) throw new TapRecognitionError('invalid_output', '转写服务只能返回文字');
  const text = boundedText(raw.text, TAP_RECOGNITION_LIMITS.textCharacters, '转写文字');
  return {text,provider:providerSlug(adapter.provider,60)};
}

/** Legacy composition used by protocol tests; the V0.7 HTTP flow uses transcription only. */
export async function recognizeTapAudio(input: TapAudioInput, adapter: TapTranscriptionAdapter = disabledTapTranscriptionAdapter, options: RecognitionOptions = {}): Promise<RecognitionResult> {
  const {text,provider}=await transcribeTapAudio(input,adapter,options);
  const recognized = await recognizeTapText(text);
  return {...recognized, provider: `${provider}.${localProvider}`};
}

export async function recognizeTapImage(input: TapImageInput, adapter: TapImageAdapter = disabledTapImageAdapter, options: RecognitionOptions = {}): Promise<RecognitionResult> {
  validateMedia(input.data, TAP_RECOGNITION_LIMITS.imageBytes);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(input.mimeType)) {
    throw new TapRecognitionError('invalid_input', '仅支持 JPEG、PNG 或 WebP 图片');
  }
  return validateAdapterResult(await callAdapter(o => adapter.recognizeImage(input, o), options), adapter.provider);
}
