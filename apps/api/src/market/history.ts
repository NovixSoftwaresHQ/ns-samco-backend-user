import type pg from "pg";
import { gaussian, hashSeed, mulberry32, PathGenerator } from "./rng.ts";
import { istDay, istDayStart } from "../lib/time.ts";

export interface SeedInstrument {
  id: string;
  symbol: string;
  basePrice: string;
  tickSize: string;
  volatilityBps: number;
}

export interface SeededQuote {
  ltp: string;
  open: string;
  high: string;
  low: string;
  prevClose: string;
  tradingDay: string;
}

interface Bar {
  t: Date;
  o: number;
  h: number;
  l: number;
  c: number;
  n: number;
}

const DAY_MS = 86_400_000;
// Overridable so the automated test-suite can seed a small history quickly.
const INTRADAY_DAYS = Number(process.env.HISTORY_INTRADAY_DAYS ?? 3);
const DAILY_HISTORY_DAYS = Number(process.env.HISTORY_DAILY_DAYS ?? 365);
const STEP_SECONDS = 5;

export function tickDecimals(tick: string): number {
  const [, frac] = tick.split(".");
  return frac ? frac.replace(/0+$/, "").length : 0;
}

function roundTick(p: number, tick: number, decimals: number): number {
  return Number((Math.max(Math.round(p / tick), 1) * tick).toFixed(decimals));
}

function normalizeBar(b: Bar, tick: number, decimals: number): Bar {
  const o = roundTick(b.o, tick, decimals);
  const c = roundTick(b.c, tick, decimals);
  const h = Math.max(roundTick(b.h, tick, decimals), o, c);
  const l = Math.min(roundTick(b.l, tick, decimals), o, c);
  return { t: b.t, o, h, l, c, n: b.n };
}

/**
 * Generates a SIMULATED year of daily bars plus three days of one-minute bars
 * ending at `now`, deterministic per symbol, then rescales the whole path so the
 * latest price equals the configured base price (keeps price levels realistic).
 */
function generate(inst: SeedInstrument, now: Date): { daily: Bar[]; minutes: Bar[] } {
  const rand = mulberry32(hashSeed(inst.symbol));
  const gen = new PathGenerator(rand, inst.volatilityBps / 10000);
  const intradayStart = new Date(istDayStart(now).getTime() - INTRADAY_DAYS * DAY_MS);
  const dailyStart = new Date(intradayStart.getTime() - DAILY_HISTORY_DAYS * DAY_MS);

  const daily: Bar[] = [];
  let price = Number(inst.basePrice);
  for (let d = 0; d < DAILY_HISTORY_DAYS; d++) {
    const o = price;
    let h = o;
    let l = o;
    for (let k = 0; k < 48; k++) {
      price = gen.step(price, 1800);
      if (price > h) h = price;
      if (price < l) l = price;
    }
    daily.push({ t: new Date(dailyStart.getTime() + d * DAY_MS), o, h, l, c: price, n: 48 });
  }

  const minutes: Bar[] = [];
  const endMinute = Math.floor(now.getTime() / 60000) * 60000;
  for (let t = intradayStart.getTime(); t < endMinute; t += 60000) {
    const o = price;
    let h = o;
    let l = o;
    for (let k = 0; k < 60 / STEP_SECONDS; k++) {
      price = gen.step(price, STEP_SECONDS);
      if (price > h) h = price;
      if (price < l) l = price;
    }
    minutes.push({ t: new Date(t), o, h, l, c: price, n: 60 / STEP_SECONDS });
  }

  const k = Number(inst.basePrice) / price;
  const scale = (b: Bar): Bar => ({ ...b, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k });
  return { daily: daily.map(scale), minutes: minutes.map(scale) };
}

/** Child bars = parent bars x ratio x slowly varying basis (a few basis points). */
function deriveLinked(parent: { daily: Bar[]; minutes: Bar[] }, ratio: number, symbol: string): { daily: Bar[]; minutes: Bar[] } {
  const rand = mulberry32(hashSeed(`${symbol}:basis`));
  let basis = 0;
  const map = (bars: Bar[]) =>
    bars.map((b) => {
      basis = basis * 0.97 + 0.00012 * gaussian(rand);
      const f = ratio * Math.exp(basis);
      return { ...b, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f };
    });
  return { daily: map(parent.daily), minutes: map(parent.minutes) };
}

