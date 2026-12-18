import type { AddressInfo } from "node:net";
import { closeDb, prisma } from "../src/db.ts";
import { ensureCatalog } from "../src/scripts/catalog-sync.ts";
import { startRuntime, type Runtime } from "../src/server.ts";
import { upsertAdmin } from "../src/auth/accounts.ts";

export const ORIGIN = "http://localhost:3000";

export interface Res<T = any> {
  status: number;
  body: T;
}

/** Minimal cookie-aware HTTP client that behaves like the browser app (CSRF header + Origin). */
export class Client {
  cookie = "";
  constructor(private readonly base: string) {}

  async req<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res<T>> {
    const res = await fetch(`${this.base}/api/v1${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-aurum-csrf": "1",
        origin: ORIGIN,
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      if (pair?.startsWith("aurum_session=")) {
        const value = pair.slice("aurum_session=".length);
        this.cookie = value ? `aurum_session=${value}` : "";
      }
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  get<T = any>(path: string) {
    return this.req<T>("GET", path);
  }
  post<T = any>(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.req<T>("POST", path, body ?? {}, headers);
  }
}

let runtime: Runtime | undefined;

export async function startTestRuntime(): Promise<{ runtime: Runtime; base: string }> {
  await resetDatabase();
  runtime = await startRuntime({ port: 0, autoTick: false });
  const { port } = runtime.server.address() as AddressInfo;
  return { runtime, base: `http://127.0.0.1:${port}` };
}

export async function stopTestRuntime(): Promise<void> {
  await runtime?.stop();
  runtime = undefined;
  await closeDb();
}

/** Wipes per-user data (instrument catalogue and seeded candles are kept between runs). */
export async function resetDatabase(): Promise<void> {
  const db = prisma();
  await db.$executeRawUnsafe(
    `TRUNCATE users, auth_sessions, accounts, fund_transactions, orders, trades, positions,
              watchlists, watchlist_items, price_alerts, notifications, audit_events RESTART IDENTITY CASCADE`,
  );
  await ensureCatalog(db);
  await db.platformSettings.update({ where: { id: 1 }, data: { marketStatus: "OPEN", startingCapital: "1000000.00", announcement: null } });
  await db.instrument.updateMany({ data: { halted: false, enabled: true } });
}

let counter = 0;
export async function newUser(base: string, name = "Trader"): Promise<{ client: Client; userId: string; email: string }> {
  const client = new Client(base);
  const email = `user${Date.now()}${counter++}@example.com`;
  const res = await client.post("/auth/register", { email, password: "testpass123", displayName: name, acceptTerms: true });
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  return { client, userId: res.body.user.id, email };
}

export async function newAdmin(base: string): Promise<Client> {
  const email = `admin${Date.now()}${counter++}@example.com`;
  await upsertAdmin({ email, password: "adminpass12345", displayName: "Test Admin" });
  const client = new Client(base);
  const res = await client.post("/auth/login", { email, password: "adminpass12345" });
  if (res.status !== 200) throw new Error(`admin login failed: ${JSON.stringify(res.body)}`);
  return client;
}

export function instrumentId(rt: Runtime, symbol: string): string {
  const inst = rt.engine.getInstrumentBySymbol(symbol);
  if (!inst) throw new Error(`unknown symbol ${symbol}`);
  return inst.id;
}

/** Sets a deterministic price and waits for the matcher/alerts to process it. */
export async function setPrice(rt: Runtime, symbol: string, price: string): Promise<void> {
  rt.engine.setPriceForTest(instrumentId(rt, symbol), price);
  await new Promise((r) => setTimeout(r, 150));
}
