import {createHash} from 'node:crypto';

export type FeedbackGuidance = {
  matched: boolean;
  ruleId: string;
  text: string;
  source: null | {path: string; anchor: string; commit: string; excerpt: string; sha256: string};
};

// Reviewed source in taproom-operations; immutable snapshot and provenance:
// docs/reference/system-user-guide.e8a0daa.md and feedback-guide.json.
export const FEEDBACK_GUIDE_COMMIT = 'e8a0daa708dc9c2b69fc49edda97136494ccb340';
export const FEEDBACK_PAGES = ['/', '/system-management', 'system-management', '/preparation', 'preparation', '/catalog', '/posters', '/feedback', '/tap-control', '/orders', '/procurement', '/pricing', 'orders', 'procurement', 'pricing', 'taps', 'boards', 'stock', 'count', 'reports', 'suppliers', 'beers', 'catalog', 'posters', 'feedback', 'account', 'team', 'tap-control'] as const;
export function feedbackPage(value: string) {
  if ((FEEDBACK_PAGES as readonly string[]).includes(value)) return value;
  try {
    const path = new URL(value, 'http://feedback.invalid').pathname;
    return (FEEDBACK_PAGES as readonly string[]).includes(path) ? path : '/';
  } catch { return '/'; }
}

export const manualGuidance = (): FeedbackGuidance => ({
  matched: false, ruleId: 'manual-review', source: null,
  text: '自动建议：暂时无法根据已核实的使用说明确认原因，已保留反馈，等待人工处理。请勿反复执行不确定是否成功的业务操作。',
});

const rules = [
  {id: 'save-connection', match: /保存.*(?:超时|断网|网络|没反应)|(?:超时|断网).*(?:保存|提交)|不确定.*(?:保存|成功)/,
    excerpt: '保留输入，恢复连接后刷新核对结果；入库先查新增桶号，避免再建同一批'},
  {id: 'version-conflict', match: /版本冲突|资料已更新|保存.*冲突/,
    excerpt: '保留待修改内容，读取最新资料并逐项核对；供应商明确采用最新资料重新编辑'},
  {id: 'draft-unsaved', match: /草稿.*(?:未保存|没保存|失败)|(?:未保存|没保存).*草稿/,
    excerpt: '手工保留关键内容，海报先导出；不要把关闭页面当保存成功'},
  {id: 'session-expired', match: /改密后.*(?:失效|登录)|(?:会话|登录).*(?:失效|过期)|无法登录/,
    excerpt: '使用新密码重新登录；账号问题找管理员'},
] as const;

export function automaticGuidance(what: string, actual: string, _page: string): FeedbackGuidance {
  const text = `${what}\n${actual}`;
  // Different symptoms or business correctness require human judgement.
  if (/桶号.*不一致|酒头.*不一致|账.*不对|库存.*(?:不对|错误)|(?:酒|桶).*过期|坏桶|泄露|权限|扣款/.test(text)) return manualGuidance();
  const matches = rules.filter(rule => rule.match.test(text));
  if (matches.length !== 1) return manualGuidance();
  const rule = matches[0];
  return {
    matched: true, ruleId: rule.id,
    text: `自动建议（根据使用说明，仅供核对）：${rule.excerpt}。这不是原因诊断，反馈仍等待人工确认，不会自动结案或更改业务数据。`,
    source: {path: 'docs/system-user-guide.md', anchor: '遇到问题怎么处理', commit: FEEDBACK_GUIDE_COMMIT,
      excerpt: rule.excerpt, sha256: createHash('sha256').update(rule.excerpt).digest('hex')},
  };
}

export function assertFeedbackText(value: string) {
  // Never accept obvious credentials pasted into the short description.
  if (/(?:password|passwd|密码|token|api[_ -]?key|secret|cookie|session)\s*[=:：]\s*\S+|Bearer\s+[A-Za-z0-9._~-]+|\bsk-[A-Za-z0-9_-]{12,}/i.test(value)) {
    throw Error('请删除密码、密钥或会话内容后再提交');
  }
}
