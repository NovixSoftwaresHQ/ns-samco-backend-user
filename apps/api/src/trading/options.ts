import { Router } from "express";
import { z } from "zod";
import { auth, requireUser } from "../auth/middleware.ts";
import { lockUser, prisma, withTx } from "../db.ts";
import { events } from "../events.ts";
import { dec, money, s } from "../lib/decimal.ts";
import { AppError, invalidOrder, notFound } from "../lib/errors.ts";
import type { MarketEngine } from "../market/engine.ts";
import { createNotification } from "../notifications/service.ts";
import { computeFunds, marginBps } from "./math.ts";

interface StrategyLegInput {
  optionType: "CE" | "PE";
  side: "BUY" | "SELL";
  strike: number;
  ltp: number;
  lots: number;
}

const legSchema = z.object({
  optionType: z.enum(["CE", "PE"]),
  side: z.enum(["BUY", "SELL"]),
  strike: z.number().positive(),
  ltp: z.number().nonnegative(),
  lots: z.number().int().min(1).max(100),
});

const createStrategySchema = z
  .object({
    instrumentId: z.uuid(),
    strategyName: z.string().trim().min(2).max(80),
    outlook: z.enum(["BULLISH", "BEARISH", "VOLATILE", "NEUTRAL", "CUSTOM"]),
    riskLevel: z.enum(["LOW", "HIGH"]).default("LOW"),
    lots: z.number().int().min(1).max(50).default(1),
    marginRequired: z.number().positive(),
    maxProfit: z.number(),
    maxLoss: z.number(),
    legs: z.array(legSchema).min(1).max(6),
  })
  .strict();

function strikeStep(spot: number): number {
  if (spot >= 40000) return 100;
  if (spot >= 15000) return 50;
  if (spot >= 2000) return 20;
  if (spot >= 400) return 10;
  if (spot >= 120) return 5;
  return 0.25;
}

function buildOptionChain(spot: number, decimals: number) {
  const step = strikeStep(spot);
  const atm = Math.round(spot / step) * step;
  const rows = [];
  for (let offset = -4; offset <= 4; offset++) {
    const strike = Number((atm + offset * step).toFixed(decimals > 2 ? 2 : 2));
    const baseTimeVal = Math.max(spot * 0.0085, step * 0.45) * Math.exp(-Math.abs(offset) * 0.28);
    const callIntrinsic = Math.max(0, spot - strike);
    const putIntrinsic = Math.max(0, strike - spot);
    const callLtp = Number((callIntrinsic + baseTimeVal).toFixed(decimals > 2 ? 4 : 2));
    const putLtp = Number((putIntrinsic + baseTimeVal).toFixed(decimals > 2 ? 4 : 2));
    const deltaBase = 0.5 - offset * 0.1;
    const callDelta = Number(Math.max(0.08, Math.min(0.92, deltaBase)).toFixed(2));
    const putDelta = Number((callDelta - 1).toFixed(2));
    rows.push({
      strike,
      isAtm: offset === 0,
      callLtp,
      putLtp,
      callDelta,
      putDelta,
      callOi: Math.round(145000 - Math.abs(offset - 1) * 18000),
      putOi: Math.round(152000 - Math.abs(offset + 1) * 17000),
    });
  }
  return { spot, step, atm, rows };
}

function liveStrategyPnl(legs: StrategyLegInput[], entrySpot: number, liveSpot: number): number {
  const spotMove = liveSpot - entrySpot;
  let total = 0;
  for (const leg of legs) {
    const approxDelta = leg.optionType === "CE" ? (leg.strike <= entrySpot ? 0.6 : 0.38) : leg.strike >= entrySpot ? -0.6 : -0.38;
    const dir = leg.side === "BUY" ? 1 : -1;
    // Lot size scale factor for meaningful rupee P&L
    const lotUnits = entrySpot >= 10000 ? 25 : entrySpot >= 1000 ? 50 : 100;
    total += spotMove * approxDelta * dir * leg.lots * lotUnits;
  }
  return Number(total.toFixed(2));
}