async function loadBars(pool: pg.Pool, instrumentId: string): Promise<{ daily: Bar[]; minutes: Bar[] }> {
  const rows = await pool.query<{ r: number; t: Date; o: string; h: string; l: string; c: string; n: number }>(
    `SELECT resolution AS r, bucket_start AS t, open AS o, high AS h, low AS l, close AS c, tick_count AS n
     FROM candles WHERE instrument_id = $1 ORDER BY bucket_start`,
    [instrumentId],
  );
  const daily: Bar[] = [];
  const minutes: Bar[] = [];
  for (const r of rows.rows) {
    const bar = { t: new Date(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), n: r.n };
    (r.r === 60 ? minutes : daily).push(bar);
  }
  return { daily, minutes };
}

/**
 * Seeds chart history for an instrument with none. Linked instruments are derived
 * from their parent's stored history. History is generated once; after restarts the
 * engine continues from the last stored price and outage gaps stay visible.
 */
export async function seedHistoryIfEmpty(
  pool: pg.Pool,
  inst: SeedInstrument,
  now: Date,
  parent?: SeedInstrument,
): Promise<SeededQuote | null> {
  const existing = await pool.query("SELECT 1 FROM candles WHERE instrument_id = $1 LIMIT 1", [inst.id]);
  if (existing.rowCount && existing.rowCount > 0) return null;

  const tick = Number(inst.tickSize);
  const decimals = tickDecimals(inst.tickSize);
  let raw: { daily: Bar[]; minutes: Bar[] };
  if (parent) {
    const parentBars = await loadBars(pool, parent.id);
    raw = parentBars.minutes.length
      ? deriveLinked(parentBars, Number(inst.basePrice) / Number(parent.basePrice), inst.symbol)
      : generate(inst, now);
  } else {
    raw = generate(inst, now);
  }
  const minutes = raw.minutes.map((b) => normalizeBar(b, tick, decimals));

  // Daily bars covering the intraday window are aggregated from the minute bars.
  const intradayStart = minutes[0]?.t.getTime() ?? now.getTime();
  const byDay = new Map<number, Bar>();
  for (const m of minutes) {
    const key = istDayStart(m.t).getTime();
    const bar = byDay.get(key);
    if (!bar) byDay.set(key, { ...m, t: new Date(key) });
    else {
      bar.h = Math.max(bar.h, m.h);
      bar.l = Math.min(bar.l, m.l);
      bar.c = m.c;
      bar.n += m.n;
    }
  }
  const daily = [
    ...raw.daily.filter((b) => b.t.getTime() < intradayStart).map((b) => normalizeBar(b, tick, decimals)),
    ...[...byDay.values()].sort((a, b) => a.t.getTime() - b.t.getTime()),
  ];

  await insertBars(pool, inst.id, 86400, daily, decimals);
  await insertBars(pool, inst.id, 60, minutes, decimals);

  const todayStart = istDayStart(now).getTime();
  const today = byDay.get(todayStart);
  const previous = daily.filter((b) => b.t.getTime() < todayStart).at(-1);
  const ltp = (minutes.at(-1) ?? daily.at(-1))?.c ?? Number(inst.basePrice);
  return {
    ltp: ltp.toFixed(decimals),
    open: (today?.o ?? ltp).toFixed(decimals),
    high: Math.max(today?.h ?? ltp, ltp).toFixed(decimals),
    low: Math.min(today?.l ?? ltp, ltp).toFixed(decimals),
    prevClose: (previous?.c ?? ltp).toFixed(decimals),
    tradingDay: istDay(now),
  };
}

async function insertBars(pool: pg.Pool, instrumentId: string, resolution: number, bars: Bar[], decimals: number) {
  const CHUNK = 5000;
  for (let i = 0; i < bars.length; i += CHUNK) {
    const chunk = bars.slice(i, i + CHUNK);
    await pool.query(
      `INSERT INTO candles (instrument_id, resolution, bucket_start, open, high, low, close, tick_count)
       SELECT $1::uuid, $2::int, t, o, h, l, c, n
       FROM unnest($3::timestamptz[], $4::numeric[], $5::numeric[], $6::numeric[], $7::numeric[], $8::int[]) AS x(t, o, h, l, c, n)
       ON CONFLICT DO NOTHING`,
      [
        instrumentId,
        resolution,
        chunk.map((b) => b.t.toISOString()),
        chunk.map((b) => b.o.toFixed(decimals)),
        chunk.map((b) => b.h.toFixed(decimals)),
        chunk.map((b) => b.l.toFixed(decimals)),
        chunk.map((b) => b.c.toFixed(decimals)),
        chunk.map((b) => b.n),
      ],
    );
  }
}
