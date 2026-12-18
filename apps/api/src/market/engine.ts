import { EventEmitter } from "node:events";
import type pg from "pg";
import type { Db } from "../db.ts";
import { dec, roundToTick, s, type Dec } from "../lib/decimal.ts";
import { istDay, istDayStart, minuteStart } from "../lib/time.ts";
import type { Exchange, MarketStatus, Segment } from "../generated/prisma/enums.ts";
import { LINKED } from "./catalog.ts";
import { seedHistoryIfEmpty, type SeedInstrument } from "./history.ts";
import { gaussian, hashSeed, mulberry32, PathGenerator } from "./rng.ts";

export interface InstrumentInfo {
  id: string;
  symbol: string;
  name: string;
  exchange: Exchange;
  segment: Segment;
  series: string;
  tradable: boolean;
  tickSize: Dec;
  multiplier: Dec;
  lotLabel: string;
  priceUnit: string;
  displayDecimals: number;
  volatilityBps: number;
  marginIntradayBps: number;
  marginCarryBps: number;
  maxQuantity: number;
  enabled: boolean;
  halted: boolean;
  sortOrder: number;
}

export interface LiveQuote {
  instrumentId: string;
  ltp: Dec;
  open: Dec;
  high: Dec;
  low: Dec;
  prevClose: Dec;
  tradingDay: string;
  sequence: bigint;
  updatedAt: Date;
}

export interface QuoteDto {
  instrumentId: string;
  symbol: string;
  ltp: string;
  open: string;
  high: string;
  low: string;
  prevClose: string;
  change: string;
  changePct: string;
  sequence: string;
  updatedAt: string;
}

interface GenState {
  gen: PathGenerator;
  rand: () => number;
  price: number;
  lastStepAt: number;
  /** linked instruments follow a parent: price = parent x ratio x exp(basis) */
  parentId?: string;
  ratio?: number;
  basis?: number;
}

export function instrumentDto(i: InstrumentInfo) {
  return {
    id: i.id,
    symbol: i.symbol,
    name: i.name,
    exchange: i.exchange,
    segment: i.segment,
    series: i.series,
    tradable: i.tradable,
    tickSize: i.tickSize.toFixed(),
    multiplier: i.multiplier.toFixed(),
    lotLabel: i.lotLabel,
    priceUnit: i.priceUnit,
    displayDecimals: i.displayDecimals,
    marginIntradayBps: i.marginIntradayBps,
    marginCarryBps: i.marginCarryBps,
    maxQuantity: i.maxQuantity,
    enabled: i.enabled,
    halted: i.halted,
    sortOrder: i.sortOrder,
  };
}

const MINUTE_CANDLE_RETENTION_DAYS = Math.max(1, Number(process.env.CANDLE_1M_RETENTION_DAYS ?? 7) || 7);
const MINUTE_CANDLE_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const IDLE_GRACE_MS = Math.max(10_000, Number(process.env.ENGINE_IDLE_GRACE_MS ?? 60_000) || 60_000);

/**
 * Market-wide price simulator. Every user sees the same prices; nothing here is
 * scoped to an individual user. Prices are persisted before they are published.
 */
export class MarketEngine extends EventEmitter {
  readonly instruments = new Map<string, InstrumentInfo>();
  private readonly symbolIndex = new Map<string, string>();
  private readonly quotes = new Map<string, LiveQuote>();
  private readonly gens = new Map<string, GenState>();
  private timer: NodeJS.Timeout | undefined;
  private pruneTimer: NodeJS.Timeout | undefined;
  private ticking = false;
  private lastActivityAt = Date.now();
  private lastPrunedAt = 0;
  private dbIdle = false;
  private activeChecker: (() => Promise<boolean>) | undefined;
  private checkingIdle = false;
  status: MarketStatus = "OPEN";
  lastTickAt: Date | null = null;
  lastTickError: string | null = null;

  constructor(
    private readonly db: Db,
    private readonly pool: pg.Pool,
    private readonly tickMs = 1000,
  ) {
    super();
    this.setMaxListeners(50);
  }

