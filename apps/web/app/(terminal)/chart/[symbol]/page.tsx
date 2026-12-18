"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { AlertDialog } from "@/components/terminal/AlertDialog";
import { MarketDepth } from "@/components/terminal/MarketDepth";
import { OptionChainTab } from "@/components/terminal/OptionChainTab";
import { useOrderWindow } from "@/components/terminal/OrderWindow";
import { INTERVALS, PriceChart, type ChartKind, type IntervalId } from "@/components/terminal/PriceChart";
import { TimerTradePanel } from "@/components/terminal/TimerTradePanel";
import { Change, Pnl } from "@/components/ui/Change";
import { Empty } from "@/components/ui/Empty";
import { IconBell, IconPlus } from "@/components/ui/Icons";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime, fmtTime, ORDER_TYPE_LABEL, PRODUCT_LABEL } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Watchlist as WatchlistT } from "@/lib/types";

const PREF_KEY = "aurum.chart.prefs";

function initials(symbol: string): string {
  const clean = symbol.replace(/[^A-Z0-9]/g, "");
  return clean.slice(0, 2) || symbol.slice(0, 2);
}

function SplitHeroPrice({ value, decimals }: { value: string | undefined; decimals: number }) {
  const formatted = fmt(value, decimals);
  const dot = formatted.lastIndexOf(".");
  if (dot === -1 || formatted === "—") {
    return <span className="num text-[30px] leading-none font-bold tracking-[-0.02em] text-text sm:text-[32px]">₹{formatted}</span>;
  }
  return (
    <span className="num text-[30px] leading-none font-bold tracking-[-0.02em] sm:text-[32px]">
      <span className="text-text">₹{formatted.slice(0, dot)}</span>
      <span className="text-muted">{formatted.slice(dot)}</span>
    </span>
  );
}

