import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { config } from "./config.ts";
import { PrismaClient } from "./generated/prisma/client.ts";

export type Db = InstanceType<typeof PrismaClient>;
export type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

/**
 * Every connection runs with TimeZone=UTC. The node-postgres driver (and Prisma's
 * pg adapter) otherwise serialise/parse timestamptz values relative to the server's
 * session time zone, which silently shifts raw-query timestamps when the server is
 * configured for a non-UTC zone (e.g. Asia/Kolkata).
 */
const SESSION_OPTIONS = "-c TimeZone=UTC";

let prismaInstance: Db | undefined;
let poolInstance: pg.Pool | undefined;

/** Shared Prisma client (driver adapter over node-postgres). */
export function prisma(): Db {
  if (!prismaInstance) {
    const adapter = new PrismaPg({ connectionString: config.DATABASE_URL, max: 10, options: SESSION_OPTIONS });
    prismaInstance = new PrismaClient({ adapter });
  }
  return prismaInstance;
}

/** Small raw pool used for high-frequency batched writes from the market engine. */
export function rawPool(): pg.Pool {
  if (!poolInstance) {
    poolInstance = new pg.Pool({ connectionString: config.DATABASE_URL, max: 3, options: SESSION_OPTIONS });
  }
  return poolInstance;
}

export async function closeDb(): Promise<void> {
  await prismaInstance?.$disconnect();
  await poolInstance?.end();
  prismaInstance = undefined;
  poolInstance = undefined;
}

/**
 * Serialises all balance/position/order mutations of one user.
 * Lock order used everywhere: user advisory lock -> account -> positions -> orders.
 */
export async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${"user:" + userId}, 0))) AS l`;
}

const RETRYABLE = new Set(["40001", "40P01"]);

/** Runs an interactive transaction with bounded retries on serialization failures/deadlocks. */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await prisma().$transaction(fn, { maxWait: 5000, timeout: 15000 });
    } catch (err) {
      lastError = err;
      const code = (err as { code?: string; meta?: { code?: string } })?.meta?.code ?? (err as { code?: string })?.code;
      if (!(code === "P2034" || (code && RETRYABLE.has(code)))) throw err;
      await new Promise((r) => setTimeout(r, 25 * (i + 1)));
    }
  }
  throw lastError;
}
