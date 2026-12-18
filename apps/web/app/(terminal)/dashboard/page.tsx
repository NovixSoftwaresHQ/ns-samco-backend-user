"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useLive } from "@/components/providers/LiveProvider";
import { useSession } from "@/components/providers/SessionProvider";
import { useOrderWindow } from "@/components/terminal/OrderWindow";
import { useSupportChat } from "@/components/terminal/SupportChatModal";
import { PriceChart, type IntervalId } from "@/components/terminal/PriceChart";
import { Change, Pnl } from "@/components/ui/Change";
import { Card, SplitCanvasHeader } from "@/components/ui/Empty";
import { Sparkline } from "@/components/ui/Sparkline";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { fmt, fmtMoney, fmtPct, ORDER_TYPE_LABEL } from "@/lib/format";
import { useLiveHoldings, useLivePositions } from "@/lib/pnl";
import { quotesStore, useQuote, useQuotesVersion } from "@/lib/quotes-store";
import type { Instrument } from "@/lib/types";

const OVERVIEW = ["NIFTY 50", "SENSEX", "GOLD", "USDINR", "CRUDEOIL"];
const CHART_TIMEFRAMES: { id: IntervalId; label: string }[] = [
  { id: "1m", label: "1m" },
  { id: "5m", label: "5m" },
  { id: "15m", label: "15m" },
  { id: "1h", label: "1H" },
  { id: "1D", label: "1D" },
];

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

function initials(symbol: string): string {
  const clean = symbol.replace(/[^A-Z0-9]/g, "");
  return clean.slice(0, 2) || symbol.slice(0, 2);
}

function SplitMoneyHero({ value }: { value: string | number | null | undefined }) {
  const formatted = fmtMoney(value);
  const dot = formatted.lastIndexOf(".");
  if (dot === -1 || formatted === "—") {
    return <span className="num text-[28px] leading-tight font-bold tracking-[-0.02em] text-text-strong">{formatted}</span>;
  }
  return (
    <span className="num text-[28px] leading-tight font-bold tracking-[-0.02em]">
      <span className="text-text-strong">{formatted.slice(0, dot)}</span>
      <span className="text-muted">{formatted.slice(dot)}</span>
    </span>
  );
}

