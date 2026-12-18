"use client";

import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { fmt } from "@/lib/format";
import { quotesStore } from "@/lib/quotes-store";
import type { Instrument } from "@/lib/types";

/** IST offset: the chart library renders UTC, so bars are shifted to show Indian time. */
const IST = 19800;
export const INTERVALS = [
  { id: "1m", label: "1m", seconds: 60 },
  { id: "3m", label: "3m", seconds: 180 },
  { id: "5m", label: "5m", seconds: 300 },
  { id: "15m", label: "15m", seconds: 900 },
  { id: "30m", label: "30m", seconds: 1800 },
  { id: "1h", label: "1H", seconds: 3600 },
  { id: "1D", label: "1D", seconds: 86400 },
] as const;
export type IntervalId = (typeof INTERVALS)[number]["id"];
export type ChartKind = "candles" | "line" | "area";

interface Bar {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function accentColors(accent: "brand" | "up" | "down") {
  if (accent === "up") {
    return {
      lineColor: cssVar("--up", "#10B981"),
      topColor: "rgba(16, 185, 129, 0.24)",
      bottomColor: "rgba(16, 185, 129, 0.01)",
    };
  }
  if (accent === "down") {
    return {
      lineColor: cssVar("--down", "#EF4444"),
      topColor: "rgba(239, 68, 68, 0.24)",
      bottomColor: "rgba(239, 68, 68, 0.01)",
    };
  }
  return {
    lineColor: cssVar("--buy", "#1A63FD"),
    topColor: "rgba(26, 99, 253, 0.24)",
    bottomColor: "rgba(26, 99, 253, 0.01)",
  };
}

function sma(bars: Bar[], period: number) {
  const out: { time: UTCTimestamp; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i]!.close;
    if (i >= period) sum -= bars[i - period]!.close;
    if (i >= period - 1) out.push({ time: bars[i]!.time, value: sum / period });
  }
  return out;
}

function ema(bars: Bar[], period: number) {
  const out: { time: UTCTimestamp; value: number }[] = [];
  const k = 2 / (period + 1);
  let prev: number | undefined;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i]!.close;
    prev = prev === undefined ? c : c * k + prev * (1 - k);
    if (i >= period - 1) out.push({ time: bars[i]!.time, value: prev });
  }
  return out;
}

