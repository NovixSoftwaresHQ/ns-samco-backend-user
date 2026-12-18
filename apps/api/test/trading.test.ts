import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import { dec } from "../src/lib/decimal.ts";
import type { Runtime } from "../src/server.ts";
import { instrumentId, newAdmin, newUser, setPrice, startTestRuntime, stopTestRuntime } from "./helpers.ts";

let rt: Runtime;
let base: string;

beforeAll(async () => {
  ({ runtime: rt, base } = await startTestRuntime());
});
afterAll(async () => {
  await stopTestRuntime();
});

async function ledgerMatches(userId: string) {
  const account = await prisma().account.findUniqueOrThrow({ where: { userId } });
  const sum = await prisma().fundTransaction.aggregate({ where: { userId }, _sum: { amount: true } });
  return dec(account.cashBalance).eq(dec(sum._sum.amount ?? 0));
}

describe("market orders and P&L", () => {
  it("buys and sells GOLDM, realising P&L through the ledger", async () => {
    const { client, userId } = await newUser(base);
    const id = instrumentId(rt, "GOLDM");
    await setPrice(rt, "GOLDM", "130000");
    const buy = await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "MARKET", quantity: 2 });
    expect(buy.status).toBe(201);
    expect(buy.body.order.status).toBe("COMPLETE");
    expect(buy.body.order.averagePrice).toBe("130000");

    let funds = (await client.get("/funds")).body.funds;
    // 2 lots x 10 x 130000 x 5% intraday margin
    expect(funds.usedMargin).toBe("130000.00");
    expect(funds.availableMargin).toBe("870000.00");

    await setPrice(rt, "GOLDM", "130250");
    const positions = (await client.get("/positions")).body.items;
    expect(positions[0].unrealizedPnl).toBe("5000.00");

    const sell = await client.post("/orders", { instrumentId: id, side: "SELL", product: "MIS", orderType: "MARKET", quantity: 2 });
    expect(sell.body.order.status).toBe("COMPLETE");
    funds = (await client.get("/funds")).body.funds;
    expect(funds.cashBalance).toBe("1005000.00");
    expect(funds.realizedPnl).toBe("5000.00");
    expect(funds.usedMargin).toBe("0.00");
    expect(await ledgerMatches(userId)).toBe(true);
    const trades = (await client.get("/trades")).body.items;
    expect(trades).toHaveLength(2);
    expect(trades[0].realizedPnl).toBe("5000.00");
  });

  it("supports intraday short selling and stops delivery sells beyond holdings", async () => {
    const { client } = await newUser(base);
    const id = instrumentId(rt, "INFY");
    await setPrice(rt, "INFY", "1500.00");
    const short = await client.post("/orders", { instrumentId: id, side: "SELL", product: "MIS", orderType: "MARKET", quantity: 10 });
    expect(short.body.order.status).toBe("COMPLETE");
    const cnc = await client.post("/orders", { instrumentId: id, side: "SELL", product: "CNC", orderType: "MARKET", quantity: 1 });
    expect(cnc.body.order.status).toBe("REJECTED");
    expect(cnc.body.order.statusMessage).toMatch(/holdings/i);
    const buy = await client.post("/orders", { instrumentId: id, side: "BUY", product: "CNC", orderType: "MARKET", quantity: 4 });
    expect(buy.body.order.status).toBe("COMPLETE");
    const holdings = (await client.get("/holdings")).body.items;
    expect(holdings[0].quantity).toBe(4);
    expect((await client.post("/orders", { instrumentId: id, side: "SELL", product: "CNC", orderType: "MARKET", quantity: 5 })).body.order.status).toBe("REJECTED");
    expect((await client.post("/orders", { instrumentId: id, side: "SELL", product: "CNC", orderType: "MARKET", quantity: 4 })).body.order.status).toBe("COMPLETE");
  });

  it("rejects orders without enough virtual funds, recording the rejection", async () => {
    const { client } = await newUser(base);
    const id = instrumentId(rt, "GOLD");
    await setPrice(rt, "GOLD", "130000");
    // 20 lots x 100 x 130000 x 10% carry margin = 26,00,000 > 10,00,000
    const res = await client.post("/orders", { instrumentId: id, side: "BUY", product: "NRML", orderType: "MARKET", quantity: 20 });
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe("REJECTED");
    expect(res.body.order.statusMessage).toMatch(/Insufficient funds/);
    const notifications = (await client.get("/notifications")).body;
    expect(notifications.items[0].kind).toBe("ORDER_REJECTED");
  });

  it("validates tick size, price band, stop-loss triggers and index instruments", async () => {
    const { client } = await newUser(base);
    const id = instrumentId(rt, "TCS");
    await setPrice(rt, "TCS", "3000.00");
    const badTick = await client.post("/orders", { instrumentId: id, side: "BUY", product: "CNC", orderType: "LIMIT", quantity: 1, price: "2999.03" });
    expect(badTick.status).toBe(422);
    const outOfBand = await client.post("/orders", { instrumentId: id, side: "BUY", product: "CNC", orderType: "LIMIT", quantity: 1, price: "2000.00" });
    expect(outOfBand.status).toBe(422);
    const badTrigger = await client.post("/orders", { instrumentId: id, side: "SELL", product: "MIS", orderType: "SLM", quantity: 1, triggerPrice: "3010.00" });
    expect(badTrigger.status).toBe(422);
    const index = await client.post("/orders", { instrumentId: instrumentId(rt, "NIFTY 50"), side: "BUY", product: "MIS", orderType: "MARKET", quantity: 1 });
    expect(index.status).toBe(422);
    expect(index.body.error.code).toBe("INSTRUMENT_NOT_TRADABLE");
    const wrongProduct = await client.post("/orders", { instrumentId: instrumentId(rt, "USDINR"), side: "BUY", product: "CNC", orderType: "MARKET", quantity: 1 });
    expect(wrongProduct.status).toBe(422);
  });
});

