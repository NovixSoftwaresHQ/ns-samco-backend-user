import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit/audit.ts";
import { auth, requireUser } from "../auth/middleware.ts";
import { lockUser, prisma, withTx, type Tx } from "../db.ts";
import { events } from "../events.ts";
import type { OrderSide, TimedTradeStatus, TradeOutcomeMode } from "../generated/prisma/enums.ts";
import { dec, money, roundToTick, s, ZERO } from "../lib/decimal.ts";
import { AppError, invalidOrder, notFound } from "../lib/errors.ts";
import { limitSchema, reqId } from "../lib/http.ts";
import type { InstrumentInfo, MarketEngine } from "../market/engine.ts";
import { createNotification, type NotificationDto } from "../notifications/service.ts";
import { computeFunds, marginBps } from "./math.ts";

export const TIMED_DURATIONS = [30, 60, 180, 300, 900] as const;
export const MIN_TIMED_DURATION_SEC = 10;
export const MAX_TIMED_DURATION_SEC = 86_400; // 24 hours
export const DEFAULT_PAYOUT_BPS = 10000; // 100% default win/loss of trade amount

function formatDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  if (s > 0) parts.push(`${s}s`);
  return parts.join(" ");
}

const stakeSchema = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter a valid trade amount");

const percentSchema = z.coerce
  .number()
  .finite()
  .min(1, "Choose at least 1%")
  .max(100, "Maximum is 100%");

export const createTimedTradeSchema = z
  .object({
    instrumentId: z.uuid(),
    side: z.enum(["BUY", "SELL"]),
    durationSec: z
      .number()
      .int("Duration must be a whole number of seconds")
      .min(MIN_TIMED_DURATION_SEC, `Minimum expiry timer is ${MIN_TIMED_DURATION_SEC} seconds`)
      .max(MAX_TIMED_DURATION_SEC, "Maximum expiry timer is 24 hours"),
    stake: stakeSchema.optional(),
    stakePercent: percentSchema.optional(),
    riskPercent: percentSchema.optional(),
  })
  .strict()
  .refine((v) => v.stake !== undefined || v.stakePercent !== undefined, {
    message: "Provide a trade amount",
  });

export type TimedTradeRow = Awaited<ReturnType<Tx["timedTrade"]["findUniqueOrThrow"]>>;

export interface TimedTradeDto {
  id: string;
  userId: string;
  instrumentId: string;
  symbol: string | null;
  instrumentName: string | null;
  displayDecimals: number;
  side: OrderSide;
  stake: string;
  payoutBps: number;
  potentialProfit: string;
  durationSec: number;
  entryPrice: string;
  exitPrice: string | null;
  pnl: string;
  forcedOutcome: TradeOutcomeMode | null;
  status: TimedTradeStatus;
  openedAt: string;
  expiresAt: string;
  settledAt: string | null;
}

export function timedTradeDto(row: TimedTradeRow, inst?: InstrumentInfo | null): TimedTradeDto {
  const stakeDec = dec(row.stake);
  const potentialProfit = money(stakeDec.times(row.payoutBps).div(10000));
  const decimals = inst?.displayDecimals ?? 2;
  return {
    id: row.id,
    userId: row.userId,
    instrumentId: row.instrumentId,
    symbol: inst?.symbol ?? null,
    instrumentName: inst?.name ?? null,
    displayDecimals: decimals,
    side: row.side,
    stake: stakeDec.toFixed(2),
    payoutBps: row.payoutBps,
    potentialProfit: potentialProfit.toFixed(2),
    durationSec: row.durationSec,
    entryPrice: dec(row.entryPrice).toFixed(decimals),
    exitPrice: row.exitPrice ? dec(row.exitPrice).toFixed(decimals) : null,
    pnl: dec(row.pnl).toFixed(2),
    forcedOutcome: row.forcedOutcome ?? null,
    status: row.status,
    openedAt: row.openedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    settledAt: row.settledAt?.toISOString() ?? null,
  };
}

/**
 * Timed Buy / Sell (Up / Down expiry) engine.
 * Locks entry price when the user starts a timer, blocks stake from available margin,
 * and settles automatically at expiry honouring admin Win / Loss controls.
 */
export class TimedTradeService {
  private timer: NodeJS.Timeout | null = null;
  private settling = false;

  constructor(private readonly engine: MarketEngine) {}

