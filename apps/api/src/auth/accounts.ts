import { randomInt } from "node:crypto";
import { prisma, type Tx } from "../db.ts";
import { dec } from "../lib/decimal.ts";
import { AppError } from "../lib/errors.ts";
import { DEFAULT_STARTING_CAPITAL, DEFAULT_WATCHLISTS } from "../market/catalog.ts";
import { audit } from "../audit/audit.ts";
import { hashPassword } from "./password.ts";

export function userDto(u: {
  id: string;
  email: string;
  displayName: string;
  clientCode: string;
  role: string;
  status: string;
  tradeOutcomeMode?: string;
  tradeOutcomeAmount?: { toString(): string };
  createdAt: Date;
  lastLoginAt: Date | null;
}) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    clientCode: u.clientCode,
    role: u.role,
    status: u.status,
    tradeOutcomeMode: u.tradeOutcomeMode ?? "INHERIT",
    tradeOutcomeAmount: u.tradeOutcomeAmount ? dec(u.tradeOutcomeAmount).toFixed(2) : "0.00",
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
  };
}

async function uniqueClientCode(tx: Tx, prefix: string): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = `${prefix}${randomInt(100000, 999999)}`;
    const exists = await tx.user.findUnique({ where: { clientCode: code }, select: { id: true } });
    if (!exists) return code;
  }
  throw new Error("could not allocate client code");
}

export async function ensurePlatformSettings(tx: Tx) {
  return tx.platformSettings.upsert({
    where: { id: 1 },
    create: { id: 1, startingCapital: DEFAULT_STARTING_CAPITAL, marketStatus: "OPEN" },
    update: {},
  });
}

/**
 * Creates a trading account (role USER only): user row, virtual-funds account
 * with an OPENING_CREDIT ledger entry, and default watchlists. Atomic.
 */
export async function createTradingUser(input: { email: string; password: string; displayName: string }, requestId?: string) {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  try {
    return await prisma().$transaction(async (tx) => {
      const settings = await ensurePlatformSettings(tx);
      const capital = dec(settings.startingCapital).toFixed(2);
      const user = await tx.user.create({
        data: { email, passwordHash, displayName: input.displayName.trim(), role: "USER", clientCode: await uniqueClientCode(tx, "AU") },
      });
      await tx.account.create({ data: { userId: user.id, cashBalance: capital, openingBalance: capital } });
      await tx.fundTransaction.create({
        data: { userId: user.id, kind: "OPENING_CREDIT", amount: capital, balanceAfter: capital, note: "Opening virtual funds (paper trading)" },
      });
      const instruments = await tx.instrument.findMany({ select: { id: true, symbol: true } });
      const bySymbol = new Map(instruments.map((i) => [i.symbol, i.id]));
      for (const wl of DEFAULT_WATCHLISTS) {
        await tx.watchlist.create({
          data: {
            userId: user.id,
            slot: wl.slot,
            name: wl.name,
            items: {
              create: wl.symbols
                .map((sym, idx) => ({ instrumentId: bySymbol.get(sym), sortOrder: idx }))
                .filter((x): x is { instrumentId: string; sortOrder: number } => Boolean(x.instrumentId)),
            },
          },
        });
      }
      await audit(tx, { actorUserId: user.id, action: "user.registered", entityType: "user", entityId: user.id, after: { email, role: "USER" }, requestId });
      return user;
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new AppError(409, "EMAIL_TAKEN", "An account with this e-mail already exists");
    throw err;
  }
}

/** Creates or promotes the first administrator (CLI bootstrap only; never exposed over HTTP). */
export async function upsertAdmin(input: { email: string; password: string; displayName: string }) {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  return prisma().$transaction(async (tx) => {
    await ensurePlatformSettings(tx);
    const existing = await tx.user.findUnique({ where: { email } });
    if (existing) {
      if (existing.role !== "ADMIN") throw new Error("That e-mail belongs to a trading account; use a different e-mail for the administrator.");
      const user = await tx.user.update({ where: { id: existing.id }, data: { passwordHash, displayName: input.displayName, status: "ACTIVE" } });
      await tx.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(tx, { actorUserId: null, action: "admin.bootstrap.password_reset", entityType: "user", entityId: user.id });
      return { user, created: false };
    }
    const user = await tx.user.create({
      data: { email, passwordHash, displayName: input.displayName, role: "ADMIN", clientCode: await uniqueClientCode(tx, "AD") },
    });
    await audit(tx, { actorUserId: null, action: "admin.bootstrap.created", entityType: "user", entityId: user.id, after: { email, role: "ADMIN" } });
    return { user, created: true };
  });
}
