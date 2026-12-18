import { Router } from "express";
import { z } from "zod";
import { auth, requireUser } from "../auth/middleware.ts";
import { prisma } from "../db.ts";
import { events } from "../events.ts";
import { dec, roundToTick, s } from "../lib/decimal.ts";
import { AppError, invalidOrder, notFound } from "../lib/errors.ts";
import { reqId } from "../lib/http.ts";
import type { LiveQuote, MarketEngine } from "../market/engine.ts";
import { createNotification } from "../notifications/service.ts";
import type { TradingService } from "./service.ts";

const decStr = z.string().trim().regex(/^\d{1,12}(\.\d{1,8})?$/, "Enter a valid price");

const createGttSchema = z
  .object({
    instrumentId: z.uuid(),
    side: z.enum(["BUY", "SELL"]),
    product: z.enum(["MIS", "CNC", "NRML", "MTF"]),
    quantity: z.number().int().min(1),
    triggerPrice: decStr,
    targetPrice: decStr.optional().nullable(),
    stopLossPrice: decStr.optional().nullable(),
    trailingSlStep: decStr.optional().nullable(),
    otoLimitPrice: decStr.optional().nullable(),
  })
  .strict();

export function gttDto(
  row: Awaited<ReturnType<ReturnType<typeof prisma>["gttOrder"]["findUniqueOrThrow"]>>,
  symbol: string | null,
  dp = 2,
) {
  return {
    id: row.id,
    instrumentId: row.instrumentId,
    symbol,
    side: row.side,
    product: row.product,
    quantity: row.quantity,
    triggerPrice: s(row.triggerPrice, dp) ?? "0",
    targetPrice: row.targetPrice ? s(row.targetPrice, dp) : null,
    stopLossPrice: row.stopLossPrice ? s(row.stopLossPrice, dp) : null,
    trailingSlStep: row.trailingSlStep ? s(row.trailingSlStep, dp) : null,
    otoLimitPrice: row.otoLimitPrice ? s(row.otoLimitPrice, dp) : null,
    status: row.status,
    triggeredReason: row.triggeredReason,
    createdAt: row.createdAt.toISOString(),
    triggeredAt: row.triggeredAt?.toISOString() ?? null,
  };
}

/**
 * Monitors Good-Till-Triggered (GTT), Target + Stop-Loss (OCO), Trailing Stop-Loss,
 * and One-Triggers-Other (OTO) orders against live market ticks.
 */
export class GttService {
  private readonly onTick = (quotes: LiveQuote[]) => void this.evaluate(quotes);
  private running = false;

  constructor(
    private readonly engine: MarketEngine,
    private readonly trading: TradingService,
  ) {}

  start(): void {
    this.engine.on("tick", this.onTick);
  }

  stop(): void {
    this.engine.off("tick", this.onTick);
  }

  async create(userId: string, raw: unknown) {
    const input = createGttSchema.parse(raw);
    const inst = this.engine.getInstrument(input.instrumentId);
    if (!inst || !inst.enabled || !inst.tradable) throw invalidOrder("Instrument is not tradable");
    const q = this.engine.getQuote(inst.id);
    if (!q) throw invalidOrder("No live quote available");

    const user = await prisma().user.findUnique({ where: { id: userId }, select: { blockedSegments: true } });
    if (user?.blockedSegments.includes(inst.segment)) {
      throw new AppError(403, "FORBIDDEN", `Trading in ${inst.segment} is turned off via your Kill Switch`);
    }

    const row = await prisma().gttOrder.create({
      data: {
        userId,
        instrumentId: inst.id,
        side: input.side,
        product: input.product,
        quantity: input.quantity,
        triggerPrice: dec(input.triggerPrice).toFixed(),
        targetPrice: input.targetPrice ? dec(input.targetPrice).toFixed() : null,
        stopLossPrice: input.stopLossPrice ? dec(input.stopLossPrice).toFixed() : null,
        trailingSlStep: input.trailingSlStep ? dec(input.trailingSlStep).toFixed() : null,
        otoLimitPrice: input.otoLimitPrice ? dec(input.otoLimitPrice).toFixed() : null,
        bestSeenPrice: q.ltp.toFixed(),
      },
    });
    const dto = gttDto(row, inst.symbol, inst.displayDecimals);
    events.user(userId, "gtt.updated", dto);
    return dto;
  }