  async start(options: { autoTick?: boolean } = {}): Promise<void> {
    const settings = await this.db.platformSettings.findUnique({ where: { id: 1 } });
    this.status = settings?.marketStatus ?? "OPEN";
    const rows = await this.db.instrument.findMany({ orderBy: { sortOrder: "asc" } });
    const now = new Date();
    const seedInfo = new Map<string, SeedInstrument>();
    for (const row of rows) {
      seedInfo.set(row.symbol, { id: row.id, symbol: row.symbol, basePrice: row.basePrice.toString(), tickSize: row.tickSize.toString(), volatilityBps: row.volatilityBps });
    }
    // Parents first so linked instruments can derive their history from them.
    const ordered = [...rows].sort((a, b) => Number(Boolean(LINKED[a.symbol])) - Number(Boolean(LINKED[b.symbol])) || a.sortOrder - b.sortOrder);
    for (const row of ordered) {
      const info = this.toInfo(row);
      this.instruments.set(info.id, info);
      this.symbolIndex.set(info.symbol.toUpperCase(), info.id);
      const parentSymbol = LINKED[row.symbol];
      const parentSeed = parentSymbol ? seedInfo.get(parentSymbol) : undefined;
      const seeded = await seedHistoryIfEmpty(this.pool, seedInfo.get(row.symbol)!, now, parentSeed);
      let stored = await this.db.quote.findUnique({ where: { instrumentId: row.id } });
      if (seeded) {
        stored = await this.db.quote.upsert({
          where: { instrumentId: row.id },
          create: { instrumentId: row.id, ...seeded, sequence: 0n, updatedAt: now },
          update: { ...seeded, updatedAt: now },
        });
      }
      if (!stored) {
        const last = await this.db.candle.findFirst({ where: { instrumentId: row.id }, orderBy: [{ bucketStart: "desc" }] });
        const p = (last?.close ?? row.basePrice).toString();
        stored = await this.db.quote.create({
          data: { instrumentId: row.id, ltp: p, open: p, high: p, low: p, prevClose: p, tradingDay: istDay(now), sequence: 0n, updatedAt: now },
        });
      }
      const quote: LiveQuote = {
        instrumentId: row.id,
        ltp: dec(stored.ltp),
        open: dec(stored.open),
        high: dec(stored.high),
        low: dec(stored.low),
        prevClose: dec(stored.prevClose),
        tradingDay: stored.tradingDay,
        sequence: stored.sequence,
        updatedAt: stored.updatedAt,
      };
      this.rollDayIfNeeded(quote, now);
      this.quotes.set(row.id, quote);
      const rand = mulberry32(hashSeed(`${row.symbol}:${now.getTime()}`));
      const state: GenState = {
        rand,
        gen: new PathGenerator(rand, info.volatilityBps / 10000),
        price: quote.ltp.toNumber(),
        lastStepAt: now.getTime(),
      };
      const parentId = parentSeed?.id;
      const parentQuote = parentId ? this.quotes.get(parentId) : undefined;
      if (parentId && parentQuote) {
        state.parentId = parentId;
        state.ratio = quote.ltp.toNumber() / parentQuote.ltp.toNumber();
        state.basis = 0;
      }
      this.gens.set(row.id, state);
    }
    // Keep the instrument map in display order.
    const sorted = [...this.instruments.values()].sort((a, b) => a.sortOrder - b.sortOrder);
    this.instruments.clear();
    for (const i of sorted) this.instruments.set(i.id, i);
    if (options.autoTick !== false) {
      void this.pruneOldMinuteCandles()
        .then(() => { this.lastPrunedAt = Date.now(); })
        .catch(() => undefined);
      this.timer = setInterval(() => void this.tick(), this.tickMs);
      this.timer.unref?.();
      this.pruneTimer = setInterval(() => {
        if (!this.dbIdle) {
          void this.pruneOldMinuteCandles()
            .then(() => { this.lastPrunedAt = Date.now(); })
            .catch(() => undefined);
        }
      }, MINUTE_CANDLE_PRUNE_INTERVAL_MS);
      this.pruneTimer.unref?.();
    }
  }

  /** Registers an async predicate returning true when active users or open background triggers need DB ticks. */
  setActiveChecker(fn: () => Promise<boolean>): void {
    this.activeChecker = fn;
  }

