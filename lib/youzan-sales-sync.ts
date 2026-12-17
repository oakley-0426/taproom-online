import type { ClientSession, Db } from "mongodb";
import { getClient } from "../scripts/mongo.mjs";
import { authorizedTransaction, PermissionError, type AuthorizedActor } from "./authorization";
import {
  reportYouzanFailure, fetchYouzanChangedOrders, fetchYouzanCreatedOrders, fetchYouzanChangedRefunds,
  fetchYouzanOrderRefunds, isYouzanRefundSuccess, type YouzanRefund, type YouzanSalesOrder,
} from "./youzan-client";

type Range = { start: string; end: string; policy?: string };
import {salesSourceWindow, type SalesSourceKind as Source, type SalesWindow} from "./youzan-sales-window";
type Coverage = { checkedAt: string; orderUpdatedAt: string; refundIds: string[]; complete: boolean };
type SalesRecord = {
  _id: string; kind?: "order" | "refund" | "window" | "changes";
  order?: YouzanSalesOrder; refund?: YouzanRefund; observedAt?: string;
  refundCoverage?: Coverage; refundRecheckAt?: string;
  lineSeen?: { oid: string; latestAt: string; quantity: number }[];
  day?: string; start?: string; end?: string; dataStart?:string; dataEnd?:string; policy?: string; windowObservedAt?: string;
  ordersAt?: string; refundsAt?: string; sources?:SalesWindow["sources"]; through?: string; syncedAt?: string; firstStart?: string;
};
export type SalesSyncStatus = Record<Source, "ok" | "failed">;
const records = (db: Db) => db.collection<SalesRecord>("youzan_sales_records");
const dayMs = 86_400_000;
const local = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
const epoch = (s: string) => Date.parse(s.replace(" ", "T") + "+08:00");

async function commit(db: Db, user: AuthorizedActor | undefined, target: string, fn: (session: ClientSession) => Promise<void>) {
  if (user) {
    await authorizedTransaction(user, ["report.view", "report.update"], "youzan.sales.sync", target, {},
      async (_db, session) => fn(session));
    return;
  }
  const session = (await getClient()).startSession();
  try { await session.withTransaction(() => fn(session)); } finally { await session.endSession(); }
}

async function putOrder(db: Db, session: ClientSession, order: YouzanSalesOrder, observedAt: string) {
  const col = records(db), key = { _id: "order/" + order.tid };
  const prior = await col.findOne(key, { session });
  if (prior?.order && (prior.order.updatedAt > order.updatedAt ||
    (prior.order.updatedAt === order.updatedAt && (prior.observedAt ?? "") > observedAt))) return;
  const changed = !prior?.order || prior.order.updatedAt !== order.updatedAt || prior.order.refundState !== order.refundState;
  const check = order.refundState !== 0 && changed;
  // Seeing this immutable snapshot proves the quantity existed by its revision time.
  // A later refund/amendment with unchanged quantity cannot erase that earlier bound.
  const bound = local(Math.min(epoch(order.updatedAt), Date.parse(observedAt)));
  const seen = new Map(prior?.lineSeen?.map(line => [line.oid, line]));
  const lineSeen = order.items.map(({ oid, quantity }) => {
    const priorLine = seen.get(oid);
    const latestAt = priorLine?.quantity === quantity && priorLine.latestAt < bound ? priorLine.latestAt : bound;
    return { oid, quantity, latestAt };
  });
  await col.updateOne(key, { $set: { kind: "order", order, observedAt, lineSeen, ...(check ? { refundRecheckAt: observedAt } : {}) },
    ...(changed ? { $unset: order.refundState === 0 ? { refundCoverage: "", refundRecheckAt: "" } : { refundCoverage: "" } } : {}),
  }, { upsert: true, session });
}

async function putRefund(db: Db, session: ClientSession, refund: YouzanRefund, observedAt: string, scheduleCheck = true) {
  const col = records(db), key = { _id: "refund/" + refund.refundId };
  const prior = await col.findOne(key, { session });
  if (prior?.refund && (prior.refund.updatedAt > refund.updatedAt ||
    (prior.refund.updatedAt === refund.updatedAt && (prior.observedAt ?? "") > observedAt))) return;
  const changed = !prior?.refund || JSON.stringify(prior.refund) !== JSON.stringify(refund);
  await col.updateOne(key, { $set: { kind: "refund", refund, observedAt } }, { upsert: true, session });
  if (changed && scheduleCheck) {
    await col.updateOne({ _id: "order/" + refund.tid }, {
      $set: { refundRecheckAt: observedAt }, $unset: { refundCoverage: "" },
    }, { session });
  }
}

