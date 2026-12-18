"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { formatCountdown, isTimedExpiredWaiting, useNowTick } from "@/components/terminal/TimerTradePanel";
import { Card } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime } from "@/lib/format";
import type { TimedTrade } from "@/lib/types";

type TimedRow = TimedTrade & {
  user: { id: string; displayName: string; clientCode: string; email: string };
};

export function LiveTimedTradesCard({ userId }: { userId?: string }) {
  const live = useLive();
  const toast = useToast();
  const [items, setItems] = useState<TimedRow[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ status: "ACTIVE" });
      if (userId) qs.set("userId", userId);
      const r = await api<{ items: TimedRow[] }>(`/admin/timed-trades?${qs}`);
      setItems(r.items);
    } catch {
      /* ignore transient */
    }
  }, [userId]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => live.on("admin.timed", () => void load()), [live, load]);

  const nowMs = useNowTick(Boolean(items && items.length > 0));

  async function settleNow(t: TimedRow, outcome: "WIN" | "LOSS") {
    setBusyId(t.id);
    try {
      await api(`/admin/timed-trades/${t.id}/settle`, {
        method: "POST",
        body: { outcome },
      });
      toast({
        tone: "success",
        title: `${t.symbol} settled as ${outcome}`,
        body: `${t.user.displayName} · ₹${fmt(t.stake, 2)}`,
      });
      await load();
    } catch (err) {
      toast({ tone: "error", title: "Could not settle timer", body: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function lockRule(t: TimedRow, outcome: "WIN" | "LOSS") {
    setBusyId(t.id);
    try {
      await api(`/admin/timed-trades/${t.id}/outcome`, {
        method: "POST",
        body: { outcome },
      });
      toast({
        tone: "success",
        title: `${t.symbol} locked to ${outcome}`,
        body: `${t.user.displayName} · settles automatically when timer ends`,
      });
      await load();
    } catch (err) {
      toast({ tone: "error", title: "Could not update timer rule", body: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  if (items === null) return null;
  if (userId && items.length === 0) return null;

  return (
    <Card
      title={`Live & Waiting Timer Trades (${items.length})`}
      actions={
        <Link href="/admin/orders" className="text-xs font-medium text-brand-2 hover:underline">
          Monitor all →
        </Link>
      }
      className="mt-4"
    >
      {items.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted">
          No active or awaiting timer trades right now.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="num w-full min-w-[820px]">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2 font-medium">Opened</th>
                {!userId && <th className="px-2 py-2 font-medium">User</th>}
                <th className="px-2 py-2 font-medium">Direction / Symbol</th>
                <th className="px-2 py-2 text-right font-medium">Stake</th>
                <th className="px-2 py-2 text-right font-medium">Entry</th>
                <th className="px-2 py-2 font-medium">Timer / Status</th>
                <th className="px-4 py-2 text-right font-medium">Instant Win / Loss Control</th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => {
                const waiting = isTimedExpiredWaiting(t.expiresAt, nowMs);
                return (
                  <tr key={t.id} className="border-b border-line last:border-b-0 hover:bg-hover">
                    <td className="px-4 py-2 text-xs text-muted">{fmtDateTime(t.openedAt)}</td>
                    {!userId && (
                      <td className="px-2 py-2">
                        <Link href={`/admin/users/${t.user.id}`} className="font-medium text-brand-2 hover:underline">
                          {t.user.displayName}
                        </Link>
                        <span className="ml-1 text-[11px] text-faint">{t.user.clientCode}</span>
                      </td>
                    )}
                    <td className="px-2 py-2">
                      <span className={`font-semibold ${t.side === "BUY" ? "text-buy" : "text-sell"}`}>
                        {t.side === "BUY" ? "Buy · Up" : "Sell · Down"}
                      </span>{" "}
                      {t.symbol} · {t.durationSec >= 60 ? `${t.durationSec / 60}m` : `${t.durationSec}s`}
                    </td>
                    <td className="px-2 py-2 text-right font-semibold">₹{fmt(t.stake, 2)}</td>
                    <td className="px-2 py-2 text-right">{fmt(t.entryPrice, t.displayDecimals)}</td>
                    <td className="px-2 py-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          waiting ? "bg-sell text-white" : "bg-cta-buy text-white"
                        }`}
                      >
                        {waiting ? "Awaiting Win/Loss" : formatCountdown(t.expiresAt, nowMs)}
                      </span>
                      {t.forcedOutcome && (
                        <span className="ml-1.5 text-[11px] font-semibold text-muted">({t.forcedOutcome})</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <span className="inline-flex flex-wrap justify-end gap-1.5">
                        {!waiting && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === t.id}
                              onClick={() => void lockRule(t, "WIN")}
                              className="rounded-full border border-up/40 px-2.5 py-1 text-xs font-semibold text-up hover:bg-buy-soft disabled:opacity-50"
                            >
                              Rule: Win
                            </button>
                            <button
                              type="button"
                              disabled={busyId === t.id}
                              onClick={() => void lockRule(t, "LOSS")}
                              className="rounded-full border border-sell/40 px-2.5 py-1 text-xs font-semibold text-sell hover:bg-sell-soft disabled:opacity-50"
                            >
                              Rule: Loss
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busyId === t.id}
                          onClick={() => void settleNow(t, "WIN")}
                          className="rounded-full bg-up px-3 py-1 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                        >
                          {busyId === t.id ? "…" : "Settle Win"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === t.id}
                          onClick={() => void settleNow(t, "LOSS")}
                          className="rounded-full bg-sell px-3 py-1 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                        >
                          {busyId === t.id ? "…" : "Settle Loss"}
                        </button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