export default function ChartPage() {
  const params = useParams<{ symbol: string }>();
  const symbol = decodeURIComponent(params.symbol ?? "").toUpperCase();
  const live = useLive();
  const account = useAccount();
  const toast = useToast();
  const inst = live.bySymbol.get(symbol);
  const quote = useQuote(inst?.id);
  const openOrder = useOrderWindow();
  const [tab, setTab] = useState<"overview" | "depth" | "options" | "activity">("overview");
  const [tradeMode, setTradeMode] = useState<"standard" | "timer">("timer");
  const [interval, setChartInterval] = useState<IntervalId>("5m");
  const [kind, setKind] = useState<ChartKind>("area");
  const [indicators, setIndicators] = useState({ sma20: false, ema50: false });
  const [alertOpen, setAlertOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}");
      if (saved.interval) setChartInterval(saved.interval);
      if (saved.kind) setKind(saved.kind);
      if (saved.indicators) setIndicators(saved.indicators);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    localStorage.setItem(PREF_KEY, JSON.stringify({ interval, kind, indicators }));
  }, [interval, kind, indicators]);

  const activeWatchlist = account.watchlists.find((w) => w.slot === 1) ?? account.watchlists[0];
  const inWatchlist = Boolean(inst && activeWatchlist?.items.some((it) => it.instrumentId === inst.id));

  const symbolOrders = useMemo(() => (inst ? account.orders.filter((o) => o.instrumentId === inst.id).slice(0, 8) : []), [account.orders, inst]);
  const symbolPosition = useMemo(() => (inst ? account.positions.find((p) => p.instrumentId === inst.id && p.netQuantity !== 0) : undefined), [account.positions, inst]);

  async function toggleWatchlist() {
    if (!inst || !activeWatchlist) return;
    try {
      const path = inWatchlist ? `/watchlists/${activeWatchlist.slot}/items/${inst.id}` : `/watchlists/${activeWatchlist.slot}/items`;
      const r = await api<{ items: WatchlistT[] }>(path, { method: inWatchlist ? "DELETE" : "POST", body: inWatchlist ? undefined : { instrumentId: inst.id } });
      account.setWatchlists(r.items);
      toast({ tone: "success", title: inWatchlist ? "Removed from watchlist" : "Added to watchlist", body: `${inst.symbol} · ${activeWatchlist.name}` });
    } catch (err) {
      toast({ tone: "error", title: "Watchlist not updated", body: errorMessage(err) });
    }
  }

  if (live.instruments.length && !inst) {
    return <Empty title="Instrument not found" body={`We couldn't find “${symbol}”.`} action={<Link href="/dashboard" className="font-semibold text-brand-2 hover:underline">Back to dashboard</Link>} />;
  }
  if (!inst) return null;

  return (
    <div className="flex min-h-full flex-col bg-bg">
      {/* Screenshot 1 Dark Navy Header with 3 pill tabs */}
      <div
        className="px-4 pt-3 pb-8 text-white lg:px-6"
        style={{ background: "radial-gradient(circle at top center, #162040 0%, #0A1128 75%)" }}
      >
        <div className="mx-auto flex max-w-[1100px] items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              aria-label="Back to dashboard"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-sm text-white transition hover:bg-white/20"
            >
              ←
            </Link>
            <span className="text-[15px] font-semibold text-white">{inst.segment === "EQUITY" ? "Stock" : inst.segment}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setAlertOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 transition hover:bg-white/20 hover:text-white"
              aria-label="Create price alert"
              title="Price alert"
            >
              <IconBell className="h-4 w-4" />
            </button>
            <button
              onClick={() => void toggleWatchlist()}
              className={`flex h-8 w-8 items-center justify-center rounded-full border text-sm font-bold transition ${
                inWatchlist ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-300" : "border-white/15 bg-white/10 text-white/85 hover:bg-white/20 hover:text-white"
              }`}
              aria-label={inWatchlist ? "Remove from watchlist" : "Add to watchlist"}
              title={inWatchlist ? "In watchlist" : "Add to watchlist"}
            >
              {inWatchlist ? "✓" : <IconPlus className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="scroll-thin mx-auto mt-3 flex max-w-[1100px] items-center justify-between gap-2 overflow-x-auto pb-0.5">
          <div className="flex items-center gap-2" role="tablist" aria-label="Instrument views">
            {(
              [
                ["overview", "Overview"],
                ["depth", "Market Depth"],
                ["options", "Option Chain"],
                ["activity", "Activity"],
              ] as const
            ).map(([id, label]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={`shrink-0 rounded-full px-4 py-1.5 text-[13px] font-semibold transition sm:px-5 ${
                    active ? "bg-white text-[#0A1128] shadow-xs" : "bg-navy-light text-white/80 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {inst.enabled && !inst.halted && (
            <div className="flex shrink-0 items-center rounded-full border border-white/15 bg-white/10 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setTradeMode("timer")}
                className={`rounded-full px-3 py-1 transition ${
                  tradeMode === "timer" ? "bg-emerald-500 text-white shadow-xs" : "text-white/80 hover:text-white"
                }`}
              >
                Timer Trade
              </button>
              {inst.tradable && (
                <button
                  type="button"
                  onClick={() => setTradeMode("standard")}
                  className={`rounded-full px-3 py-1 transition ${
                    tradeMode === "standard" ? "bg-white text-[#0A1128] shadow-xs" : "text-white/80 hover:text-white"
                  }`}
                >
                  Standard
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Overlapping Bento Surface matching Screenshot 1 */}
      <div className="mx-auto -mt-5 flex w-full max-w-[1100px] flex-1 flex-col gap-3 px-3 pb-3 lg:px-6">
        {/* Instrument Banner Card */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-line bg-panel px-4 py-3 shadow-[var(--shadow-card)]">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-sm font-bold text-white">
              {initials(inst.symbol)}
            </span>
            <div className="min-w-0">
              <h1 className="flex items-center gap-1.5 text-[15px] font-bold tracking-tight text-text">
                <span>{inst.symbol}</span>
                <span className="text-xs font-medium text-muted">• {inst.exchange}</span>
              </h1>
              <p className="truncate text-xs text-muted">{inst.name}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="num text-[12px] font-medium text-text">
              {quote?.updatedAt ? fmtDateTime(quote.updatedAt) : inst.priceUnit}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">{inst.priceUnit}</p>
          </div>
        </div>

        {/* Hero Price + Chart / Depth / Activity Card */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
            <div>
              <SplitHeroPrice value={quote?.ltp} decimals={inst.displayDecimals} />
              <div className="mt-1">
                <Change value={quote?.change} pct={quote?.changePct} decimals={inst.displayDecimals} className="text-xs font-semibold" />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-text">{inst.exchange}</span>
              {tab === "overview" && (
                <>
                  <div className="flex gap-1" role="group" aria-label="Chart type">
                    {(["area", "candles", "line"] as ChartKind[]).map((k) => (
                      <button
                        key={k}
                        onClick={() => setKind(k)}
                        aria-pressed={kind === k}
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize transition sm:px-3 ${
                          kind === k ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1" role="group" aria-label="Indicators">
                    <button
                      onClick={() => setIndicators((s) => ({ ...s, sma20: !s.sma20 }))}
                      aria-pressed={indicators.sma20}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold transition sm:px-3 ${
                        indicators.sma20 ? "border border-sky-border bg-sky-soft text-brand-2" : "bg-pill-idle text-pill-idle-text hover:text-text"
                      }`}
                    >
                      SMA 20
                    </button>
                    <button
                      onClick={() => setIndicators((s) => ({ ...s, ema50: !s.ema50 }))}
                      aria-pressed={indicators.ema50}
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold transition sm:px-3 ${
                        indicators.ema50 ? "bg-[#8b5cf6]/15 text-[#8b5cf6] ring-1 ring-[#8b5cf6]/40" : "bg-pill-idle text-pill-idle-text hover:text-text"
                      }`}
                    >
                      EMA 50
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {tab === "overview" && (
            <>
              <div className="relative h-[240px] sm:h-[280px] lg:min-h-[250px] lg:flex-1">
                <PriceChart
                  instrument={inst}
                  interval={interval}
                  kind={kind}
                  indicators={indicators}
                  accent={Number(quote?.change ?? 0) < 0 ? "down" : "up"}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2">
                <div className="scroll-thin flex gap-1.5 overflow-x-auto" role="group" aria-label="Interval">
                  {INTERVALS.map((i) => (
                    <button
                      key={i.id}
                      onClick={() => setChartInterval(i.id)}
                      aria-pressed={interval === i.id}
                      className={`num shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                        interval === i.id ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
                      }`}
                    >
                      {i.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted">Simulated IST prices · TradingView Lightweight Charts™</p>
              </div>
            </>
          )}

          {tab === "depth" && (
            <div className="flex-1 overflow-y-auto p-4">
              <MarketDepth instrument={inst} />
            </div>
          )}

          {tab === "options" && (
            <div className="flex-1 overflow-y-auto">
              <OptionChainTab instrument={inst} />
            </div>
          )}

          {tab === "activity" && (
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {symbolPosition && (
                <div className="rounded-2xl bg-panel-2/70 p-3.5">
                  <p className="text-xs font-semibold text-text">Open position ({PRODUCT_LABEL[symbolPosition.product]})</p>
                  <div className="num mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-muted">
                      Qty <strong className="text-text">{symbolPosition.netQuantity > 0 ? `+${symbolPosition.netQuantity}` : symbolPosition.netQuantity}</strong> · Avg {fmt(symbolPosition.averagePrice, inst.displayDecimals)}
                    </span>
                    <Pnl value={symbolPosition.realizedPnl} className="font-semibold" />
                  </div>
                </div>
              )}
              <div>
                <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Today’s orders ({symbolOrders.length})</h2>
                {symbolOrders.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">No orders placed for {inst.symbol} today.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {symbolOrders.map((o) => (
                      <li key={o.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <span className={`mr-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${o.side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"}`}>{o.side}</span>
                          <span className="font-semibold text-text">{ORDER_TYPE_LABEL[o.orderType]}</span>
                          <span className="ml-1.5 text-muted">{fmtTime(o.placedAt)}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="num font-semibold text-text">
                            {o.filledQuantity}/{o.quantity} @ {o.averagePrice ? fmt(o.averagePrice, inst.displayDecimals) : o.price ? fmt(o.price, inst.displayDecimals) : "Mkt"}
                          </span>
                          <StatusBadge status={o.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Today's Summary bento card below chart (matching Screenshot 1) */}
        {tab === "overview" && (
          <dl className="num grid grid-cols-2 gap-3 rounded-[var(--radius-card)] border border-line bg-panel px-4 py-3 text-xs shadow-[var(--shadow-card)] sm:grid-cols-4">
            <div>
              <dt className="text-[11px] text-muted">Open</dt>
              <dd className="font-semibold text-text">{fmt(quote?.open, inst.displayDecimals)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted">High</dt>
              <dd className="font-semibold text-up">{fmt(quote?.high, inst.displayDecimals)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted">Low</dt>
              <dd className="font-semibold text-down">{fmt(quote?.low, inst.displayDecimals)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted">Prev. close</dt>
              <dd className="font-semibold text-text">{fmt(quote?.prevClose, inst.displayDecimals)}</dd>
            </div>
          </dl>
        )}

        {/* Timer Trade Panel OR Sticky Dual Bottom Action Bar */}
        {inst.enabled && !inst.halted && (tradeMode === "timer" || !inst.tradable) ? (
          <TimerTradePanel instrument={inst} />
        ) : (
          inst.tradable && (
            <div className="sticky bottom-0 z-20 grid grid-cols-2 gap-3 bg-bg/95 pt-1 pb-2 backdrop-blur-xs">
              <button
                className="rounded-full border border-line bg-panel py-3 text-[14px] font-semibold text-text shadow-[var(--shadow-card)] transition hover:border-sell/40 hover:bg-sell-soft hover:text-sell"
                onClick={() => openOrder({ instrumentId: inst.id, side: "SELL" })}
              >
                Sell
              </button>
              <button
                className="rounded-full bg-cta-buy py-3 text-[14px] font-semibold text-white shadow-[var(--shadow-card)] transition hover:brightness-110"
                onClick={() => openOrder({ instrumentId: inst.id, side: "BUY" })}
              >
                Buy
              </button>
            </div>
          )
        )}
      </div>

      {alertOpen && <AlertDialog instrument={inst} onClose={() => setAlertOpen(false)} />}
    </div>
  );
}
