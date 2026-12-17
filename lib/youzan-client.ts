import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";

export type YouzanCredentials = { client_id: string; client_secret: string; grant_id: string };
export type YouzanSaleItem = {
  oid: string; title: string; quantity: number; paymentFen: number;
  itemId?: string | null; skuId?: string | null; skuName?: string | null;
  orderedAt?: string | null; timePrecision?: "second" | "minute" | "unknown";
};

export type YouzanOrder = {
  tid: string;
  shopId: string;
  paidAt: string;
  updatedAt: string;
  status: string;
  paymentFen: number;
  refundState: number | null;
  createdAt?: string | null;
  succeededAt?: string | null;
  items: YouzanSaleItem[];
};

export type YouzanSalesOrder = Omit<YouzanOrder, "paidAt"> & { paidAt: string | null };
export type YouzanRefund = {
  refundId: string; tid: string; status: string; updatedAt: string;
  lines: { oid: string; refundFen: number | null; quantity: number | null; pourEffect: "unknown" }[];
  complete: boolean;
  orderRefundFen?: number | null;
};
type TimeRange = { start: string; end: string; now?: Date };

type Settings = {
  readCredentials?: () => Promise<YouzanCredentials>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

export class YouzanClientError extends Error {}

// Never send provider payloads, order IDs, credentials or exception text to the journal.
export function youzanFailureKind(error:unknown) {
  if(error instanceof ProviderError)return 'provider-'+error.providerCode;
  if(error instanceof YouzanClientError) {
    if(error.message.includes('4007'))return 'provider-4007';
    if(error.message.includes('分页'))return 'pagination';
    if(error.message.includes('连接有赞'))return 'transport';
    if(error.message.includes('凭据')||error.message.includes('门店'))return 'authorization';
    return 'incomplete-response';
  }
  if(error instanceof Error&&'code' in error&&error.code===11000)return 'write-conflict';
  if(error instanceof Error&&'status' in error&&error.status===409)return 'busy';
  return 'internal';
}
export function reportYouzanFailure(step:'orders'|'refunds'|'payments'|'active'|'offhours'|'changes-orders'|'changes-refunds'|'refund-check',error:unknown) {
  if(process.env.APP_DEPLOYMENT_ENV==='test'&&process.env.NODE_ENV==='production')
    console.warn('[youzan-sync]',step,youzanFailureKind(error));
}

const storeId = "45713492";
const credentialPath = () => process.env.YOUZAN_CREDENTIAL_FILE || "/run/taproom-youzan-test/youzan.json";

export async function isYouzanConfigured(): Promise<boolean> {
  try { await access(credentialPath(), constants.R_OK); return true; }
  catch { return false; }
}

const origin = "https://open.youzanyun.com";
const pageSize = 100;
const maxPage = 100;
let nextQueryTime = 0;
const tokenCache = new Map<string, Promise<{ value: string; expires: number }>>();
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const malformed = () => new YouzanClientError("有赞返回的数据不完整，本次同步未完成。");
const waiting = () => new YouzanClientError("订单分页期间发生变化，请稍后重新同步。");

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw malformed();
  return value as Record<string, unknown>;
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw malformed();
  return value;
}

function yuanToFen(value: unknown): number {
  const amount = requiredString(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) throw malformed();
  const [yuan, fraction = ""] = amount.split(".");
  const fen = Number(yuan + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(fen)) throw malformed();
  return fen;
}

function formatTime(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

function parseTime(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) throw malformed();
  const ms = Date.parse(value.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(ms) || formatTime(ms) !== value) throw malformed();
  return ms;
}

function providerTime(value: unknown): string {
  // Date fields may be returned as the provider's formatted local time or epoch milliseconds.
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 1e12 && value < 1e13) return formatTime(value);
  const text = requiredString(value);
  parseTime(text);
  return text;
}

async function fileCredentials(): Promise<YouzanCredentials> {
  const path = credentialPath();
  try {
    const data = record(JSON.parse(await readFile(path, "utf8")));
    return {
      client_id: requiredString(data.client_id).trim(),
      client_secret: requiredString(data.client_secret).trim(),
      grant_id: requiredString(data.grant_id).trim(),
    };
  } catch {
    throw new YouzanClientError("无法读取有赞应用凭据，请检查服务器配置。");
  }
}

function idFromProvider(value: unknown): string | null {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

function variantName(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const entries: unknown = JSON.parse(value);
    if (!Array.isArray(entries)) return null;
    const names = entries.map((entry) => entry && typeof entry.v === "string" ? entry.v.trim() : "").filter(Boolean);
    return names.join(" / ") || null;
  } catch { return null; }
}

