import { Router } from "express";
import { bankAccountDto, withdrawRequestDto } from "../bank/routes.ts";
import { z } from "zod";
import { auth, requireAdmin } from "../auth/middleware.ts";
import { invalidateUserSessionCache, revokeAllSessions } from "../auth/sessions.ts";
import { userDto } from "../auth/accounts.ts";
import { audit } from "../audit/audit.ts";
import { lockUser, prisma, withTx } from "../db.ts";
import { events } from "../events.ts";
import { dec, s, ZERO } from "../lib/decimal.ts";
import { AppError, invalid, notFound } from "../lib/errors.ts";
import { computeFunds, marginBps } from "../trading/math.ts";
import { decodeCursor, encodeCursor, limitSchema, reqId } from "../lib/http.ts";
import { istDayStart } from "../lib/time.ts";
import { instrumentDto, type MarketEngine } from "../market/engine.ts";
import { createNotification } from "../notifications/service.ts";
import { messageDto, threadDto } from "../support/routes.ts";
import type { OrderMatcher } from "../trading/matcher.ts";
import type { TradingService } from "../trading/service.ts";
import type { TimedTradeService } from "../trading/timed.ts";
import { orderDto, tradeDto } from "../trading/dto.ts";

const reasonSchema = z.string().trim().min(3, "Please give a reason (at least 3 characters)").max(300);

/**
 * Administrator API: user management, dummy coin win/loss adjustments,
 * per-user and default trade outcome controls, position settlement, order
 * controls, live instrument price steering, and audited platform settings.
 */
