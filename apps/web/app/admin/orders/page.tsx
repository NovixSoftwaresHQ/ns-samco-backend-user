"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { ReasonDialog } from "@/components/admin/ReasonDialog";
import { formatCountdown, isTimedExpiredWaiting, useNowTick } from "@/components/terminal/TimerTradePanel";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Pnl } from "@/components/ui/Change";
import { Card, Empty, Spinner } from "@/components/ui/Empty";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { api } from "@/lib/api";
import { fmt, fmtDateTime, ORDER_TYPE_LABEL, PRODUCT_LABEL } from "@/lib/format";
import type { Order, OrderStatus, TimedTrade } from "@/lib/types";

type Row = Order & { user: { id: string; displayName: string; clientCode: string } };
type TimedRow = TimedTrade & { user: { id: string; displayName: string; clientCode: string } };
type TimedDialog = { trade: TimedRow; action: "outcome" | "settle"; outcome: "WIN" | "LOSS" };

export default function AdminOrdersPage() {
  const toast = useToast();
  const live = useLive();
  const [view, setView] = useState<"orders" | "timed">("timed");
  const [status, setStatus] = useState<"" | OrderStatus>("");
  const [data, setData] = useState<{ items: Row[]; next: string | null } | null>(null);
  const [timedData, setTimedData] = useState<TimedRow[] | null>(null);
  const [timedDialog, setTimedDialog] = useState<TimedDialog | null>(null);
  const [auto, setAuto] = useState(true);
  const [filling, setFilling] = useState<Row | null>(null);
  const [fillPrice, setFillPrice] = useState("");
  const [cancelling, setCancelling] = useState<Row | null>(null);

  const hasActiveTimers = Boolean(timedData?.some((t) => t.status === "ACTIVE"));
  const nowMs = useNowTick(view === "timed" && hasActiveTimers);

  const load = useCallback(
    async (cursor?: string) => {
      if (view === "orders") {
        const params = new URLSearchParams({ limit: "50" });
        if (status) params.set("status", status);
        if (cursor) params.set("cursor", cursor);
        const r = await api<{ items: Row[]; nextCursor: string | null }>(`/admin/orders?${params}`);
        setData((d) => ({ items: cursor && d ? [...d.items, ...r.items] : r.items, next: r.nextCursor }));
      } else {
        const r = await api<{ items: TimedRow[] }>(`/admin/timed-trades`);
        setTimedData(r.items);
      }
    },
    [status, view],
  );

  useEffect(() => {
    void load();
    if (!auto) return;
    const t = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(t);
  }, [load, auto]);

  useEffect(() => live.on("admin.timed", () => view === "timed" && void load()), [live, view, load]);

  return (
    <div className="mx-auto max-w-[1300px] p-4 lg:p-6">
      <PageHeader
        title="Order monitor"
        subtitle="All orders and timer trades across the platform, newest first. Force-fill orders or steer active timers."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex rounded-full border border-line bg-panel p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setView("orders")}
                className={`rounded-full px-3 py-1 transition ${view === "orders" ? "bg-cta-buy text-white" : "text-muted hover:text-text"}`}
              >
                Standard Orders
              </button>
              <button
                type="button"
                onClick={() => setView("timed")}
                className={`rounded-full px-3 py-1 transition ${view === "timed" ? "bg-cta-buy text-white" : "text-muted hover:text-text"}`}
              >
                Timer Trades
              </button>
            </div>
            <label className="flex items-center gap-2 text-muted">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-refresh
            </label>
            {view === "orders" && (
              <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status filter" className="rounded-md border border-line bg-panel px-3 py-2">
                <option value="">All statuses</option>
                <option value="OPEN">Open</option>
                <option value="TRIGGER_PENDING">Trigger pending</option>
                <option value="COMPLETE">Complete</option>
                <option value="CANCELLED">Cancelled</option>
                <option value="REJECTED">Rejected</option>
              </select>
            )}
          </div>
        }
      />
      <Card>
        {view === "timed" ? (
          timedData === null ? (
            <Spinner />
          ) : timedData.length === 0 ? (
            <Empty title="No timer trades" />
          ) : (
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[1000px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Opened</th>
                    <th className="px-2 py-2 font-medium">User</th>
                    <th className="px-2 py-2 font-medium">Direction / Instrument</th>
                    <th className="px-2 py-2 text-right font-medium">Stake</th>
                    <th className="px-2 py-2 text-right font-medium">Entry / Exit</th>
                    <th className="px-2 py-2 font-medium">Countdown / Status</th>
                    <th className="px-2 py-2 text-right font-medium">P&amp;L</th>
                    <th className="px-4 py-2 text-right font-medium">Win / Loss Controls</th>
                  </tr>
                </thead>
                <tbody>
                  {timedData.map((t) => (
                    <tr key={t.id} className="border-b border-line hover:bg-hover">
                      <td className="px-4 py-2 text-muted">{fmtDateTime(t.openedAt)}</td>
                      <td className="px-2 py-2">
                        <Link href={`/admin/users/${t.user.id}`} className="font-medium text-brand-2 hover:underline">
                          {t.user.displayName}
                        </Link>
                        <span className="ml-1 text-[11px] text-faint">{t.user.clientCode}</span>
                      </td>
                      <td className="px-2 py-2">
                        <span className={`font-semibold ${t.side === "BUY" ? "text-buy" : "text-sell"}`}>
                          {t.side === "BUY" ? "Buy · Up" : "Sell · Down"}
                        </span>{" "}
                        {t.symbol} · {t.durationSec >= 60 ? `${t.durationSec / 60}m` : `${t.durationSec}s`}
                      </td>
                      <td className="px-2 py-2 text-right">₹{fmt(t.stake, 2)}</td>
                      <td className="px-2 py-2 text-right">
                        {fmt(t.entryPrice, t.displayDecimals)} {t.exitPrice ? `→ ${fmt(t.exitPrice, t.displayDecimals)}` : ""}
                      </td>
                      <td className="px-2 py-2">
                        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${
                          t.status === "ACTIVE" ? "bg-cta-buy text-white" : t.status === "WON" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
                        }`}>
                          {t.status === "ACTIVE"
                            ? isTimedExpiredWaiting(t.expiresAt, nowMs)
                              ? "Awaiting Win/Loss"
                              : formatCountdown(t.expiresAt, nowMs)
                            : t.status}
                        </span>
                        {t.forcedOutcome && <span className="ml-1 text-[11px] text-muted">({t.forcedOutcome})</span>}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {t.status === "ACTIVE" ? <span className="text-muted">+₹{fmt(t.potentialProfit, 2)}</span> : <Pnl value={t.pnl} />}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {t.status === "ACTIVE" ? (
                          <span className="inline-flex gap-1.5">
                            <button
                              className="rounded border border-up/40 px-2 py-1 text-xs font-semibold text-up hover:bg-buy-soft"
                              onClick={() => setTimedDialog({ trade: t, action: "outcome", outcome: "WIN" })}
                            >
                              Rule: Win
                            </button>
                            <button
                              className="rounded border border-sell/40 px-2 py-1 text-xs font-semibold text-sell hover:bg-sell-soft"
                              onClick={() => setTimedDialog({ trade: t, action: "outcome", outcome: "LOSS" })}
                            >
                              Rule: Loss
                            </button>
                            <button
                              className="rounded bg-up px-2 py-1 text-xs font-semibold text-white"
                              onClick={async () => {
                                await api(`/admin/timed-trades/${t.id}/settle`, { method: "POST", body: { outcome: "WIN" } });
                                toast({ tone: "success", title: `${t.symbol} settled as WIN` });
                                await load();
                              }}
                            >
                              Settle Win
                            </button>
                            <button
                              className="rounded bg-sell px-2 py-1 text-xs font-semibold text-white"
                              onClick={async () => {
                                await api(`/admin/timed-trades/${t.id}/settle`, { method: "POST", body: { outcome: "LOSS" } });
                                toast({ tone: "success", title: `${t.symbol} settled as LOSS` });
                                await load();
                              }}
                            >
                              Settle Loss
                            </button>
                          </span>
                        ) : (
                          <span className="text-xs text-muted">Settled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : data === null ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <Empty title="No orders" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[1040px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Placed</th>
                    <th className="px-2 py-2 font-medium">User</th>
                    <th className="px-2 py-2 font-medium">Order</th>
                    <th className="px-2 py-2 text-right font-medium">Qty</th>
                    <th className="px-2 py-2 text-right font-medium">Price / trigger</th>
                    <th className="px-2 py-2 text-right font-medium">Avg.</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Actions / No.</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((o) => {
                    const pending = o.status === "OPEN" || o.status === "TRIGGER_PENDING";
                    return (
                      <tr key={o.id} className="border-b border-line hover:bg-hover">
                        <td className="px-4 py-2 text-muted">{fmtDateTime(o.placedAt)}</td>
                        <td className="px-2 py-2">
                          <Link href={`/admin/users/${o.user.id}`} className="font-medium text-brand-2 hover:underline">
                            {o.user.displayName}
                          </Link>
                          <span className="ml-1 text-[11px] text-faint">{o.user.clientCode}</span>
                        </td>
                        <td className="px-2 py-2">
                          <span className={`font-semibold ${o.side === "BUY" ? "text-buy" : "text-sell"}`}>{o.side}</span> {o.symbol}{" "}
                          <span className="text-xs text-muted">
                            {PRODUCT_LABEL[o.product]} · {ORDER_TYPE_LABEL[o.orderType]} · {o.validity}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right">
                          {o.filledQuantity}/{o.quantity}
                        </td>
                        <td className="px-2 py-2 text-right">
                          {o.price ? fmt(o.price) : "MKT"}
                          {o.triggerPrice ? ` / ${fmt(o.triggerPrice)}` : ""}
                        </td>
                        <td className="px-2 py-2 text-right">{o.averagePrice ? fmt(o.averagePrice) : "—"}</td>
                        <td className="px-2 py-2">
                          <StatusBadge status={o.status} />
                          {o.statusMessage && <p className="max-w-[240px] truncate text-[11px] text-muted" title={o.statusMessage}>{o.statusMessage}</p>}
                        </td>
                        <td className="px-4 py-2 text-right text-muted">
                          {pending ? (
                            <span className="inline-flex gap-1.5">
                              <button
                                className="rounded bg-buy px-2.5 py-1 text-xs font-semibold text-white"
                                onClick={() => {
                                  setFillPrice(o.price ?? "");
                                  setFilling(o);
                                }}
                              >
                                Fill
                              </button>
                              <button className="rounded border border-sell/40 px-2.5 py-1 text-xs font-semibold text-sell hover:bg-sell-soft" onClick={() => setCancelling(o)}>
                                Cancel
                              </button>
                            </span>
                          ) : (
                            `#${o.orderNo}`
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {data.next && (
              <div className="border-t border-line p-3 text-center">
                <button className="rounded-md border border-line-strong px-4 py-1.5 font-medium hover:bg-hover" onClick={() => void load(data.next!)}>
                  Load more
                </button>
              </div>
            )}
          </>
        )}
      </Card>

      {filling && (
        <ReasonDialog
          title={`Force Fill Order #${filling.orderNo}`}
          description={`${filling.user.displayName} · ${filling.side} ${filling.quantity} ${filling.symbol}`}
          confirmLabel="Force Fill"
          onClose={() => setFilling(null)}
          onConfirm={async (reason) => {
            await api(`/admin/orders/${filling.id}/fill`, { method: "POST", body: { price: fillPrice.trim() || null, reason } });
            toast({ tone: "success", title: `Order #${filling.orderNo} filled` });
            await load();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Fill price (leave blank for current LTP)</span>
            <input
              type="text"
              inputMode="decimal"
              value={fillPrice}
              onChange={(e) => setFillPrice(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="Current LTP"
              className="num w-full rounded-md border border-line bg-panel px-3 py-2"
            />
          </label>
        </ReasonDialog>
      )}

      {cancelling && (
        <ReasonDialog
          title={`Cancel Order #${cancelling.orderNo}`}
          description={`${cancelling.user.displayName} · ${cancelling.side} ${cancelling.quantity} ${cancelling.symbol}`}
          confirmLabel="Cancel order"
          tone="danger"
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            await api(`/admin/orders/${cancelling.id}/cancel`, { method: "POST", body: { reason } });
            toast({ tone: "info", title: `Order #${cancelling.orderNo} cancelled` });
            await load();
          }}
        />
      )}

      {timedDialog && (
        <ReasonDialog
          title={
            timedDialog.action === "settle"
              ? `Settle Timer Trade as ${timedDialog.outcome}`
              : `Override Timer Outcome → ${timedDialog.outcome}`
          }
          description={`${timedDialog.trade.user.displayName} · ${timedDialog.trade.symbol} · ${timedDialog.trade.side === "BUY" ? "Buy · Up" : "Sell · Down"} · ₹${fmt(timedDialog.trade.stake, 2)}`}
          confirmLabel={timedDialog.action === "settle" ? `Settle ${timedDialog.outcome}` : `Set ${timedDialog.outcome}`}
          tone={timedDialog.outcome === "LOSS" ? "danger" : "primary"}
          onClose={() => setTimedDialog(null)}
          onConfirm={async (reason) => {
            if (timedDialog.action === "settle") {
              await api(`/admin/timed-trades/${timedDialog.trade.id}/settle`, {
                method: "POST",
                body: { outcome: timedDialog.outcome, reason },
              });
              toast({ tone: "success", title: `Timer trade settled as ${timedDialog.outcome}` });
            } else {
              await api(`/admin/timed-trades/${timedDialog.trade.id}/outcome`, {
                method: "POST",
                body: { outcome: timedDialog.outcome, reason },
              });
              toast({ tone: "success", title: `Timer outcome locked to ${timedDialog.outcome}` });
            }
            await load();
          }}
        />
      )}
    </div>
  );
}