function orderFromRow(value: unknown, grantId: string): YouzanSalesOrder {
  const full = record(record(value).full_order_info);
  const info = record(full.order_info);
  const unpaid = info.status === "WAIT_BUYER_PAY" || (info.order_tags != null && record(info.order_tags).is_payed === false);
  const paidAt = unpaid || !info.pay_time ? null : providerTime(info.pay_time);
  const refundState = info.refund_state;
  if (refundState != null && (typeof refundState !== "number" || !Number.isSafeInteger(refundState))) throw malformed();
  if (full.orders != null && !Array.isArray(full.orders)) throw malformed();
  const items = Array.isArray(full.orders) ? full.orders : [];
  const nodeId = info.node_kdt_id;
  if (nodeId != null && typeof nodeId !== "string" && !Number.isSafeInteger(nodeId)) throw malformed();
  if (nodeId && String(nodeId) !== "0" && String(nodeId) !== grantId) throw new YouzanClientError("查询结果包含其他门店，请核对有赞授权范围。");
  return {
    tid: requiredString(info.tid),
    shopId: grantId,
    paidAt,
    createdAt: info.created ? providerTime(info.created) : null,
    ...(info.success_time ? {succeededAt:providerTime(info.success_time)} : {}),
    updatedAt: providerTime(info.update_time),
    status: requiredString(info.status),
    paymentFen: yuanToFen(record(full.pay_info).payment),
    refundState: typeof refundState === "number" ? refundState : null,
    items: items.map((value) => {
      const item = record(value);
      if (typeof item.num !== "number" || !Number.isSafeInteger(item.num) || item.num < 0) throw malformed();
      return {
        oid: requiredString(item.oid), title: requiredString(item.title), quantity: item.num, paymentFen: yuanToFen(item.payment),
        itemId: idFromProvider(item.item_id), skuId: idFromProvider(item.sku_id), skuName: variantName(item.sku_properties_name),
        // The documented order/item APIs do not timestamp each POS add-on. The parent timestamps and goods_date describe other events.
        orderedAt: null, timePrecision: "unknown",
      };
    }),
  };
}

function blockedSource(code:number, message:unknown) {
  if (code!==4007 || typeof message!=="string" || !message.includes("IP白名单")) return false;
  return true;
}

class ProviderError extends YouzanClientError {
  constructor(readonly providerCode: number) {
    super("有赞接口调用失败（错误码 " + providerCode + "）。");
  }
}

async function connection(settings: Settings) {
  const credentials = await (settings.readCredentials ?? fileCredentials)();
  if (credentials.grant_id !== storeId) throw new YouzanClientError("有赞凭据未授权给当前门店。");
  const sleep = settings.sleep ?? delay;
  const send = settings.fetch ?? fetch;
  const key = createHash("sha256").update(JSON.stringify([credentials.client_id, credentials.grant_id, credentials.client_secret])).digest("hex");

  async function request(url: URL, body: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await send(url, { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
          redirect: "error", signal: AbortSignal.timeout(15000), body: JSON.stringify(body) });
      } catch {
        throw new YouzanClientError("连接有赞超时或失败，请稍后重试。");
      }
      const payload: unknown = await response.json().catch(() => null);
      const data = payload && typeof payload === "object" ? record(payload) : {};
      const error = data.gw_err_resp ? record(data.gw_err_resp) : {};
      const code = Number(error.err_code ?? data.code ?? response.status);
      if ((response.status === 429 || code === 4101) && attempt < 2) {
        const retrySeconds = Number(response.headers.get("retry-after") || 0);
        if (retrySeconds > 10) throw new ProviderError(4101);
        await sleep(Math.max(1000 * 2 ** attempt, Number.isFinite(retrySeconds) ? retrySeconds * 1000 : 0));
        continue;
      }
      if (!response.ok || data.success !== true || data.code !== 200 || data.gw_err_resp) {
        if (blockedSource(code, error.err_msg ?? data.message)) {
          throw new YouzanClientError("有赞拒绝了服务器出口 IP（4007）。请在应用的 IP 白名单中追加测试服务器出口，再重新同步。");
        }
        throw new ProviderError(Number.isSafeInteger(code) ? code : response.status);
      }
      return record(data.data);
    }
  }

  async function getToken(refresh: boolean) {
    const cached = tokenCache.get(key);
    if (cached && !refresh) {
      const token = await cached;
      if (token.expires > Date.now() + 60000) return token.value;
      refresh = true;
    }
    const pending = request(new URL("/auth/token", origin), { ...credentials, authorize_type: "silent", refresh }).then((data) => {
      if (String(data.authority_id) !== credentials.grant_id || typeof data.expires !== "number" || data.expires <= Date.now()) throw malformed();
      return { value: requiredString(data.access_token), expires: data.expires };
    });
    tokenCache.set(key, pending);
    try { return (await pending).value; }
    catch (error) {
      if (tokenCache.get(key) === pending) tokenCache.delete(key);
      throw error;
    }
  }

  let token = await getToken(false);
  let refreshed = false;
  async function call(endpoint: "youzan.trades.sold.get/4.0.4" | "youzan.trade.refund.search/3.0.1" | "youzan.trade.refund.get/3.0.1", params: Record<string, unknown>) {
    async function query() {
      const slot = Math.max(Date.now(), nextQueryTime);
      nextQueryTime = slot + 250;
      if (slot > Date.now()) await sleep(slot - Date.now());
      const url = new URL("/api/" + endpoint, origin);
      url.searchParams.set("access_token", token);
      return request(url, params);
    }
    try { return await query(); }
    catch (error) {
      if (refreshed || !(error instanceof ProviderError) || ![4201, 4202].includes(error.providerCode)) throw error;
      refreshed = true;
      token = await getToken(true);
      return query();
    }
  }
  return { shopId: credentials.grant_id, call };
}

