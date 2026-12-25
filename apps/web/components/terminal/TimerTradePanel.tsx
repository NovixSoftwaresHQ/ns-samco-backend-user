"use client";

import { useEffect, useMemo, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { useSupportChat } from "@/components/terminal/SupportChatModal";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtTime } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Instrument, TimedTrade } from "@/lib/types";

const DURATIONS = [
  { sec: 30, label: "30s" },
  { sec: 60, label: "1m" },
  { sec: 180, label: "3m" },
  { sec: 300, label: "5m" },
  { sec: 900, label: "15m" },
] as const;

const STAKE_PRESETS = ["100", "500", "1000", "5000"] as const;
const PERCENT_PRESETS = ["10", "25", "50", "75", "100"] as const;

export function useNowTick(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [enabled]);
  return now;
}

export function formatCountdown(expiresAt: string, nowMs: number): string {
  const remSec = Math.max(0, Math.ceil((Date.parse(expiresAt) - nowMs) / 1000));
  const m = Math.floor(remSec / 60);
  const s = remSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function isTimedExpiredWaiting(expiresAt: string, nowMs: number): boolean {
  return Date.parse(expiresAt) <= nowMs;
}

export function TimedCountdownBar({ trade, nowMs }: { trade: TimedTrade; nowMs: number }) {
  const total = Math.max(1000, Date.parse(trade.expiresAt) - Date.parse(trade.openedAt));
  const left = Math.max(0, Date.parse(trade.expiresAt) - nowMs);
  const expiredWaiting = left === 0;
  const pct = Math.max(0, Math.min(100, (left / total) * 100));
  const quote = useQuote(trade.instrumentId);
  const ltpNum = Number(quote?.ltp ?? trade.entryPrice);
  const entryNum = Number(trade.entryPrice);
  const ahead = trade.side === "BUY" ? ltpNum > entryNum : ltpNum < entryNum;

  return (
    <div className="rounded-2xl border border-line bg-panel-2/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              trade.side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
            }`}
          >
            {trade.side === "BUY" ? "Buy · Up" : "Sell · Down"}
          </span>
          <span className="num text-xs font-semibold text-text">₹{fmt(trade.stake, 2)}</span>
          <span className="num text-[11px] font-medium text-up">
            ±₹{fmt(trade.potentialProfit, 2)} ({Math.round(trade.payoutBps / 100)}%)
          </span>
        </div>
        <span className="num rounded-full bg-cta-buy px-2.5 py-0.5 text-xs font-bold text-white">
          {expiredWaiting ? "Waiting" : formatCountdown(trade.expiresAt, nowMs)}
        </span>
      </div>
      {expiredWaiting ? (
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-text">
            <span className="h-2 w-2 animate-pulse rounded-full bg-brand-2" />
            Server is down, will soon update
          </span>
          <span className="num text-muted">Entry ₹{fmt(trade.entryPrice, trade.displayDecimals)}</span>
        </div>
      ) : (
        <div className="num mt-2 flex items-center justify-between text-[11px] text-muted">
          <span>Entry ₹{fmt(trade.entryPrice, trade.displayDecimals)}</span>
          <span className={ahead ? "font-semibold text-up" : "font-semibold text-down"}>
            Live ₹{fmt(quote?.ltp ?? trade.entryPrice, trade.displayDecimals)} ({ahead ? "In profit" : "Out"})
          </span>
        </div>
      )}
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pill-idle">
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${
            expiredWaiting ? "animate-pulse bg-cta-buy" : ahead ? "bg-up" : "bg-cta-buy"
          }`}
          style={{ width: expiredWaiting ? "100%" : `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function TimerTradePanel({ instrument }: { instrument: Instrument }) {
  const account = useAccount();
  const toast = useToast();
  const { openChat } = useSupportChat();
  const quote = useQuote(instrument.id);
  const [durationSec, setDurationSec] = useState<number>(60);
  const [stake, setStake] = useState<string>("500");
  const [riskPercent, setRiskPercent] = useState<string>("20");
  const [busySide, setBusySide] = useState<"BUY" | "SELL" | null>(null);

  const symbolTimers = useMemo(
    () => account.timedTrades.filter((t) => t.instrumentId === instrument.id),
    [account.timedTrades, instrument.id],
  );
  const activeTimers = useMemo(() => symbolTimers.filter((t) => t.status === "ACTIVE"), [symbolTimers]);
  const recentSettled = useMemo(() => symbolTimers.filter((t) => t.status !== "ACTIVE").slice(0, 3), [symbolTimers]);
  const nowMs = useNowTick(activeTimers.length > 0);

  const availableMargin = Math.max(0, Number(account.funds?.availableMargin ?? 0));
  const rawStake = Number(stake);
  const stakeNum = Number.isFinite(rawStake) && rawStake > 0 ? Math.round(rawStake * 100) / 100 : 0;
  const rawPct = Number(riskPercent);
  const pctNum = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, rawPct)) : 0;
  const outcomeAmount = Math.round(((stakeNum * pctNum) / 100) * 100) / 100;

  async function submit(side: "BUY" | "SELL") {
    if (!Number.isFinite(rawStake) || stakeNum < 100) {
      toast({ tone: "error", title: "Minimum trade amount ₹100", body: "Enter at least ₹100.00 to place a timer trade." });
      return;
    }
    if (stakeNum > availableMargin) {
      toast({
        tone: "error",
        title: "Insufficient balance",
        body: `You entered ₹${fmt(stakeNum, 2)}, but only ₹${fmt(availableMargin, 2)} is available.`,
      });
      return;
    }
    if (!Number.isFinite(rawPct) || pctNum < 1 || pctNum > 100) {
      toast({ tone: "error", title: "Invalid percentage", body: "Choose between 1% and 100% win / loss." });
      return;
    }
    setBusySide(side);
    try {
      const r = await api<{ timedTrade: TimedTrade }>("/timed-trades", {
        method: "POST",
        body: {
          instrumentId: instrument.id,
          side,
          durationSec,
          stake: stakeNum.toFixed(2),
          riskPercent: pctNum,
        },
      });
      await account.refresh(["timed", "funds"]);
      toast({
        tone: "info",
        title: `${instrument.symbol} timer started (${durationSec >= 60 ? `${durationSec / 60}m` : `${durationSec}s`})`,
        body: `${side === "BUY" ? "Buy · Up" : "Sell · Down"} · ₹${fmt(r.timedTrade.stake, 2)} (±${pctNum}% = ₹${fmt(outcomeAmount, 2)}) @ ₹${fmt(r.timedTrade.entryPrice, instrument.displayDecimals)}`,
      });
    } catch (err) {
      toast({ tone: "error", title: "Could not start timer trade", body: errorMessage(err) });
    } finally {
      setBusySide(null);
    }
  }

  return (
    <div className="space-y-3 rounded-[var(--radius-card)] border border-line bg-panel p-4 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold text-text">Timer Trade · {instrument.symbol}</h2>
          <p className="text-[11px] text-muted">
            1. Select trade amount from your balance · 2. Choose what <strong className="text-text">% of that amount</strong> you win or lose.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="num text-right">
            <span className="text-muted">Available </span>
            <strong className="font-semibold text-text">₹{fmt(account.funds?.availableMargin ?? 0)}</strong>
          </span>
          <button
            type="button"
            onClick={() => openChat("deposit")}
            className="rounded-full bg-up px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
          >
            + Deposit
          </button>
          <button
            type="button"
            onClick={() => openChat("withdraw")}
            className="rounded-full border border-line bg-pill-idle px-2.5 py-1 text-[11px] font-semibold text-text transition hover:bg-hover"
          >
            Withdraw
          </button>
        </div>
      </div>

      {/* Timer Duration + Trade Amount + Win/Loss % */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <div>
            <p className="mb-1.5 text-[11px] font-medium text-muted">Expiry Timer</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Expiry timer">
              {DURATIONS.map((d) => (
                <button
                  key={d.sec}
                  type="button"
                  onClick={() => setDurationSec(d.sec)}
                  aria-pressed={durationSec === d.sec}
                  className={`num rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    durationSec === d.sec
                      ? "bg-cta-buy text-white shadow-xs"
                      : "bg-pill-idle text-pill-idle-text hover:text-text"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {/* Step 1: Trade Amount (₹) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-muted">1. Trade Amount (₹)</span>
              <span className="num text-muted">
                Available <strong className="text-text">₹{fmt(availableMargin, 2)}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {STAKE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setStake(preset)}
                  className={`num rounded-full px-2.5 py-1.5 text-xs font-semibold transition ${
                    stake === preset ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
                  }`}
                >
                  ₹{Number(preset).toLocaleString("en-IN")}
                </button>
              ))}
              {availableMargin >= 100 && (
                <button
                  type="button"
                  onClick={() => setStake(String(Math.floor(availableMargin)))}
                  className="rounded-full bg-pill-idle px-2.5 py-1.5 text-xs font-semibold text-brand-2 transition hover:bg-hover"
                >
                  Max
                </button>
              )}
              <input
                type="number"
                min={100}
                step="any"
                value={stake}
                onChange={(e) => setStake(e.target.value)}
                placeholder="Min ₹100"
                aria-label="Trade amount in rupees"
                className="num h-8 w-28 rounded-full border border-line bg-pill-idle px-3 text-xs font-semibold text-text outline-none transition focus:border-brand-2 focus:bg-panel"
              />
            </div>
          </div>
        </div>

        {/* Step 2: Win / Loss Percentage of Trade Amount */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-panel-2/40 p-3">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-muted">
                2. Win / Loss % of <strong className="num text-text">₹{fmt(stakeNum, 2)}</strong>
              </span>
              <span className="num font-semibold">
                <span className="text-up">Win +₹{fmt(outcomeAmount, 2)}</span>
                <span className="mx-1.5 text-muted">·</span>
                <span className="text-down">Lose -₹{fmt(outcomeAmount, 2)}</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {PERCENT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRiskPercent(preset)}
                  className={`num rounded-full px-2.5 py-1.5 text-xs font-semibold transition ${
                    riskPercent === preset ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
                  }`}
                >
                  {preset}%
                </button>
              ))}
              <div className="relative inline-flex items-center">
                <input
                  type="text"
                  inputMode="decimal"
                  value={riskPercent}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^\d.]/g, "");
                    const parts = cleaned.split(".");
                    const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : cleaned;
                    if (normalized === "" || Number(normalized) <= 100) setRiskPercent(normalized);
                  }}
                  placeholder="1-100"
                  aria-label="Win or loss percentage"
                  className="num h-8 w-24 rounded-full border border-line bg-panel pr-6 pl-3 text-xs font-semibold text-text outline-none transition focus:border-brand-2"
                />
                <span className="pointer-events-none absolute right-2.5 text-xs font-semibold text-muted">%</span>
              </div>
            </div>
            <input
              type="range"
              min={1}
              max={100}
              step={1}
              value={Math.max(1, Math.min(100, Math.round(pctNum || 1)))}
              onChange={(e) => setRiskPercent(e.target.value)}
              aria-label="Win or loss percentage slider"
              className="mt-2.5 h-1.5 w-full cursor-pointer accent-brand-2"
            />
          </div>
          <p className="mt-2 text-[11px] text-muted">
            On ₹{fmt(stakeNum, 2)} at <strong className="num text-text">{pctNum}%</strong>: you win{" "}
            <strong className="num text-up">+₹{fmt(outcomeAmount, 2)}</strong> or lose only{" "}
            <strong className="num text-down">-₹{fmt(outcomeAmount, 2)}</strong>.
          </p>
        </div>
      </div>

      {/* Live Countdown Cards */}
      {activeTimers.length > 0 && (
        <div className="space-y-2 pt-1">
          <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">
            Live Countdowns ({activeTimers.length})
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {activeTimers.map((t) => (
              <TimedCountdownBar key={t.id} trade={t} nowMs={nowMs} />
            ))}
          </div>
        </div>
      )}

      {/* Recent Settled Preview */}
      {recentSettled.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5 text-[11px]">
          <span className="font-medium text-muted">Recent:</span>
          {recentSettled.map((t) => (
            <span
              key={t.id}
              className={`num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                t.status === "WON" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
              }`}
            >
              {t.side === "BUY" ? "Up" : "Down"} {t.durationSec >= 60 ? `${t.durationSec / 60}m` : `${t.durationSec}s`} ·{" "}
              {Number(t.pnl) >= 0 ? `+₹${fmt(t.pnl, 2)}` : `-₹${fmt(Math.abs(Number(t.pnl)), 2)}`} ({fmtTime(t.settledAt ?? t.openedAt)})
            </span>
          ))}
        </div>
      )}

      {/* Buy (Up) / Sell (Down) Action Buttons */}
      <div className="sticky bottom-0 z-10 grid grid-cols-2 gap-3 bg-panel/95 pt-1 backdrop-blur-xs">
        <button
          type="button"
          disabled={!instrument.enabled || instrument.halted || busySide !== null || !quote}
          onClick={() => void submit("SELL")}
          className="rounded-full bg-sell py-3 text-[14px] font-semibold text-white shadow-[var(--shadow-card)] transition hover:brightness-110 disabled:opacity-50"
        >
          {busySide === "SELL" ? "Starting…" : "Sell · Down"}
        </button>
        <button
          type="button"
          disabled={!instrument.enabled || instrument.halted || busySide !== null || !quote}
          onClick={() => void submit("BUY")}
          className="rounded-full bg-buy py-3 text-[14px] font-semibold text-white shadow-[var(--shadow-card)] transition hover:brightness-110 disabled:opacity-50"
        >
          {busySide === "BUY" ? "Starting…" : "Buy · Up"}
        </button>
      </div>
    </div>
  );
}
