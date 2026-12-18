import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit/audit.ts";
import { auth, requireUser } from "../auth/middleware.ts";
import { prisma } from "../db.ts";
import { events } from "../events.ts";
import type { Segment } from "../generated/prisma/enums.ts";
import { dec, s } from "../lib/decimal.ts";
import { reqId } from "../lib/http.ts";
import type { LiveQuote, MarketEngine } from "../market/engine.ts";
import { createNotification } from "../notifications/service.ts";
import { unrealizedPnl } from "./math.ts";
import type { TradingService } from "./service.ts";

const segmentEnum = z.enum(["EQUITY", "COMMODITY", "CURRENCY", "INDEX"]);

/**
 * Monitors P&L Auto Square-Off Guards and handles user self-service Segment Kill Switches.
 */
export class GuardService {
  private readonly onTick = (quotes: LiveQuote[]) => void this.checkPnlGuards(quotes);
  private checking = false;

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

  private async checkPnlGuards(quotes: LiveQuote[]): Promise<void> {
    if (this.checking || this.engine.status !== "OPEN") return;
    this.checking = true;
    try {
      const ltpMap = new Map(quotes.map((q) => [q.instrumentId, q.ltp]));
      const guardedUsers = await prisma().user.findMany({
        where: { pnlGuardEnabled: true, role: "USER", status: "ACTIVE" },
        select: { id: true, pnlGuardProfit: true, pnlGuardLoss: true },
        take: 100,
      });
      for (const u of guardedUsers) {
        const positions = await prisma().position.findMany({
          where: { userId: u.id, netQuantity: { not: 0 } },
        });
        if (positions.length === 0) continue;

        let totalUnrealized = dec(0);
        for (const p of positions) {
          const ltp = ltpMap.get(p.instrumentId);
          const inst = this.engine.getInstrument(p.instrumentId);
          if (!ltp || !inst) continue;
          totalUnrealized = totalUnrealized.plus(unrealizedPnl(p.netQuantity, p.averagePrice, ltp, inst.multiplier));
        }

        const hitProfit = u.pnlGuardProfit ? totalUnrealized.gte(dec(u.pnlGuardProfit)) : false;
        const hitLoss = u.pnlGuardLoss ? totalUnrealized.lte(dec(u.pnlGuardLoss).negated()) : false;
        if (!hitProfit && !hitLoss) continue;

        // Disarm first to prevent duplicate triggers, then square off all open positions.
        const claimed = await prisma().user.updateMany({
          where: { id: u.id, pnlGuardEnabled: true },
          data: { pnlGuardEnabled: false },
        });
        if (claimed.count === 0) continue;

        for (const p of positions) {
          const inst = this.engine.getInstrument(p.instrumentId);
          if (!inst || !inst.tradable || inst.halted) continue;
          await this.trading
            .placeOrder(u.id, {
              instrumentId: p.instrumentId,
              side: p.netQuantity > 0 ? "SELL" : "BUY",
              product: p.product,
              orderType: "MARKET",
              validity: "DAY",
              quantity: Math.abs(p.netQuantity),
            })
            .catch(() => undefined);
        }

        const reasonText = hitProfit
          ? `Target profit ₹${s(u.pnlGuardProfit, 2)} reached (Live P&L ₹${totalUnrealized.toFixed(2)})`
          : `Max loss limit ₹${s(u.pnlGuardLoss, 2)} hit (Live P&L ₹${totalUnrealized.toFixed(2)})`;
        const notif = await prisma().$transaction((tx) =>
          createNotification(tx, {
            userId: u.id,
            kind: "PNL_GUARD_SQUAREOFF",
            title: "P&L Guard Auto Square-Off Executed",
            body: `${reasonText}. All open positions have been squared off.`,
            linkPath: "/positions",
          }),
        );
        events.user(u.id, "notification.created", notif);
        events.user(u.id, "guards.changed", {});
      }
    } finally {
      this.checking = false;
    }
  }
}

export function guardsRouter(): Router {
  const r = Router();
  r.use(requireUser);

  r.get("/guards", async (req, res) => {
    const user = await prisma().user.findUniqueOrThrow({
      where: { id: auth(req).userId },
      select: { blockedSegments: true, pnlGuardEnabled: true, pnlGuardProfit: true, pnlGuardLoss: true },
    });
    res.json({
      blockedSegments: user.blockedSegments,
      pnlGuardEnabled: user.pnlGuardEnabled,
      pnlGuardProfit: user.pnlGuardProfit ? s(user.pnlGuardProfit, 2) : null,
      pnlGuardLoss: user.pnlGuardLoss ? s(user.pnlGuardLoss, 2) : null,
    });
  });

  r.put("/guards/kill-switch", async (req, res) => {
    const userId = auth(req).userId;
    const { blockedSegments } = z.object({ blockedSegments: z.array(segmentEnum) }).strict().parse(req.body);
    const unique = [...new Set(blockedSegments)] as Segment[];
    await prisma().$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { blockedSegments: unique } });
      await audit(tx, {
        actorUserId: userId,
        action: "user.kill_switch_updated",
        entityType: "user",
        entityId: userId,
        after: { blockedSegments: unique },
        requestId: reqId(req),
      });
    });
    events.user(userId, "guards.changed", {});
    res.json({ blockedSegments: unique });
  });

  r.put("/guards/pnl", async (req, res) => {
    const userId = auth(req).userId;
    const amt = z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/).nullable().optional();
    const body = z
      .object({
        enabled: z.boolean(),
        profitTarget: amt,
        maxLoss: amt,
      })
      .strict()
      .parse(req.body);
    const updated = await prisma().user.update({
      where: { id: userId },
      data: {
        pnlGuardEnabled: body.enabled,
        pnlGuardProfit: body.profitTarget ?? null,
        pnlGuardLoss: body.maxLoss ?? null,
      },
      select: { pnlGuardEnabled: true, pnlGuardProfit: true, pnlGuardLoss: true },
    });
    events.user(userId, "guards.changed", {});
    res.json({
      pnlGuardEnabled: updated.pnlGuardEnabled,
      pnlGuardProfit: updated.pnlGuardProfit ? s(updated.pnlGuardProfit, 2) : null,
      pnlGuardLoss: updated.pnlGuardLoss ? s(updated.pnlGuardLoss, 2) : null,
    });
  });

  return r;
}