type Page = { rows: unknown[]; total: number };
function providerPage(rows: unknown, total: unknown): Page {
  if (!Array.isArray(rows) || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) throw malformed();
  return { rows, total };
}

async function readPages(
  range: TimeRange, size: number, pageLimit: number,
  page: (left: number, right: number, n: number) => Promise<Page>,
  add: (raw: unknown, left: number, right: number) => string,
  chunk = 28 * 86400_000,
) {
  const from = parseTime(range.start), to = parseTime(range.end);
  if (from > to) throw new YouzanClientError("请选择有效的同步时间段。");

  async function collect(left: number, right: number): Promise<void> {
    let result = await page(left, right, 1);
    const total = result.total;
    if (total > size * pageLimit) {
      const mid = Math.floor((left + right) / 2000) * 1000;
      if (mid <= left || mid >= right) throw new YouzanClientError("该秒的数据量超过有赞分页上限。");
      await collect(left, mid);
      await collect(mid, right);
      return;
    }
    const ids = new Set<string>();
    const pages = Math.max(1, Math.ceil(total / size));
    for (let n = 1; n <= pages; n++) {
      if (n > 1) result = await page(left, right, n);
      if (result.total !== total || result.rows.length !== Math.min(size, total - (n - 1) * size)) throw waiting();
      for (const raw of result.rows) {
        const id = add(raw, left, right);
        if (ids.has(id)) throw waiting();
        ids.add(id);
      }
    }
  }
  if(from === to) await collect(from,to);
  for (let left = from; left < to; left += chunk) await collect(left, Math.min(left + chunk, to));
  return to >= (range.now?.getTime() ?? Date.now()) - 30_000;
}

async function fetchOrders(range: TimeRange, settings: Settings, by: "pay" | "update" | "created") {
  const client = await connection(settings);
  const orders = new Map<string, YouzanSalesOrder>();
  const recentWindow = await readPages(range, pageSize, maxPage, async (left, right, n) => {
    const data = await client.call("youzan.trades.sold.get/4.0.4", {
      ["start_" + by]: formatTime(left), ["end_" + by]: formatTime(right), page_no: n, page_size: pageSize,
    });
    return providerPage(data.full_order_info_list, data.total_results);
  }, (raw, left, right) => {
    const row = orderFromRow(raw, client.shopId);
    const time = by === "update" ? row.updatedAt : by === "created" ? row.createdAt : row.paidAt;
    if (by === "created" && !time) throw malformed();
    if (!time) return row.tid;
    if (time < formatTime(left) || time > formatTime(right)) throw waiting();
    const previous = orders.get(row.tid);
    if (!previous || row.updatedAt >= previous.updatedAt) orders.set(row.tid, row);
    return row.tid;
  });
  return { shopId: client.shopId, orders: [...orders.values()], recentWindow };
}

export async function fetchYouzanPaidOrders(range: TimeRange, settings: Settings = {}) {
  const result = await fetchOrders(range, settings, "pay");
  const orders = result.orders.filter((order): order is YouzanOrder => order.paidAt !== null)
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt) || a.tid.localeCompare(b.tid));
  return { ...result, orders };
}

export async function fetchYouzanCreatedOrders(range: TimeRange, settings: Settings = {}) {
  return fetchOrders(range, settings, "created");
}

export async function fetchYouzanChangedOrders(range: TimeRange, settings: Settings = {}) {
  return fetchOrders(range, settings, "update");
}

export function isYouzanRefundSuccess(status: string) {
  return status === "SUCCESS";
}

