import { z } from "zod";
import { prisma, withTx } from "../db.ts";
import { events } from "../events.ts";
import { dec, isTickAligned, s, type Dec } from "../lib/decimal.ts";
import { AppError, invalid, notFound } from "../lib/errors.ts";
import type { LiveQuote, MarketEngine } from "../market/engine.ts";
import { createNotification } from "../notifications/service.ts";

export const alertInputSchema = z
  .object({
    instrumentId: z.uuid(),
    condition: z.enum(["ABOVE", "BELOW"]),
    targetPrice: z.string().trim().regex(/^\d{1,12}(\.\d{1,8})?$/, "Enter a valid price"),
    note: z.string().trim().max(120).optional().nullable(),
  })
  .strict();

const MAX_ACTIVE_ALERTS = 50;

interface ActiveAlert {
  id: string;
  userId: string;
  condition: "ABOVE" | "BELOW";
  target: Dec;
}

function alertDto(a: { id: string; instrumentId: string; condition: string; targetPrice: { toString(): string }; note: string | null; status: string; triggeredAt: Date | null; triggeredPrice: { toString(): string } | null; createdAt: Date }, symbol: string) {
  return {
    id: a.id,
    instrumentId: a.instrumentId,
    symbol,
    condition: a.condition,
    targetPrice: s(a.targetPrice),
    note: a.note,
    status: a.status,
    triggeredAt: a.triggeredAt?.toISOString() ?? null,
    triggeredPrice: s(a.triggeredPrice),
    createdAt: a.createdAt.toISOString(),
  };
}

/** Price alerts: evaluated on every simulated tick, triggered exactly once. */
export class AlertService {
  private readonly active = new Map<string, Map<string, ActiveAlert>>();
  private readonly onTick = (quotes: LiveQuote[]) => void this.check(quotes);

  constructor(private readonly engine: MarketEngine) {}

  async start() {
    const rows = await prisma().priceAlert.findMany({ where: { status: "ACTIVE" } });
    for (const r of rows) this.index(r.instrumentId, { id: r.id, userId: r.userId, condition: r.condition, target: dec(r.targetPrice) });
    this.engine.on("tick", this.onTick);
  }

  stop() {
    this.engine.off("tick", this.onTick);
  }

  private index(instrumentId: string, a: ActiveAlert) {
    let m = this.active.get(instrumentId);
    if (!m) this.active.set(instrumentId, (m = new Map()));
    m.set(a.id, a);
  }

  async list(userId: string) {
    const rows = await prisma().priceAlert.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 200 });
    return rows.map((r) => alertDto(r, this.engine.getInstrument(r.instrumentId)?.symbol ?? ""));
  }

  async create(userId: string, input: z.infer<typeof alertInputSchema>) {
    const inst = this.engine.getInstrument(input.instrumentId);
    if (!inst || !inst.enabled) throw notFound("Instrument");
    const target = dec(input.targetPrice);
    if (target.lte(0)) throw invalid("Target price must be greater than zero");
    if (!isTickAligned(target, inst.tickSize)) throw invalid(`Target price must be a multiple of ${inst.tickSize.toFixed()}`);
    const ltp = this.engine.getQuote(inst.id)?.ltp;
    if (ltp && (input.condition === "ABOVE" ? target.lte(ltp) : target.gte(ltp))) {
      throw invalid(input.condition === "ABOVE" ? "Target must be above the last traded price" : "Target must be below the last traded price");
    }
    const count = await prisma().priceAlert.count({ where: { userId, status: "ACTIVE" } });
    if (count >= MAX_ACTIVE_ALERTS) throw new AppError(422, "VALIDATION_FAILED", `You can have at most ${MAX_ACTIVE_ALERTS} active alerts`);
    const row = await prisma().priceAlert.create({
      data: { userId, instrumentId: inst.id, condition: input.condition, targetPrice: target.toFixed(), note: input.note ?? null },
    });
    this.index(inst.id, { id: row.id, userId, condition: row.condition, target });
    const dto = alertDto(row, inst.symbol);
    events.user(userId, "alert.updated", dto);
    return dto;
  }

  async cancel(userId: string, id: string) {
    const res = await prisma().priceAlert.updateMany({ where: { id, userId, status: "ACTIVE" }, data: { status: "CANCELLED" } });
    if (res.count === 0) throw notFound("Active alert");
    for (const m of this.active.values()) m.delete(id);
    const row = await prisma().priceAlert.findUniqueOrThrow({ where: { id } });
    const dto = alertDto(row, this.engine.getInstrument(row.instrumentId)?.symbol ?? "");
    events.user(userId, "alert.updated", dto);
    return dto;
  }

  private async check(quotes: LiveQuote[]) {
    for (const q of quotes) {
      const m = this.active.get(q.instrumentId);
      if (!m) continue;
      for (const a of [...m.values()]) {
        const hit = a.condition === "ABOVE" ? q.ltp.gte(a.target) : q.ltp.lte(a.target);
        if (!hit) continue;
        m.delete(a.id);
        try {
          await this.trigger(a, q);
        } catch (err) {
          console.error("alert trigger failed", err);
        }
      }
    }
  }

  private async trigger(a: ActiveAlert, q: LiveQuote) {
    const inst = this.engine.getInstrument(q.instrumentId);
    const result = await withTx(async (tx) => {
      const res = await tx.priceAlert.updateMany({
        where: { id: a.id, status: "ACTIVE" },
        data: { status: "TRIGGERED", triggeredAt: new Date(), triggeredPrice: q.ltp.toFixed() },
      });
      if (res.count === 0) return null; // already triggered or cancelled elsewhere
      const row = await tx.priceAlert.findUniqueOrThrow({ where: { id: a.id } });
      const notification = await createNotification(tx, {
        userId: a.userId,
        kind: "ALERT_TRIGGERED",
        title: `Price alert: ${inst?.symbol ?? ""}`,
        body: `${inst?.symbol ?? ""} is ${a.condition === "ABOVE" ? "at or above" : "at or below"} ${a.target.toFixed()} (last ${q.ltp.toFixed()})`,
        linkPath: "/alerts",
      });
      return { row, notification };
    });
    if (!result) return;
    events.user(a.userId, "alert.updated", alertDto(result.row, inst?.symbol ?? ""));
    events.user(a.userId, "notification.created", result.notification);
  }
}