describe("pending orders", () => {
  it("fills a resting limit order at its limit price when the market trades through it", async () => {
    const { client } = await newUser(base);
    const id = instrumentId(rt, "SBIN");
    await setPrice(rt, "SBIN", "960.00");
    const placed = await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "LIMIT", quantity: 100, price: "955.00" });
    expect(placed.body.order.status).toBe("OPEN");
    // 100 x 955 x 20% = 19,100 blocked
    expect(placed.body.order.blockedMargin).toBe("19100.00");
    expect((await client.get("/funds")).body.funds.blockedForOrders).toBe("19100.00");
    await setPrice(rt, "SBIN", "956.00");
    expect((await client.get(`/orders?scope=open`)).body.items).toHaveLength(1);
    await setPrice(rt, "SBIN", "954.50");
    const after = (await client.get("/orders?scope=today")).body.items[0];
    expect(after.status).toBe("COMPLETE");
    expect(after.averagePrice).toBe("955");
    const funds = (await client.get("/funds")).body.funds;
    expect(funds.blockedForOrders).toBe("0.00");
    expect(funds.usedMargin).toBe("19100.00");
  });

  it("triggers stop-loss market and stop-loss limit orders", async () => {
    const { client } = await newUser(base);
    const id = instrumentId(rt, "ITC");
    await setPrice(rt, "ITC", "400.00");
    await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "MARKET", quantity: 50 });
    const slm = await client.post("/orders", { instrumentId: id, side: "SELL", product: "MIS", orderType: "SLM", quantity: 50, triggerPrice: "395.00" });
    expect(slm.body.order.status).toBe("TRIGGER_PENDING");
    await setPrice(rt, "ITC", "396.00");
    expect((await client.get("/orders?scope=open")).body.items).toHaveLength(1);
    await setPrice(rt, "ITC", "394.50");
    const done = (await client.get("/orders?scope=today")).body.items.find((o: { id: string }) => o.id === slm.body.order.id);
    expect(done.status).toBe("COMPLETE");
    expect(done.averagePrice).toBe("394.5");
    const pos = (await client.get("/positions")).body.items[0];
    expect(pos.netQuantity).toBe(0);
    expect(pos.realizedPnl).toBe("-275.00");

    const sl = await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "SL", quantity: 10, triggerPrice: "396.00", price: "396.50" });
    expect(sl.body.order.status).toBe("TRIGGER_PENDING");
    await setPrice(rt, "ITC", "397.00"); // triggers, but 397 > limit 396.50 so it rests as a limit order
    let o = (await client.get("/orders?scope=open")).body.items[0];
    expect(o.status).toBe("OPEN");
    expect(o.triggeredAt).not.toBeNull();
    await setPrice(rt, "ITC", "396.40");
    o = (await client.get("/orders?scope=today")).body.items.find((x: { id: string }) => x.id === sl.body.order.id);
    expect(o.status).toBe("COMPLETE");
  });

  it("modifies with optimistic versioning and cancels pending orders", async () => {
    const { client } = await newUser(base);
    const id = instrumentId(rt, "LT");
    await setPrice(rt, "LT", "4000.00");
    const placed = (await client.post("/orders", { instrumentId: id, side: "BUY", product: "CNC", orderType: "LIMIT", quantity: 2, price: "3900.00" })).body.order;
    const stale = await client.req("PATCH", `/orders/${placed.id}`, { orderType: "LIMIT", quantity: 3, price: "3950.00", version: placed.version + 5 });
    expect(stale.status).toBe(409);
    const modified = await client.req("PATCH", `/orders/${placed.id}`, { orderType: "LIMIT", quantity: 3, price: "3950.00", version: placed.version });
    expect(modified.status).toBe(200);
    expect(modified.body.order.quantity).toBe(3);
    expect(modified.body.order.blockedMargin).toBe("11850.00");
    const cancelled = await client.post(`/orders/${placed.id}/cancel`);
    expect(cancelled.body.order.status).toBe("CANCELLED");
    const again = await client.post(`/orders/${placed.id}/cancel`);
    expect(again.status).toBe(409);
    expect((await client.get("/funds")).body.funds.blockedForOrders).toBe("0.00");
  });

  it("does not execute while the market is closed, and rejects new orders", async () => {
    const admin = await newAdmin(base);
    const { client } = await newUser(base);
    const id = instrumentId(rt, "HDFCBANK");
    await setPrice(rt, "HDFCBANK", "1000.00");
    await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "LIMIT", quantity: 10, price: "995.00" });
    const settings = (await admin.get("/admin/settings")).body.settings;
    expect((await admin.req("PATCH", "/admin/settings", { marketStatus: "CLOSED", revision: settings.revision, reason: "Test close" })).status).toBe(200);
    const rejected = await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "MARKET", quantity: 1 });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error.code).toBe("MARKET_CLOSED");
    await setPrice(rt, "HDFCBANK", "990.00");
    expect((await client.get("/orders?scope=open")).body.items).toHaveLength(1);
    await admin.req("PATCH", "/admin/settings", { marketStatus: "OPEN", revision: settings.revision + 1, reason: "Test reopen" });
  });
});

