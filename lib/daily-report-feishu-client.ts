import {boundedFeishuJson, feishuAccessToken} from './feishu-approval-client';

const api = 'https://open.feishu.cn/open-apis/im/v1/';
const chatPattern = /^oc_[A-Za-z0-9_-]{1,120}$/;
const textPreviewLength = 8000;
type Operation = 'list' | 'send';

export class DailyReportFeishuError extends Error {
  constructor(message: string, public readonly deliveryUnknown = false) {
    super(message);
    this.name = 'DailyReportFeishuError';
  }
}

async function applicationToken() {
  const appId = process.env.FEISHU_APP_ID?.trim();
  const appSecret = process.env.FEISHU_APP_SECRET?.trim();
  const tenantKey = process.env.FEISHU_TENANT_KEY?.trim();
  if (process.env.FEISHU_APPROVAL_ENABLED !== 'true' || !appId || !appSecret || !tenantKey)
    throw new DailyReportFeishuError('此实例尚未加载飞书应用凭据，请联系管理员。');
  try {
    return await feishuAccessToken({appId, appSecret, tenantKey}, fetch);
  } catch {
    throw new DailyReportFeishuError('飞书应用认证失败，请检查应用凭据和连接。');
  }
}

function providerError(operation: Operation, status: number, code: unknown) {
  if (code === 230002 || code === 230034 || code === 232009)
    return new DailyReportFeishuError('请核对接收群 ID，并将应用机器人加入该群。');
  if (code === 230006)
    return new DailyReportFeishuError('请为飞书应用启用机器人能力并发布。');
  if (code === 230018 || code === 230035)
    return new DailyReportFeishuError('飞书群限制了机器人发言，请检查群发言权限。');
  if (status === 429 || code === 230020)
    return new DailyReportFeishuError('飞书请求过于频繁，请稍后重试。');
  if (status === 401 || status === 403 || code === 99991672 || code === 230027)
    return new DailyReportFeishuError(operation === 'list'
      ? '飞书应用缺少查看群信息权限，请开通 im:chat:read，或手动填写群 ID。'
      : '飞书拒绝发送消息，请核对应用的 im:message:send_as_bot 权限和群发言权限。');
  if (code === 230022 || code === 230028)
    return new DailyReportFeishuError('飞书内容审核拒绝了这条日报消息。');
  const uncertain = operation === 'send' && (status >= 500 || status === 408 || code === 230049 || typeof code !== 'number' || code === 0);
  if (uncertain) return new DailyReportFeishuError('尚未收到飞书投递回执，请核对群内消息。', true);
  return new DailyReportFeishuError(operation === 'list' ? '获取飞书群列表失败，请稍后重试。' : '飞书拒绝了日报消息，请核对机器人配置。');
}

async function request(operation: Operation, query: URLSearchParams, body?: string) {
  const token = await applicationToken();
  const url = new URL(operation === 'send' ? 'messages' : 'chats', api);
  url.search = query.toString();
  const signal = AbortSignal.timeout(10000);
  try {
    const response = await fetch(url, {
      method: operation === 'send' ? 'POST' : 'GET',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8'},
      body, signal, cache: 'no-store', redirect: 'error',
    });
    const payload = await boundedFeishuJson(response, signal);
    if (!response.ok || payload.code !== 0) throw providerError(operation, response.status, payload.code);
    if (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data))
      throw providerError(operation, 200, undefined);
    return payload.data as Record<string, unknown>;
  } catch (error) {
    if (error instanceof DailyReportFeishuError) throw error;
    throw providerError(operation, 503, undefined);
  }
}

export async function sendDailyReportMessage(chatId: string, text: string, uuid: string): Promise<void> {
  if (!chatPattern.test(chatId) || !/^[A-Za-z0-9_-]{1,50}$/.test(uuid) || !text.trim())
    throw new DailyReportFeishuError('日报缺少有效的接收群、消息内容或投递编号。');
  // Feishu interprets mention tags even in plain text. Keep report data literal.
  const literal = text.replace(/<at(?=\s)/gi, '＜at');
  const preview = literal.length <= textPreviewLength ? literal
    : literal.slice(0, textPreviewLength).replace(/[\uD800-\uDBFF]$/, '') + '\n…请在系统的「营业日报」查看全文。';
  const body = JSON.stringify({receive_id: chatId, msg_type: 'text', content: JSON.stringify({text: preview}), uuid});
  const data = await request('send', new URLSearchParams({receive_id_type: 'chat_id'}), body);
  if (typeof data.message_id !== 'string' || !data.message_id || (data.chat_id !== undefined && data.chat_id !== chatId))
    throw providerError('send', 200, undefined);
}

function validCursor(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value);
}

export async function listDailyReportChats(pageToken?: string): Promise<{chats: {id: string; name: string}[]; nextPageToken: string}> {
  const query = new URLSearchParams({page_size: '100', sort_type: 'ByCreateTimeAsc'});
  if (pageToken) {
    if (!validCursor(pageToken)) throw new DailyReportFeishuError('群列表分页标记失效，请重新加载。');
    query.set('page_token', pageToken);
  }
  const data = await request('list', query);
  if (!Array.isArray(data.items) || data.items.length > 100 || typeof data.has_more !== 'boolean' ||
      (data.has_more && (!validCursor(data.page_token) || data.page_token === pageToken)))
    throw new DailyReportFeishuError('飞书群列表响应不完整，请重新加载。');
  const chats: {id: string; name: string}[] = [];
  for (const item of data.items) {
    if (!item || typeof item.chat_id !== 'string' || !chatPattern.test(item.chat_id) ||
        (item.chat_status && item.chat_status !== 'normal')) continue;
    const name = typeof item.name === 'string' ? item.name.replace(/[\x00-\x1f\x7f]/g, ' ').trim() : '';
    chats.push({id: item.chat_id, name: name || item.chat_id});
  }
  return {chats, nextPageToken: data.has_more ? data.page_token as string : ''};
}
