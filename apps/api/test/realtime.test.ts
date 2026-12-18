import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as connect, type Socket } from "socket.io-client";
import type { Runtime } from "../src/server.ts";
import { instrumentId, newAdmin, newUser, ORIGIN, setPrice, startTestRuntime, stopTestRuntime } from "./helpers.ts";

let rt: Runtime;
let base: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  ({ runtime: rt, base } = await startTestRuntime());
});
afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await stopTestRuntime();
});

function open(cookie: string | null): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = connect(base, {
      path: "/socket.io",
      transports: ["websocket"],
      extraHeaders: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      reconnection: false,
    });
    sockets.push(s);
    s.on("connect", () => resolve(s));
    s.on("connect_error", (err) => reject(err));
  });
}

describe("Socket.IO", () => {
  it("rejects connections without a valid session", async () => {
    await expect(open(null)).rejects.toThrow(/unauthenticated/);
    await expect(open("aurum_session=not-a-real-token-value-xyz")).rejects.toThrow(/unauthenticated/);
  });

  it("delivers market quotes to everyone but order events only to their owner", async () => {
    const alice = await newUser(base, "Alice");
    const bob = await newUser(base, "Bob");
    const aSock = await open(alice.client.cookie);
    const bSock = await open(bob.client.cookie);
    const aOrders: unknown[] = [];
    const bOrders: unknown[] = [];
    const bQuotes: unknown[] = [];
    aSock.on("order.updated", (o) => aOrders.push(o));
    bSock.on("order.updated", (o) => bOrders.push(o));
    bSock.on("quotes", (q) => bQuotes.push(q));

    await setPrice(rt, "SBIN", "950.00");
    const placed = await alice.client.post("/orders", { instrumentId: instrumentId(rt, "SBIN"), side: "BUY", product: "CNC", orderType: "MARKET", quantity: 1 });
    expect(placed.body.order.status).toBe("COMPLETE");
    await new Promise((r) => setTimeout(r, 300));
    expect(aOrders).toHaveLength(1);
    expect(bOrders).toHaveLength(0);
    expect(bQuotes.length).toBeGreaterThan(0);
  });

  it("disconnects a user's live sockets when an admin suspends the account", async () => {
    const admin = await newAdmin(base);
    const user = await newUser(base);
    const sock = await open(user.client.cookie);
    const disconnected = new Promise<void>((resolve) => sock.on("disconnect", () => resolve()));
    const res = await admin.post(`/admin/users/${user.userId}/suspend`, { reason: "Realtime test" });
    expect(res.status).toBe(200);
    await disconnected;
    expect(sock.connected).toBe(false);
    await expect(open(user.client.cookie)).rejects.toThrow(/unauthenticated/);
  });
});
