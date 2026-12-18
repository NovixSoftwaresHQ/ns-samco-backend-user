import { createServer, type Server as HttpServer } from "node:http";
import type { Server as IoServer } from "socket.io";
import { AlertService } from "./alerts/service.ts";
import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { prisma, rawPool } from "./db.ts";
import { MarketEngine } from "./market/engine.ts";
import { attachRealtime } from "./realtime/socket.ts";
import { OrderMatcher } from "./trading/matcher.ts";
import { TradingService } from "./trading/service.ts";
import { TimedTradeService } from "./trading/timed.ts";
import { GttService } from "./trading/gtt.ts";
import { GuardService } from "./trading/guards.ts";

export interface Runtime {
  server: HttpServer;
  io: IoServer;
  engine: MarketEngine;
  trading: TradingService;
  matcher: OrderMatcher;
  alerts: AlertService;
  timed: TimedTradeService;
  gtt: GttService;
  guards: GuardService;
  stop: () => Promise<void>;
}

/** Wires the modular monolith: market engine, trading, matcher, alerts, HTTP + Socket.IO. */
export async function startRuntime(options: { port?: number; autoTick?: boolean } = {}): Promise<Runtime> {
  const engine = new MarketEngine(prisma(), rawPool(), config.MARKET_TICK_MS);
  await engine.start({ autoTick: options.autoTick });
  const trading = new TradingService(engine);
  const matcher = new OrderMatcher(engine, trading);
  await matcher.start();
  const alerts = new AlertService(engine);
  await alerts.start();
  const timed = new TimedTradeService(engine);
  timed.start();
  const gtt = new GttService(engine, trading);
  gtt.start();
  const guards = new GuardService(engine, trading);
  guards.start();

  const app = createApp({ engine, trading, matcher, alerts, timed, gtt });
  const server = createServer(app);
  const io = attachRealtime(server, engine);
  engine.setActiveChecker(async () => {
    if (io.engine.clientsCount > 0 || matcher.pendingCount() > 0) return true;
    const db = prisma();
    const [pendingTimed, activeGtt, activeAlerts, guardedUsers] = await Promise.all([
      db.timedTrade.findFirst({ where: { status: "ACTIVE", expiresAt: { gt: new Date(Date.now() - 10_000) } }, select: { id: true } }),
      db.gttOrder.findFirst({ where: { status: "ACTIVE" }, select: { id: true } }),
      db.priceAlert.findFirst({ where: { status: "ACTIVE" }, select: { id: true } }),
      db.user.findFirst({ where: { pnlGuardEnabled: true, role: "USER", status: "ACTIVE" }, select: { id: true } }),
    ]);
    return Boolean(pendingTimed || activeGtt || activeAlerts || guardedUsers);
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? config.API_PORT, resolve));

  return {
    server,
    io,
    engine,
    trading,
    matcher,
    alerts,
    timed,
    gtt,
    guards,
    stop: async () => {
      engine.stop();
      matcher.stop();
      alerts.stop();
      timed.stop();
      gtt.stop();
      guards.stop();
      await io.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
