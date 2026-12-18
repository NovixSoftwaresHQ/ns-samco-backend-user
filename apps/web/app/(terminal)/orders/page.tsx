"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { useOrderWindow } from "@/components/terminal/OrderWindow";
import { formatCountdown, isTimedExpiredWaiting, useNowTick } from "@/components/terminal/TimerTradePanel";
import { Pnl } from "@/components/ui/Change";
import { Card, Empty, Spinner, Tabs, SplitCanvasHeader } from "@/components/ui/Empty";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime, fmtTime, ORDER_TYPE_LABEL, PRODUCT_LABEL } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { GttOrder, OptionStrategyItem, Order, Trade } from "@/lib/types";

type Tab = "open" | "executed" | "trades" | "timed" | "gtt" | "strategies" | "history";

function SideBadge({ side }: { side: string }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"}`}>{side}</span>;
}

function LtpCell({ instrumentId, decimals }: { instrumentId: string; decimals: number }) {
  const q = useQuote(instrumentId);
  return <>{fmt(q?.ltp, decimals)}</>;
}

export default function OrdersPage() {
  const account = useAccount();
  const live = useLive();
  const toast = useToast();
  const openOrder = useOrderWindow();
  const [tab, setTab] = useState<Tab>("timed");
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [gttOrders, setGttOrders] = useState<GttOrder[] | null>(null);
  const [strategies, setStrategies] = useState<OptionStrategyItem[] | null>(null);
  const [history, setHistory] = useState<{ items: Order[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const open = useMemo(() => account.orders.filter((o) => o.status === "OPEN" || o.status === "TRIGGER_PENDING"), [account.orders]);
  const executed = useMemo(() => account.orders.filter((o) => o.status !== "OPEN" && o.status !== "TRIGGER_PENDING"), [account.orders]);
  const activeTimersCount = useMemo(() => account.timedTrades.filter((t) => t.status === "ACTIVE").length, [account.timedTrades]);
  const nowMs = useNowTick(tab === "timed" && activeTimersCount > 0);

  const loadTrades = useCallback(() => api<{ items: Trade[] }>("/trades?limit=100").then((r) => setTrades(r.items)), []);
  const loadGtt = useCallback(() => api<{ items: GttOrder[] }>("/gtt").then((r) => setGttOrders(r.items)), []);
  const loadStrategies = useCallback(() => api<{ items: OptionStrategyItem[] }>("/options/strategies").then((r) => setStrategies(r.items)), []);
  const loadHistory = useCallback(async (cursor?: string) => {
    const r = await api<{ items: Order[]; nextCursor: string | null }>(`/orders?scope=history&limit=50${cursor ? `&cursor=${cursor}` : ""}`);
    setHistory((h) => ({ items: cursor && h ? [...h.items, ...r.items] : r.items, next: r.nextCursor }));
  }, []);

  useEffect(() => {
    if (tab === "trades") void loadTrades();
    if (tab === "gtt") void loadGtt();
    if (tab === "strategies") void loadStrategies();
    if (tab === "history") void loadHistory();
  }, [tab, loadTrades, loadGtt, loadStrategies, loadHistory]);

  useEffect(() => live.on("trade.executed", () => tab === "trades" && void loadTrades()), [live, tab, loadTrades]);
  useEffect(() => live.on("gtt.updated", () => tab === "gtt" && void loadGtt()), [live, tab, loadGtt]);
  useEffect(() => live.on("strategy.updated", () => tab === "strategies" && void loadStrategies()), [live, tab, loadStrategies]);

  async function cancel(o: Order) {
    setBusy(o.id);
    try {
      await api(`/orders/${o.id}/cancel`, { method: "POST", body: {} });
      toast({ tone: "info", title: "Order cancelled", body: `${o.side} ${o.quantity} ${o.symbol} · #${o.orderNo}` });
    } catch (err) {
      toast({ tone: "error", title: "Could not cancel", body: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  const dp = (id: string) => live.byId.get(id)?.displayDecimals ?? 2;

  const orderTable = (rows: Order[], pending: boolean) => (
    <>
      <ul className="divide-y divide-line md:hidden">
        {rows.map((o) => (
          <li key={o.id} className="space-y-2 px-4 py-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <SideBadge side={o.side} />
                  <span className="text-[14px] font-bold text-text">{o.symbol}</span>
                  <StatusBadge status={o.status} />
                </div>
                <p className="num mt-0.5 text-xs text-muted">
                  {PRODUCT_LABEL[o.product]} · {ORDER_TYPE_LABEL[o.orderType]} · {fmtTime(o.placedAt)}
                </p>
              </div>
              <div className="num text-right">
                <p className="text-[13px] font-bold text-text">
                  {o.averagePrice ? fmt(o.averagePrice, dp(o.instrumentId)) : o.price ? fmt(o.price, dp(o.instrumentId)) : "Market"}
                </p>
                <p className="text-xs text-muted">
                  {o.filledQuantity}/{o.quantity}
                </p>
              </div>
            </div>
            {o.statusMessage && <p className="text-[11px] text-muted">{o.statusMessage}</p>}
            {pending && (
              <div className="flex gap-2">
                <button className="flex-1 rounded-full bg-pill-idle py-1.5 text-xs font-semibold text-pill-idle-text" onClick={() => openOrder({ instrumentId: o.instrumentId, side: o.side, modify: o })}>
                  Modify
                </button>
                <button disabled={busy === o.id} className="flex-1 rounded-full bg-sell-soft py-1.5 text-xs font-semibold text-sell disabled:opacity-50" onClick={() => void cancel(o)}>
                  {busy === o.id ? "…" : "Cancel"}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="num w-full min-w-[820px]">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Time</th>
              <th className="px-2 py-2 font-medium">Type</th>
              <th className="px-2 py-2 font-medium">Instrument</th>
              <th className="px-2 py-2 font-medium">Product</th>
              <th className="px-2 py-2 text-right font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">{pending ? "LTP" : "Avg. price"}</th>
              <th className="px-2 py-2 text-right font-medium">Price</th>
              <th className="px-2 py-2 font-medium">Status</th>
              <th className="px-4 py-2 text-right font-medium">{pending ? "Actions" : "Order no."}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id} className="border-b border-line hover:bg-hover">
                <td className="px-4 py-2.5 text-muted">{fmtTime(o.placedAt)}</td>
                <td className="px-2 py-2.5">
                  <SideBadge side={o.side} />
                </td>
                <td className="px-2 py-2.5">
                  <span className="font-medium">{o.symbol}</span> <span className="text-[10px] text-faint">{o.exchange}</span>
                </td>
                <td className="px-2 py-2.5 text-muted">{PRODUCT_LABEL[o.product]}</td>
                <td className="px-2 py-2.5 text-right">
                  {o.filledQuantity} / {o.quantity}
                </td>
                <td className="px-2 py-2.5 text-right">{pending ? <LtpCell instrumentId={o.instrumentId} decimals={dp(o.instrumentId)} /> : o.averagePrice ? fmt(o.averagePrice, dp(o.instrumentId)) : "—"}</td>
                <td className="px-2 py-2.5 text-right">
                  <div>
                    {o.price ? fmt(o.price, dp(o.instrumentId)) : "Market"} <span className="text-[10px] text-faint">{ORDER_TYPE_LABEL[o.orderType]}</span>
                  </div>
                  {o.triggerPrice && <div className="text-[11px] text-muted">trg {fmt(o.triggerPrice, dp(o.instrumentId))}</div>}
                </td>
                <td className="px-2 py-2.5">
                  <StatusBadge status={o.status} />
                  {o.statusMessage && <p className="mt-0.5 max-w-[260px] text-[11px] text-muted">{o.statusMessage}</p>}
                </td>
                <td className="px-4 py-3 text-right">
                  {pending ? (
                    <span className="inline-flex gap-1.5">
                      <button className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text transition hover:text-text" onClick={() => openOrder({ instrumentId: o.instrumentId, side: o.side, modify: o })}>
                        Modify
                      </button>
                      <button disabled={busy === o.id} className="rounded-full border border-sell/30 bg-sell-soft px-3 py-1 text-xs font-semibold text-sell transition hover:brightness-95 disabled:opacity-50" onClick={() => void cancel(o)}>
                        {busy === o.id ? "…" : "Cancel"}
                      </button>
                    </span>
                  ) : (
                    <span className="text-xs text-muted">#{o.orderNo}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title="Orders"
        subtitle="Open orders, executions, trade book, and historical order log."
        right={
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-navy-light px-3.5 py-1.5 text-xs text-white/80">
            <span>Open</span>
            <strong className="num text-white">{open.length}</strong>
            <span className="text-white/30">·</span>
            <span>Executed</span>
            <strong className="num text-white">{executed.length}</strong>
          </div>
        }
      />
      <div className="mx-auto -mt-7 max-w-[1200px] px-4 lg:px-6">
        <Card>
        <Tabs
          label="Order views"
          value={tab}
          onChange={setTab}
          items={[
            { value: "timed", label: "Timer trades", count: activeTimersCount },
            { value: "open", label: "Open orders", count: open.length },
            { value: "executed", label: "Executed today", count: executed.length },
            { value: "trades", label: "Trade book" },
            { value: "gtt", label: "GTT / OTO" },
            { value: "strategies", label: "Option Strategies" },
            { value: "history", label: "History" },
          ]}
        />
        {tab === "open" && (open.length ? orderTable(open, true) : <Empty title="No open orders" body="Pending limit and stop-loss orders will appear here until they execute or are cancelled." icon="⌛" />)}
        {tab === "executed" && (executed.length ? orderTable(executed, false) : <Empty title="No completed orders today" body="Executed, cancelled and rejected orders from today show here." icon="✓" />)}
        {tab === "trades" &&
          (trades === null ? (
            <Spinner label="Loading trades" />
          ) : trades.length === 0 ? (
            <Empty title="No trades yet" body="Every execution is recorded here with its realised P&L." icon="⇄" />
          ) : (
            <>
              <ul className="divide-y divide-line md:hidden">
                {trades.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-2 px-4 py-3">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <SideBadge side={t.side} />
                        <span className="text-[14px] font-bold text-text">{t.symbol}</span>
                      </div>
                      <p className="num mt-0.5 text-xs text-muted">
                        {t.quantity} @ {fmt(t.price, dp(t.instrumentId))} · {PRODUCT_LABEL[t.product]}
                      </p>
                      <p className="num text-[11px] text-faint">{fmtDateTime(t.executedAt)}</p>
                    </div>
                    <div className="num text-right">
                      <p className="text-xs font-semibold text-text">{fmt(t.value)}</p>
                      <p className="mt-0.5 text-xs">{Number(t.realizedPnl) === 0 ? <span className="text-faint">—</span> : <Pnl value={t.realizedPnl} />}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="num w-full min-w-[760px]">
                  <thead className="text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-4 py-2 font-medium">Executed</th>
                      <th className="px-2 py-2 font-medium">Trade no.</th>
                      <th className="px-2 py-2 font-medium">Type</th>
                      <th className="px-2 py-2 font-medium">Instrument</th>
                      <th className="px-2 py-2 font-medium">Product</th>
                      <th className="px-2 py-2 text-right font-medium">Qty</th>
                      <th className="px-2 py-2 text-right font-medium">Price</th>
                      <th className="px-2 py-2 text-right font-medium">Value</th>
                      <th className="px-4 py-2 text-right font-medium">Realised P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((t) => (
                      <tr key={t.id} className="border-b border-line hover:bg-hover">
                        <td className="px-4 py-2.5 text-muted">{fmtDateTime(t.executedAt)}</td>
                        <td className="px-2 py-2.5 text-muted">{t.tradeNo}</td>
                        <td className="px-2 py-2.5">
                          <SideBadge side={t.side} />
                        </td>
                        <td className="px-2 py-2.5 font-medium">{t.symbol}</td>
                        <td className="px-2 py-2.5 text-muted">{PRODUCT_LABEL[t.product]}</td>
                        <td className="px-2 py-2.5 text-right">{t.quantity}</td>
                        <td className="px-2 py-2.5 text-right">{fmt(t.price, dp(t.instrumentId))}</td>
                        <td className="px-2 py-2.5 text-right">{fmt(t.value)}</td>
                        <td className="px-4 py-2.5 text-right">{Number(t.realizedPnl) === 0 ? <span className="text-faint">—</span> : <Pnl value={t.realizedPnl} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ))}
        {tab === "timed" &&
          (account.timedTrades.length === 0 ? (
            <Empty title="No timer trades yet" body="Open any instrument chart and switch to Timer Trade to place timed Up / Down trades." icon="⏱" />
          ) : (
            <>
              <ul className="divide-y divide-line md:hidden">
                {account.timedTrades.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-2 px-4 py-3">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${t.side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"}`}>
                          {t.side === "BUY" ? "Buy · Up" : "Sell · Down"}
                        </span>
                        <span className="text-[14px] font-bold text-text">{t.symbol}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          t.status === "ACTIVE" ? "bg-cta-buy text-white" : t.status === "WON" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
                        }`}>
                          {t.status === "ACTIVE"
                            ? isTimedExpiredWaiting(t.expiresAt, nowMs)
                              ? "Server is down, will soon update"
                              : formatCountdown(t.expiresAt, nowMs)
                            : t.status}
                        </span>
                      </div>
                      <p className="num mt-0.5 text-xs text-muted">
                        Stake ₹{fmt(t.stake, 2)} · Entry ₹{fmt(t.entryPrice, t.displayDecimals)} {t.exitPrice ? `→ ₹${fmt(t.exitPrice, t.displayDecimals)}` : ""}
                      </p>
                      <p className="num text-[11px] text-faint">{fmtDateTime(t.openedAt)}</p>
                    </div>
                    <div className="num text-right">
                      {t.status === "ACTIVE" ? (
                        <span className="text-xs font-semibold text-up">+₹{fmt(t.potentialProfit, 2)}</span>
                      ) : (
                        <Pnl value={t.pnl} className="text-xs font-semibold" />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="num w-full min-w-[760px]">
                  <thead className="text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-4 py-2 font-medium">Opened</th>
                      <th className="px-2 py-2 font-medium">Direction</th>
                      <th className="px-2 py-2 font-medium">Instrument</th>
                      <th className="px-2 py-2 text-right font-medium">Timer</th>
                      <th className="px-2 py-2 text-right font-medium">Stake</th>
                      <th className="px-2 py-2 text-right font-medium">Entry</th>
                      <th className="px-2 py-2 text-right font-medium">Exit</th>
                      <th className="px-2 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 text-right font-medium">P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {account.timedTrades.map((t) => (
                      <tr key={t.id} className="border-b border-line hover:bg-hover">
                        <td className="px-4 py-2.5 text-muted">{fmtTime(t.openedAt)}</td>
                        <td className="px-2 py-2.5">
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${t.side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"}`}>
                            {t.side === "BUY" ? "Buy · Up" : "Sell · Down"}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 font-medium">{t.symbol}</td>
                        <td className="px-2 py-2.5 text-right">{t.durationSec >= 60 ? `${t.durationSec / 60}m` : `${t.durationSec}s`}</td>
                        <td className="px-2 py-2.5 text-right">₹{fmt(t.stake, 2)}</td>
                        <td className="px-2 py-2.5 text-right">{fmt(t.entryPrice, t.displayDecimals)}</td>
                        <td className="px-2 py-2.5 text-right">{t.exitPrice ? fmt(t.exitPrice, t.displayDecimals) : "—"}</td>
                        <td className="px-2 py-2.5">
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            t.status === "ACTIVE" ? "bg-cta-buy text-white" : t.status === "WON" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
                          }`}>
                            {t.status === "ACTIVE"
                              ? isTimedExpiredWaiting(t.expiresAt, nowMs)
                                ? "Server is down, will soon update"
                                : formatCountdown(t.expiresAt, nowMs)
                              : t.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {t.status === "ACTIVE" ? <span className="text-muted">Est. +₹{fmt(t.potentialProfit, 2)}</span> : <Pnl value={t.pnl} className="font-semibold" />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ))}
        {tab === "gtt" &&
          (gttOrders === null ? (
            <Spinner label="Loading GTT orders" />
          ) : gttOrders.length === 0 ? (
            <Empty title="No GTT / OTO orders" body="Open any Buy/Sell dialog and choose GTT / OTO to set Target, Stop-Loss, Trailing SL or OTO." icon="⏱" />
          ) : (
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[780px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Created</th>
                    <th className="px-2 py-2 font-medium">Order</th>
                    <th className="px-2 py-2 text-right font-medium">Trigger</th>
                    <th className="px-2 py-2 text-right font-medium">Target / SL / Trail</th>
                    <th className="px-2 py-2 text-right font-medium">OTO Limit</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {gttOrders.map((g) => (
                    <tr key={g.id} className="border-b border-line hover:bg-hover">
                      <td className="px-4 py-2.5 text-muted">{fmtDateTime(g.createdAt)}</td>
                      <td className="px-2 py-2.5">
                        <SideBadge side={g.side} /> <span className="font-semibold">{g.symbol}</span> ({g.quantity} · {PRODUCT_LABEL[g.product]})
                      </td>
                      <td className="px-2 py-2.5 text-right">{fmt(g.triggerPrice)}</td>
                      <td className="px-2 py-2.5 text-right text-xs">
                        {g.targetPrice ? `T: ${fmt(g.targetPrice)}` : ""} {g.stopLossPrice ? `SL: ${fmt(g.stopLossPrice)}` : ""} {g.trailingSlStep ? `(Trail ${fmt(g.trailingSlStep)})` : ""}
                      </td>
                      <td className="px-2 py-2.5 text-right">{g.otoLimitPrice ? fmt(g.otoLimitPrice) : "—"}</td>
                      <td className="px-2 py-2.5">
                        <StatusBadge status={g.status} />
                        {g.triggeredReason && <p className="text-[11px] text-muted">{g.triggeredReason}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {g.status === "ACTIVE" ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await api(`/gtt/${g.id}`, { method: "DELETE" });
                              void loadGtt();
                            }}
                            className="rounded-full bg-sell-soft px-3 py-1 text-xs font-semibold text-sell"
                          >
                            Cancel
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        {tab === "strategies" &&
          (strategies === null ? (
            <Spinner label="Loading option strategies" />
          ) : strategies.length === 0 ? (
            <Empty title="No Option Strategies deployed" body="Open any chart and select the Option Chain tab to pick Up/Down strategies or build your own." icon="⚡" />
          ) : (
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[780px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Opened</th>
                    <th className="px-2 py-2 font-medium">Strategy</th>
                    <th className="px-2 py-2 font-medium">Underlying</th>
                    <th className="px-2 py-2 text-right font-medium">Margin</th>
                    <th className="px-2 py-2 text-right font-medium">P&amp;L</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {strategies.map((st) => (
                    <tr key={st.id} className="border-b border-line hover:bg-hover">
                      <td className="px-4 py-2.5 text-muted">{fmtDateTime(st.openedAt)}</td>
                      <td className="px-2 py-2.5 font-semibold">{st.strategyName} ({st.outlook})</td>
                      <td className="px-2 py-2.5">{st.underlyingSymbol}</td>
                      <td className="px-2 py-2.5 text-right">₹{fmt(st.marginRequired)}</td>
                      <td className="px-2 py-2.5 text-right">
                        <Pnl value={st.pnl} />
                      </td>
                      <td className="px-2 py-2.5">
                        <span className="rounded-full bg-panel-2 px-2.5 py-0.5 text-[11px] font-semibold">{st.status}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {st.status === "OPEN" ? (
                          <button
                            type="button"
                            onClick={async () => {
                              await api(`/options/strategies/${st.id}/close`, { method: "POST", body: {} });
                              void loadStrategies();
                              void account.refresh(["funds"]);
                            }}
                            className="rounded-full bg-sell px-3 py-1 text-xs font-semibold text-white"
                          >
                            Exit
                          </button>
                        ) : (
                          "Closed"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        {tab === "history" &&
          (history === null ? (
            <Spinner label="Loading history" />
          ) : history.items.length === 0 ? (
            <Empty title="No orders yet" icon="☰" />
          ) : (
            <>
              <ul className="divide-y divide-line md:hidden">
                {history.items.map((o) => (
                  <li key={o.id} className="flex items-start justify-between gap-2 px-4 py-3">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <SideBadge side={o.side} />
                        <span className="text-[14px] font-bold text-text">{o.symbol}</span>
                        <StatusBadge status={o.status} />
                      </div>
                      <p className="num mt-0.5 text-xs text-muted">
                        {PRODUCT_LABEL[o.product]} · {ORDER_TYPE_LABEL[o.orderType]} · #{o.orderNo}
                      </p>
                      <p className="num text-[11px] text-faint">{fmtDateTime(o.placedAt)}</p>
                    </div>
                    <div className="num text-right">
                      <p className="text-xs font-semibold text-text">{o.averagePrice ? fmt(o.averagePrice, dp(o.instrumentId)) : "—"}</p>
                      <p className="text-xs text-muted">
                        {o.filledQuantity}/{o.quantity}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="num w-full min-w-[760px]">
                  <thead className="text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-4 py-2 font-medium">Placed</th>
                      <th className="px-2 py-2 font-medium">Type</th>
                      <th className="px-2 py-2 font-medium">Instrument</th>
                      <th className="px-2 py-2 font-medium">Product</th>
                      <th className="px-2 py-2 text-right font-medium">Qty</th>
                      <th className="px-2 py-2 text-right font-medium">Avg. price</th>
                      <th className="px-2 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 text-right font-medium">Order no.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.items.map((o) => (
                      <tr key={o.id} className="border-b border-line hover:bg-hover">
                        <td className="px-4 py-2.5 text-muted">{fmtDateTime(o.placedAt)}</td>
                        <td className="px-2 py-2.5">
                          <SideBadge side={o.side} />
                        </td>
                        <td className="px-2 py-2.5 font-medium">
                          {o.symbol} <span className="text-[10px] font-normal text-faint">{ORDER_TYPE_LABEL[o.orderType]}</span>
                        </td>
                        <td className="px-2 py-2.5 text-muted">{PRODUCT_LABEL[o.product]}</td>
                        <td className="px-2 py-2.5 text-right">
                          {o.filledQuantity} / {o.quantity}
                        </td>
                        <td className="px-2 py-2.5 text-right">{o.averagePrice ? fmt(o.averagePrice, dp(o.instrumentId)) : "—"}</td>
                        <td className="px-2 py-2.5">
                          <StatusBadge status={o.status} />
                        </td>
                        <td className="px-4 py-2.5 text-right text-muted">#{o.orderNo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {history.next && (
                <div className="border-t border-line p-3 text-center">
                  <button className="rounded-full bg-pill-idle px-5 py-1.5 text-xs font-semibold text-pill-idle-text transition hover:text-text" onClick={() => void loadHistory(history.next!)}>
                    Load more
                  </button>
                </div>
              )}
            </>
          ))}
        </Card>
      </div>
    </div>
  );
}