describe("idempotency and concurrency", () => {
  it("replays the same Idempotency-Key and rejects a different payload", async () => {
    const { client, userId } = await newUser(base);
    const id = instrumentId(rt, "ICICIBANK");
    const body = { instrumentId: id, side: "BUY", product: "CNC", orderType: "MARKET", quantity: 3 };
    const first = await client.post("/orders", body, { "idempotency-key": "test-key-000001" });
    const second = await client.post("/orders", body, { "idempotency-key": "test-key-000001" });
    expect(second.body.order.id).toBe(first.body.order.id);
    const conflict = await client.post("/orders", { ...body, quantity: 4 }, { "idempotency-key": "test-key-000001" });
    expect(conflict.status).toBe(409);
    expect(await prisma().order.count({ where: { userId } })).toBe(1);
    expect(await prisma().trade.count({ where: { userId } })).toBe(1);
  });

  it("serialises concurrent orders so margin can never be overspent", async () => {
    const { client, userId } = await newUser(base);
    const id = instrumentId(rt, "TATASTEEL");
    await setPrice(rt, "TATASTEEL", "170.00");
    // Each delivery order needs 1700 x 170 = 2,89,000 -> only three fit in 10,00,000.
    const results = await Promise.all(
      Array.from({ length: 6 }, () => client.post("/orders", { instrumentId: id, side: "BUY", product: "CNC", orderType: "MARKET", quantity: 1700 })),
    );
    const statuses = results.map((r) => r.body.order.status).sort();
    expect(statuses.filter((s) => s === "COMPLETE")).toHaveLength(3);
    expect(statuses.filter((s) => s === "REJECTED")).toHaveLength(3);
    const funds = (await client.get("/funds")).body.funds;
    expect(dec(funds.availableMargin).gte(0)).toBe(true);
    expect(await ledgerMatches(userId)).toBe(true);
  });

  it("a racing cancel and fill never both succeed", async () => {
    const { client, userId } = await newUser(base);
    const id = instrumentId(rt, "AXISBANK");
    await setPrice(rt, "AXISBANK", "1270.00");
    const placed = (await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "LIMIT", quantity: 10, price: "1265.00" })).body.order;
    const [cancel] = await Promise.all([client.post(`/orders/${placed.id}/cancel`), setPrice(rt, "AXISBANK", "1264.00")]);
    const order = await prisma().order.findUniqueOrThrow({ where: { id: placed.id } });
    const trades = await prisma().trade.count({ where: { userId } });
    if (order.status === "COMPLETE") {
      expect(cancel.status).toBe(409);
      expect(trades).toBe(1);
    } else {
      expect(order.status).toBe("CANCELLED");
      expect(trades).toBe(0);
    }
  });
});

