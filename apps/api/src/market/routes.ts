import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.ts";
import { requireAuth } from "../auth/middleware.ts";
import { notFound } from "../lib/errors.ts";
import { s } from "../lib/decimal.ts";
import { instrumentDto, type MarketEngine } from "./engine.ts";

const INTERVALS: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "1D": 86400 };

const candlesQuery = z.object({
  instrumentId: z.uuid(),
  interval: z.enum(["1m", "3m", "5m", "15m", "30m", "1h", "1D"]).default("5m"),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(10).max(1500).default(400),
});

interface CandleRow {
  t: Date;
  open: { toString(): string };
  high: { toString(): string };
  low: { toString(): string };
  close: { toString(): string };
}

export function marketRouter(engine: MarketEngine): Router {
  const r = Router();

  r.get("/time", (_req, res) => {
    res.json({ serverTime: new Date().toISOString() });
  });

  r.get("/platform", async (_req, res) => {
    const settings = await prisma().platformSettings.findUnique({ where: { id: 1 } });
    res.json({
      marketStatus: engine.status,
      announcement: settings?.announcement ?? null,
      startingCapital: settings ? s(settings.startingCapital, 2) : null,
      dataSource: "SIMULATED",
      serverTime: new Date().toISOString(),
    });
  });

  r.use(requireAuth);

  r.get("/instruments", (req, res) => {
    const q = String(req.query.q ?? "").trim().toUpperCase().slice(0, 40);
    const list = [...engine.instruments.values()]
      .filter((i) => i.enabled)
      .filter((i) => !q || i.symbol.toUpperCase().includes(q) || i.name.toUpperCase().includes(q))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(instrumentDto);
    res.json({ items: list });
  });

  r.get("/quotes", (_req, res) => {
    res.json({ items: engine.snapshot(), marketStatus: engine.status, serverTime: new Date().toISOString() });
  });

  r.get("/quotes/:instrumentId", (req, res) => {
    const id = z.uuid().parse(req.params.instrumentId);
    const inst = engine.getInstrument(id);
    const q = engine.getQuote(id);
    if (!inst || !inst.enabled || !q) throw notFound("Instrument");
    res.json({ instrument: instrumentDto(inst), quote: engine.quoteDto(q), depth: engine.depth(id) });
  });

  r.get("/candles", async (req, res) => {
    const query = candlesQuery.parse(req.query);
    const inst = engine.getInstrument(query.instrumentId);
    if (!inst || !inst.enabled) throw notFound("Instrument");
    const seconds = INTERVALS[query.interval]!;
    const to = query.to ? new Date(query.to) : new Date(Date.now() + 60_000);
    let rows: CandleRow[];
    if (seconds === 86400) {
      rows = await prisma().$queryRaw<CandleRow[]>`
        SELECT bucket_start AS t, open, high, low, close FROM (
          SELECT bucket_start, open, high, low, close FROM candles
          WHERE instrument_id = ${inst.id}::uuid AND resolution = 86400 AND bucket_start < ${to}
          ORDER BY bucket_start DESC LIMIT ${query.limit}
        ) d ORDER BY bucket_start ASC`;
    } else {
      const interval = `${seconds} seconds`;
      const minBucket = new Date(to.getTime() - Math.max(query.limit * seconds * 2, 86_400) * 1000);
      rows = await prisma().$queryRaw<CandleRow[]>`
        SELECT t, open, high, low, close FROM (
          SELECT date_bin(${interval}::interval, bucket_start, TIMESTAMPTZ '2000-01-03 00:00:00+05:30') AS t,
                 (array_agg(open ORDER BY bucket_start ASC))[1] AS open,
                 max(high) AS high,
                 min(low) AS low,
                 (array_agg(close ORDER BY bucket_start DESC))[1] AS close
          FROM candles
          WHERE instrument_id = ${inst.id}::uuid AND resolution = 60 AND bucket_start >= ${minBucket} AND bucket_start < ${to}
          GROUP BY 1 ORDER BY 1 DESC LIMIT ${query.limit}
        ) d ORDER BY t ASC`;
    }
    res.json({
      instrumentId: inst.id,
      interval: query.interval,
      simulated: true,
      items: rows.map((c) => ({ time: c.t.toISOString(), open: s(c.open), high: s(c.high), low: s(c.low), close: s(c.close) })),
    });
  });

  return r;
}