export function optionsRouter(engine: MarketEngine): Router {
  const r = Router();

  /** Public/authenticated simulated Option Chain + Ready-Made Up/Down Strategies around live spot. */
  r.get("/market/option-chain/:symbol", (req, res) => {
    const symbol = decodeURIComponent(req.params.symbol).toUpperCase();
    const inst = [...engine.instruments.values()].find((i) => i.symbol.toUpperCase() === symbol);
    if (!inst) throw notFound("Instrument");
    const q = engine.getQuote(inst.id);
    if (!q) throw notFound("Quote");
    const chain = buildOptionChain(Number(q.ltp.toFixed()), inst.displayDecimals);
    res.json({
      instrument: { id: inst.id, symbol: inst.symbol, name: inst.name, displayDecimals: inst.displayDecimals },
      ...chain,
    });
  });

  const authed = Router();
  authed.use(requireUser);

  authed.get("/options/strategies", async (req, res) => {
    const rows = await prisma().optionStrategy.findMany({
      where: { userId: auth(req).userId },
      orderBy: { openedAt: "desc" },
      take: 40,
    });
    res.json({
      items: rows.map((row) => {
        const legs = row.legsJson as unknown as StrategyLegInput[];
        const q = engine.getQuote(row.instrumentId);
        const entry = Number(row.entrySpot);
        const currentSpot = q ? Number(q.ltp.toFixed()) : entry;
        const livePnl = row.status === "OPEN" ? liveStrategyPnl(legs, entry, currentSpot) : Number(row.pnl);
        return {
          id: row.id,
          instrumentId: row.instrumentId,
          underlyingSymbol: row.underlyingSymbol,
          strategyName: row.strategyName,
          outlook: row.outlook,
          riskLevel: row.riskLevel,
          lots: row.lots,
          entrySpot: s(row.entrySpot, 2),
          exitSpot: row.exitSpot ? s(row.exitSpot, 2) : null,
          marginRequired: s(row.marginRequired, 2),
          maxProfit: s(row.maxProfit, 2),
          maxLoss: s(row.maxLoss, 2),
          legs,
          pnl: livePnl.toFixed(2),
          status: row.status,
          openedAt: row.openedAt.toISOString(),
          closedAt: row.closedAt?.toISOString() ?? null,
        };
      }),
    });
  });

  authed.post("/options/strategies", async (req, res) => {
    const userId = auth(req).userId;
    const input = createStrategySchema.parse(req.body);
    const inst = engine.getInstrument(input.instrumentId);
    if (!inst || !inst.enabled || inst.halted) throw invalidOrder("Instrument is unavailable");
    const q = engine.getQuote(inst.id);
    if (!q) throw invalidOrder("No live quote");

    const marginReq = money(dec(input.marginRequired));
    const created = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { blockedSegments: true } });
      if (user.blockedSegments.includes(inst.segment)) {
        throw new AppError(403, "FORBIDDEN", `Trading in ${inst.segment} is turned off via your Kill Switch`);
      }

      const [account, positions, pendingOrders, activeTimed, openStrategies] = await Promise.all([
        tx.account.findUniqueOrThrow({ where: { userId } }),
        tx.position.findMany({ where: { userId, netQuantity: { not: 0 } } }),
        tx.order.findMany({ where: { userId, status: { in: ["OPEN", "TRIGGER_PENDING"] } } }),
        tx.timedTrade.aggregate({ where: { userId, status: "ACTIVE" }, _sum: { stake: true } }),
        tx.optionStrategy.aggregate({ where: { userId, status: "OPEN" }, _sum: { marginRequired: true } }),
      ]);

      const blocked = pendingOrders
        .reduce((acc, o) => acc.plus(dec(o.blockedMargin)), dec(activeTimed._sum.stake ?? 0).plus(dec(openStrategies._sum.marginRequired ?? 0)));
      const funds = computeFunds({
        cashBalance: account.cashBalance,
        openingBalance: account.openingBalance,
        pendingOrderMargin: blocked,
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
      if (funds.availableMargin.lt(marginReq)) {
        throw invalidOrder(`Insufficient margin: need ₹${marginReq.toFixed(2)}, available ₹${funds.availableMargin.toFixed(2)}`);
      }

      const row = await tx.optionStrategy.create({
        data: {
          userId,
          instrumentId: inst.id,
          underlyingSymbol: inst.symbol,
          strategyName: input.strategyName,
          outlook: input.outlook,
          riskLevel: input.riskLevel,
          lots: input.lots,
          entrySpot: q.ltp.toFixed(),
          marginRequired: marginReq.toFixed(2),
          maxProfit: money(dec(input.maxProfit)).toFixed(2),
          maxLoss: money(dec(input.maxLoss)).toFixed(2),
          legsJson: JSON.parse(JSON.stringify(input.legs)),
        },
      });
      const notif = await createNotification(tx, {
        userId,
        kind: "STRATEGY_EXECUTED",
        title: `${input.strategyName} Deployed · ${inst.symbol}`,
        body: `${input.legs.length}-leg ${input.outlook.toLowerCase()} strategy opened @ ${q.ltp.toFixed(inst.displayDecimals)}`,
        linkPath: `/chart/${inst.symbol}`,
      });
      return { row, notif };
    });

    events.user(userId, "strategy.updated", { id: created.row.id });
    events.user(userId, "funds.changed", {});
    events.user(userId, "notification.created", created.notif);
    res.status(201).json({ strategy: { id: created.row.id } });
  });

  authed.post("/options/strategies/:id/close", async (req, res) => {
    const userId = auth(req).userId;
    const id = z.uuid().parse(req.params.id);
    await withTx(async (tx) => {
      await lockUser(tx, userId);
      const row = await tx.optionStrategy.findFirst({ where: { id, userId } });
      if (!row) throw notFound("Option strategy");
      if (row.status !== "OPEN") throw new AppError(409, "CONFLICT", "Strategy is already closed");
      const q = engine.getQuote(row.instrumentId);
      const entry = Number(row.entrySpot);
      const exitSpot = q ? Number(q.ltp.toFixed()) : entry;
      const legs = row.legsJson as unknown as StrategyLegInput[];
      const pnlVal = money(dec(liveStrategyPnl(legs, entry, exitSpot)));
      const account = await tx.account.findUniqueOrThrow({ where: { userId } });
      const balanceAfter = dec(account.cashBalance).plus(pnlVal);

      if (!pnlVal.isZero()) {
        await tx.fundTransaction.create({
          data: {
            userId,
            kind: "ADJUSTMENT",
            amount: pnlVal.toFixed(2),
            balanceAfter: balanceAfter.toFixed(2),
            note: `${row.strategyName} · ${row.underlyingSymbol}`,
          },
        });
        await tx.account.update({
          where: { userId },
          data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } },
        });
      }
      await tx.optionStrategy.update({
        where: { id },
        data: { status: "CLOSED", exitSpot: exitSpot.toFixed(2), pnl: pnlVal.toFixed(2), closedAt: new Date() },
      });
    });
    events.user(userId, "strategy.updated", { id });
    events.user(userId, "funds.changed", {});
    res.json({ ok: true });
  });

  r.use(authed);
  return r;
}