describe("ledger integrity", () => {
  it("database rejects edits to immutable trades and ledger rows", async () => {
    const { client, userId } = await newUser(base);
    await client.post("/orders", { instrumentId: instrumentId(rt, "ITC"), side: "BUY", product: "CNC", orderType: "MARKET", quantity: 1 });
    await expect(prisma().trade.updateMany({ where: { userId }, data: { quantity: 2 } })).rejects.toThrow();
    await expect(prisma().fundTransaction.deleteMany({ where: { userId } })).rejects.toThrow();
  });

  it("database rejects a cached balance that disagrees with the ledger (deferred constraint)", async () => {
    const { userId } = await newUser(base);
    await expect(prisma().account.update({ where: { userId }, data: { cashBalance: "5000000.00" } })).rejects.toThrow(/ledger/);
    expect(await ledgerMatches(userId)).toBe(true);
  });

  it("resets virtual funds only when flat, through the ledger, and audits admin resets", async () => {
    const admin = await newAdmin(base);
    const { client, userId } = await newUser(base);
    const id = instrumentId(rt, "RELIANCE");
    await setPrice(rt, "RELIANCE", "1500.00");
    await client.post("/orders", { instrumentId: id, side: "BUY", product: "MIS", orderType: "MARKET", quantity: 10 });
    expect((await client.post("/funds/reset")).status).toBe(409);
    await setPrice(rt, "RELIANCE", "1490.00");
    await client.post("/orders", { instrumentId: id, side: "SELL", product: "MIS", orderType: "MARKET", quantity: 10 });
    expect((await client.get("/funds")).body.funds.cashBalance).toBe("999900.00");
    const reset = await admin.post(`/admin/users/${userId}/reset-funds`, { reason: "Fresh start" });
    expect(reset.status).toBe(200);
    expect(reset.body.funds.cashBalance).toBe("1000000.00");
    const kinds = (await prisma().fundTransaction.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })).map((t) => t.kind);
    expect(kinds).toEqual(["OPENING_CREDIT", "REALIZED_PNL", "RESET"]);
    expect(await ledgerMatches(userId)).toBe(true);
    expect(await prisma().auditEvent.count({ where: { entityId: userId, action: "funds.reset" } })).toBe(1);
  });
});

describe("price alerts", () => {
  it("triggers exactly once and notifies the owner", async () => {
    const { client, userId } = await newUser(base);
    const id = instrumentId(rt, "HINDUNILVR");
    await setPrice(rt, "HINDUNILVR", "2400.00");
    const created = await client.post("/alerts", { instrumentId: id, condition: "ABOVE", targetPrice: "2410.00" });
    expect(created.status).toBe(201);
    await setPrice(rt, "HINDUNILVR", "2411.00");
    await setPrice(rt, "HINDUNILVR", "2415.00");
    const alerts = (await client.get("/alerts")).body.items;
    expect(alerts[0].status).toBe("TRIGGERED");
    expect(await prisma().notification.count({ where: { userId, kind: "ALERT_TRIGGERED" } })).toBe(1);
  });
});