async function markWindow(db: Db, session: ClientSession, day: string, range: Range, source: Source, at: string) {
  const col = records(db), key = { _id: "window/" + day };
  const prior = await col.findOne(key, { session });
  const same = prior?.start === range.start && prior?.end === range.end && prior.policy === range.policy;
  if (!same && (prior?.windowObservedAt ?? "") > at) return;
  const mark = source === "orders" ? "ordersAt" : "refundsAt";
  const other = source === "orders" ? "refunds" : "orders";
  const from = range.policy ? day+" 02:00:00" : range.start;
  const samePolicy=prior?.policy===range.policy;
  const previous:SalesWindow|null=prior?.start&&prior.end&&samePolicy?{
    day,start:prior.start,end:prior.end,dataStart:prior.dataStart,dataEnd:prior.dataEnd,
    ordersAt:prior.ordersAt,refundsAt:prior.refundsAt,sources:prior.sources,
  }:null;
  const retained=previous?salesSourceWindow(previous,other):null;
  const current=previous?salesSourceWindow(previous,source):null;
  const observed={start:range.start,end:range.end,dataStart:from,dataEnd:range.end,observedAt:at};
  const sources={...(retained?{[other]:retained}:{}),
    [source]:current&&current.start===range.start&&current.end>range.end?current:observed};
  await col.updateOne(key, {
    $set: { kind: "window", day, start: range.start, end: range.end, dataStart:from, dataEnd:range.end, sources, ...(range.policy ? {policy:range.policy} : {}) },
    $max: { [mark]: at, windowObservedAt: at },
    ...(!same ? { $unset: { [source === "orders" ? "refundsAt" : "ordersAt"]: "" } } : {}),
  }, { session, upsert: true });
}

async function syncSource(
  db: Db, source: Source, range: Range, now: Date, user?: AuthorizedActor, day?: string,
) {
  const at = now.toISOString(), window = { ...range, start:day && range.policy?day+' 02:00:00':range.start, now };
  if (source === "orders") {
    const created = day ? (await fetchYouzanCreatedOrders(window)).orders : [];
    const changed = (await fetchYouzanChangedOrders(window)).orders;
    const latest = new Map<string, YouzanSalesOrder>();
    for (const order of [...created, ...changed]) {
      const previous = latest.get(order.tid);
      if (!previous || order.updatedAt >= previous.updatedAt) latest.set(order.tid, order);
    }
    await commit(db, user, day ?? "changes/orders", async (session) => {
      for (const order of latest.values()) await putOrder(db, session, order, at);
      await mark(session);
    });
  } else {
    const { refunds } = await fetchYouzanChangedRefunds(window);
    await commit(db, user, day ?? "changes/refunds", async (session) => {
      for (const refund of refunds) await putRefund(db, session, refund, at);
      await mark(session);
    });
  }
  async function mark(session: ClientSession) {
    if (day) await markWindow(db, session, day, range, source, at);
    else await records(db).updateOne({ _id: "changes/" + source }, {
      $set: { kind: "changes" }, $max: { through: range.end, syncedAt: at },
    }, { upsert: true, session });
  }
}