function refundSummary(raw: unknown, shopId: string) {
  const data = record(raw);
  for (const id of [data.node_kdt_id, data.kdt_id]) {
    if (id && String(id) !== "0" && String(id) !== shopId) throw new YouzanClientError("售后单门店与授权门店不符。");
  }
  return {
    refundId: requiredString(data.refund_id), tid: requiredString(data.tid), status: requiredString(data.status),
    updatedAt: providerTime(data.modified),
  };
}

function refundDetails(data: Record<string, unknown>, stub: ReturnType<typeof refundSummary>, shopId: string): YouzanRefund {
  const result = refundSummary(data, shopId);
  if (result.refundId !== stub.refundId || result.tid !== stub.tid || result.updatedAt < stub.updatedAt) throw malformed();
  if (!isYouzanRefundSuccess(result.status)) return { ...result, lines: [], complete: true };
  const rawItems = data.refund_order_item;
  const noPostage = data.refund_postage != null && yuanToFen(data.refund_postage) === 0;
  const fundsSettled = !Array.isArray(data.refund_fund_list) ||
    data.refund_fund_list.every((entry) => record(entry).status === 2);
  const lines: YouzanRefund["lines"] = [];
  const ids = new Set<string>();
  let complete = Array.isArray(rawItems) && rawItems.length > 0 && fundsSettled && noPostage;
  if (Array.isArray(rawItems)) for (const raw of rawItems) {
    const line = record(raw);
    if (typeof line.oid !== "string" || !line.oid) { complete = false; continue; }
    if (ids.has(line.oid)) throw malformed();
    ids.add(line.oid);
    const fen = line.refund_fee;
    const refundFen = fundsSettled && noPostage && typeof fen === "number" && Number.isSafeInteger(fen) && fen >= 0 ? fen : null;
    if (refundFen === null) complete = false;
    lines.push({ oid: line.oid, refundFen, quantity: typeof line.item_num === "number" &&
      Number.isSafeInteger(line.item_num) && line.item_num >= 0 ? line.item_num : null, pourEffect: "unknown" });
  }
  if (typeof data.refund_fee !== "string" || lines.reduce((sum,line)=>sum+(line.refundFen ?? 0),0) !== yuanToFen(data.refund_fee)) complete = false;
  const orderRefundFen = fundsSettled && typeof data.refund_fee === "string" ? yuanToFen(data.refund_fee) : null;
  return { ...result, lines, complete, orderRefundFen };
}

async function fetchRefunds(range: TimeRange, settings: Settings, tid?: string) {
  const client = await connection(settings);
  const refs = new Map<string, ReturnType<typeof refundSummary>>();
  // 30 rows * 100 pages reaches the refund search maximum depth of 3000.
  const size = 30;
  const recentWindow = await readPages(range, size, 100, async (left, right, n) => {
    const data = await client.call("youzan.trade.refund.search/3.0.1", {
      // Supplying the creation bounds avoids the API's documented three-month default.
      ...(tid ? { tid, create_time_start: left / 1000, create_time_end: right / 1000 } :
        { create_time_start: 946684800, create_time_end: right / 1000,
          update_time_start: left / 1000, update_time_end: right / 1000 }),
      page_no: n, page_size: size,
    });
    return providerPage(data.refunds, data.total);
  }, (row, left, right) => {
    const stub = refundSummary(row, client.shopId);
    if (tid && stub.tid !== tid) throw malformed();
    if (!tid && (stub.updatedAt < formatTime(left) || stub.updatedAt > formatTime(right))) throw waiting();
    const prior = refs.get(stub.refundId);
    if (!prior || prior.updatedAt <= stub.updatedAt) refs.set(stub.refundId, stub);
    return stub.refundId;
  }, tid ? Infinity : undefined);
  const refunds: YouzanRefund[] = [];
  for (const ref of refs.values()) {
    if (!isYouzanRefundSuccess(ref.status)) {
      refunds.push({ ...ref, lines: [], complete: true });
      continue;
    }
    const data = await client.call("youzan.trade.refund.get/3.0.1", { refund_id: ref.refundId });
    refunds.push(refundDetails(data, ref, client.shopId));
  }
  return { shopId: client.shopId, refunds, recentWindow };
}

export async function fetchYouzanChangedRefunds(range: TimeRange, settings: Settings = {}) {
  return fetchRefunds(range, settings);
}

export async function fetchYouzanOrderRefunds(order: YouzanSalesOrder, now: Date, settings: Settings = {}) {
  if (!order.createdAt) throw malformed();
  const start = formatTime(parseTime(order.createdAt) - 1000);
  return fetchRefunds({ start, end: formatTime(now.getTime()), now }, settings, order.tid);
}