export function PriceChart({
  instrument,
  interval,
  kind,
  indicators = { sma20: false, ema50: false },
  compact = false,
  accent = "brand",
}: {
  instrument: Instrument;
  interval: IntervalId;
  kind: ChartKind;
  indicators?: { sma20: boolean; ema50: boolean };
  compact?: boolean;
  accent?: "brand" | "up" | "down";
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainRef = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | ISeriesApi<"Area"> | null>(null);
  const smaRef = useRef<ISeriesApi<"Line"> | null>(null);
  const emaRef = useRef<ISeriesApi<"Line"> | null>(null);
  const barsRef = useRef<Bar[]>([]);
  const accentRef = useRef(accent);
  accentRef.current = accent;
  const [legend, setLegend] = useState<Bar | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const seconds = useMemo(() => INTERVALS.find((i) => i.id === interval)!.seconds, [interval]);
  const dp = instrument.displayDecimals;

  // Create the chart once per instrument/kind.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: cssVar("--panel", "#FFFFFF") },
        textColor: cssVar("--muted", "#6F6F87"),
        fontFamily: getComputedStyle(document.body).fontFamily,
        fontSize: 11,
        attributionLogo: true,
      },
      grid: { vertLines: { color: cssVar("--chart-grid", "#E9ECF3") }, horzLines: { color: cssVar("--chart-grid", "#E9ECF3") } },
      rightPriceScale: { borderColor: cssVar("--line", "#E5E7EB") },
      timeScale: { borderColor: cssVar("--line", "#E5E7EB"), timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { locale: "en-IN", priceFormatter: (p: number) => fmt(p, dp) },
      handleScroll: !compact,
      handleScale: !compact,
    });
    const priceFormat = { type: "price" as const, precision: dp, minMove: Number(instrument.tickSize) };
    const ac = accentColors(accentRef.current);

    let main: ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | ISeriesApi<"Area">;
    if (kind === "candles") {
      main = chart.addSeries(CandlestickSeries, {
        upColor: cssVar("--up", "#10B981"),
        downColor: cssVar("--down", "#EF4444"),
        borderVisible: false,
        wickUpColor: cssVar("--up", "#10B981"),
        wickDownColor: cssVar("--down", "#EF4444"),
        priceFormat,
      });
    } else if (kind === "line") {
      main = chart.addSeries(LineSeries, { color: ac.lineColor, lineWidth: 2, priceFormat });
    } else {
      main = chart.addSeries(AreaSeries, {
        lineColor: ac.lineColor,
        topColor: ac.topColor,
        bottomColor: ac.bottomColor,
        lineWidth: 2,
        priceFormat,
      });
    }
    chartRef.current = chart;
    mainRef.current = main;
    smaRef.current = chart.addSeries(LineSeries, { color: "#b7862c", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat });
    emaRef.current = chart.addSeries(LineSeries, { color: "#8b5cf6", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat });

    const onMove = (p: MouseEventParams<Time>) => {
      const d = p.seriesData.get(main) as { open?: number; high?: number; low?: number; close?: number; value?: number; time: Time } | undefined;
      if (!d) {
        setLegend(barsRef.current.at(-1) ?? null);
        return;
      }
      const close = d.close ?? d.value ?? 0;
      setLegend({ time: d.time as UTCTimestamp, open: d.open ?? close, high: d.high ?? close, low: d.low ?? close, close });
    };
    chart.subscribeCrosshairMove(onMove);

    const onTheme = () => {
      const acNext = accentColors(accentRef.current);
      chart.applyOptions({
        layout: { background: { type: ColorType.Solid, color: cssVar("--panel", "#FFFFFF") }, textColor: cssVar("--muted", "#6F6F87") },
        grid: { vertLines: { color: cssVar("--chart-grid", "#E9ECF3") }, horzLines: { color: cssVar("--chart-grid", "#E9ECF3") } },
        rightPriceScale: { borderColor: cssVar("--line", "#E5E7EB") },
        timeScale: { borderColor: cssVar("--line", "#E5E7EB") },
      });
      if (kind === "line") (main as ISeriesApi<"Line">).applyOptions({ color: acNext.lineColor });
      else if (kind === "area") (main as ISeriesApi<"Area">).applyOptions(acNext);
    };
    window.addEventListener("aurum-theme", onTheme);
    return () => {
      window.removeEventListener("aurum-theme", onTheme);
      chart.unsubscribeCrosshairMove(onMove);
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
    };
  }, [instrument.id, instrument.tickSize, kind, dp, compact]);

  // Update series accent color cleanly without tearing down the chart instance.
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const ac = accentColors(accent);
    if (kind === "line") (main as ISeriesApi<"Line">).applyOptions({ color: ac.lineColor });
    else if (kind === "area") (main as ISeriesApi<"Area">).applyOptions(ac);
  }, [accent, kind]);

  function render(bars: Bar[], fit: boolean) {
    const main = mainRef.current;
    if (!main) return;
    if (kind === "candles") (main as ISeriesApi<"Candlestick">).setData(bars);
    else (main as ISeriesApi<"Line">).setData(bars.map((b) => ({ time: b.time, value: b.close })));
    smaRef.current?.setData(indicators.sma20 ? sma(bars, 20) : []);
    emaRef.current?.setData(indicators.ema50 ? ema(bars, 50) : []);
    if (fit) chartRef.current?.timeScale().fitContent();
  }

  // Load history whenever instrument / interval / chart kind changes.
  useEffect(() => {
    let cancelled = false;
    setState("loading");
    const limit = compact ? 240 : seconds >= 86400 ? 365 : 500;
    api<{ items: { time: string; open: string; high: string; low: string; close: string }[] }>(
      `/market/candles?instrumentId=${instrument.id}&interval=${interval}&limit=${limit}`,
    )
      .then((r) => {
        if (cancelled) return;
        const bars: Bar[] = r.items.map((c) => ({
          time: (Date.parse(c.time) / 1000 + IST) as UTCTimestamp,
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        barsRef.current = bars;
        render(bars, true);
        if (!compact && bars.length > 120) {
          chartRef.current?.timeScale().setVisibleLogicalRange({ from: bars.length - 120, to: bars.length + 5 });
        }
        setLegend(bars.at(-1) ?? null);
        setState(bars.length ? "ready" : "empty");
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrument.id, interval, kind, seconds, compact]);

  // Indicator toggles redraw without refetching.
  useEffect(() => {
    if (barsRef.current.length) render(barsRef.current, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indicators.sma20, indicators.ema50]);

  // Live updates from the simulated feed: extend or start the current bar.
  useEffect(() => {
    return quotesStore.subscribe(instrument.id, () => {
      const q = quotesStore.get(instrument.id);
      const main = mainRef.current;
      if (!q || !main || state === "loading") return;
      const price = Number(q.ltp);
      const t = Date.parse(q.updatedAt) / 1000 + IST;
      const bucket = (Math.floor(t / seconds) * seconds) as UTCTimestamp;
      const bars = barsRef.current;
      const last = bars.at(-1);
      if (last && bucket < last.time) return;
      let bar: Bar;
      if (last && last.time === bucket) {
        bar = { ...last, high: Math.max(last.high, price), low: Math.min(last.low, price), close: price };
        bars[bars.length - 1] = bar;
      } else {
        bar = { time: bucket, open: last?.close ?? price, high: Math.max(price, last?.close ?? price), low: Math.min(price, last?.close ?? price), close: price };
        bars.push(bar);
      }
      if (kind === "candles") (main as ISeriesApi<"Candlestick">).update(bar);
      else (main as ISeriesApi<"Line">).update({ time: bar.time, value: bar.close });
      if (indicators.sma20) smaRef.current?.setData(sma(bars, 20));
      if (indicators.ema50) emaRef.current?.setData(ema(bars, 50));
      setLegend((l) => (l === null || l.time === last?.time || l.time === bar.time ? bar : l));
      if (state === "empty") setState("ready");
    });
  }, [instrument.id, seconds, kind, state, indicators.sma20, indicators.ema50]);

  const up = legend ? legend.close >= legend.open : true;
  return (
    <div className="relative h-full min-h-[200px] w-full">
      <div ref={containerRef} className="h-full min-h-[200px] w-full" />
      {!compact && legend && (
        <div className="num pointer-events-none absolute top-2 left-3 z-10 flex flex-wrap gap-x-3 text-[11px] text-muted">
          {(["open", "high", "low", "close"] as const).map((k) => (
            <span key={k}>
              {k[0]!.toUpperCase()} <span className={up ? "text-up" : "text-down"}>{fmt(legend[k], dp)}</span>
            </span>
          ))}
          {indicators.sma20 && <span className="text-gold">SMA 20</span>}
          {indicators.ema50 && <span className="text-[#8b5cf6]">EMA 50</span>}
        </div>
      )}
      {state === "loading" && <div className="absolute inset-0 z-10 flex items-center justify-center bg-panel/60 text-muted">Loading chart…</div>}
      {state === "empty" && <div className="absolute inset-0 z-10 flex items-center justify-center text-muted">No price history yet for this interval.</div>}
      {state === "error" && <div className="absolute inset-0 z-10 flex items-center justify-center text-down">Could not load chart data.</div>}
    </div>
  );
}
