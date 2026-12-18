import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/db.ts";
import type { Runtime } from "../src/server.ts";
import { Client, instrumentId, newAdmin, newUser, ORIGIN, startTestRuntime, stopTestRuntime } from "./helpers.ts";

let rt: Runtime;
let base: string;

beforeAll(async () => {
  ({ runtime: rt, base } = await startTestRuntime());
});
afterAll(async () => {
  await stopTestRuntime();
});

describe("registration and login", () => {
  it("creates a USER with opening virtual funds and default watchlists", async () => {
    const { client, userId } = await newUser(base);
    const me = await client.get("/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.role).toBe("USER");
    const funds = await client.get("/funds");
    expect(funds.body.funds.cashBalance).toBe("1000000.00");
    const ledger = await prisma().fundTransaction.findMany({ where: { userId } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.kind).toBe("OPENING_CREDIT");
    const lists = await client.get("/watchlists");
    expect(lists.body.items).toHaveLength(5);
  });

  it("can never create an ADMIN through public registration", async () => {
    const c = new Client(base);
    const res = await c.post("/auth/register", { email: "sneaky@example.com", password: "testpass123", displayName: "Sneaky", acceptTerms: true, role: "ADMIN" });
    expect(res.status).toBe(422);
    expect(await prisma().user.count({ where: { email: "sneaky@example.com" } })).toBe(0);
  });

  it("requires the paper-trading acknowledgement", async () => {
    const c = new Client(base);
    const res = await c.post("/auth/register", { email: "noack@example.com", password: "testpass123", displayName: "No Ack" });
    expect(res.status).toBe(422);
  });

  it("rejects duplicate e-mails case-insensitively", async () => {
    const { email } = await newUser(base);
    const res = await new Client(base).post("/auth/register", { email: email.toUpperCase(), password: "testpass123", displayName: "Dup", acceptTerms: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("stores only Argon2id hashes and hashed session tokens", async () => {
    const { client, userId } = await newUser(base);
    const user = await prisma().user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.passwordHash.startsWith("$argon2id$")).toBe(true);
    const token = client.cookie.split("=")[1]!;
    const sessions = await prisma().authSession.findMany({ where: { userId } });
    expect(sessions.every((s) => s.tokenHash !== token && s.tokenHash.length === 64)).toBe(true);
    const me = await client.get("/auth/me");
    expect(JSON.stringify(me.body)).not.toContain("passwordHash");
  });

  it("rejects wrong passwords and logs out by revoking the session", async () => {
    const { client, email } = await newUser(base);
    expect((await new Client(base).post("/auth/login", { email, password: "wrongpass123" })).status).toBe(401);
    const stolenCookie = client.cookie;
    expect((await client.post("/auth/logout")).status).toBe(204);
    const replay = new Client(base);
    replay.cookie = stolenCookie;
    expect((await replay.get("/auth/me")).status).toBe(401);
  });
});

describe("CSRF and origin checks", () => {
  it("rejects state-changing requests without the CSRF header or from a foreign origin", async () => {
    const { client } = await newUser(base);
    const noHeader = await client.req("POST", "/notifications/read-all", {}, { "x-aurum-csrf": "" });
    expect(noHeader.status).toBe(403);
    const foreign = await client.req("POST", "/notifications/read-all", {}, { origin: "https://evil.example" });
    expect(foreign.status).toBe(403);
    const ok = await client.req("POST", "/notifications/read-all", {}, { origin: ORIGIN });
    expect(ok.status).toBe(200);
  });
});

describe("authorization and isolation", () => {
  it("blocks anonymous access and USER access to admin routes", async () => {
    expect((await new Client(base).get("/funds")).status).toBe(401);
    const { client } = await newUser(base);
    expect((await client.get("/admin/overview")).status).toBe(403);
    expect((await client.get("/admin/users")).status).toBe(403);
  });

  it("does not let one user see or cancel another user's order", async () => {
    const a = await newUser(base, "Alice");
    const b = await newUser(base, "Bob");
    const id = instrumentId(rt, "RELIANCE");
    const ltp = rt.engine.getQuote(id)!.ltp;
    const limit = ltp.mul("0.95").toDecimalPlaces(1).toFixed(2);
    const placed = await a.client.post("/orders", { instrumentId: id, side: "BUY", product: "CNC", orderType: "LIMIT", quantity: 1, price: limit });
    expect(placed.status).toBe(201);
    const orderId = placed.body.order.id;
    const bobOrders = await b.client.get("/orders?scope=today");
    expect(bobOrders.body.items).toHaveLength(0);
    const bobCancel = await b.client.post(`/orders/${orderId}/cancel`);
    expect(bobCancel.status).toBe(404);
    const aliceCancel = await a.client.post(`/orders/${orderId}/cancel`);
    expect(aliceCancel.status).toBe(200);
  });

  it("admins cannot place trades on the trading API", async () => {
    const admin = await newAdmin(base);
    const res = await admin.post("/orders", { instrumentId: instrumentId(rt, "TCS"), side: "BUY", product: "CNC", orderType: "MARKET", quantity: 1 });
    expect(res.status).toBe(403);
  });

  it("suspension blocks login and revokes existing sessions", async () => {
    const admin = await newAdmin(base);
    const { client, userId, email } = await newUser(base);
    const res = await admin.post(`/admin/users/${userId}/suspend`, { reason: "Test suspension" });
    expect(res.status).toBe(200);
    expect((await client.get("/funds")).status).toBe(401);
    const login = await new Client(base).post("/auth/login", { email, password: "testpass123" });
    expect(login.status).toBe(403);
    const audit = await prisma().auditEvent.findFirst({ where: { entityId: userId, action: "user.suspended" } });
    expect(audit?.reason).toBe("Test suspension");
  });
});
