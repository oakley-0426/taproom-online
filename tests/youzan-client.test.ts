import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchYouzanChangedOrders, fetchYouzanCreatedOrders, fetchYouzanChangedRefunds, fetchYouzanPaidOrders, YouzanClientError } from "../lib/youzan-client";

const shop = "45713492";
const start = "2026-11-12 00:00:00";
const end = "2026-11-12 23:59:59";
const time = "2026-11-12 12:00:00";
const future = new Date("2026-11-13T10:00:00+08:00");
const range = { start, end, now: future };
type Input = Record<string, unknown>;

function row(tid = "E-1", paidAt = time, amount = "12.31", updatedAt = paidAt, node = shop) {
  return { full_order_info: {
    order_info: { tid, status: "TRADE_SUCCESS", pay_time: paidAt, update_time: updatedAt, node_kdt_id: node, refund_state: 2 },
    pay_info: { payment: amount },
    orders: [{ title: "门店商品", num: 2, oid: "9223372036800010001", payment: amount }],
    buyer_info: { buyer_phone: "SHOULD_NEVER_ESCAPE" },
    address_info: { receiver_name: "SHOULD_NEVER_ESCAPE" },
  } };
}
function ok(data: unknown) { return Response.json({ success: true, code: 200, data }); }
function list(rows: unknown[], total = rows.length) { return ok({ full_order_info_list: rows, total_results: total }); }

let serial = 0;
function mock(query: (params: Input, endpoint: string) => Response, endpointAuthority = shop) {
  const auth: Input[] = [];
  const calls: Input[] = [];
  const waits: number[] = [];
  const credentials = { grant_id: shop, client_id: "test-" + ++serial, client_secret: "SYNTHETIC_SECRET" };
  return {
    settings: {
      readCredentials: async () => credentials,
      sleep: async (ms: number) => { waits.push(ms); },
      fetch: (async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.origin, "https://open.youzanyun.com");
        assert.equal(init?.redirect, "error");
        assert.equal(init?.method, "POST");
        const body: Input = JSON.parse(String(init?.body));
        if (url.pathname === "/auth/token") {
          auth.push(body);
          assert.equal(body.authorize_type, "silent");
          return ok({ authority_id: endpointAuthority, access_token: "synthetic-token", expires: Date.now() + 86400000 });
        }
        assert(["/api/youzan.trades.sold.get/4.0.4", "/api/youzan.trade.refund.search/3.0.1", "/api/youzan.trade.refund.get/3.0.1"].includes(url.pathname));
        assert.equal(url.searchParams.get("access_token"), "synthetic-token");
        calls.push(body);
        return query(body, url.pathname);
      }) satisfies typeof fetch,
    }, auth, calls, waits,
  };
}

test("支付分页保留零元订单，单位转分，移除买家资料，缓存授权", async () => {
  const sample = Array.from({ length: 101 }, (_, i) => row("E" + i, time, i === 0 ? "0.00" : "12.31"));
  const service = mock((p) => list(sample.slice((Number(p.page_no) - 1) * 100, Number(p.page_no) * 100), sample.length));
  const result = await fetchYouzanPaidOrders(range, service.settings);
  assert.equal(result.orders.length, 101);
  assert.equal(result.recentWindow, false);
  assert.equal(result.orders.find((o) => o.tid === "E0")?.paymentFen, 0);
  assert.equal(result.orders.find((o) => o.tid === "E1")?.items[0].paymentFen, 1231);
  assert.equal(result.orders[0].items[0].oid, "9223372036800010001");
  assert(!JSON.stringify(result).includes("SHOULD_NEVER_ESCAPE"));
  await fetchYouzanPaidOrders(range, service.settings);
  assert.equal(service.auth.length, 1);
  assert.equal(service.auth[0].refresh, false);
  assert.deepEqual(service.calls.map((p) => p.page_no), [1, 2, 1, 2]);
  assert.equal(service.calls[0].start_pay, start);
});

test("分页超限切分时间，边界重叠时保留最新版本", async () => {
  const right = "2026-11-12 12:00:04";
  const mid = "2026-11-12 12:00:02";
  const service = mock((p) => {
    if (p.start_pay === time && p.end_pay === right) return list([], 10001);
    const newer = p.start_pay === mid;
    return list([row("E1", mid, newer ? "3.11" : "1.00", newer ? right : mid)]);
  });
  const result = await fetchYouzanPaidOrders({ start: time, end: right, now: future }, service.settings);
  assert.equal(service.calls.length, 3);
  assert.equal(result.orders.length, 1);
  assert.equal(result.orders[0].paymentFen, 311);
});