async function checkRefunds(db: Db, now: Date, user?: AuthorizedActor) {
  const at = now.toISOString();
  const pending = await records(db).find({ kind: "order", refundRecheckAt: { $lte: at } })
    .sort({ refundRecheckAt: 1, _id: 1 }).limit(20).toArray();
  let failed = false;
  for (const candidate of pending) {
    const order = candidate.order;
    if (!order) continue;
    const nextCheck = new Date(now.getTime() + 30 * 60_000).toISOString();
    let refunds: YouzanRefund[];
    try { refunds = (await fetchYouzanOrderRefunds(order, now)).refunds; }
    catch (error) {
      reportYouzanFailure('refund-check',error);
      // Let other orders make progress when one old/invalid order cannot be reconciled.
      await commit(db, user, "refund-check", async (session) => {
        await records(db).updateOne({ _id: candidate._id, refundRecheckAt: candidate.refundRecheckAt },
          { $set: { refundRecheckAt: nextCheck } }, { session });
      });
      failed = true;
      continue;
    }
    await commit(db, user, "refund-check", async (session) => {
      const col = records(db);
      const current = await col.findOne({ _id: candidate._id }, { session });
      if (current?.order?.updatedAt !== order.updatedAt || current?.refundRecheckAt !== candidate.refundRecheckAt) return;
      for (const refund of refunds) await putRefund(db, session, refund, at, false);
      const refundIds = refunds.map(r => r.refundId).sort();
      const known = await col.find({ kind: "refund", "refund.tid": order.tid }, { session, projection: { refund: 1 } }).toArray();
      const ids = new Set(refundIds);
      const settled = known.flatMap(row => row.refund && isYouzanRefundSuccess(row.refund.status) ? [row.refund] : []);
      const complete = [0, 2, 12].includes(order.refundState ?? -1) &&
        (order.refundState === 0 ? settled.length === 0 : settled.length > 0) &&
        known.every(row => row.refund && ids.has(row.refund.refundId)) &&
        settled.every(r => r.orderRefundFen != null || (r.orderRefundFen === undefined && r.complete));
      const refundCoverage: Coverage = { checkedAt: at, orderUpdatedAt: order.updatedAt, refundIds, complete };
      await col.updateOne({ _id: candidate._id }, complete ?
        { $set: { refundCoverage }, $unset: { refundRecheckAt: "" } } :
        { $set: { refundCoverage, refundRecheckAt: nextCheck } }, { session });
    });
  }
  return !failed;
}

async function attempt(step:Source|'changes-orders'|'changes-refunds',work: () => Promise<void>): Promise<"ok" | "failed"> {
  try { await work(); return "ok"; } catch (error) {
    if (error instanceof PermissionError) throw error;
    reportYouzanFailure(step,error);
    return "failed";
  }
}

export async function syncYouzanSalesDay(db: Db, day: string, range: Range, now = new Date(), user?: AuthorizedActor): Promise<SalesSyncStatus> {
  const orders = await attempt('orders',() => syncSource(db, "orders", range, now, user, day));
  const refunds = await attempt('refunds',async () => {
    await syncSource(db, "refunds", range, now, user, day);
    if (!await checkRefunds(db, now, user)) throw new Error("有赞逐单退款待复核");
  });
  return { orders, refunds };
}

export async function hasFinalSalesWindow(db: Db, day: string, window: Range) {
  const row = await records(db).findOne({ _id: "window/" + day });
  const earliest = epoch(window.end) + 30_000;
  if(!row?.start||!row.end||row.policy!==window.policy)return false;
  const saved={...row,day,start:row.start,end:row.end};
  return (["orders","refunds"] as const).every(source=>{
    const coverage=salesSourceWindow(saved,source);
    return coverage?.start===window.start&&coverage.end===window.end&&Date.parse(coverage.observedAt)>=earliest;
  });
}

export function nextYouzanChangeRange(through: string | undefined, firstStart: string, now: Date): Range | null {
  const head = Math.floor((now.getTime() - 60_000) / 1000) * 1000;
  const previous = through ? epoch(through) : epoch(firstStart);
  // A paused worker resumes from the saved watermark. Only completed reads advance it.
  if (!Number.isFinite(previous) || previous >= head) return null;
  const from = through ? previous - 15 * 60_000 : previous;
  return { start: local(from), end: local(Math.min(head, previous + dayMs)) };
}

export async function syncYouzanChanges(db: Db, firstStart: string, now = new Date()): Promise<SalesSyncStatus> {
  const result: SalesSyncStatus = { orders: "ok", refunds: "ok" };
  for (const source of ["orders", "refunds"] as const) {
    result[source] = await attempt(source==='orders'?'changes-orders':'changes-refunds',async () => {
      await records(db).updateOne({ _id: "changes/" + source }, {
        $setOnInsert: { kind: "changes", firstStart },
      }, { upsert: true });
      for (let i = 0; i < 3; i++) {
        const cursor = await records(db).findOne({ _id: "changes/" + source });
        const range = nextYouzanChangeRange(cursor?.through, cursor?.firstStart ?? firstStart, now);
        if (!range) break;
        await syncSource(db, source, range, now);
      }
      if (source === "refunds" && !await checkRefunds(db, now)) throw new Error("有赞逐单退款待复核");
    });
  }
  return result;
}