  async list(userId: string) {
    const rows = await prisma().gttOrder.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 60,
    });
    return rows.map((r) => {
      const inst = this.engine.getInstrument(r.instrumentId);
      return gttDto(r, inst?.symbol ?? null, inst?.displayDecimals ?? 2);
    });
  }

  async cancel(userId: string, id: string) {
    const row = await prisma().gttOrder.findFirst({ where: { id, userId } });
    if (!row) throw notFound("GTT order");
    if (row.status !== "ACTIVE") throw new AppError(409, "CONFLICT", "GTT order is no longer active");
    const updated = await prisma().gttOrder.update({ where: { id }, data: { status: "CANCELLED" } });
    const inst = this.engine.getInstrument(updated.instrumentId);
    const dto = gttDto(updated, inst?.symbol ?? null, inst?.displayDecimals ?? 2);
    events.user(userId, "gtt.updated", dto);
    return dto;
  }

  private async evaluate(quotes: LiveQuote[]): Promise<void> {
    if (this.running || this.engine.status !== "OPEN") return;
    this.running = true;
    try {
      const byInst = new Map(quotes.map((q) => [q.instrumentId, q.ltp]));
      const active = await prisma().gttOrder.findMany({
        where: { status: "ACTIVE", instrumentId: { in: [...byInst.keys()] } },
        take: 100,
      });
      for (const g of active) {
        const ltp = byInst.get(g.instrumentId);
        const inst = this.engine.getInstrument(g.instrumentId);
        if (!ltp || !inst || inst.halted) continue;

        let sl = g.stopLossPrice ? dec(g.stopLossPrice) : null;
        let best = g.bestSeenPrice ? dec(g.bestSeenPrice) : ltp;
        const step = g.trailingSlStep ? dec(g.trailingSlStep) : null;
        const target = g.targetPrice ? dec(g.targetPrice) : null;
        const trig = dec(g.triggerPrice);

        // Trailing Stop-Loss ratchet
        if (sl && step && step.gt(0)) {
          if (g.side === "BUY" && ltp.gt(best)) {
            const moved = ltp.minus(best);
            if (moved.gte(step)) {
              sl = roundToTick(sl.plus(moved), inst.tickSize);
              best = ltp;
              await prisma().gttOrder.update({
                where: { id: g.id },
                data: { stopLossPrice: sl.toFixed(), bestSeenPrice: best.toFixed() },
              });
            }
          } else if (g.side === "SELL" && ltp.lt(best)) {
            const moved = best.minus(ltp);
            if (moved.gte(step)) {
              sl = roundToTick(sl.minus(moved), inst.tickSize);
              best = ltp;
              await prisma().gttOrder.update({
                where: { id: g.id },
                data: { stopLossPrice: sl.toFixed(), bestSeenPrice: best.toFixed() },
              });
            }
          }
        }

        let triggerReason: string | null = null;
        if (target || sl) {
          if (g.side === "BUY") {
            if (target && ltp.gte(target)) triggerReason = `Target ₹${target.toFixed(inst.displayDecimals)} reached`;
            else if (sl && ltp.lte(sl)) triggerReason = `Stop-loss ₹${sl.toFixed(inst.displayDecimals)} triggered`;
          } else {
            if (target && ltp.lte(target)) triggerReason = `Target ₹${target.toFixed(inst.displayDecimals)} reached`;
            else if (sl && ltp.gte(sl)) triggerReason = `Stop-loss ₹${sl.toFixed(inst.displayDecimals)} triggered`;
          }
        } else {
          // Single-trigger GTT entry / exit (with optional OTO child order)
          const hit = g.side === "BUY" ? ltp.gte(trig) : ltp.lte(trig);
          if (hit) triggerReason = `GTT trigger ₹${trig.toFixed(inst.displayDecimals)} hit`;
        }

        if (!triggerReason) continue;

        const claimed = await prisma().gttOrder.updateMany({
          where: { id: g.id, status: "ACTIVE" },
          data: { status: "TRIGGERED", triggeredReason: triggerReason, triggeredAt: new Date() },
        });
        if (claimed.count === 0) continue;

        try {
          await this.trading.placeOrder(g.userId, {
            instrumentId: g.instrumentId,
            side: g.side,
            product: g.product,
            orderType: "MARKET",
            validity: "DAY",
            quantity: g.quantity,
          });
          if (g.otoLimitPrice) {
            const childSide = g.side === "BUY" ? "SELL" : "BUY";
            const childPrice = roundToTick(dec(g.otoLimitPrice), inst.tickSize);
            await this.trading
              .placeOrder(g.userId, {
                instrumentId: g.instrumentId,
                side: childSide,
                product: g.product,
                orderType: "LIMIT",
                validity: "DAY",
                quantity: g.quantity,
                price: childPrice.toFixed(),
              })
              .catch(() => undefined);
          }
        } catch {
          /* order rejection already emits notification */
        }

        const notif = await prisma().$transaction((tx) =>
          createNotification(tx, {
            userId: g.userId,
            kind: "GTT_TRIGGERED",
            title: `GTT Triggered · ${inst.symbol}`,
            body: `${triggerReason}${g.otoLimitPrice ? ` · OTO limit ₹${s(g.otoLimitPrice, inst.displayDecimals)} placed` : ""}`,
            linkPath: "/orders",
          }),
        );
        const latest = await prisma().gttOrder.findUniqueOrThrow({ where: { id: g.id } });
        events.user(g.userId, "gtt.updated", gttDto(latest, inst.symbol, inst.displayDecimals));
        events.user(g.userId, "notification.created", notif);
      }
    } finally {
      this.running = false;
    }
  }
}

export function gttRouter(gtt: GttService): Router {
  const r = Router();
  r.use(requireUser);

  r.get("/gtt", async (req, res) => {
    res.json({ items: await gtt.list(auth(req).userId) });
  });

  r.post("/gtt", async (req, res) => {
    const item = await gtt.create(auth(req).userId, req.body);
    res.status(201).json({ gtt: item });
  });

  r.delete("/gtt/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const _rid = reqId(req);
    res.json({ gtt: await gtt.cancel(auth(req).userId, id) });
  });

  return r;
}