test("最近30秒窗口标记待复核；零单与异常分开", async () => {
  const service = mock(() => list([]));
  const result = await fetchYouzanPaidOrders({ start, end, now: new Date("2026-11-13T00:00:05+08:00") }, service.settings);
  assert.equal(result.recentWindow, true);
  assert.equal(result.orders.length, 0);
  for (const broken of [() => ok({}), () => list([], 1), () => list([row("E", time, "1.001")]), () => list([row("E", time, "1.00", time, "another-shop")])]) {
    await assert.rejects(fetchYouzanPaidOrders(range, mock(broken).settings), YouzanClientError);
  }
});

test("拒绝店铺不符的令牌，限流退避后重试，过期令牌只刷新一次", async () => {
  const wrong = mock(() => list([]), "another-shop");
  await assert.rejects(fetchYouzanPaidOrders(range, wrong.settings), YouzanClientError);
  assert.equal(wrong.calls.length, 0);
  let calls = 0;
  const service = mock(() => {
    calls++;
    if (calls === 1) return Response.json({ gw_err_resp: { err_code: 4101 } });
    if (calls === 2) return Response.json({ gw_err_resp: { err_code: 4201 } });
    return list([]);
  });
  await fetchYouzanPaidOrders(range, service.settings);
  assert.deepEqual(service.auth.map((p) => p.refresh), [false, true]);
  assert(service.waits.some((ms) => ms >= 1000));
});

test("按整单创建/更新查询未付款单，不用整单时间归属加酒行", async () => {
  const base = row();
  const data = {
    full_order_info: { ...base.full_order_info,
      order_info: { ...base.full_order_info.order_info, status: "WAIT_BUYER_PAY", pay_time: null, created: time },
      orders: [{ ...base.full_order_info.orders[0], item_id: 123, sku_id: "9007199254740995",
        sku_properties_name: JSON.stringify([{ k: "杯型", v: "标准杯" }]), goods_date: time }],
    },
  };
  const service = mock(() => list([data]));
  for(const read of [fetchYouzanCreatedOrders, fetchYouzanChangedOrders]){
    const result = await read(range, service.settings);
    const [order] = result.orders;
    assert.equal(order.paidAt,null);
    assert.equal(order.createdAt,time);
    assert.equal(order.items[0].itemId,"123");
    assert.equal(order.items[0].skuId,"9007199254740995");
    assert.equal(order.items[0].skuName,"标准杯");
    assert.equal(order.items[0].orderedAt,null);
    assert.equal(order.items[0].timePrecision,"unknown");
  }
  assert.equal(service.calls[0].start_created,start);
  assert.equal(service.calls[1].start_update,start);
});

test("成功退款逐行使用分且不推断是否出杯；忽略申请金额并保留关闭状态", async () => {
  const ref = { refund_id: "R1", tid: "E1", status: "SUCCESS", modified: time, kdt_id: shop };
  let postage = "0.00";
  const service = mock((_, endpoint) => endpoint.includes(".search/") ?
    ok({ refunds: [ref, {...ref,refund_id:"R2",status:"CLOSED"}], total: 2 }) :
    ok({ ...ref, refund_fee: "3.05", refund_postage: postage, refund_fund_list:[{status:2}],
      refund_order_item: [{oid:"123",item_num:1,refund_fee:105},{oid:"456",item_num:0,refund_fee:200}] }));
  const { refunds } = await fetchYouzanChangedRefunds(range,service.settings);
  assert.deepEqual(refunds[0].lines.map(l=>[l.oid,l.refundFen,l.pourEffect]),[["123",105,"unknown"],["456",200,"unknown"]]);
  assert.equal(refunds[0].complete,true);
  assert.equal(refunds[1].status,"CLOSED");
  assert.equal(service.calls.length,2);
  assert.equal(service.calls[0].update_time_start,Date.parse(start.replace(" ","T")+"+08:00")/1000);
  postage="0.50";
  const again=await fetchYouzanChangedRefunds(range,service.settings);
  assert.equal(again.refunds[0].complete,false);
  assert.equal(again.refunds[0].lines[0].refundFen,null);
});

test("分页重复行会隐藏另一单，保持待重试", async () => {
  const first = Array.from({length: 100}, (_, i) => row("E" + i));
  const service = mock(p => list(p.page_no === 1 ? first : [first[0]], 101));
  await assert.rejects(fetchYouzanPaidOrders(range, service.settings), YouzanClientError);
});
