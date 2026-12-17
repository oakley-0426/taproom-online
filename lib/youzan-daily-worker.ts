import type { Db } from "mongodb";
import { getDb } from "../scripts/mongo.mjs";
import { isYouzanConfigured, reportYouzanFailure } from "./youzan-client";
import {activeReportDay, latestClosedReportDay} from "./store-business-hours";
import { hasFinalSalesWindow, syncYouzanChanges, syncYouzanSalesDay } from "./youzan-sales-sync";
import { syncYouzanDay, youzanReportWindow } from "./youzan-sync";

const dayMs = 86_400_000;
const freshnessDelay = 60_000;
const interval = 5 * 60_000;

type Schedule = { _id: string; firstDay: string };
type Header = {
  _id: string;
  syncedAt: string;
  recentWindow: boolean;
  reportEnd: string;
  window: Window;
};
type Window = { start: string; end: string; policy?:string };

function shift(day: string, count: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + count * dayMs).toISOString().slice(0, 10);
}

export const latestCompletedDay=latestClosedReportDay;

export function catchupDays(latest: string, firstDay: string) {
  const days: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const day = shift(latest, -i);
    if (day >= firstDay) days.push(day);
  }
  return days;
}

export function needsFinalSnapshot(header: Header | undefined, window: Window, now: Date) {
  const end = Date.parse(window.end.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(end) || now.getTime() < end + freshnessDelay) return false;
  return !header || header.recentWindow || header.window?.start !== window.start ||
    header.reportEnd !== window.end || header.window?.policy !== window.policy || !(Date.parse(header.syncedAt) >= end + 30_000);
}

export async function syncCompletedYouzanDays(db: Db, now = new Date(), sync: (db: Db, day: string) => Promise<unknown> = syncYouzanDay, readWindow = youzanReportWindow,
  sales = { hasWindow: hasFinalSalesWindow, syncDay: syncYouzanSalesDay, changes: syncYouzanChanges, syncActive: syncYouzanDay }) {
  const latest = latestCompletedDay(now);
  // Persist the first eligible day even if the upstream is temporarily unavailable.
  const schedule = await db.collection<Schedule>("youzan_sync_schedule").findOneAndUpdate(
    { _id: "daily" }, { $setOnInsert: { firstDay: latest } }, { upsert: true, returnDocument: "after" },
  );
  if (!schedule) throw new Error("未能读取有赞自动日结的起始日期。");
  const days = catchupDays(latest, schedule.firstDay);
  const saved = await db.collection<Header>("youzan_report_days").find({ _id: { $in: days } }, {
    projection: { syncedAt: 1, recentWindow: 1, reportEnd: 1, window: 1 },
  }).toArray();
  const headers = new Map(saved.map((header) => [header._id, header]));
  let firstStart = latest + " 00:00:00";
  let incomplete = false;
  for (const day of days) {
    try {
      const window = await readWindow(db, day, now.getTime());
      if (day === days[0]) firstStart = window.start;
      if (needsFinalSnapshot(headers.get(day), window, now)) await sync(db, day);
      else if (now.getTime() >= Date.parse(window.end.replace(" ", "T") + "+08:00") + freshnessDelay &&
        !await sales.hasWindow(db, day, window)) {
        const status = await sales.syncDay(db, day, window, now);
        incomplete ||= status.orders !== "ok" || status.refunds !== "ok";
      }
    } catch (error) { reportYouzanFailure('payments',error); incomplete = true; }
  }
  const active = activeReportDay(now);
  if (active) {
    try {
      // Wait past the provider publication lag. Reading the full day also includes
      // newly indexed orders that may have arrived behind the incremental cursor.
      const window = await readWindow(db, active, now.getTime() - freshnessDelay);
      if (window.phase !== "upcoming" && window.start < window.end) {
        const progress = await sales.syncActive(db, active);
        incomplete ||= progress.orders !== "ok" || progress.refunds !== "ok";
      }
    } catch (error) { reportYouzanFailure('active',error); incomplete = true; }
  }
  const status = await sales.changes(db, firstStart, now);
  if (incomplete || status.orders !== "ok" || status.refunds !== "ok") throw new Error("部分有赞营业日或增量数据等待重试。");
}

export function dailyYouzanWorkerEnabled(env: Readonly<Record<string, string | undefined>>) {
  return env.YOUZAN_DAILY_WORKER === "1" && env.APP_DEPLOYMENT_ENV === "test" &&
    env.NODE_ENV === "production" && env.NEXT_PHASE !== "phase-production-build" &&
    Boolean(env.MONGODB_URI);
}

let started = false;
export function startDailyYouzanWorker() {
  if (started || !dailyYouzanWorkerEnabled(process.env)) return;
  started = true;
  // Schedule the next tick after completion so a long paginated sync cannot overlap itself.
  const tick = async () => {
    try {
      if (await isYouzanConfigured()) await syncCompletedYouzanDays(await getDb());
    } catch {
      console.error("有赞自动日结同步未完成，五分钟后重试，可在订单页手动同步。");
    } finally {
      setTimeout(() => void tick(), interval).unref();
    }
  };
  setTimeout(() => void tick(), 1000).unref();
}
