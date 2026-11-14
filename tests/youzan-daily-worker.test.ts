import assert from "node:assert/strict";
import { test } from "node:test";
import { catchupDays, dailyYouzanWorkerEnabled, latestCompletedDay, needsFinalSnapshot, syncCompletedYouzanDays } from "../lib/youzan-daily-worker";
import {fixedYouzanWindow} from "../lib/store-business-hours";
import type { Db } from "mongodb";

const now = new Date("2026-11-13T10:00:00+08:00");
const window = fixedYouzanWindow("2026-11-12",now);
const header = { _id: "2026-11-12", syncedAt: now.toISOString(), recentWindow: false, reportEnd: window.end, window };

test("首次仅同步最近已结束的日；跨午夜仍在营业的日不进入任务，长停机补七天", () => {
  assert.equal(latestCompletedDay(now), "2026-11-12");
  assert.equal(latestCompletedDay(new Date("2026-11-13T01:59:59+08:00")), "2026-11-11");
  assert.deepEqual(catchupDays("2026-11-12", "2026-11-12"), ["2026-11-12"]);
  assert.deepEqual(catchupDays("2026-11-12", "2026-11-10"), ["2026-11-10", "2026-11-11", "2026-11-12"]);
  assert.equal(catchupDays("2026-11-12", "2026-10-10")[0], "2026-11-06");
});

test("采信覆盖整个时段的完整快照；窗口变动、未结与提供方延迟均须补抓", () => {
  assert.equal(needsFinalSnapshot(header, window, now), false);
  assert.equal(needsFinalSnapshot({ ...header, recentWindow: true }, window, now), true);
  assert.equal(needsFinalSnapshot({ ...header, reportEnd: "2026-11-12 20:00:00" }, window, now), true);
  assert.equal(needsFinalSnapshot({ ...header, window: { ...window, start: "2026-11-12 02:00:00" } }, window, now), true);
  assert.equal(needsFinalSnapshot({ ...header, syncedAt: "2026-11-12T16:00:01Z" }, window, now), true);
  assert.equal(needsFinalSnapshot(undefined, window, new Date("2026-11-13T00:00:05+08:00")), false);
});

test("日结任务与正式服务、构建、普通测试相隔离", () => {
  const enabled = { YOUZAN_DAILY_WORKER: "1", APP_DEPLOYMENT_ENV: "test", NODE_ENV: "production", MONGODB_URI: "fixture" };
  assert.equal(dailyYouzanWorkerEnabled(enabled), true);
  for (const change of [{ YOUZAN_DAILY_WORKER: undefined }, { APP_DEPLOYMENT_ENV: "production" }, { NEXT_PHASE: "phase-production-build" }, { NODE_ENV: "test" }]) {
    assert.equal(dailyYouzanWorkerEnabled({ ...enabled, ...change }), false);
  }
});

test("从首次有配置的日期续跑；已完成的手动同步不会触发外部调用", async () => {
  let firstDay: string | undefined;
  const saved: (typeof header)[] = [];
  const synced: string[] = [];
  const db = { collection(name: string) {
    if (name === "store_meta") return { findOne: async () => ({businessDay:"2026-11-13",closedDays:[]}) };
    if (name === "youzan_sync_schedule") return {
      findOneAndUpdate: async (_: unknown, update: { $setOnInsert: { firstDay: string } }) =>
        ({ firstDay: firstDay ??= update.$setOnInsert.firstDay }),
    };
    assert.equal(name, "youzan_report_days");
    return { find: () => ({ toArray: async () => saved }) };
  } } as unknown as Db;
  const readWindow = async (_: Db, day: string, time:number) => fixedYouzanWindow(day,time);
  const windows = new Set<string>();
  const status = { orders: "ok", refunds: "ok" } as const;
  const sales = { hasWindow: async (_db: Db, day: string) => windows.has(day),
    syncDay: async (_db: Db, day: string) => { windows.add(day); return status; }, changes: async () => status, syncActive: async (_db:Db,day:string) => {windows.add(day);return {...status,offhours:"ok" as const};} };
  const sync = async (_: Db, day: string) => { synced.push(day); };
  await syncCompletedYouzanDays(db, now, sync, readWindow, sales);
  assert.deepEqual(synced, ["2026-11-12"]);
  saved.push(header);
  await syncCompletedYouzanDays(db, now, sync, readWindow, sales);
  await syncCompletedYouzanDays(db, new Date("2026-11-15T09:00:00+08:00"), sync, readWindow, sales);
  assert.deepEqual(synced, ["2026-11-12", "2026-11-13", "2026-11-14"]);
  assert(windows.has("2026-11-12"));
  assert(!windows.has("2026-11-13"));
  await syncCompletedYouzanDays(db, new Date("2026-11-15T20:00:00+08:00"), sync, readWindow, sales);
  assert(windows.has("2026-11-15"));
});
