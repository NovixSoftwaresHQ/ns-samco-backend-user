import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import helmet from "helmet";
import { config } from "./config.ts";
import { bootstrapRouter } from "./bootstrap.ts";
import { bankRouter } from "./bank/routes.ts";
import { adminRouter } from "./admin/routes.ts";
import { alertsRouter } from "./alerts/routes.ts";
import type { AlertService } from "./alerts/service.ts";
import { authRouter } from "./auth/routes.ts";
import { authenticate, csrfProtection } from "./auth/middleware.ts";
import { AppError } from "./lib/errors.ts";
import { errorHandler, requestId } from "./lib/http.ts";
import type { MarketEngine } from "./market/engine.ts";
import { marketRouter } from "./market/routes.ts";
import { notificationsRouter } from "./notifications/routes.ts";
import type { OrderMatcher } from "./trading/matcher.ts";
import { tradingRouter } from "./trading/routes.ts";
import type { TradingService } from "./trading/service.ts";
import { timedRouter, type TimedTradeService } from "./trading/timed.ts";
import { gttRouter, type GttService } from "./trading/gtt.ts";
import { guardsRouter } from "./trading/guards.ts";
import { optionsRouter } from "./trading/options.ts";
import { supportRouter } from "./support/routes.ts";
import { watchlistRouter } from "./watchlists/routes.ts";

export interface AppDeps {
  engine: MarketEngine;
  trading: TradingService;
  matcher: OrderMatcher;
  alerts: AlertService;
  timed: TimedTradeService;
  gtt: GttService;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.NODE_ENV === "production" ? 1 : "loopback");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(requestId);
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.get("/healthz", (_req, res) => {
    res.json({ ok: true, marketStatus: deps.engine.status, idle: deps.engine.isDbIdle });
  });

  const api = express.Router();
  api.use((_req, _res, next) => {
    deps.engine.touchActivity();
    next();
  });
  api.use(authenticate);
  api.use(csrfProtection);
  api.use("/auth", authRouter());
  api.use("/market", marketRouter(deps.engine));
  api.use("/admin", adminRouter(deps));
  // Root-mounted routers apply router-level guards to everything that reaches
  // them, so order matters: any-role routes first, then USER-only routes.
  api.use(notificationsRouter());
  api.use(bootstrapRouter(deps));
  api.use(bankRouter(deps.trading));
  api.use(optionsRouter(deps.engine));
  api.use(tradingRouter(deps.trading));
  api.use(timedRouter(deps.timed));
  api.use(gttRouter(deps.gtt));
  api.use(guardsRouter());
  api.use(watchlistRouter(deps.engine));
  api.use(alertsRouter(deps.alerts));
  api.use(supportRouter());
  app.use("/api/v1", api);

  app.use((_req, _res, next) => next(new AppError(404, "NOT_FOUND", "Route not found")));
  app.use(errorHandler);
  return app;
}