  /** Marks user/socket activity so DB persistence and live ticks resume immediately. */
  touchActivity(): void {
    this.lastActivityAt = Date.now();
    if (this.dbIdle) {
      this.dbIdle = false;
      const now = Date.now();
      for (const g of this.gens.values()) g.lastStepAt = now;
      if (now - this.lastPrunedAt > MINUTE_CANDLE_PRUNE_INTERVAL_MS) {
        this.lastPrunedAt = now;
        void this.pruneOldMinuteCandles().catch(() => undefined);
      }
    }
  }

  get isDbIdle(): boolean {
    return this.dbIdle;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.timer = undefined;
    this.pruneTimer = undefined;
  }

  /** Deletes 1-minute candles older than the retention window while preserving daily (86400s) bars. */
  async pruneOldMinuteCandles(retentionDays = MINUTE_CANDLE_RETENTION_DAYS): Promise<number> {
    const days = Math.max(1, Math.trunc(retentionDays));
    const result = await this.pool.query(
      "DELETE FROM candles WHERE resolution = 60 AND bucket_start < NOW() - make_interval(days => $1)",
      [days],
    );
    return result.rowCount ?? 0;
  }

  private toInfo(row: {
    id: string; symbol: string; name: string; exchange: Exchange; segment: Segment; series: string; tradable: boolean;
    tickSize: { toString(): string }; multiplier: { toString(): string }; lotLabel: string; priceUnit: string;
    displayDecimals: number; volatilityBps: number; marginIntradayBps: number; marginCarryBps: number; maxQuantity: number;
    enabled: boolean; halted: boolean; sortOrder: number;
  }): InstrumentInfo {
    return {
      id: row.id,
      symbol: row.symbol,
      name: row.name,
      exchange: row.exchange,
      segment: row.segment,
      series: row.series,
      tradable: row.tradable,
      tickSize: dec(row.tickSize),
      multiplier: dec(row.multiplier),
      lotLabel: row.lotLabel,
      priceUnit: row.priceUnit,
      displayDecimals: row.displayDecimals,
      volatilityBps: row.volatilityBps,
      marginIntradayBps: row.marginIntradayBps,
      marginCarryBps: row.marginCarryBps,
      maxQuantity: row.maxQuantity,
      enabled: row.enabled,
      halted: row.halted,
      sortOrder: row.sortOrder,
    };
  }

  /** Re-reads an instrument after an admin change (halt, volatility, margins). */
  async reloadInstrument(id: string): Promise<void> {
    const row = await this.db.instrument.findUnique({ where: { id } });
    if (!row) return;
    const info = this.toInfo(row);
    this.instruments.set(id, info);
    const g = this.gens.get(id);
    if (g) g.gen.volatility = info.volatilityBps / 10000;
    this.emit("instrument", info);
  }

  setStatus(status: MarketStatus): void {
    this.status = status;
    const now = Date.now();
    // Avoid a jump in the random walk for the closed period.
    for (const g of this.gens.values()) g.lastStepAt = now;
  }

  private rollDayIfNeeded(q: LiveQuote, now: Date): void {
    const today = istDay(now);
    if (q.tradingDay !== today) {
      q.prevClose = q.ltp;
      q.open = q.ltp;
      q.high = q.ltp;
      q.low = q.ltp;
      q.tradingDay = today;
    }
  }