  start(): void {
    if (this.timer) return;
    // Run immediately in case any trades expired while API was restarting
    void this.settleExpired();
    this.timer = setInterval(() => {
      void this.settleExpired();
    }, 500);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private instrument(instrumentId: string): InstrumentInfo {
    const inst = this.engine.getInstrument(instrumentId);
    if (!inst) throw notFound("Instrument");
    if (!inst.enabled) throw invalidOrder(`${inst.symbol} is currently disabled`);
    if (inst.halted) throw invalidOrder(`${inst.symbol} is temporarily halted`);
    return inst;
  }

  private resolveEffectiveOutcome(userMode: TradeOutcomeMode, defaultMode: TradeOutcomeMode): "NORMAL" | "WIN" | "LOSS" {
    const effective = userMode === "INHERIT" ? defaultMode : userMode;
    return effective === "WIN" || effective === "LOSS" ? effective : "NORMAL";
  }

  async openTimedTrade(userId: string, rawInput: unknown): Promise<TimedTradeDto> {
    const input = createTimedTradeSchema.parse(rawInput);
    const inst = this.instrument(input.instrumentId);
    const q = this.engine.getQuote(inst.id);
    if (!q) throw invalidOrder("No live quote available");

    const requestedStake = input.stake !== undefined ? money(dec(input.stake)) : null;
    if (requestedStake && requestedStake.lt(100)) {
      throw invalidOrder("Minimum timer trade amount is ₹100.00");
    }

    const payoutBps =
      input.riskPercent !== undefined ? Math.round(input.riskPercent * 100) : DEFAULT_PAYOUT_BPS;

    const dto = await withTx(async (tx) => {
      await lockUser(tx, userId);
      const userRow = await tx.user.findUnique({ where: { id: userId }, select: { blockedSegments: true } });
      if (userRow?.blockedSegments.includes(inst.segment)) {
        throw new AppError(403, "FORBIDDEN", `Trading in ${inst.segment} is turned off via your Kill Switch`);
      }

      const [account, positions, pendingOrders, activeTimed, openStrategies] = await Promise.all([
        tx.account.findUnique({ where: { userId } }),
        tx.position.findMany({ where: { userId, netQuantity: { not: 0 } } }),
        tx.order.findMany({ where: { userId, status: { in: ["OPEN", "TRIGGER_PENDING"] } } }),
        tx.timedTrade.aggregate({ where: { userId, status: "ACTIVE" }, _sum: { stake: true } }),
        tx.optionStrategy.aggregate({ where: { userId, status: "OPEN" }, _sum: { marginRequired: true } }),
      ]);
      if (!account) throw notFound("Account");

      const blockedOrders = pendingOrders.reduce((acc, o) => acc.plus(dec(o.blockedMargin)), ZERO);
      const blockedTimed = dec(activeTimed._sum.stake ?? 0).plus(dec(openStrategies._sum.marginRequired ?? 0));
      const funds = computeFunds({
        cashBalance: account.cashBalance,
        openingBalance: account.openingBalance,
        pendingOrderMargin: blockedOrders.plus(blockedTimed),
        positions: positions.map((p) => {
          const pInst = this.engine.getInstrument(p.instrumentId);
          return {
            netQuantity: p.netQuantity,
            averagePrice: p.averagePrice,
            multiplier: pInst?.multiplier ?? 1,
            bps: pInst ? marginBps(p.product, pInst) : 10000,
            ltp: this.engine.getQuote(p.instrumentId)?.ltp ?? null,
          };
        }),
      });

      const stake =
        requestedStake ?? money(funds.availableMargin.times(dec(input.stakePercent!)).div(100));

      if (stake.lt(100)) {
        throw invalidOrder("Minimum timer trade amount is ₹100.00");
      }

      if (funds.availableMargin.lt(stake)) {
        throw invalidOrder(
          `Insufficient available balance: need ₹${stake.toFixed(2)}, available ₹${funds.availableMargin.toFixed(2)}`,
        );
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + input.durationSec * 1000);
      const created = await tx.timedTrade.create({
        data: {
          userId,
          instrumentId: inst.id,
          side: input.side,
          stake: stake.toFixed(2),
          payoutBps,
          durationSec: input.durationSec,
          entryPrice: q.ltp.toFixed(),
          status: "ACTIVE",
          openedAt: now,
          expiresAt,
        },
      });
      return timedTradeDto(created, inst);
    });

    events.user(userId, "timed.updated", dto);
    events.user(userId, "funds.changed", {});
    events.adminTimed({ action: "opened", timedTrade: dto });
    return dto;
  }

  async listForUser(userId: string, opts?: { status?: TimedTradeStatus; limit?: number }): Promise<TimedTradeDto[]> {
    const rows = await prisma().timedTrade.findMany({
      where: { userId, ...(opts?.status ? { status: opts.status } : {}) },
      orderBy: { openedAt: "desc" },
      take: opts?.limit ?? 50,
    });
    return rows.map((r) => timedTradeDto(r, this.engine.getInstrument(r.instrumentId)));
  }

  async listForAdmin(opts?: { status?: TimedTradeStatus; userId?: string; limit?: number }) {
    const rows = await prisma().timedTrade.findMany({
      where: {
        ...(opts?.status ? { status: opts.status } : {}),
        ...(opts?.userId ? { userId: opts.userId } : {}),
      },
      orderBy: [{ status: "asc" }, { expiresAt: "asc" }, { openedAt: "desc" }],
      take: opts?.limit ?? 100,
      include: { user: { select: { id: true, email: true, displayName: true, clientCode: true, tradeOutcomeMode: true } } },
    });
    return rows.map((r) => ({
      ...timedTradeDto(r, this.engine.getInstrument(r.instrumentId)),
      user: r.user,
    }));
  }

  /** Sets a per-trade override on an active timed trade so it settles WIN, LOSS or NORMAL at expiry. */
  async adminSetOutcome(
    timedTradeId: string,
    input: { outcome: TradeOutcomeMode | null; reason: string },
    actorId: string,
    requestId?: string,
  ): Promise<TimedTradeDto> {
    const existing = await prisma().timedTrade.findUnique({ where: { id: timedTradeId } });
    if (!existing) throw notFound("Timed trade");
    if (existing.status !== "ACTIVE") {
      throw new AppError(409, "CONFLICT", `Timed trade is already ${existing.status.toLowerCase()}`);
    }

    const normalized: TradeOutcomeMode | null = input.outcome === "INHERIT" ? null : input.outcome;
    const updated = await prisma().$transaction(async (tx) => {
      const row = await tx.timedTrade.update({
        where: { id: timedTradeId },
        data: { forcedOutcome: normalized },
      });
      await audit(tx, {
        actorUserId: actorId,
        action: "timed_trade.outcome_set",
        entityType: "timed_trade",
        entityId: timedTradeId,
        before: { forcedOutcome: existing.forcedOutcome },
        after: { forcedOutcome: row.forcedOutcome },
        reason: input.reason,
        requestId,
      });
      return row;
    });

    const dto = timedTradeDto(updated, this.engine.getInstrument(updated.instrumentId));
    events.adminTimed({ action: "outcome_updated", timedTrade: dto });
    if (updated.expiresAt.getTime() <= Date.now() && (normalized === "WIN" || normalized === "LOSS")) {
      const settled = await this.settleById(timedTradeId, {
        forceOutcome: normalized,
        actorId,
        reason: input.reason,
        requestId,
      });
      if (settled) return settled;
    }
    return dto;
  }

  /** Immediately settles an active timed trade as WIN, LOSS, or using normal price check. */
  async settleById(
    timedTradeId: string,
    opts?: { forceOutcome?: "WIN" | "LOSS"; actorId?: string; reason?: string; requestId?: string },
  ): Promise<TimedTradeDto | null> {
    const peek = await prisma().timedTrade.findUnique({ where: { id: timedTradeId }, select: { userId: true } });
    if (!peek) return null;

    let notification: NotificationDto | null = null;
    const result = await withTx(async (tx) => {
      await lockUser(tx, peek.userId);
      const row = await tx.timedTrade.findUnique({ where: { id: timedTradeId } });
      if (!row || row.status !== "ACTIVE") return null;

      const [user, settings, account] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: row.userId } }),
        tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } }),
        tx.account.findUniqueOrThrow({ where: { userId: row.userId } }),
      ]);

      const inst = this.engine.getInstrument(row.instrumentId);
      const q = this.engine.getQuote(row.instrumentId);
      const entry = dec(row.entryPrice);
      const currentLtp = q?.ltp ?? entry;
      const tick = inst ? dec(inst.tickSize) : dec("0.05");

      let mode: "NORMAL" | "WIN" | "LOSS";
      if (opts?.forceOutcome) {
        mode = opts.forceOutcome;
      } else if (row.forcedOutcome && row.forcedOutcome !== "INHERIT") {
        mode = row.forcedOutcome === "WIN" || row.forcedOutcome === "LOSS" ? row.forcedOutcome : "NORMAL";
      } else {
        mode = this.resolveEffectiveOutcome(user.tradeOutcomeMode, settings.defaultOutcomeMode);
      }

      // If no WIN/LOSS outcome is decided yet and admin didn't force settle, keep waiting in ACTIVE state.
      if (!opts?.forceOutcome && mode === "NORMAL") {
        return null;
      }

      const marketWon = row.side === "BUY" ? currentLtp.gt(entry) : currentLtp.lt(entry);
      const won = mode === "WIN" ? true : mode === "LOSS" ? false : marketWon;
      const status: TimedTradeStatus = won ? "WON" : "LOST";

      // Ensure exitPrice visually matches settled win/loss outcome cleanly
      let exitPrice = currentLtp;
      if (won && !marketWon) {
        const bump = tick.times(2);
        exitPrice = row.side === "BUY" ? entry.plus(bump) : entry.minus(bump);
        if (exitPrice.lte(0)) exitPrice = tick;
      } else if (!won && marketWon) {
        const bump = tick.times(2);
        exitPrice = row.side === "BUY" ? entry.minus(bump) : entry.plus(bump);
        if (exitPrice.lte(0)) exitPrice = tick;
      }
      if (inst) exitPrice = roundToTick(exitPrice, inst.tickSize);

      const stake = dec(row.stake);
      const outcomeDelta = money(stake.times(row.payoutBps).div(10000));
      const pnl = won ? outcomeDelta : outcomeDelta.negated();
      const balanceAfter = dec(account.cashBalance).plus(pnl);
      const symbol = inst?.symbol ?? "Instrument";

      await tx.fundTransaction.create({
        data: {
          userId: row.userId,
          kind: "ADJUSTMENT",
          amount: pnl.toFixed(2),
          balanceAfter: balanceAfter.toFixed(2),
          note: won ? `Timed trade payout · ${symbol}` : `Timed trade settlement · ${symbol}`,
        },
      });
      await tx.account.update({
        where: { userId: row.userId },
        data: { cashBalance: balanceAfter.toFixed(2), version: { increment: 1 } },
      });

      const now = new Date();
      const settled = await tx.timedTrade.update({
        where: { id: row.id },
        data: {
          status,
          exitPrice: exitPrice.toFixed(),
          pnl: pnl.toFixed(2),
          ...(opts?.forceOutcome ? { forcedOutcome: opts.forceOutcome } : {}),
          settledAt: now,
        },
      });

      const sideLabel = row.side === "BUY" ? "Buy · Up" : "Sell · Down";
      const dp = inst?.displayDecimals ?? 2;
      notification = await createNotification(tx, {
        userId: row.userId,
        kind: won ? "TIMED_TRADE_WON" : "TIMED_TRADE_LOST",
        title: won ? `${symbol} Timer Won · +₹${outcomeDelta.toFixed(2)}` : `${symbol} Timer Closed · -₹${outcomeDelta.toFixed(2)}`,
        body: `${sideLabel} (${formatDuration(row.durationSec)}) · Entry ₹${dec(row.entryPrice).toFixed(dp)} → Exit ₹${exitPrice.toFixed(dp)}`,
        linkPath: inst ? `/chart/${inst.symbol}` : "/orders",
      });

      if (opts?.actorId && opts?.reason) {
        await audit(tx, {
          actorUserId: opts.actorId,
          action: "timed_trade.settled_by_admin",
          entityType: "timed_trade",
          entityId: row.id,
          before: { status: row.status, forcedOutcome: row.forcedOutcome },
          after: { status: settled.status, pnl: pnl.toFixed(2) },
          reason: opts.reason,
          requestId: opts.requestId,
        });
      }

      return timedTradeDto(settled, inst);
    });

    if (!result) return null;
    events.user(result.userId, "timed.updated", result);
    events.user(result.userId, "funds.changed", {});
    if (notification) events.user(result.userId, "notification.created", notification);
    events.adminTimed({ action: "settled", timedTrade: result });
    return result;
  }

  async settleExpired(): Promise<void> {
    if (this.settling || this.engine.isDbIdle) return;
    this.settling = true;
    try {
      const [settings, due] = await Promise.all([
        prisma().platformSettings.findUnique({ where: { id: 1 }, select: { defaultOutcomeMode: true } }),
        prisma().timedTrade.findMany({
          where: { status: "ACTIVE", expiresAt: { lte: new Date() } },
          select: {
            id: true,
            forcedOutcome: true,
            user: { select: { tradeOutcomeMode: true } },
          },
          take: 100,
        }),
      ]);
      if (due.length === 0) return;
      const defaultMode = settings?.defaultOutcomeMode ?? "NORMAL";
      for (const row of due) {
        const mode =
          row.forcedOutcome && row.forcedOutcome !== "INHERIT"
            ? row.forcedOutcome === "WIN" || row.forcedOutcome === "LOSS"
              ? row.forcedOutcome
              : "NORMAL"
            : this.resolveEffectiveOutcome(row.user.tradeOutcomeMode, defaultMode);
        if (mode === "WIN" || mode === "LOSS") {
          await this.settleById(row.id);
        }
      }
    } finally {
      this.settling = false;
    }
  }
}

export function timedRouter(timed: TimedTradeService): Router {
  const r = Router();
  r.use(requireUser);

  r.get("/timed-trades", async (req, res) => {
    const status = z.enum(["ACTIVE", "WON", "LOST", "CANCELLED"]).optional().parse(req.query.status || undefined);
    const limit = limitSchema.parse(req.query.limit);
    const items = await timed.listForUser(auth(req).userId, { status, limit });
    res.json({ items });
  });

  r.post("/timed-trades", async (req, res) => {
    const timedTrade = await timed.openTimedTrade(auth(req).userId, req.body);
    res.status(201).json({ timedTrade });
  });

  return r;
}