function OverviewPill({ inst, active, onClick }: { inst: Instrument; active: boolean; onClick: () => void }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap transition ${
        active ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
      }`}
    >
      {inst.symbol}
    </button>
  );
}

function Movers() {
  const live = useLive();
  const openOrder = useOrderWindow();
  useQuotesVersion();
  const rows = live.instruments
    .filter((i) => i.tradable)
    .map((i) => ({ inst: i, q: quotesStore.get(i.id) }))
    .filter((r) => r.q)
    .sort((a, b) => Number(b.q!.changePct) - Number(a.q!.changePct));
  const gainers = rows.slice(0, 5);
  const losers = rows.slice(-5).reverse();

  const List = ({ title, items }: { title: string; items: typeof rows }) => (
    <Card title={title}>
      <ul className="divide-y divide-line px-2 py-1">
        {items.map(({ inst, q }) => {
          const dir = Number(q!.change ?? 0);
          const sparkDir = dir > 0 ? "up" : dir < 0 ? "down" : "flat";
          return (
            <li
              key={inst.id}
              className="group flex items-center justify-between gap-2 rounded-xl border-none px-3 py-2.5 transition hover:bg-panel hover:shadow-[var(--shadow-row)]"
            >
              <Link href={`/chart/${encodeURIComponent(inst.symbol)}`} className="flex min-w-0 flex-1 items-center gap-2.5">
                <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-[10px] font-bold text-white">
                  {initials(inst.symbol)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-semibold text-text group-hover:text-brand-2">{inst.symbol}</span>
                  <span className="block text-[11px] text-muted">{inst.exchange}</span>
                </span>
              </Link>
              <Sparkline points={quotesStore.history(inst.id)} direction={sparkDir} width={50} height={20} filled={false} className="hidden sm:block" />
              <span className="flex items-center gap-2">
                <span className="hidden gap-1 group-hover:flex">
                  <button
                    className="rounded-full bg-cta-buy px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
                    onClick={() => openOrder({ instrumentId: inst.id, side: "BUY" })}
                    aria-label={`Buy ${inst.symbol}`}
                  >
                    B
                  </button>
                  <button
                    className="rounded-full bg-sell px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
                    onClick={() => openOrder({ instrumentId: inst.id, side: "SELL" })}
                    aria-label={`Sell ${inst.symbol}`}
                  >
                    S
                  </button>
                </span>
                <span className="text-right">
                  <span className="num block text-[13px] font-semibold text-text">{fmt(q!.ltp, inst.displayDecimals)}</span>
                  <Change pct={q!.changePct} className="block text-[11px] font-medium" />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <List title="Top gainers" items={gainers} />
      <List title="Top losers" items={losers} />
    </div>
  );
}

export default function DashboardPage() {
  const { user } = useSession();
  const live = useLive();
  const account = useAccount();
  const positions = useLivePositions(account.positions);
  const holdings = useLiveHoldings(account.holdings);
  const openOrder = useOrderWindow();
  const { openChat } = useSupportChat();

  const [overview, setOverview] = useState("NIFTY 50");
  const [interval, setInterval] = useState<IntervalId>("5m");
  const [holdPnlMode, setHoldPnlMode] = useState<"day" | "total">("total");
  const [holdFilter, setHoldFilter] = useState<"gaining" | "losing">("gaining");
  const [posPnlMode, setPosPnlMode] = useState<"day" | "total">("total");
  const [posFilter, setPosFilter] = useState<"gaining" | "losing">("gaining");
  const [orderFilter, setOrderFilter] = useState<"all" | "pending">("all");

  const overviewInst = live.bySymbol.get(overview);
  const overviewQuote = useQuote(overviewInst?.id);
  const overviewList = useMemo(() => OVERVIEW.map((s) => live.bySymbol.get(s)).filter((i): i is Instrument => Boolean(i)), [live.bySymbol]);

  const f = account.funds;
  const usedMargin = f ? Number(f.usedMargin) + Number(f.blockedForOrders) : 0;

  const filteredHoldings = useMemo(() => {
    const sorted = [...holdings.rows].sort((a, b) => Math.abs(b.pnlLive) - Math.abs(a.pnlLive));
    return sorted.filter((r) => (holdFilter === "gaining" ? r.pnlLive >= 0 : r.pnlLive < 0)).slice(0, 4);
  }, [holdings.rows, holdFilter]);

  const activePositions = useMemo(() => positions.rows.filter((p) => p.netQuantity !== 0), [positions.rows]);
  const filteredPositions = useMemo(() => {
    return activePositions.filter((r) => (posFilter === "gaining" ? r.total >= 0 : r.total < 0)).slice(0, 4);
  }, [activePositions, posFilter]);

  const filteredOrders = useMemo(() => {
    const list = orderFilter === "pending" ? account.orders.filter((o) => o.status === "OPEN" || o.status === "TRIGGER_PENDING") : account.orders;
    return list.slice(0, 5);
  }, [account.orders, orderFilter]);

  const analytics = useMemo(() => {
    const realizedList = positions.rows.map((p) => Number(p.realizedPnl)).filter((v) => v !== 0);
    const wins = realizedList.filter((v) => v > 0);
    const losses = realizedList.filter((v) => v < 0);
    const total = realizedList.length;
    const winRate = total > 0 ? Math.round((wins.length / total) * 100) : 0;
    const avgProfit = wins.length ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
    const avgLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
    return { total, winRate, avgProfit, avgLoss };
  }, [positions.rows]);

  const quickMarkets = useMemo(
    () =>
      ["GOLD", "GOLDM", "USDINR", "CRUDEOIL", "NIFTY 50", "RELIANCE"]
        .map((sym) => live.bySymbol.get(sym))
        .filter((i): i is Instrument => Boolean(i)),
    [live.bySymbol],
  );

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title={
          <>
            {greeting()}, {user.displayName.split(" ")[0]}
          </>
        }
        subtitle="Here’s your paper portfolio at a glance."
        right={
          <span className="num rounded-full border border-white/15 bg-navy-light px-3.5 py-1 text-xs text-white/80">
            Client ID <strong className="font-semibold text-white">{user.clientCode}</strong>
          </span>
        }
      />

      <div className="mx-auto -mt-7 max-w-[1200px] space-y-4 px-4 lg:px-6">
        {/* Row 1: Market Overview (2/3) + Funds (1/3) matching Screenshot 4 */}
        <div className="grid gap-4 xl:grid-cols-3">
          <Card
            className="xl:col-span-2"
            title="Market overview"
            actions={
              <div className="flex items-center gap-1" role="group" aria-label="Chart timeframe">
                {CHART_TIMEFRAMES.map((tf) => (
                  <button
                    key={tf.id}
                    onClick={() => setInterval(tf.id)}
                    className={`num rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      interval === tf.id ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
                    }`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>
            }
          >
            <div role="tablist" aria-label="Market overview" className="scroll-thin flex gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5">
              {overviewList.map((i) => (
                <OverviewPill key={i.id} inst={i} active={overview === i.symbol} onClick={() => setOverview(i.symbol)} />
              ))}
            </div>
            <div className="grid gap-3 p-3 md:grid-cols-[1fr_210px]">
              <div className="h-[210px] min-w-0">
                {overviewInst && <PriceChart instrument={overviewInst} interval={interval} kind="area" compact />}
              </div>
              {overviewInst && (
                <div className="flex flex-col justify-between rounded-2xl bg-panel-2/70 p-3.5">
                  <div>
                    <p className="text-[11px] font-medium text-muted">{overviewInst.name}</p>
                    <p className="num mt-1 text-[20px] font-bold tracking-tight text-text">{fmt(overviewQuote?.ltp, overviewInst.displayDecimals)}</p>
                    <Change value={overviewQuote?.change} pct={overviewQuote?.changePct} decimals={overviewInst.displayDecimals} className="mt-0.5 block text-xs font-semibold" />
                  </div>
                  <dl className="num mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3 text-xs">
                    <div>
                      <dt className="text-[10px] text-muted">Open</dt>
                      <dd className="font-semibold text-text">{fmt(overviewQuote?.open, overviewInst.displayDecimals)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted">Prev. close</dt>
                      <dd className="font-semibold text-text">{fmt(overviewQuote?.prevClose, overviewInst.displayDecimals)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted">High</dt>
                      <dd className="font-semibold text-up">{fmt(overviewQuote?.high, overviewInst.displayDecimals)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted">Low</dt>
                      <dd className="font-semibold text-down">{fmt(overviewQuote?.low, overviewInst.displayDecimals)}</dd>
                    </div>
                  </dl>
                  <Link href={`/chart/${encodeURIComponent(overviewInst.symbol)}`} className="mt-3 text-center text-xs font-semibold text-brand-2 hover:underline">
                    Open full chart →
                  </Link>
                </div>
              )}
            </div>
          </Card>

          <Card
            className="order-first xl:order-none"
            title="Funds"
            actions={
              <Link href="/funds" className="text-xs font-semibold text-brand-2 hover:underline">
                ↗
              </Link>
            }
          >
            <div className="flex h-[calc(100%-52px)] flex-col justify-between px-5 py-4">
              <div>
                <p className="text-xs text-muted">Available to Trade</p>
                <p className="mt-1">{f ? <SplitMoneyHero value={f.availableMargin} /> : <span className="num text-[28px] font-bold text-text-strong">—</span>}</p>
              </div>

              <div className="my-4 space-y-2 border-t border-line pt-3 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted">Margin utilised</span>
                  <span className="num font-semibold text-text">{f ? fmtMoney(usedMargin) : "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Opening balance</span>
                  <span className="num font-semibold text-text">{f ? fmtMoney(f.openingBalance) : "—"}</span>
                </div>
              </div>

              <div className="space-y-2">
                {f && Number(f.availableMargin) < 5000 && (
                  <button
                    type="button"
                    onClick={() => openChat("low-balance")}
                    className="flex w-full items-center justify-between rounded-full border border-sell/30 bg-sell-soft px-3.5 py-1.5 text-[11px] font-semibold text-sell transition hover:brightness-95"
                  >
                    <span>Low balance</span>
                    <span>Deposit now →</span>
                  </button>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => openChat("deposit")}
                    className="rounded-full bg-cta-buy py-2.5 text-center text-[13px] font-semibold text-white transition hover:brightness-110"
                  >
                    Deposit
                  </button>
                  <button
                    type="button"
                    onClick={() => openChat("withdraw")}
                    className="rounded-full border border-line bg-pill-idle py-2.5 text-center text-[13px] font-semibold text-text transition hover:bg-hover"
                  >
                    Withdraw
                  </button>
                </div>
                <Link
                  href="/funds"
                  className="flex items-center justify-between rounded-full border border-sky-border bg-sky-soft/70 px-3.5 py-1.5 text-[11px] font-semibold text-brand-2 transition hover:brightness-95"
                >
                  <span>Funds &amp; statement</span>
                  <span className="num text-text-strong">{f ? fmtMoney(f.cashBalance) : "—"} →</span>
                </Link>
              </div>
            </div>
          </Card>
        </div>

        {/* Row 2: 3-Column Bento Grid (Holdings, Positions, Order Book) matching Screenshot 4 */}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {/* Holdings */}
          <Card
            title="Holdings"
            actions={
              <div className="flex items-center gap-2">
                <div className="flex rounded-full bg-pill-idle p-0.5 text-[10px] font-semibold">
                  {(["day", "total"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setHoldPnlMode(m)}
                      className={`rounded-full px-2 py-0.5 transition ${holdPnlMode === m ? "bg-cta-buy text-white" : "text-muted hover:text-text"}`}
                    >
                      {m === "day" ? "Day P&L" : "Total P&L"}
                    </button>
                  ))}
                </div>
                <Link href="/holdings" className="text-xs font-semibold text-brand-2 hover:underline" aria-label="View all holdings">
                  ↗
                </Link>
              </div>
            }
          >
            <div className="px-4 py-3">
              <div className="flex items-baseline justify-between">
                <div>
                  <p className="text-[11px] text-muted">{holdPnlMode === "day" ? "Day’s P&L" : "Total P&L"}</p>
                  <p className="num text-[16px] font-bold">
                    <Pnl value={holdPnlMode === "day" ? holdings.day : holdings.pnl} />{" "}
                    {holdPnlMode === "total" && <span className="text-xs font-medium text-muted">({fmtPct(holdings.pnlPct)})</span>}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-muted">Current</p>
                  <p className="num text-xs font-semibold text-text">{fmtMoney(holdings.current)}</p>
                </div>
              </div>

              <div className="mt-3 flex gap-1.5">
                {(["gaining", "losing"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setHoldFilter(t)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize transition ${
                      holdFilter === t ? "bg-cta-buy text-white" : "bg-pill-idle text-pill-idle-text hover:text-text"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {filteredHoldings.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted">No {holdFilter} holdings.</p>
              ) : (
                <ul className="mt-3 divide-y divide-line">
                  {filteredHoldings.map((h) => (
                    <li key={h.instrumentId} className="flex items-center justify-between gap-2 py-2.5">
                      <Link href={`/chart/${encodeURIComponent(h.symbol)}`} className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-[10px] font-bold text-white">
                          {initials(h.symbol)}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-text">{h.symbol}</span>
                          <span className="num block text-[11px] text-muted">
                            {h.quantity} @ {fmt(h.averagePrice)}
                          </span>
                        </span>
                      </Link>
                      <div className="text-right">
                        <Pnl value={h.pnlLive} className="block text-xs font-semibold" />
                        <span className="num block text-[11px] text-muted">{fmt(h.pnlPctLive)}%</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          {/* Positions */}
          <Card
            title="Positions"
            actions={
              <div className="flex items-center gap-2">
                <div className="flex rounded-full bg-pill-idle p-0.5 text-[10px] font-semibold">
                  {(["day", "total"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setPosPnlMode(m)}
                      className={`rounded-full px-2 py-0.5 transition ${posPnlMode === m ? "bg-cta-buy text-white" : "text-muted hover:text-text"}`}
                    >
                      {m === "day" ? "Unrealised" : "Total P&L"}
                    </button>
                  ))}
                </div>
                <Link href="/positions" className="text-xs font-semibold text-brand-2 hover:underline" aria-label="View all positions">
                  ↗
                </Link>
              </div>
            }
          >
            <div className="px-4 py-3">
              <div className="flex items-baseline justify-between">
                <div>
                  <p className="text-[11px] text-muted">{posPnlMode === "day" ? "Unrealised MTM" : "Total P&L"}</p>
                  <p className="num text-[16px] font-bold">
                    <Pnl value={posPnlMode === "day" ? positions.unrealized : positions.total} />
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-muted">Open</p>
                  <p className="num text-xs font-semibold text-text">{activePositions.length}</p>
                </div>
              </div>

              <div className="mt-3 flex gap-1.5">
                {(["gaining", "losing"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setPosFilter(t)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize transition ${
                      posFilter === t ? "bg-cta-buy text-white" : "bg-pill-idle text-pill-idle-text hover:text-text"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {filteredPositions.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted">No {posFilter} open positions.</p>
              ) : (
                <ul className="mt-3 divide-y divide-line">
                  {filteredPositions.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2.5">
                      <Link href={`/chart/${encodeURIComponent(p.symbol)}`} className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-[10px] font-bold text-white">
                          {initials(p.symbol)}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-text">{p.symbol}</span>
                          <span className="num block text-[11px] text-muted">
                            {p.netQuantity > 0 ? `+${p.netQuantity}` : p.netQuantity} @ {fmt(p.averagePrice)}
                          </span>
                        </span>
                      </Link>
                      <div className="flex items-center gap-2">
                        <Pnl value={p.total} className="text-xs font-semibold" />
                        <button
                          className="rounded-full bg-pill-idle px-2.5 py-0.5 text-[10px] font-semibold text-pill-idle-text hover:text-text"
                          onClick={() => openOrder({ instrumentId: p.instrumentId, side: p.netQuantity > 0 ? "SELL" : "BUY", product: p.product, quantity: Math.abs(p.netQuantity) })}
                        >
                          Exit
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          {/* Order Book */}
          <Card
            title="Order Book"
            className="md:col-span-2 xl:col-span-1"
            actions={
              <Link href="/orders" className="text-xs font-semibold text-brand-2 hover:underline" aria-label="View order book">
                View all ↗
              </Link>
            }
          >
            <div className="px-4 py-3">
              <div className="flex gap-1.5">
                <button
                  onClick={() => setOrderFilter("all")}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    orderFilter === "all" ? "bg-cta-buy text-white" : "bg-pill-idle text-pill-idle-text hover:text-text"
                  }`}
                >
                  All Orders
                </button>
                <button
                  onClick={() => setOrderFilter("pending")}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    orderFilter === "pending" ? "bg-cta-buy text-white" : "bg-pill-idle text-pill-idle-text hover:text-text"
                  }`}
                >
                  Pending
                </button>
              </div>

              {filteredOrders.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted">
                  No orders yet. Press <kbd className="rounded-full border border-line bg-panel-2 px-1.5 py-0.5 text-[10px] font-semibold text-text">B</kbd> or{" "}
                  <kbd className="rounded-full border border-line bg-panel-2 px-1.5 py-0.5 text-[10px] font-semibold text-text">S</kbd> on any watchlist item.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-line">
                  {filteredOrders.map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-text">{o.symbol}</span>
                          <StatusBadge status={o.status} />
                        </div>
                        <p className="text-[11px] text-muted">
                          {o.side} · {ORDER_TYPE_LABEL[o.orderType]}
                        </p>
                      </div>
                      <div className="num text-right">
                        <p className="text-xs font-semibold text-text">{o.averagePrice ? fmt(o.averagePrice, 2) : o.price ? fmt(o.price, 2) : "Market"}</p>
                        <p className="text-[11px] text-muted">
                          {o.filledQuantity}/{o.quantity}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>

        {/* Row 3: Quick Markets (2/3) + Trader Analytics Win-Rate Gauge (1/3) matching Screenshot 4 */}
        <div className="grid gap-4 xl:grid-cols-3">
          <Card
            className="xl:col-span-2"
            title="Quick Markets"
            actions={
              <Link href="/watchlist" className="text-xs font-semibold text-brand-2 hover:underline lg:hidden">
                Watchlist ↗
              </Link>
            }
          >
            <div className="grid grid-cols-3 gap-2.5 p-4 sm:grid-cols-6">
              {quickMarkets.map((inst) => (
                <Link
                  key={inst.id}
                  href={`/chart/${encodeURIComponent(inst.symbol)}`}
                  className="flex flex-col items-center gap-2 rounded-2xl bg-panel-2/70 px-2 py-3 text-center transition hover:bg-panel hover:shadow-[var(--shadow-row)]"
                >
                  <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0284C7] text-xs font-bold text-white">
                    {initials(inst.symbol)}
                  </span>
                  <span className="w-full truncate text-xs font-semibold text-text">{inst.symbol}</span>
                </Link>
              ))}
            </div>
          </Card>

          <Card
            title="Trader Analytics"
            actions={
              <Link href="/positions" className="text-xs font-semibold text-brand-2 hover:underline">
                View more ↗
              </Link>
            }
          >
            <div className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="relative flex flex-col items-center">
                <svg width="108" height="62" viewBox="0 0 108 62" aria-hidden="true">
                  <path d="M 10 54 A 44 44 0 0 1 98 54" fill="none" stroke="var(--panel-2)" strokeWidth="10" strokeLinecap="round" />
                  <path
                    d="M 10 54 A 44 44 0 0 1 98 54"
                    fill="none"
                    stroke="var(--up)"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray="138.2"
                    strokeDashoffset={138.2 * (1 - analytics.winRate / 100)}
                  />
                </svg>
                <div className="-mt-7 text-center">
                  <p className="num text-[18px] font-bold text-text">{analytics.total > 0 ? `${analytics.winRate}%` : "—"}</p>
                  <p className="text-[10px] font-medium text-muted">Win Rate</p>
                </div>
              </div>

              <div className="flex-1 space-y-2 text-xs">
                <div className="flex items-center justify-between rounded-full border border-up/25 bg-[color-mix(in_srgb,var(--up)_10%,transparent)] px-3 py-1.5">
                  <span className="text-muted">Avg Profit</span>
                  <span className="num font-semibold text-up">{analytics.avgProfit ? fmtMoney(analytics.avgProfit) : "—"}</span>
                </div>
                <div className="flex items-center justify-between rounded-full border border-down/25 bg-sell-soft px-3 py-1.5">
                  <span className="text-muted">Avg Loss</span>
                  <span className="num font-semibold text-down">{analytics.avgLoss ? fmtMoney(analytics.avgLoss) : "—"}</span>
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* Row 4: Top Gainers / Top Losers */}
        <Movers />
      </div>
    </div>
  );
}
