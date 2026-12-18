import { prisma } from "../db.ts";
import { dec, type Dec } from "../lib/decimal.ts";
import type { LiveQuote, MarketEngine } from "../market/engine.ts";
import type { OrderDto } from "./dto.ts";
import type { TradingService } from "./service.ts";

interface PendingLite {
  id: string;
  side: "BUY" | "SELL";
  status: "OPEN" | "TRIGGER_PENDING";
  price: Dec | null;
  triggerPrice: Dec | null;
}

/**
 * Watches every simulated tick and executes resting limit / stop-loss orders
 * whose conditions are met. The in-memory index is only an accelerator: it is
 * rebuilt from PostgreSQL on start, and every execution re-checks the order
 * under the user lock inside a transaction.
 */
export class OrderMatcher {
  private readonly byInstrument = new Map<string, Map<string, PendingLite>>();
  private readonly inFlight = new Set<string>();
  private expiryTimer: NodeJS.Timeout | undefined;
  private readonly onTick = (quotes: LiveQuote[]) => void this.handleTick(quotes);

  constructor(
    private readonly engine: MarketEngine,
    private readonly trading: TradingService,
  ) {}

  async start(): Promise<void> {
    const pending = await prisma().order.findMany({ where: { status: { in: ["OPEN", "TRIGGER_PENDING"] } } });
    for (const o of pending) {
      this.index(o.instrumentId, {
        id: o.id,
        side: o.side,
        status: o.status as PendingLite["status"],
        price: o.price ? dec(o.price) : null,
        triggerPrice: o.triggerPrice ? dec(o.triggerPrice) : null,
      });
    }
    this.trading.onOrderChanged = (o) => this.onOrderChanged(o);
    this.engine.on("tick", this.onTick);
    await this.trading.expireStaleDayOrders();
    this.expiryTimer = setInterval(() => {
      if (!this.engine.isDbIdle) {
        void this.trading.expireStaleDayOrders().catch((e) => console.error("order expiry failed", e));
      }
    }, 60_000);
    this.expiryTimer.unref?.();
  }

  stop(): void {
    this.engine.off("tick", this.onTick);
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  pendingCount(): number {
    let n = 0;
    for (const m of this.byInstrument.values()) n += m.size;
    return n;
  }

  private index(instrumentId: string, lite: PendingLite) {
    let m = this.byInstrument.get(instrumentId);
    if (!m) this.byInstrument.set(instrumentId, (m = new Map()));
    m.set(lite.id, lite);
  }

  private onOrderChanged(o: OrderDto) {
    const m = this.byInstrument.get(o.instrumentId);
    if (o.status === "OPEN" || o.status === "TRIGGER_PENDING") {
      this.index(o.instrumentId, {
        id: o.id,
        side: o.side as PendingLite["side"],
        status: o.status,
        price: o.price ? dec(o.price) : null,
        triggerPrice: o.triggerPrice ? dec(o.triggerPrice) : null,
      });
    } else {
      m?.delete(o.id);
    }
  }

  static shouldAct(o: PendingLite, ltp: Dec): boolean {
    if (o.status === "TRIGGER_PENDING") {
      if (!o.triggerPrice) return false;
      return o.side === "BUY" ? ltp.gte(o.triggerPrice) : ltp.lte(o.triggerPrice);
    }
    if (!o.price) return false;
    return o.side === "BUY" ? ltp.lte(o.price) : ltp.gte(o.price);
  }

  private async handleTick(quotes: LiveQuote[]) {
    const work: Promise<unknown>[] = [];
    for (const q of quotes) {
      const m = this.byInstrument.get(q.instrumentId);
      if (!m || m.size === 0) continue;
      for (const o of m.values()) {
        if (this.inFlight.has(o.id) || !OrderMatcher.shouldAct(o, q.ltp)) continue;
        this.inFlight.add(o.id);
        work.push(
          this.trading
            .processPendingOrder(o.id, q.ltp)
            .catch((err) => console.error(`failed to process order ${o.id}`, err))
            .finally(() => this.inFlight.delete(o.id)),
        );
      }
    }
    await Promise.all(work);
  }
}
