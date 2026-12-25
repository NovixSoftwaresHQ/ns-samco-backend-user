import { Router } from "express";
import { auth, requireUser } from "./auth/middleware.ts";
import { prisma } from "./db.ts";
import { s } from "./lib/decimal.ts";
import { instrumentDto, type MarketEngine } from "./market/engine.ts";
import { bankAccountDto, withdrawRequestDto } from "./bank/routes.ts";
import { notificationDto } from "./notifications/service.ts";
import type { TradingService } from "./trading/service.ts";
import type { TimedTradeService } from "./trading/timed.ts";

/**
 * Single batched payload for trader terminal startup: replaces 11 separate
 * REST round-trips with one parallel server-side fetch.
 */
export function bootstrapRouter(deps: {
  engine: MarketEngine;
  trading: TradingService;
  timed: TimedTradeService;
}): Router {
  const { engine, trading, timed } = deps;
  const r = Router();

  r.get("/bootstrap", requireUser, async (req, res) => {
    const userId = auth(req).userId;
    const db = prisma();
    const [
      settings,
      funds,
      positions,
      holdings,
      orders,
      timedTrades,
      watchlists,
      notifications,
      unreadNotifications,
      supportThread,
      bankAccount,
      withdrawRequests,
    ] = await Promise.all([
      db.platformSettings.findUnique({ where: { id: 1 } }),
      trading.getFunds(userId),
      trading.listPositions(userId),
      trading.listHoldings(userId),
      trading.listOrders(userId, "today", 200),
      timed.listForUser(userId, { limit: 50 }),
      db.watchlist.findMany({
        where: { userId },
        orderBy: { slot: "asc" },
        include: { items: { orderBy: { sortOrder: "asc" } } },
      }),
      db.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 }),
      db.notification.count({ where: { userId, readAt: null } }),
      db.supportThread.findUnique({ where: { userId }, select: { unreadByUser: true } }),
      db.bankAccount.findUnique({ where: { userId } }),
      db.withdrawRequest.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 }),
    ]);

    const instruments = [...engine.instruments.values()]
      .filter((i) => i.enabled)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(instrumentDto);

    res.json({
      market: {
        instruments,
        quotes: engine.snapshot(),
        platform: {
          marketStatus: engine.status,
          announcement: settings?.announcement ?? null,
          startingCapital: settings ? s(settings.startingCapital, 2) : null,
          dataSource: "SIMULATED",
          serverTime: new Date().toISOString(),
        },
      },
      account: {
        funds,
        positions,
        holdings,
        orders: orders.items,
        timedTrades,
        watchlists: watchlists.map((wl) => ({
          id: wl.id,
          slot: wl.slot,
          name: wl.name,
          items: wl.items
            .filter((it) => engine.getInstrument(it.instrumentId)?.enabled)
            .map((it) => ({
              instrumentId: it.instrumentId,
              symbol: engine.getInstrument(it.instrumentId)?.symbol ?? "",
            })),
        })),
        notifications: notifications.map(notificationDto),
        unread: unreadNotifications,
        unreadChat: supportThread?.unreadByUser ?? 0,
        bankAccount: bankAccount ? bankAccountDto(bankAccount) : null,
        withdrawRequests: withdrawRequests.map(withdrawRequestDto),
      },
    });
  });

  return r;
}