export function adminRouter(deps: { engine: MarketEngine; trading: TradingService; matcher: OrderMatcher; timed: TimedTradeService }): Router {
  const { engine, trading, matcher, timed } = deps;
  const r = Router();
  r.use(requireAdmin);

  r.get("/overview", async (_req, res) => {
    const db = prisma();
    const today = istDayStart();
    const dayAgo = new Date(Date.now() - 86400_000);
    const [users, suspended, activeUsers, ordersToday, tradesToday, pendingOrders, openPositions, rejectedToday, recentAudit, newUsersToday, openSupportThreads, unreadSupportAgg] = await Promise.all([
      db.user.count({ where: { role: "USER" } }),
      db.user.count({ where: { role: "USER", status: "SUSPENDED" } }),
      db.authSession.findMany({ where: { lastSeenAt: { gte: dayAgo }, revokedAt: null, user: { role: "USER" } }, distinct: ["userId"], select: { userId: true } }),
      db.order.count({ where: { placedAt: { gte: today } } }),
      db.trade.count({ where: { executedAt: { gte: today } } }),
      db.order.count({ where: { status: { in: ["OPEN", "TRIGGER_PENDING"] } } }),
      db.position.count({ where: { netQuantity: { not: 0 } } }),
      db.order.count({ where: { placedAt: { gte: today }, status: "REJECTED" } }),
      db.auditEvent.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { actor: { select: { displayName: true, email: true } } } }),
      db.user.count({ where: { role: "USER", createdAt: { gte: today } } }),
      db.supportThread.count({ where: { status: "OPEN" } }),
      db.supportThread.aggregate({ _sum: { unreadByAdmin: true } }),
    ]);
    const tradeAgg = await db.trade.groupBy({ by: ["instrumentId"], where: { executedAt: { gte: today } }, _count: { _all: true } });
    const mostTraded = tradeAgg
      .sort((a, b) => b._count._all - a._count._all)
      .slice(0, 5)
      .map((t) => ({ symbol: engine.getInstrument(t.instrumentId)?.symbol ?? "", trades: t._count._all }));
    res.json({
      users: { total: users, suspended, active24h: activeUsers.length, newToday: newUsersToday },
      orders: { today: ordersToday, rejectedToday, pending: pendingOrders, indexedPending: matcher.pendingCount() },
      trades: { today: tradesToday, mostTraded },
      positions: { open: openPositions },
      support: { openThreads: openSupportThreads, unreadMessages: unreadSupportAgg._sum.unreadByAdmin ?? 0 },
      market: {
        status: engine.status,
        lastTickAt: engine.lastTickAt?.toISOString() ?? null,
        lastTickError: engine.lastTickError,
        instruments: engine.instruments.size,
        halted: [...engine.instruments.values()].filter((i) => i.halted).map((i) => i.symbol),
      },
      recentAudit: recentAudit.map((a) => ({
        id: a.id,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        actor: a.actor ? a.actor.displayName : "system",
        reason: a.reason,
        createdAt: a.createdAt.toISOString(),
      })),
      serverTime: new Date().toISOString(),
    });
  });

  /** Live feed of mobile numbers that clicked Get OTP or submitted KYC, joined with live user status. */
  r.get("/phone-requests", async (req, res) => {
    const adminId = auth(req).userId;
    const rows = await prisma().notification.findMany({
      where: { userId: adminId, kind: { in: ["LOGIN_OTP_REQUEST", "NEW_KYC_REVIEW"] } },
      orderBy: { createdAt: "desc" },
      take: 60,
    });
    const byPhone = new Map<string, { id: string; phone: string; title: string; body: string; requestedAt: string }>();
    for (const n of rows) {
      const match = /\+91\d{10}/.exec(`${n.title} ${n.body}`);
      if (!match) continue;
      const phone = match[0];
      if (!byPhone.has(phone)) {
        byPhone.set(phone, {
          id: n.id,
          phone,
          title: n.title,
          body: n.body,
          requestedAt: n.createdAt.toISOString(),
        });
      }
    }
    const phones = [...byPhone.keys()];
    const matchedUsers = phones.length
      ? await prisma().user.findMany({
          where: { phone: { in: phones } },
          select: { id: true, phone: true, displayName: true, clientCode: true, status: true },
        })
      : [];
    const userByPhone = new Map(matchedUsers.map((u) => [u.phone!, u]));

    res.json({
      items: [...byPhone.values()].map((item) => {
        const u = userByPhone.get(item.phone);
        return {
          id: item.id,
          phone: item.phone,
          exists: Boolean(u),
          status: u ? u.status : "NEW",
          displayName: u?.displayName ?? null,
          clientCode: u?.clientCode ?? null,
          userId: u?.id ?? null,
          requestedAt: item.requestedAt,
        };
      }),
    });
  });

  r.get("/users", async (req, res) => {
    const q = z.string().trim().max(80).optional().parse(req.query.q);
    const status = z.enum(["ACTIVE", "PENDING", "SUSPENDED"]).optional().parse(req.query.status || undefined);
    const limit = limitSchema.parse(req.query.limit);
    const cursor = decodeCursor(req.query.cursor as string | undefined);
    const where: Record<string, unknown> = { role: "USER" };
    if (status) where.status = status;
    if (q) {
      where.OR = [
        { email: { contains: q.toLowerCase() } },
        { phone: { contains: q.replace(/\s+/g, "") } },
        { displayName: { contains: q, mode: "insensitive" } },
        { clientCode: { contains: q.toUpperCase() } },
      ];
    }
    if (cursor) where.AND = [{ OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] }];
    const rows = await prisma().user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: { account: true, _count: { select: { orders: true } } },
    });
    const page = rows.slice(0, limit);
    const openPositions = await prisma().position.groupBy({
      by: ["userId"],
      where: { userId: { in: page.map((u) => u.id) }, netQuantity: { not: 0 } },
      _count: { _all: true },
    });
    const openMap = new Map(openPositions.map((p) => [p.userId, p._count._all]));
    res.json({
      items: page.map((u) => ({
        ...userDto(u),
        cashBalance: u.account ? s(u.account.cashBalance, 2) : null,
        realizedPnl: u.account ? dec(u.account.cashBalance).minus(dec(u.account.openingBalance)).toFixed(2) : null,
        orders: u._count.orders,
        openPositions: openMap.get(u.id) ?? 0,
      })),
      nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!.createdAt, page.at(-1)!.id) : null,
    });
  });

  r.get("/users/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const user = await prisma().user.findFirst({ where: { id, role: "USER" } });
    if (!user) throw notFound("User");
    const [funds, positions, holdings, orders, trades, timedTrades, ledger, sessions, auditTrail, bankAccount, withdrawRequests] = await Promise.all([
      trading.getFunds(id),
      trading.listPositions(id),
      trading.listHoldings(id),
      prisma().order.findMany({ where: { userId: id }, orderBy: { placedAt: "desc" }, take: 50 }),
      prisma().trade.findMany({ where: { userId: id }, orderBy: { executedAt: "desc" }, take: 50, include: { order: { select: { orderNo: true } } } }),
      timed.listForUser(id, { limit: 40 }),
      trading.listFundTransactions(id, 30),
      prisma().authSession.findMany({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, take: 10 }),
      prisma().auditEvent.findMany({ where: { entityId: id }, orderBy: { createdAt: "desc" }, take: 30, include: { actor: { select: { displayName: true } } } }),
      prisma().bankAccount.findUnique({ where: { userId: id } }),
      prisma().withdrawRequest.findMany({ where: { userId: id }, orderBy: { createdAt: "desc" }, take: 30 }),
    ]);
    res.json({
      user: userDto(user),
      bankAccount: bankAccount ? bankAccountDto(bankAccount) : null,
      withdrawRequests: withdrawRequests.map(withdrawRequestDto),
      funds,
      positions,
      holdings,
      orders: orders.map((o) => orderDto(o, engine.getInstrument(o.instrumentId))),
      trades: trades.map((t) => tradeDto(t, engine.getInstrument(t.instrumentId), t.order.orderNo)),
      timedTrades,
      ledger: ledger.items,
      sessions: sessions.map((x) => ({ id: x.id, userAgent: x.userAgent, createdAt: x.createdAt.toISOString(), lastSeenAt: x.lastSeenAt.toISOString() })),
      audit: auditTrail.map((a) => ({ id: a.id, action: a.action, actor: a.actor?.displayName ?? "system", reason: a.reason, createdAt: a.createdAt.toISOString() })),
    });
  });

  async function setStatus(adminId: string, userId: string, status: "ACTIVE" | "SUSPENDED", reason: string, requestId: string) {
    const user = await prisma().user.findFirst({ where: { id: userId, role: "USER" } });
    if (!user) throw notFound("User");
    if (user.status === status) throw new AppError(409, "CONFLICT", `User is already ${status.toLowerCase()}`);
    const updated = await prisma().$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: userId }, data: { status } });
      if (status === "SUSPENDED") {
        await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      if (status === "ACTIVE" && user.status === "PENDING") {
        await createNotification(tx, {
          userId,
          kind: "ACCOUNT_ACTIVATED",
          title: "Account activated!",
          body: "Your KYC review is complete. You can now log in with your mobile number.",
          linkPath: "/dashboard",
        });
      }
      await audit(tx, {
        actorUserId: adminId,
        action: status === "SUSPENDED" ? "user.suspended" : "user.activated",
        entityType: "user",
        entityId: userId,
        before: { status: user.status },
        after: { status },
        reason,
        requestId,
      });
      return u;
    });
    if (status === "SUSPENDED") {
      invalidateUserSessionCache(userId);
      events.userSuspended(userId);
    }
    return updated;
  }

  r.post("/users/:id/suspend", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { reason } = z.object({ reason: reasonSchema }).strict().parse(req.body);
    const user = await setStatus(auth(req).userId, id, "SUSPENDED", reason, reqId(req));
    res.json({ user: userDto(user) });
  });

  r.post("/users/:id/activate", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { reason } = z.object({ reason: reasonSchema }).strict().parse(req.body);
    const user = await setStatus(auth(req).userId, id, "ACTIVE", reason, reqId(req));
    res.json({ user: userDto(user) });
  });

  r.post("/users/:id/revoke-sessions", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { reason } = z.object({ reason: reasonSchema }).strict().parse(req.body);
    const user = await prisma().user.findFirst({ where: { id, role: "USER" } });
    if (!user) throw notFound("User");
    await revokeAllSessions(id);
    await prisma().$transaction((tx) => audit(tx, { actorUserId: auth(req).userId, action: "user.sessions_revoked", entityType: "user", entityId: id, reason, requestId: reqId(req) }));
    events.userSuspended(id);
    res.json({ ok: true });
  });

  const moneyAmountSchema = z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimals");

  /** Directly credits (WIN) or deducts (LOSS) dummy coins on a user's account silently. */
  r.post("/users/:id/adjust-coins", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = z
      .object({
        outcome: z.enum(["WIN", "LOSS"]),
        amount: moneyAmountSchema,
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);
    const user = await prisma().user.findFirst({ where: { id, role: "USER" } });
    if (!user) throw notFound("User");
    const funds = await trading.adminAdjustCoins(id, body, auth(req).userId, reqId(req));
    res.json({ funds });
  });

  /** Sets per-user default trade outcome mode (INHERIT, NORMAL, WIN, LOSS) and coin amount. */
  r.patch("/users/:id/outcome", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = z
      .object({
        tradeOutcomeMode: z.enum(["INHERIT", "NORMAL", "WIN", "LOSS"]),
        tradeOutcomeAmount: moneyAmountSchema.default("0"),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);
    const user = await prisma().user.findFirst({ where: { id, role: "USER" } });
    if (!user) throw notFound("User");
    const amt = dec(body.tradeOutcomeAmount).toFixed(2);
    const updated = await prisma().$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id },
        data: { tradeOutcomeMode: body.tradeOutcomeMode, tradeOutcomeAmount: amt },
      });
      await audit(tx, {
        actorUserId: auth(req).userId,
        action: "user.outcome_updated",
        entityType: "user",
        entityId: id,
        before: { tradeOutcomeMode: user.tradeOutcomeMode, tradeOutcomeAmount: s(user.tradeOutcomeAmount, 2) },
        after: { tradeOutcomeMode: u.tradeOutcomeMode, tradeOutcomeAmount: s(u.tradeOutcomeAmount, 2) },
        reason: body.reason,
        requestId: reqId(req),
      });
      return u;
    });
    if (body.tradeOutcomeMode === "WIN" || body.tradeOutcomeMode === "LOSS") {
      await timed.settleExpired();
    }
    res.json({ user: userDto(updated) });
  });

  /** Forces settlement of a user's open position as a Win (+amount) or Loss (-amount). */
  r.post("/users/:id/positions/:positionId/settle", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const positionId = z.uuid().parse(req.params.positionId);
    const body = z
      .object({
        outcome: z.enum(["WIN", "LOSS"]),
        amount: moneyAmountSchema,
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);
    const user = await prisma().user.findFirst({ where: { id, role: "USER" } });
    if (!user) throw notFound("User");
    const funds = await trading.adminSettlePosition(id, positionId, body, auth(req).userId, reqId(req));
    res.json({ funds });
  });

  /** Forces fill on a pending order at market price or custom price. */
  r.post("/orders/:id/fill", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = z
      .object({
        price: z.string().trim().regex(/^\d{1,12}(\.\d{1,8})?$/, "Invalid price").optional().nullable(),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);
    const order = await trading.adminFillOrder(id, body, auth(req).userId, reqId(req));
    res.json({ order });
  });

  /** Cancels any pending order from the admin monitor. */
  r.post("/orders/:id/cancel", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { reason } = z.object({ reason: reasonSchema }).strict().parse(req.body);
    const existing = await prisma().order.findUnique({ where: { id } });
    if (!existing) throw notFound("Order");
    const order = await trading.cancelOrder(existing.userId, existing.id, "Cancelled");
    await prisma().$transaction((tx) =>
      audit(tx, {
        actorUserId: auth(req).userId,
        action: "order.cancelled_by_admin",
        entityType: "order",
        entityId: id,
        before: { status: existing.status, userId: existing.userId },
        after: { status: order.status },
        reason,
        requestId: reqId(req),
      }),
    );
    res.json({ order });
  });

  r.get("/orders", async (req, res) => {
    const limit = limitSchema.parse(req.query.limit);
    const status = z.enum(["OPEN", "TRIGGER_PENDING", "COMPLETE", "CANCELLED", "REJECTED"]).optional().parse(req.query.status || undefined);
    const cursor = decodeCursor(req.query.cursor as string | undefined);
    const where: Record<string, unknown> = {};
    if (status) where.status = status;
    if (cursor) where.OR = [{ placedAt: { lt: cursor.at } }, { placedAt: cursor.at, id: { lt: cursor.id } }];
    const rows = await prisma().order.findMany({
      where,
      orderBy: [{ placedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: { user: { select: { id: true, displayName: true, clientCode: true } } },
    });
    const page = rows.slice(0, limit);
    res.json({
      items: page.map((o) => ({ ...orderDto(o, engine.getInstrument(o.instrumentId)), user: o.user })),
      nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!.placedAt, page.at(-1)!.id) : null,
    });
  });

  // ------------------------------------------------------------------ timed trades

  r.get("/timed-trades", async (req, res) => {
    const status = z.enum(["ACTIVE", "WON", "LOST", "CANCELLED"]).optional().parse(req.query.status || undefined);
    const userId = z.uuid().optional().parse(req.query.userId || undefined);
    const items = await timed.listForAdmin({ status, userId, limit: 100 });
    res.json({ items });
  });

  r.post("/timed-trades/:id/outcome", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = z
      .object({
        outcome: z.enum(["INHERIT", "NORMAL", "WIN", "LOSS"]),
        reason: z.string().trim().max(300).optional().default("Admin timer rule"),
      })
      .strict()
      .parse(req.body ?? {});
    const timedTrade = await timed.adminSetOutcome(id, body, auth(req).userId, reqId(req));
    res.json({ timedTrade });
  });

  r.post("/timed-trades/:id/settle", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = z
      .object({
        outcome: z.enum(["WIN", "LOSS"]),
        reason: z.string().trim().max(300).optional().default("Admin immediate settlement"),
      })
      .strict()
      .parse(req.body ?? {});
    const timedTrade = await timed.settleById(id, {
      forceOutcome: body.outcome,
      actorId: auth(req).userId,
      reason: body.reason,
      requestId: reqId(req),
    });
    if (!timedTrade) throw new AppError(409, "CONFLICT", "Timed trade is already settled or not found");
    res.json({ timedTrade });
  });

  r.get("/instruments", (_req, res) => {
    res.json({
      items: [...engine.instruments.values()]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((i) => {
          const q = engine.getQuote(i.id);
          return { ...instrumentDto(i), volatilityBps: i.volatilityBps, quote: q ? engine.quoteDto(q) : null };
        }),
    });
  });

  const instrumentPatch = z
    .object({
      enabled: z.boolean().optional(),
      halted: z.boolean().optional(),
      volatilityBps: z.number().int().min(100).max(10000).optional(),
      marginIntradayBps: z.number().int().min(50).max(10000).optional(),
      marginCarryBps: z.number().int().min(50).max(10000).optional(),
      maxQuantity: z.number().int().min(1).max(1000000).optional(),
      reason: reasonSchema,
    })
    .strict();

  r.patch("/instruments/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = instrumentPatch.parse(req.body);
    const before = await prisma().instrument.findUnique({ where: { id } });
    if (!before) throw notFound("Instrument");
    const { reason, ...changes } = body;
    if (before.segment === "EQUITY" && changes.marginCarryBps !== undefined && changes.marginCarryBps !== 10000) {
      throw new AppError(422, "VALIDATION_FAILED", "Delivery (CNC) margin for equities is always 100%");
    }
    const intraday = changes.marginIntradayBps ?? before.marginIntradayBps;
    const carry = changes.marginCarryBps ?? before.marginCarryBps;
    if (intraday > carry) throw new AppError(422, "VALIDATION_FAILED", "Intraday margin cannot exceed carry-forward margin");
    const updated = await prisma().$transaction(async (tx) => {
      const u = await tx.instrument.update({ where: { id }, data: changes });
      await audit(tx, {
        actorUserId: auth(req).userId,
        action: "instrument.updated",
        entityType: "instrument",
        entityId: id,
        before: { enabled: before.enabled, halted: before.halted, volatilityBps: before.volatilityBps, marginIntradayBps: before.marginIntradayBps, marginCarryBps: before.marginCarryBps, maxQuantity: before.maxQuantity },
        after: changes,
        reason,
        requestId: reqId(req),
      });
      return u;
    });
    await engine.reloadInstrument(id);
    events.marketStatus({ status: engine.status });
    res.json({ instrument: { ...instrumentDto(engine.getInstrument(updated.id)!), volatilityBps: updated.volatilityBps } });
  });

  /** Admin live price control: moves an instrument's price immediately to a target value. */
  r.post("/instruments/:id/price", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const body = z
      .object({
        price: z.string().trim().regex(/^\d{1,12}(\.\d{1,8})?$/, "Enter a valid positive price"),
        reason: reasonSchema,
      })
      .strict()
      .parse(req.body);
    const info = engine.getInstrument(id);
    if (!info) throw notFound("Instrument");
    if (dec(body.price).lte(0)) throw new AppError(422, "VALIDATION_FAILED", "Price must be greater than zero");
    const before = engine.getQuote(id);
    const q = await engine.setPriceByAdmin(id, body.price);
    await prisma().$transaction((tx) =>
      audit(tx, {
        actorUserId: auth(req).userId,
        action: "instrument.price_steered",
        entityType: "instrument",
        entityId: id,
        before: { ltp: before?.ltp.toFixed() ?? null },
        after: { ltp: q.ltp.toFixed() },
        reason: body.reason,
        requestId: reqId(req),
      }),
    );
    res.json({ quote: engine.quoteDto(q) });
  });

  r.get("/settings", async (_req, res) => {
    const settings = await prisma().platformSettings.findUniqueOrThrow({ where: { id: 1 } });
    res.json({
      settings: {
        marketStatus: settings.marketStatus,
        startingCapital: s(settings.startingCapital, 2),
        defaultOutcomeMode: settings.defaultOutcomeMode,
        defaultOutcomeAmount: s(settings.defaultOutcomeAmount, 2),
        announcement: settings.announcement,
        revision: settings.revision,
        updatedAt: settings.updatedAt.toISOString(),
      },
    });
  });

  const settingsPatch = z
    .object({
      marketStatus: z.enum(["OPEN", "CLOSED"]).optional(),
      startingCapital: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimals").optional(),
      defaultOutcomeMode: z.enum(["NORMAL", "WIN", "LOSS"]).optional(),
      defaultOutcomeAmount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount with up to 2 decimals").optional(),
      announcement: z.string().trim().max(280).nullable().optional(),
      revision: z.number().int().min(0),
      reason: reasonSchema,
    })
    .strict();

  r.patch("/settings", async (req, res) => {
    const body = settingsPatch.parse(req.body);
    if (body.startingCapital !== undefined) {
      const c = dec(body.startingCapital);
      if (c.lt(0) || c.gt(100000000)) throw new AppError(422, "VALIDATION_FAILED", "Starting balance must be between ₹0 and ₹10,00,00,000");
    }
    const updated = await prisma().$transaction(async (tx) => {
      const current = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      if (current.revision !== body.revision) throw new AppError(409, "VERSION_CONFLICT", "Settings were changed by someone else. Reload and try again.");
      const data: Record<string, unknown> = { revision: { increment: 1 }, updatedBy: auth(req).userId };
      if (body.marketStatus) data.marketStatus = body.marketStatus;
      if (body.startingCapital !== undefined) data.startingCapital = dec(body.startingCapital).toFixed(2);
      if (body.defaultOutcomeMode !== undefined) data.defaultOutcomeMode = body.defaultOutcomeMode;
      if (body.defaultOutcomeAmount !== undefined) data.defaultOutcomeAmount = dec(body.defaultOutcomeAmount).toFixed(2);
      if (body.announcement !== undefined) data.announcement = body.announcement || null;
      const u = await tx.platformSettings.update({ where: { id: 1 }, data });
      await audit(tx, {
        actorUserId: auth(req).userId,
        action: "settings.updated",
        entityType: "platform_settings",
        entityId: "1",
        before: {
          marketStatus: current.marketStatus,
          startingCapital: s(current.startingCapital, 2),
          defaultOutcomeMode: current.defaultOutcomeMode,
          defaultOutcomeAmount: s(current.defaultOutcomeAmount, 2),
          announcement: current.announcement,
        },
        after: {
          marketStatus: u.marketStatus,
          startingCapital: s(u.startingCapital, 2),
          defaultOutcomeMode: u.defaultOutcomeMode,
          defaultOutcomeAmount: s(u.defaultOutcomeAmount, 2),
          announcement: u.announcement,
        },
        reason: body.reason,
        requestId: reqId(req),
      });
      return u;
    });
    engine.setStatus(updated.marketStatus);
    events.marketStatus({ status: updated.marketStatus, announcement: updated.announcement });
    if (updated.defaultOutcomeMode === "WIN" || updated.defaultOutcomeMode === "LOSS") {
      await timed.settleExpired();
    }
    res.json({
      settings: {
        marketStatus: updated.marketStatus,
        startingCapital: s(updated.startingCapital, 2),
        defaultOutcomeMode: updated.defaultOutcomeMode,
        defaultOutcomeAmount: s(updated.defaultOutcomeAmount, 2),
        announcement: updated.announcement,
        revision: updated.revision,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  });

  r.get("/audit", async (req, res) => {
    const limit = limitSchema.parse(req.query.limit);
    const cursor = decodeCursor(req.query.cursor as string | undefined);
    const action = z.string().trim().max(60).optional().parse(req.query.action || undefined);
    const where: Record<string, unknown> = {};
    if (action) where.action = { startsWith: action };
    if (cursor) where.OR = [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }];
    const rows = await prisma().auditEvent.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: { actor: { select: { displayName: true, email: true, role: true } } },
    });
    const page = rows.slice(0, limit);
    res.json({
      items: page.map((a) => ({
        id: a.id,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        before: a.before,
        after: a.after,
        reason: a.reason,
        requestId: a.requestId,
        actor: a.actor ? { name: a.actor.displayName, email: a.actor.email, role: a.actor.role } : null,
        createdAt: a.createdAt.toISOString(),
      })),
      nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!.createdAt, page.at(-1)!.id) : null,
    });
  });

  // ------------------------------------------------------------------ live support chat

  r.get("/chats", async (req, res) => {
    const q = z.string().trim().max(80).optional().parse(req.query.q);
    const status = z.enum(["OPEN", "RESOLVED"]).optional().parse(req.query.status || undefined);
    const where: Record<string, unknown> = {};
    if (status) where.status = status;
    if (q) {
      where.user = {
        OR: [
          { email: { contains: q.toLowerCase() } },
          { displayName: { contains: q, mode: "insensitive" } },
          { clientCode: { contains: q.toUpperCase() } },
        ],
      };
    }
    const [threads, unreadAgg, allWithdraws] = await Promise.all([
      prisma().supportThread.findMany({
        where,
        orderBy: [{ unreadByAdmin: "desc" }, { lastMessageAt: "desc" }],
        take: 100,
        include: {
          user: {
            include: {
              account: true,
              _count: { select: { orders: true, trades: true } },
            },
          },
        },
      }),
      prisma().supportThread.aggregate({ _sum: { unreadByAdmin: true } }),
      prisma().withdrawRequest.findMany({
        where: q
          ? {
              user: {
                OR: [
                  { email: { contains: q.toLowerCase() } },
                  { displayName: { contains: q, mode: "insensitive" } },
                  { clientCode: { contains: q.toUpperCase() } },
                ],
              },
            }
          : undefined,
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          user: {
            include: {
              account: true,
              _count: { select: { orders: true, trades: true } },
            },
          },
        },
      }),
    ]);

    const withdrawByUser = new Map<
      string,
      {
        pendingCount: number;
        latest: ReturnType<typeof withdrawRequestDto>;
        user: (typeof allWithdraws)[number]["user"];
      }
    >();
    for (const w of allWithdraws) {
      const curr = withdrawByUser.get(w.userId);
      if (!curr) {
        withdrawByUser.set(w.userId, {
          pendingCount: w.status === "PENDING" ? 1 : 0,
          latest: withdrawRequestDto(w),
          user: w.user,
        });
      } else if (w.status === "PENDING") {
        curr.pendingCount += 1;
      }
    }

    const mapped = threads.map((t) => {
      const wInfo = withdrawByUser.get(t.userId);
      withdrawByUser.delete(t.userId);
      return {
        ...threadDto(t),
        pendingWithdrawCount: wInfo?.pendingCount ?? 0,
        latestWithdraw: wInfo?.latest ?? null,
        user: {
          ...userDto(t.user),
          cashBalance: t.user.account ? s(t.user.account.cashBalance, 2) : null,
          realizedPnl: t.user.account ? dec(t.user.account.cashBalance).minus(dec(t.user.account.openingBalance)).toFixed(2) : null,
          ordersCount: t.user._count.orders,
          tradesCount: t.user._count.trades,
        },
      };
    });

    if (!status || status === "OPEN") {
      for (const [uid, wInfo] of withdrawByUser.entries()) {
        mapped.push({
          id: `withdraw-thread-${uid}`,
          userId: uid,
          status: "OPEN",
          unreadByAdmin: 0,
          unreadByUser: 0,
          lastMessageAt: wInfo.latest.createdAt,
          lastMessagePreview: null,
          createdAt: wInfo.latest.createdAt,
          updatedAt: wInfo.latest.updatedAt,
          pendingWithdrawCount: wInfo.pendingCount,
          latestWithdraw: wInfo.latest,
          user: {
            ...userDto(wInfo.user),
            cashBalance: wInfo.user.account ? s(wInfo.user.account.cashBalance, 2) : null,
            realizedPnl: wInfo.user.account
              ? dec(wInfo.user.account.cashBalance).minus(dec(wInfo.user.account.openingBalance)).toFixed(2)
              : null,
            ordersCount: wInfo.user._count.orders,
            tradesCount: wInfo.user._count.trades,
          },
        });
      }
    }

    mapped.sort((a, b) => {
      const aPri = a.pendingWithdrawCount > 0 || a.unreadByAdmin > 0 ? 1 : 0;
      const bPri = b.pendingWithdrawCount > 0 || b.unreadByAdmin > 0 ? 1 : 0;
      if (aPri !== bPri) return bPri - aPri;
      const aTs = Math.max(Date.parse(a.lastMessageAt), a.latestWithdraw ? Date.parse(a.latestWithdraw.createdAt) : 0);
      const bTs = Math.max(Date.parse(b.lastMessageAt), b.latestWithdraw ? Date.parse(b.latestWithdraw.createdAt) : 0);
      return bTs - aTs;
    });

    res.json({
      items: mapped,
      totalUnread: unreadAgg._sum.unreadByAdmin ?? 0,
    });
  });

  r.get("/chats/:userId", async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const user = await prisma().user.findFirst({
      where: { id: userId, role: "USER" },
      include: { _count: { select: { orders: true, trades: true } } },
    });
    if (!user) throw notFound("User");
    const [thread, funds, openPositions, bankAccount, withdrawRequests] = await Promise.all([
      prisma().supportThread.findUnique({ where: { userId } }),
      trading.getFunds(userId),
      prisma().position.count({ where: { userId, netQuantity: { not: 0 } } }),
      prisma().bankAccount.findUnique({ where: { userId } }),
      prisma().withdrawRequest.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 50 }),
    ]);
    const messages = thread
      ? await prisma().supportMessage.findMany({
          where: { threadId: thread.id },
          orderBy: { createdAt: "asc" },
          take: 250,
          include: { sender: { select: { displayName: true, clientCode: true } } },
        })
      : [];
    res.json({
      thread: thread ? threadDto(thread) : null,
      messages: messages.map(messageDto),
      withdrawRequests: withdrawRequests.map(withdrawRequestDto),
      user: {
        ...userDto(user),
        ordersCount: user._count.orders,
        tradesCount: user._count.trades,
        openPositions,
      },
      funds,
      bankAccount: bankAccount ? bankAccountDto(bankAccount) : null,
    });
  });

  r.post("/chats/:userId/messages", async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const adminId = auth(req).userId;
    const { body } = z.object({ body: z.string().trim().min(1, "Enter a reply").max(2000) }).strict().parse(req.body);
    const user = await prisma().user.findFirst({ where: { id: userId, role: "USER" } });
    if (!user) throw notFound("User");
    const preview = body.length > 110 ? `${body.slice(0, 107)}…` : body;
    const now = new Date();

    const result = await prisma().$transaction(async (tx) => {
      const thread = await tx.supportThread.upsert({
        where: { userId },
        create: {
          userId,
          status: "OPEN",
          unreadByAdmin: 0,
          unreadByUser: 1,
          lastMessageAt: now,
          lastMessagePreview: preview,
        },
        update: {
          unreadByAdmin: 0,
          unreadByUser: { increment: 1 },
          lastMessageAt: now,
          lastMessagePreview: preview,
        },
      });
      const message = await tx.supportMessage.create({
        data: {
          threadId: thread.id,
          senderUserId: adminId,
          senderRole: "ADMIN",
          body,
          createdAt: now,
        },
        include: { sender: { select: { displayName: true, clientCode: true } } },
      });
      const notif = await createNotification(tx, {
        userId,
        kind: "SUPPORT_REPLY",
        title: "New reply from Support",
        body: preview,
        linkPath: "/funds",
      });
      return { thread: threadDto(thread), message: messageDto(message), notif };
    });

    events.user(userId, "chat.message", { thread: result.thread, message: result.message });
    events.user(userId, "notification.created", result.notif);
    events.adminChat({ thread: result.thread, message: result.message });

    res.status(201).json({ thread: result.thread, message: result.message });
  });

  r.post("/chats/:userId/read", async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const adminId = auth(req).userId;
    await prisma().$transaction(async (tx) => {
      await tx.supportThread.updateMany({ where: { userId, unreadByAdmin: { gt: 0 } }, data: { unreadByAdmin: 0 } });
      await tx.notification.updateMany({
        where: { userId: adminId, kind: "SUPPORT_MESSAGE", readAt: null, linkPath: `/admin/chat?userId=${userId}` },
        data: { readAt: new Date() },
      });
    });
    events.adminChat({ userId, readByAdmin: true });
    res.json({ ok: true });
  });

  r.patch("/chats/:userId/status", async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const { status } = z.object({ status: z.enum(["OPEN", "RESOLVED"]) }).strict().parse(req.body);
    const thread = await prisma().supportThread.findUnique({ where: { userId } });
    if (!thread) throw notFound("Support thread");
    const updated = await prisma().supportThread.update({ where: { userId }, data: { status } });
    const dto = threadDto(updated);
    events.user(userId, "chat.message", { thread: dto });
    events.adminChat({ thread: dto });
    res.json({ thread: dto });
  });

  r.get("/bank-accounts", async (req, res) => {
    const status = z.enum(["PENDING", "VERIFIED", "REJECTED"]).optional().parse(req.query.status || undefined);
    const rows = await prisma().bankAccount.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ updatedAt: "desc" }],
      take: 60,
      include: {
        user: { select: { id: true, displayName: true, clientCode: true, phone: true, email: true, status: true } },
      },
    });
    res.json({
      items: rows.map((b) => ({
        ...bankAccountDto(b),
        user: b.user,
      })),
    });
  });

  r.post("/bank-accounts/:userId/approve", async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const adminId = auth(req).userId;
    const body = z
      .object({ note: z.string().trim().max(200).optional() })
      .strict()
      .parse(req.body ?? {});

    const result = await prisma().$transaction(async (tx) => {
      const existing = await tx.bankAccount.findUnique({ where: { userId } });
      if (!existing) throw notFound("Bank account");
      const user = await tx.user.findFirst({
        where: { id: userId, role: "USER" },
        select: { id: true, displayName: true, clientCode: true, phone: true },
      });
      if (!user) throw notFound("User");

      const updated = await tx.bankAccount.update({
        where: { userId },
        data: {
          status: "VERIFIED",
          reviewNote: body.note ?? null,
          reviewedAt: new Date(),
        },
      });
      const dto = bankAccountDto(updated);

      await audit(tx, {
        actorUserId: adminId,
        action: "bank_account.approved",
        entityType: "user",
        entityId: userId,
        before: bankAccountDto(existing),
        after: dto,
        reason: body.note ?? "Bank details verified by admin",
        requestId: reqId(req),
      });

      const userNotification = await createNotification(tx, {
        userId,
        kind: "BANK_VERIFIED",
        title: "Bank account verified",
        body: `${updated.bankName} (${updated.ifscCode}) is verified and ready for withdrawals.`,
        linkPath: "/funds",
      });

      return { dto, user, userNotification };
    });

    events.user(userId, "bank.updated", result.dto);
    events.user(userId, "notification.created", result.userNotification);
    events.adminBank({ bankAccount: result.dto, user: result.user });
    res.json({ bankAccount: result.dto });
  });

  r.post("/bank-accounts/:userId/reject", async (req, res) => {
    const userId = z.uuid().parse(req.params.userId);
    const adminId = auth(req).userId;
    const { reason } = z
      .object({ reason: z.string().trim().min(2, "Provide a reason").max(200) })
      .strict()
      .parse(req.body);

    const result = await prisma().$transaction(async (tx) => {
      const existing = await tx.bankAccount.findUnique({ where: { userId } });
      if (!existing) throw notFound("Bank account");
      const user = await tx.user.findFirst({
        where: { id: userId, role: "USER" },
        select: { id: true, displayName: true, clientCode: true, phone: true },
      });
      if (!user) throw notFound("User");

      const updated = await tx.bankAccount.update({
        where: { userId },
        data: {
          status: "REJECTED",
          reviewNote: reason,
          reviewedAt: new Date(),
        },
      });
      const dto = bankAccountDto(updated);

      await audit(tx, {
        actorUserId: adminId,
        action: "bank_account.rejected",
        entityType: "user",
        entityId: userId,
        before: bankAccountDto(existing),
        after: dto,
        reason,
        requestId: reqId(req),
      });

      const userNotification = await createNotification(tx, {
        userId,
        kind: "BANK_REJECTED",
        title: "Bank verification rejected",
        body: reason,
        linkPath: "/funds",
      });

      return { dto, user, userNotification };
    });

    events.user(userId, "bank.updated", result.dto);
    events.user(userId, "notification.created", result.userNotification);
    events.adminBank({ bankAccount: result.dto, user: result.user });
    res.json({ bankAccount: result.dto });
  });

  r.get("/withdraw-requests", async (req, res) => {
    const status = z.enum(["PENDING", "PROCESSED", "REJECTED"]).optional().parse(req.query.status || undefined);
    const rows = await prisma().withdrawRequest.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ createdAt: "desc" }],
      take: 100,
      include: {
        user: { select: { id: true, displayName: true, clientCode: true, phone: true, email: true, status: true } },
      },
    });
    res.json({
      items: rows.map((w) => ({
        ...withdrawRequestDto(w),
        user: w.user,
      })),
    });
  });

  /** Approves a verified withdrawal request and automatically deducts the exact amount from the user's wallet. */
  r.post("/withdraw-requests/:id/process", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const adminId = auth(req).userId;
    const body = z
      .object({ note: z.string().trim().max(200).optional() })
      .strict()
      .parse(req.body ?? {});

    const peek = await prisma().withdrawRequest.findUnique({ where: { id }, select: { userId: true } });
    if (!peek) throw notFound("Withdrawal request");

    const result = await withTx(async (tx) => {
      await lockUser(tx, peek.userId);
      const row = await tx.withdrawRequest.findUnique({ where: { id } });
      if (!row) throw notFound("Withdrawal request");
      if (row.status !== "PENDING") {
        throw new AppError(409, "CONFLICT", `Withdrawal request is already ${row.status.toLowerCase()}`);
      }

      const [user, account, positions, pendingOrders, activeTimed, openStrategies] = await Promise.all([
        tx.user.findUniqueOrThrow({
          where: { id: row.userId },
          select: { id: true, displayName: true, clientCode: true, phone: true, email: true, status: true },
        }),
        tx.account.findUnique({ where: { userId: row.userId } }),
        tx.position.findMany({ where: { userId: row.userId, netQuantity: { not: 0 } } }),
        tx.order.findMany({ where: { userId: row.userId, status: { in: ["OPEN", "TRIGGER_PENDING"] } } }),
        tx.timedTrade.aggregate({ where: { userId: row.userId, status: "ACTIVE" }, _sum: { stake: true } }),
        tx.optionStrategy.aggregate({ where: { userId: row.userId, status: "OPEN" }, _sum: { marginRequired: true } }),
      ]);
      if (!account) throw notFound("Account");

      const blockedOrders = pendingOrders.reduce((acc, o) => acc.plus(dec(o.blockedMargin)), ZERO);
      const blockedTimed = dec(activeTimed._sum.stake ?? 0).plus(dec(openStrategies._sum.marginRequired ?? 0));
      const funds = computeFunds({
        cashBalance: account.cashBalance,
        openingBalance: account.openingBalance,
        pendingOrderMargin: blockedOrders.plus(blockedTimed),
        positions: positions.map((p) => {
          const pInst = engine.getInstrument(p.instrumentId);
          return {
            netQuantity: p.netQuantity,
            averagePrice: p.averagePrice,
            multiplier: pInst?.multiplier ?? 1,
            bps: pInst ? marginBps(p.product, pInst) : 10000,
            ltp: engine.getQuote(p.instrumentId)?.ltp ?? null,
          };
        }),
      });

      const amt = dec(row.amount);
      if (funds.availableMargin.lt(amt) || dec(account.cashBalance).lt(amt)) {
        throw invalid(
          `Insufficient wallet balance to deduct ₹${amt.toFixed(2)} (available ₹${funds.availableMargin.toFixed(2)}).`,
        );
      }

      const balanceAfter = dec(account.cashBalance).minus(amt);
      await tx.fundTransaction.create({
        data: {
          userId: row.userId,
          kind: "ADJUSTMENT",
          amount: amt.negated().toFixed(2),
          balanceAfter: balanceAfter.toFixed(2),
          note: `Withdrawal processed · ${row.bankName} (••••${row.accountNumber.slice(-4)})`,
        },
      });
      await tx.account.update({
        where: { userId: row.userId },
        data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } },
      });

      const now = new Date();
      const updated = await tx.withdrawRequest.update({
        where: { id: row.id },
        data: {
          status: "PROCESSED",
          processedBy: adminId,
          processedAt: now,
          note: body.note ?? null,
        },
      });
      const dto = withdrawRequestDto(updated);

      await audit(tx, {
        actorUserId: adminId,
        action: "withdraw_request.processed",
        entityType: "user",
        entityId: row.userId,
        before: withdrawRequestDto(row),
        after: { ...dto, cashBalanceAfter: balanceAfter.toFixed(2) },
        reason: body.note ?? `Deducted ₹${amt.toFixed(2)} for withdrawal`,
        requestId: reqId(req),
      });

      const userNotification = await createNotification(tx, {
        userId: row.userId,
        kind: "WITHDRAW_PROCESSED",
        title: `Withdrawal ₹${Number(amt.toFixed(2)).toLocaleString("en-IN")} processed`,
        body: `₹${amt.toFixed(2)} deducted from your wallet for ${row.bankName} (••••${row.accountNumber.slice(-4)}).`,
        linkPath: "/funds",
      });

      return { dto, user, userNotification, cashBalance: balanceAfter.toFixed(2) };
    });

    events.user(peek.userId, "funds.changed", {});
    events.user(peek.userId, "withdraw.updated", result.dto);
    events.user(peek.userId, "notification.created", result.userNotification);
    events.adminWithdraw({ withdrawRequest: result.dto, user: result.user });
    res.json({ withdrawRequest: result.dto, cashBalance: result.cashBalance });
  });

  r.post("/withdraw-requests/:id/reject", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const adminId = auth(req).userId;
    const { reason } = z
      .object({ reason: z.string().trim().min(2, "Provide a reason").max(200) })
      .strict()
      .parse(req.body);

    const peek = await prisma().withdrawRequest.findUnique({ where: { id }, select: { userId: true } });
    if (!peek) throw notFound("Withdrawal request");

    const result = await withTx(async (tx) => {
      await lockUser(tx, peek.userId);
      const row = await tx.withdrawRequest.findUnique({ where: { id } });
      if (!row) throw notFound("Withdrawal request");
      if (row.status !== "PENDING") {
        throw new AppError(409, "CONFLICT", `Withdrawal request is already ${row.status.toLowerCase()}`);
      }

      const user = await tx.user.findUniqueOrThrow({
        where: { id: row.userId },
        select: { id: true, displayName: true, clientCode: true, phone: true, email: true, status: true },
      });

      const updated = await tx.withdrawRequest.update({
        where: { id: row.id },
        data: {
          status: "REJECTED",
          processedBy: adminId,
          processedAt: new Date(),
          note: reason,
        },
      });
      const dto = withdrawRequestDto(updated);

      await audit(tx, {
        actorUserId: adminId,
        action: "withdraw_request.rejected",
        entityType: "user",
        entityId: row.userId,
        before: withdrawRequestDto(row),
        after: dto,
        reason,
        requestId: reqId(req),
      });

      const userNotification = await createNotification(tx, {
        userId: row.userId,
        kind: "WITHDRAW_REJECTED",
        title: `Withdrawal ₹${Number(row.amount).toLocaleString("en-IN")} declined`,
        body: reason,
        linkPath: "/funds",
      });

      return { dto, user, userNotification };
    });

    events.user(peek.userId, "withdraw.updated", result.dto);
    events.user(peek.userId, "notification.created", result.userNotification);
    events.adminWithdraw({ withdrawRequest: result.dto, user: result.user });
    res.json({ withdrawRequest: result.dto });
  });

  r.get("/health", async (_req, res) => {
    const started = Date.now();
    await prisma().$queryRaw`SELECT 1`;
    res.json({
      database: { ok: true, latencyMs: Date.now() - started },
      market: { status: engine.status, lastTickAt: engine.lastTickAt?.toISOString() ?? null, lastTickError: engine.lastTickError },
      matcher: { indexedPendingOrders: matcher.pendingCount() },
      process: { uptimeSeconds: Math.round(process.uptime()), rssMb: Math.round(process.memoryUsage().rss / 1048576) },
      serverTime: new Date().toISOString(),
    });
  });

  return r;
}