  /** One simulator step for every enabled, non-halted instrument. Persist, then publish. */
  async tick(now: Date = new Date()): Promise<void> {
    if (this.ticking || this.status !== "OPEN") return;
    if (this.dbIdle) return;
    if (
      process.env.NODE_ENV !== "test" &&
      this.activeChecker &&
      now.getTime() - this.lastActivityAt > IDLE_GRACE_MS &&
      !this.checkingIdle
    ) {
      this.checkingIdle = true;
      try {
        const active = await this.activeChecker();
        if (!active) {
          this.dbIdle = true;
          return;
        }
        this.lastActivityAt = now.getTime();
      } catch {
        // Keep ticking if the check fails transiently.
      } finally {
        this.checkingIdle = false;
      }
    }
    this.ticking = true;
    try {
      const updated: LiveQuote[] = [];
      const movedParents = new Map<string, number>();
      const live = [...this.instruments.values()].filter((i) => i.enabled && !i.halted);
      // Independent instruments first, then linked ones (which follow their parent).
      for (const pass of [false, true]) {
        for (const info of live) {
          const g = this.gens.get(info.id);
          const q = this.quotes.get(info.id);
          if (!q || !g || Boolean(g.parentId) !== pass) continue;
          const elapsed = Math.min(Math.max((now.getTime() - g.lastStepAt) / 1000, 0.2), 10);
          if (g.parentId) {
            const parentPrice = movedParents.get(g.parentId);
            if (parentPrice === undefined) continue;
            g.lastStepAt = now.getTime();
            const decay = Math.exp(-elapsed / 600);
            g.basis = (g.basis ?? 0) * decay + Math.sqrt(1 - decay * decay) * 0.0004 * gaussian(g.rand);
            g.price = parentPrice * (g.ratio ?? 1) * Math.exp(g.basis);
          } else {
            // Not every instrument trades every second; this keeps the tape natural.
            if (g.rand() > 0.75) continue;
            g.lastStepAt = now.getTime();
            g.price = g.gen.step(g.price, elapsed);
          }
          let next = roundToTick(g.price, info.tickSize);
          if (next.lte(0)) next = info.tickSize;
          this.applyPrice(q, next, now);
          movedParents.set(info.id, g.price);
          updated.push(q);
        }
      }
      if (updated.length) {
        await this.persist(updated, now);
        this.lastTickAt = now;
        this.lastTickError = null;
        this.emit("tick", updated);
      }
    } catch (err) {
      this.lastTickError = (err as Error).message;
      console.error("market tick failed", err);
    } finally {
      this.ticking = false;
    }
  }

  private applyPrice(q: LiveQuote, price: Dec, now: Date) {
    this.rollDayIfNeeded(q, now);
    q.ltp = price;
    if (price.gt(q.high)) q.high = price;
    if (price.lt(q.low)) q.low = price;
    q.sequence += 1n;
    q.updatedAt = now;
  }

  private async persist(quotes: LiveQuote[], now: Date): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO quotes (instrument_id, ltp, open, high, low, prev_close, trading_day, sequence, updated_at)
         SELECT i, l, o, h, lo, pc, d, sq, $9::timestamptz
         FROM unnest($1::uuid[], $2::numeric[], $3::numeric[], $4::numeric[], $5::numeric[], $6::numeric[], $7::text[], $8::bigint[])
           AS x(i, l, o, h, lo, pc, d, sq)
         ON CONFLICT (instrument_id) DO UPDATE SET
           ltp = EXCLUDED.ltp, open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
           prev_close = EXCLUDED.prev_close, trading_day = EXCLUDED.trading_day,
           sequence = EXCLUDED.sequence, updated_at = EXCLUDED.updated_at`,
        [
          quotes.map((q) => q.instrumentId),
          quotes.map((q) => q.ltp.toFixed()),
          quotes.map((q) => q.open.toFixed()),
          quotes.map((q) => q.high.toFixed()),
          quotes.map((q) => q.low.toFixed()),
          quotes.map((q) => q.prevClose.toFixed()),
          quotes.map((q) => q.tradingDay),
          quotes.map((q) => q.sequence.toString()),
          now.toISOString(),
        ],
      );
      const minute = minuteStart(now).toISOString();
      const day = istDayStart(now).toISOString();
      const ids: string[] = [];
      const res: number[] = [];
      const buckets: string[] = [];
      const prices: string[] = [];
      for (const q of quotes) {
        ids.push(q.instrumentId, q.instrumentId);
        res.push(60, 86400);
        buckets.push(minute, day);
        prices.push(q.ltp.toFixed(), q.ltp.toFixed());
      }
      await client.query(
        `INSERT INTO candles (instrument_id, resolution, bucket_start, open, high, low, close, tick_count)
         SELECT i, r, b, p, p, p, p, 1
         FROM unnest($1::uuid[], $2::int[], $3::timestamptz[], $4::numeric[]) AS x(i, r, b, p)
         ON CONFLICT (instrument_id, resolution, bucket_start) DO UPDATE SET
           high = GREATEST(candles.high, EXCLUDED.high),
           low = LEAST(candles.low, EXCLUDED.low),
           close = EXCLUDED.close,
           tick_count = candles.tick_count + 1`,
        [ids, res, buckets, prices],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  getInstrument(id: string): InstrumentInfo | undefined {
    return this.instruments.get(id);
  }

  getInstrumentBySymbol(symbol: string): InstrumentInfo | undefined {
    const id = this.symbolIndex.get(symbol.toUpperCase());
    return id ? this.instruments.get(id) : undefined;
  }

  getQuote(id: string): LiveQuote | undefined {
    return this.quotes.get(id);
  }

  quoteDto(q: LiveQuote): QuoteDto {
    const info = this.instruments.get(q.instrumentId);
    const change = q.ltp.minus(q.prevClose);
    const changePct = q.prevClose.isZero() ? dec(0) : change.div(q.prevClose).mul(100);
    return {
      instrumentId: q.instrumentId,
      symbol: info?.symbol ?? "",
      ltp: q.ltp.toFixed(),
      open: q.open.toFixed(),
      high: q.high.toFixed(),
      low: q.low.toFixed(),
      prevClose: q.prevClose.toFixed(),
      change: change.toFixed(),
      changePct: changePct.toFixed(2),
      sequence: q.sequence.toString(),
      updatedAt: q.updatedAt.toISOString(),
    };
  }

  snapshot(): QuoteDto[] {
    return [...this.quotes.values()]
      .filter((q) => this.instruments.get(q.instrumentId)?.enabled)
      .map((q) => this.quoteDto(q));
  }

  /**
   * Simulated five-level depth around the last price. It is synthetic (there is
   * no real order book behind the simulation) and is labelled as such in the UI.
   */
  depth(id: string) {
    const q = this.quotes.get(id);
    const info = this.instruments.get(id);
    if (!q || !info) return null;
    const rand = mulberry32(hashSeed(`${id}:${q.sequence}`));
    const unit = info.segment === "EQUITY" ? 25 : 3;
    const bids = [];
    const asks = [];
    for (let level = 1; level <= 5; level++) {
      const offset = info.tickSize.mul(level);
      bids.push({ price: s(q.ltp.minus(offset)), quantity: Math.ceil(rand() * unit * level * 4), orders: 1 + Math.floor(rand() * 9) });
      asks.push({ price: s(q.ltp.plus(offset)), quantity: Math.ceil(rand() * unit * level * 4), orders: 1 + Math.floor(rand() * 9) });
    }
    return {
      simulated: true,
      bids,
      asks,
      totalBidQuantity: bids.reduce((a, b) => a + b.quantity, 0),
      totalAskQuantity: asks.reduce((a, b) => a + b.quantity, 0),
    };
  }

  /** Admin live price steering: moves an instrument's price immediately, persists quote & candle, and notifies subscribers. */
  async setPriceByAdmin(id: string, targetPrice: string): Promise<LiveQuote> {
    const info = this.instruments.get(id);
    const q = this.quotes.get(id);
    if (!info || !q) throw new Error("unknown instrument");
    const rounded = roundToTick(Number(targetPrice), info.tickSize);
    const next = rounded.lte(0) ? info.tickSize : rounded;
    const now = new Date();
    this.applyPrice(q, next, now);
    const g = this.gens.get(id);
    if (g) {
      g.price = next.toNumber();
      g.lastStepAt = now.getTime();
    }
    await this.persist([q], now);
    this.lastTickAt = now;
    this.emit("tick", [q]);
    return q;
  }

  /** Test hook used by the automated test-suite only (not reachable from any API route). */
  setPriceForTest(id: string, price: string): LiveQuote {
    if (process.env.NODE_ENV !== "test") throw new Error("setPriceForTest is only available in tests");
    const q = this.quotes.get(id);
    if (!q) throw new Error("unknown instrument");
    this.applyPrice(q, dec(price), new Date());
    const g = this.gens.get(id);
    if (g) g.price = Number(price);
    this.emit("tick", [q]);
    return q;
  }
}
