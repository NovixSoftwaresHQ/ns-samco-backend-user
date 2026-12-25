"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, errorMessage, newIdempotencyKey } from "@/lib/api";
import { fmt, fmtDuration, fmtMoney, fmtPct, tickDecimals } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Depth, Instrument, Order, OrderType, Product, Quote, Side, TimedTrade } from "@/lib/types";
import { useAccount } from "../providers/AccountProvider";
import { useLive } from "../providers/LiveProvider";
import { useToast } from "../providers/ToastProvider";
import { Change } from "../ui/Change";
import { markSubmitted } from "@/lib/order-toasts";
import { useSupportChat } from "./SupportChatModal";

export interface OrderTicket {
  instrumentId: string;
  side: Side;
  product?: Product;
  quantity?: number;
  orderType?: OrderType;
  price?: string;
  /** When set, the window modifies this pending order instead of placing a new one. */
  modify?: Order;
}

const OrderWindowContext = createContext<((t: OrderTicket) => void) | null>(null);

export function useOrderWindow() {
  const v = useContext(OrderWindowContext);
  if (!v) throw new Error("useOrderWindow outside OrderWindowProvider");
  return v;
}

export function OrderWindowProvider({ children }: { children: ReactNode }) {
  const [ticket, setTicket] = useState<(OrderTicket & { key: number }) | null>(null);
  const counter = useRef(0);
  const open = useCallback((t: OrderTicket) => setTicket({ ...t, key: ++counter.current }), []);
  return (
    <OrderWindowContext.Provider value={open}>
      {children}
      {ticket && <OrderWindow key={ticket.key} ticket={ticket} onClose={() => setTicket(null)} />}
    </OrderWindowContext.Provider>
  );
}

function SplitMoney({ value, className = "" }: { value: number; className?: string }) {
  const formatted = fmtMoney(value);
  const dot = formatted.lastIndexOf(".");
  if (dot === -1) return <span className={`num ${className}`}>{formatted}</span>;
  return (
    <span className={`num ${className}`}>
      <span>{formatted.slice(0, dot)}</span>
      <span className="font-medium text-muted">{formatted.slice(dot)}</span>
    </span>
  );
}

function decimalsValid(value: string, tick: string): boolean {
  if (!/^\d+(\.\d+)?$/.test(value)) return false;
  const d = tickDecimals(tick);
  const scale = 10 ** Math.max(d, (value.split(".")[1] ?? "").length);
  const v = Math.round(Number(value) * scale);
  const t = Math.round(Number(tick) * scale);
  return t > 0 && v % t === 0;
}

function initials(symbol: string): string {
  const clean = symbol.replace(/[^A-Z0-9]/g, "");
  return clean.slice(0, 2) || symbol.slice(0, 2);
}

const TIMED_DURATIONS = [
  { sec: 30, label: "30s" },
  { sec: 60, label: "1m" },
  { sec: 180, label: "3m" },
  { sec: 300, label: "5m" },
  { sec: 900, label: "15m" },
] as const;

const TIMED_STAKES = ["100", "500", "1000", "5000"] as const;

function OrderWindow({ ticket, onClose }: { ticket: OrderTicket; onClose: () => void }) {
  const live = useLive();
  const account = useAccount();
  const toast = useToast();
  const { openChat } = useSupportChat();
  const inst = live.byId.get(ticket.instrumentId);
  const quote = useQuote(ticket.instrumentId);
  const modify = ticket.modify;

  const [mode, setMode] = useState<"timer" | "standard" | "gtt">(modify ? "standard" : "timer");
  const [durationSec, setDurationSec] = useState<number>(60);
  const [customDurValue, setCustomDurValue] = useState<string>("1");
  const [customDurUnit, setCustomDurUnit] = useState<"sec" | "min" | "hr">("min");
  const [stake, setStake] = useState<string>("500");

  const unitFactor = { sec: 1, min: 60, hr: 3600 } as const;
  function selectPresetDuration(sec: number) {
    setDurationSec(sec);
    if (sec >= 3600 && sec % 3600 === 0) {
      setCustomDurValue(String(sec / 3600));
      setCustomDurUnit("hr");
    } else if (sec >= 60 && sec % 60 === 0) {
      setCustomDurValue(String(sec / 60));
      setCustomDurUnit("min");
    } else {
      setCustomDurValue(String(sec));
      setCustomDurUnit("sec");
    }
  }
  function applyCustomDuration(valStr: string, unit: "sec" | "min" | "hr") {
    const cleaned = valStr.replace(/[^\d]/g, "");
    setCustomDurValue(cleaned);
    setCustomDurUnit(unit);
    const n = Number(cleaned);
    if (cleaned !== "" && Number.isFinite(n) && n > 0) {
      setDurationSec(Math.round(n * unitFactor[unit]));
    } else {
      setDurationSec(0);
    }
  }

  // GTT / Target + Stop-Loss / Trailing SL / OTO fields
  const [gttTrigger, setGttTrigger] = useState<string>(quote?.ltp ?? "");
  const [gttTarget, setGttTarget] = useState<string>("");
  const [gttSl, setGttSl] = useState<string>("");
  const [gttTrailStep, setGttTrailStep] = useState<string>("");
  const [gttOtoLimit, setGttOtoLimit] = useState<string>("");

  const products: Product[] = inst?.segment === "EQUITY" ? ["MIS", "CNC", "MTF"] : ["MIS", "NRML"];
  const [side, setSide] = useState<Side>(modify?.side ?? ticket.side);
  const [product, setProduct] = useState<Product>(modify?.product ?? ticket.product ?? products[0]!);
  const [orderType, setOrderType] = useState<OrderType>(modify?.orderType ?? ticket.orderType ?? "MARKET");
  const [quantity, setQuantity] = useState<string>(String(modify?.quantity ?? ticket.quantity ?? 1));
  const [price, setPrice] = useState<string>(modify?.price ?? ticket.price ?? quote?.ltp ?? "");
  const [trigger, setTrigger] = useState<string>(modify?.triggerPrice ?? "");
  const [validity, setValidity] = useState<"DAY" | "IOC">(modify?.validity ?? "DAY");
  const [showMore, setShowMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [depth, setDepth] = useState<Depth | null>(null);
  const idemKey = useRef(newIdempotencyKey());
  const panelRef = useRef<HTMLDivElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    qtyRef.current?.focus();
    qtyRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    api<{ depth: Depth; quote: Quote }>(`/market/quotes/${ticket.instrumentId}`)
      .then((r) => !cancelled && setDepth(r.depth))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ticket.instrumentId, quote?.sequence]);

  // New attempt => new idempotency key whenever the order details change.
  useEffect(() => {
    idemKey.current = newIdempotencyKey();
  }, [side, product, orderType, quantity, price, trigger, validity]);

  const needsPrice = orderType === "LIMIT" || orderType === "SL";
  const needsTrigger = orderType === "SL" || orderType === "SLM";

  const position = useMemo(() => {
    if (!inst) return 0;
    if (product === "CNC" || product === "MTF") {
      return account.positions.find((p) => p.instrumentId === inst.id && p.product === product)?.netQuantity ?? 0;
    }
    return account.positions.find((p) => p.instrumentId === inst.id && p.product === product)?.netQuantity ?? 0;
  }, [account.positions, inst, product]);

  const qtyNum = Number(quantity);
  const qtyValid = Number.isInteger(qtyNum) && qtyNum >= 1 && (!inst || qtyNum <= inst.maxQuantity);
  const refPrice = orderType === "MARKET" ? Number(quote?.ltp ?? 0) : orderType === "SLM" ? Number(trigger || 0) : Number(price || 0);
  const bps = !inst ? 0 : product === "CNC" ? 10000 : product === "MTF" ? 2500 : product === "MIS" ? inst.marginIntradayBps : inst.marginCarryBps;
  const signed = side === "BUY" ? qtyNum : -qtyNum;
  const incremental = qtyValid ? Math.max(0, Math.abs(position + signed) - Math.abs(position)) : 0;
  const margin = incremental * refPrice * Number(inst?.multiplier ?? 1) * (bps / 10000);
  const orderValue = qtyValid ? qtyNum * refPrice * Number(inst?.multiplier ?? 1) : 0;
  const available = Number(account.funds?.availableMargin ?? 0);
  const stakeNum = Number(stake);
  const stakeValid = Number.isFinite(stakeNum) && stakeNum >= 100;
  const estTimedProfit = stakeValid ? stakeNum * 0.85 : 0;

  function stepQty(delta: number) {
    if (!inst) return;
    const base = Number.isInteger(qtyNum) && qtyNum >= 1 ? qtyNum : 1;
    const next = Math.min(inst.maxQuantity, Math.max(1, base + delta));
    setQuantity(String(next));
  }

  function validate(): string | null {
    if (!inst) return "Instrument not found";
    if (!inst.tradable) return `${inst.symbol} is an index and cannot be traded`;
    if (!qtyValid) return `Enter a whole quantity between 1 and ${inst.maxQuantity}`;
    if (needsPrice && (!price || !decimalsValid(price, inst.tickSize) || Number(price) <= 0)) return `Price must be a multiple of ${inst.tickSize}`;
    if (needsTrigger && (!trigger || !decimalsValid(trigger, inst.tickSize) || Number(trigger) <= 0)) return `Trigger price must be a multiple of ${inst.tickSize}`;
    if ((product === "CNC" || product === "MTF") && side === "SELL" && qtyNum > position) {
      return position > 0 ? `You hold only ${position} shares` : `You have no ${product === "MTF" ? "MTF" : "delivery"} holdings to sell`;
    }
    return null;
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!inst) return;
    if (mode === "timer" && !modify) {
      if (!inst.enabled) {
        setError(`${inst.symbol} is currently disabled`);
        return;
      }
      if (inst.halted) {
        setError(`Trading in ${inst.symbol} is currently halted`);
        return;
      }
      if (!Number.isInteger(durationSec) || durationSec < 10 || durationSec > 86_400) {
        setError("Enter an expiry duration between 10s and 24h");
        return;
      }
      if (!stakeValid) {
        setError("Minimum timer trade stake is ₹100.00");
        return;
      }
      if (available < stakeNum) {
        setError(`Insufficient funds: available ${fmtMoney(available)}`);
        return;
      }
      setSubmitting(true);
      setError(null);
      try {
        const { timedTrade } = await api<{ timedTrade: TimedTrade }>("/timed-trades", {
          method: "POST",
          body: {
            instrumentId: inst.id,
            side,
            durationSec,
            stake: stakeNum.toFixed(2),
          },
        });
        await account.refresh(["timed", "funds"]);
        toast({
          tone: "info",
          title: `${inst.symbol} timer started (${fmtDuration(durationSec)})`,
          body: `${side === "BUY" ? "Buy · Up" : "Sell · Down"} · ₹${fmt(timedTrade.stake, 2)} @ ₹${fmt(timedTrade.entryPrice, inst.displayDecimals)}`,
        });
        onClose();
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "gtt" && !modify) {
      if (!inst.tradable) {
        setError(`${inst.symbol} is an index`);
        return;
      }
      if (!qtyValid) {
        setError("Enter a valid whole quantity");
        return;
      }
      if (!gttTrigger && !gttTarget && !gttSl) {
        setError("Enter a trigger price, target, or stop-loss");
        return;
      }
      setSubmitting(true);
      setError(null);
      try {
        await api("/gtt", {
          method: "POST",
          body: {
            instrumentId: inst.id,
            side,
            product,
            quantity: qtyNum,
            triggerPrice: gttTrigger || quote?.ltp || "1",
            targetPrice: gttTarget.trim() || null,
            stopLossPrice: gttSl.trim() || null,
            trailingSlStep: gttTrailStep.trim() || null,
            otoLimitPrice: gttOtoLimit.trim() || null,
          },
        });
        toast({ tone: "success", title: `GTT / OTO created · ${inst.symbol}`, body: `${side} ${qtyNum} (${product})` });
        onClose();
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (modify) {
        await api<{ order: Order }>(`/orders/${modify.id}`, {
          method: "PATCH",
          body: { orderType, quantity: qtyNum, price: needsPrice ? price : null, triggerPrice: needsTrigger ? trigger : null, version: modify.version },
        });
        toast({ tone: "success", title: "Order modified", body: `${side} ${qtyNum} ${inst.symbol}` });
        onClose();
        return;
      }
      markSubmitted(side, inst.symbol);
      const { order } = await api<{ order: Order }>("/orders", {
        method: "POST",
        idempotencyKey: idemKey.current,
        body: {
          instrumentId: inst.id,
          side,
          product,
          orderType,
          validity: orderType === "SL" || orderType === "SLM" ? "DAY" : validity,
          quantity: qtyNum,
          price: needsPrice ? price : null,
          triggerPrice: needsTrigger ? trigger : null,
        },
      });
      if (order.status === "REJECTED") {
        setError(order.statusMessage ?? "Order rejected");
        idemKey.current = newIdempotencyKey();
        return;
      }
      const verb = order.status === "COMPLETE" ? "executed" : order.status === "CANCELLED" ? "cancelled" : "placed";
      toast({
        tone: order.status === "CANCELLED" ? "info" : "success",
        title: `${side === "BUY" ? "Buy" : "Sell"} order ${verb}`,
        body: `${order.quantity} × ${inst.symbol}${order.averagePrice ? ` @ ${fmt(order.averagePrice, inst.displayDecimals)}` : ""} · #${order.orderNo}${order.statusMessage ? ` · ${order.statusMessage}` : ""}`,
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT") void account.refresh(["orders"]);
    } finally {
      setSubmitting(false);
    }
  }

  if (!inst) return null;
  const isBuy = side === "BUY";
  const dp = inst.displayDecimals;
  const bestBid = depth?.bids?.[0];
  const bestAsk = depth?.asks?.[0];
  const headerGradient = isBuy
    ? { background: "radial-gradient(circle at top right, #064E3B 0%, #0A1128 74%)" }
    : { background: "radial-gradient(circle at top right, #7F1D1D 0%, #0A1128 74%)" };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0A1128]/50 backdrop-blur-[2px] sm:items-start sm:bg-transparent sm:pt-14 sm:backdrop-blur-none sm:pointer-events-none lg:justify-end lg:pr-10"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${modify ? "Modify · " : ""}${isBuy ? "Buy" : "Sell"} ${inst.symbol}`}
        className="pointer-events-auto max-h-[92dvh] w-full overflow-y-auto rounded-t-[24px] border border-line bg-bg shadow-[var(--shadow)] sm:w-[440px] sm:rounded-[22px]"
      >
        <form onSubmit={submit}>
          {/* Screenshot 2 Contextual Gradient Header: Buy / Sell switcher + Order mode pills */}
          <div className="px-5 pt-4 pb-8 text-white" style={headerGradient}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                {modify ? (
                  <span className="text-[18px] font-bold text-white">Modify {isBuy ? "Buy" : "Sell"}</span>
                ) : (
                  (["BUY", "SELL"] as const).map((s) => {
                    const active = side === s;
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSide(s)}
                        className={`text-[18px] font-bold transition ${active ? "text-white" : "text-white/45 hover:text-white/80"}`}
                      >
                        {mode === "timer" ? (s === "BUY" ? "Buy · Up" : "Sell · Down") : s === "BUY" ? "Buy" : "Sell"}
                      </button>
                    );
                  })
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close order window"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-sm text-white transition hover:bg-white/20"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!modify && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setMode("timer");
                      }}
                      className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                        mode === "timer" ? "bg-white text-[#0A1128] shadow-xs" : "bg-white/10 text-white/80 hover:bg-white/15"
                      }`}
                    >
                      Timer (Up / Down)
                    </button>
                    {inst.tradable && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setMode("standard");
                          }}
                          className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                            mode === "standard" ? "bg-white text-[#0A1128] shadow-xs" : "bg-white/10 text-white/80 hover:bg-white/15"
                          }`}
                        >
                          Standard Order
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            if (!gttTrigger && quote) setGttTrigger(quote.ltp);
                            setMode("gtt");
                          }}
                          className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                            mode === "gtt" ? "bg-white text-[#0A1128] shadow-xs" : "bg-white/10 text-white/80 hover:bg-white/15"
                          }`}
                        >
                          GTT / OTO
                        </button>
                      </>
                    )}
                  </>
                )}
                {modify && (
                  <span className="rounded-full bg-white px-4 py-1 text-xs font-semibold text-[#0A1128] shadow-xs">Normal Order</span>
                )}
                {!modify &&
                  mode === "standard" &&
                  (["DAY", "IOC"] as const).map((v) => {
                    const active = validity === v;
                    const disabled = orderType === "SL" || orderType === "SLM";
                    return (
                      <button
                        key={v}
                        type="button"
                        disabled={disabled}
                        onClick={() => setValidity(v)}
                        className={`rounded-full px-3.5 py-1 text-xs font-semibold transition disabled:opacity-45 ${
                          active ? "bg-white/22 text-white ring-1 ring-white/30" : "bg-white/10 text-white/75 hover:bg-white/15"
                        }`}
                      >
                        {v === "DAY" ? "Day" : "IOC"}
                      </button>
                    );
                  })}
              </div>
              <button
                type="button"
                onClick={() => setShowMore((v) => !v)}
                aria-label="Instrument order limits"
                title="Instrument specs"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/25 text-xs font-bold text-white/85 transition hover:bg-white/15"
              >
                i
              </button>
            </div>
          </div>

          {/* Screenshot 3 Overlapping Pure White Instrument + Bid/Ask Card */}
          <div className="mx-4 -mt-5 rounded-[var(--radius-card)] border border-line bg-panel p-3.5 shadow-[var(--shadow-card)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-xs font-bold text-white">
                  {initials(inst.symbol)}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[14px] font-bold text-text">{inst.symbol}</span>
                    <span className="rounded-full bg-panel-2 px-1.5 py-px text-[10px] font-semibold text-muted">{inst.exchange}</span>
                  </div>
                  <p className="truncate text-[11px] text-muted">{inst.name}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="num text-[15px] font-bold text-text">₹{fmt(quote?.ltp, dp)}</p>
                <Change value={quote?.change} pct={quote?.changePct} decimals={dp} className="text-[11px] font-semibold" />
              </div>
            </div>

            <div className="num mt-2.5 flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-muted">
              <span>
                Bid <strong className="font-semibold text-text">{bestBid ? `${fmt(bestBid.price, dp)} (${fmt(bestBid.quantity, 0)})` : "—"}</strong>
              </span>
              <span>
                Ask <strong className="font-semibold text-text">{bestAsk ? `${fmt(bestAsk.price, dp)} (${fmt(bestAsk.quantity, 0)})` : "—"}</strong>
              </span>
            </div>
          </div>

          {/* Body on Cool Alabaster canvas */}
          {mode === "timer" && !modify ? (
            <div className="space-y-4 px-4 pt-4 pb-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-muted">Expiry Timer</span>
                  <span className="num text-muted">
                    Selected:{" "}
                    <strong className={durationSec >= 10 && durationSec <= 86_400 ? "text-text" : "text-down"}>
                      {durationSec >= 10 && durationSec <= 86_400 ? fmtDuration(durationSec) : "Min 10s – Max 24h"}
                    </strong>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {TIMED_DURATIONS.map((d) => (
                    <button
                      key={d.sec}
                      type="button"
                      onClick={() => selectPresetDuration(d.sec)}
                      className={`num rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        durationSec === d.sec
                          ? isBuy
                            ? "bg-cta-buy text-white shadow-xs"
                            : "bg-sell text-white shadow-xs"
                          : "border border-line bg-panel text-text hover:bg-hover"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                  <div className="inline-flex h-8 items-center overflow-hidden rounded-full border border-line bg-panel focus-within:border-brand-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={customDurValue}
                      onChange={(e) => applyCustomDuration(e.target.value, customDurUnit)}
                      placeholder="Custom"
                      aria-label="Custom expiry duration"
                      className="num h-full w-14 bg-transparent pl-3 pr-1 text-xs font-semibold text-text outline-none"
                    />
                    <select
                      value={customDurUnit}
                      onChange={(e) => applyCustomDuration(customDurValue, e.target.value as "sec" | "min" | "hr")}
                      aria-label="Custom expiry unit"
                      className="h-full cursor-pointer border-l border-line bg-transparent px-2 text-[11px] font-semibold text-muted outline-none hover:text-text"
                    >
                      <option value="sec">sec</option>
                      <option value="min">min</option>
                      <option value="hr">hr</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-muted">Stake Amount (Min ₹100)</span>
                  <span className="num font-semibold text-up">Est. Profit +₹{fmt(estTimedProfit, 2)} (+85%)</span>
                </div>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {TIMED_STAKES.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStake(preset)}
                      className={`num rounded-full px-3 py-1 text-xs font-semibold transition ${
                        stake === preset ? "bg-cta-buy text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
                      }`}
                    >
                      ₹{Number(preset).toLocaleString("en-IN")}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 rounded-2xl border border-line bg-panel-2 px-3.5 py-2.5 transition focus-within:border-brand-2 focus-within:bg-panel">
                  <span className="text-sm font-semibold text-muted">₹</span>
                  <input
                    type="number"
                    min={100}
                    step="any"
                    value={stake}
                    onChange={(e) => {
                      setError(null);
                      setStake(e.target.value);
                    }}
                    placeholder="Min ₹100"
                    className="num w-full bg-transparent text-[15px] font-semibold text-text outline-none"
                  />
                </div>
              </div>

              {error && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sell-soft px-3.5 py-2.5 text-xs font-semibold text-down">
                  <span>{error}</span>
                  {error.toLowerCase().includes("insufficient") && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        openChat("low-balance");
                      }}
                      className="rounded-full bg-cta-buy px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      + Deposit
                    </button>
                  )}
                </div>
              )}

              <div className="pt-1">
                <div aria-hidden className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-line-strong" />
                <div className="rounded-2xl border border-line bg-panel px-4 py-3 shadow-[var(--shadow-card)]">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted">Stake Required</span>
                    <SplitMoney value={stakeValid ? stakeNum : 0} className="font-bold text-text-strong" />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-xs">
                    <span className="text-muted">Funds Available</span>
                    <span className={`num font-bold ${stakeValid && available < stakeNum ? "text-down" : "text-text-strong"}`}>
                      <SplitMoney value={available} />
                    </span>
                  </div>
                </div>
              </div>

              {inst.halted && <p className="rounded-xl bg-sell-soft px-3 py-2 text-xs font-medium text-sell">Trading in {inst.symbol} is currently halted.</p>}

              <button
                type="submit"
                disabled={submitting || !inst.enabled || inst.halted || !quote}
                className={`w-full rounded-full py-3 text-[14px] font-semibold text-white shadow-sm transition disabled:opacity-60 ${
                  isBuy ? "bg-up hover:brightness-110" : "bg-sell hover:brightness-110"
                }`}
              >
                {submitting ? "Starting…" : isBuy ? "Buy · Up" : "Sell · Down"}
              </button>
            </div>
          ) : mode === "gtt" && !modify ? (
            <div className="space-y-3 px-4 pt-3.5 pb-4">
              <div className="flex flex-wrap gap-2">
                {products.map((p) => {
                  const active = product === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setProduct(p)}
                      className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                        active ? "bg-cta-buy text-white" : "border border-line bg-panel text-text"
                      }`}
                    >
                      {p === "MIS" ? "Intraday" : p === "CNC" ? "Delivery" : p === "MTF" ? "MTF (75%)" : "Carry fwd"}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-[11px] text-muted">Qty</span>
                  <input
                    type="number"
                    min={1}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="num w-full rounded-xl bg-panel-2 px-3 py-2 text-sm font-semibold text-text outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-muted">Trigger Price (₹)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={gttTrigger}
                    onChange={(e) => setGttTrigger(e.target.value)}
                    placeholder={quote?.ltp ?? ""}
                    className="num w-full rounded-xl bg-panel-2 px-3 py-2 text-sm font-semibold text-text outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-muted">Target Price (Optional)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={gttTarget}
                    onChange={(e) => setGttTarget(e.target.value)}
                    placeholder="Take profit"
                    className="num w-full rounded-xl bg-panel-2 px-3 py-2 text-sm font-semibold text-text outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-muted">Stop-Loss (Optional)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={gttSl}
                    onChange={(e) => setGttSl(e.target.value)}
                    placeholder="Stop loss"
                    className="num w-full rounded-xl bg-panel-2 px-3 py-2 text-sm font-semibold text-text outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-muted">Trailing SL Step (₹)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={gttTrailStep}
                    onChange={(e) => setGttTrailStep(e.target.value)}
                    placeholder="e.g. 5"
                    className="num w-full rounded-xl bg-panel-2 px-3 py-2 text-sm font-semibold text-text outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] text-muted">OTO Child Limit (₹)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={gttOtoLimit}
                    onChange={(e) => setGttOtoLimit(e.target.value)}
                    placeholder="Auto exit limit"
                    className="num w-full rounded-xl bg-panel-2 px-3 py-2 text-sm font-semibold text-text outline-none"
                  />
                </label>
              </div>
              {error && <p className="rounded-xl bg-sell-soft px-3 py-2 text-xs font-semibold text-down">{error}</p>}
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-full bg-cta-buy py-3 text-[14px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
              >
                {submitting ? "Saving…" : "Place GTT / OTO Order"}
              </button>
            </div>
          ) : (
          <div className="space-y-3.5 px-4 pt-3.5 pb-4">
            {/* Product full-pill toggles */}
            <fieldset disabled={Boolean(modify)}>
              <legend className="sr-only">Product</legend>
              <div className="flex flex-wrap gap-2">
                {products.map((p) => {
                  const active = product === p;
                  return (
                    <label
                      key={p}
                      className={`cursor-pointer rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                        active
                          ? isBuy
                            ? "bg-cta-buy text-white shadow-xs"
                            : "bg-sell text-white shadow-xs"
                          : "border border-line bg-panel text-text hover:bg-hover"
                      }`}
                    >
                      <input type="radio" name="product" className="sr-only" checked={active} onChange={() => setProduct(p)} />
                      {p === "MIS" ? "Intraday" : p === "CNC" ? "Delivery" : p === "MTF" ? "MTF (75%)" : "Carry forward"}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Quantity box with Soft Ice Gray surface & - / + steppers matching Screenshot 3 */}
            <div>
              <label htmlFor="order-qty-input" className="mb-1.5 block text-[11px] font-medium text-muted">
                Qty ({inst.segment === "EQUITY" ? "shares" : "lots"})
              </label>
              <div className="flex items-center justify-between gap-2 rounded-2xl bg-panel-2 px-3.5 py-2 focus-within:ring-2 focus-within:ring-buy/40">
                <input
                  id="order-qty-input"
                  ref={qtyRef}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={inst.maxQuantity}
                  step={1}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="num w-full bg-transparent text-[15px] font-semibold text-text outline-none"
                  aria-describedby="lot-hint"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    onClick={() => stepQty(-1)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-panel text-sm font-semibold text-text shadow-xs transition hover:bg-hover"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    onClick={() => stepQty(1)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-panel text-sm font-semibold text-text shadow-xs transition hover:bg-hover"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            {/* Price & Trigger Price */}
            <div className={`grid gap-3 ${needsTrigger ? "grid-cols-2" : "grid-cols-1"}`}>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-medium text-muted">Price</span>
                <div className="flex items-center gap-1.5 rounded-2xl bg-panel-2 px-3.5 py-2.5 focus-within:ring-2 focus-within:ring-buy/40">
                  {needsPrice && <span className="text-sm font-medium text-muted">₹</span>}
                  <input
                    type="text"
                    inputMode="decimal"
                    value={needsPrice ? price : "Market"}
                    disabled={!needsPrice}
                    onChange={(e) => setPrice(e.target.value.trim())}
                    className="num w-full bg-transparent text-[14px] font-semibold text-text outline-none disabled:text-muted"
                  />
                </div>
              </label>

              {needsTrigger && (
                <label className="block">
                  <span className="mb-1.5 block text-[11px] font-medium text-muted">Trigger price</span>
                  <div className="flex items-center gap-1.5 rounded-2xl bg-panel-2 px-3.5 py-2.5 focus-within:ring-2 focus-within:ring-buy/40">
                    <span className="text-sm font-medium text-muted">₹</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={trigger}
                      onChange={(e) => setTrigger(e.target.value.trim())}
                      className="num w-full bg-transparent text-[14px] font-semibold text-text outline-none"
                    />
                  </div>
                </label>
              )}
            </div>

            {/* Order Type pills: Mkt, Limit, SL-M, SL matching Screenshot 3 */}
            <fieldset>
              <legend className="sr-only">Order type</legend>
              <div className="flex flex-wrap gap-2">
                {(["MARKET", "LIMIT", "SLM", "SL"] as OrderType[]).map((t) => {
                  const active = orderType === t;
                  return (
                    <label
                      key={t}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        active ? "bg-cta-buy text-white shadow-xs" : "border border-line bg-pill-idle text-pill-idle-text hover:text-text"
                      }`}
                    >
                      <input
                        type="radio"
                        name="orderType"
                        className="sr-only"
                        checked={active}
                        onChange={() => {
                          setOrderType(t);
                          if ((t === "LIMIT" || t === "SL") && !price && quote) setPrice(quote.ltp);
                          if ((t === "SL" || t === "SLM") && !trigger && quote) setTrigger(quote.ltp);
                        }}
                      />
                      {t === "MARKET" ? "Mkt" : t === "LIMIT" ? "Limit" : t === "SLM" ? "SL-M" : "SL"}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Advanced options link in Electric Royal Blue */}
            <div>
              <button
                type="button"
                className="text-xs font-semibold text-brand-2 hover:underline"
                onClick={() => setShowMore((v) => !v)}
                aria-expanded={showMore}
              >
                {showMore ? "Hide options ⌃" : "Advanced options ⌄"}
              </button>
              {showMore && (
                <p id="lot-hint" className="mt-1.5 text-[11px] text-muted">
                  1 qty = {inst.lotLabel} · tick {inst.tickSize} · max {fmt(inst.maxQuantity, 0)}
                  {position !== 0 && (
                    <>
                      {" "}
                      · current {product === "CNC" ? "holding" : "position"}{" "}
                      <span className="num font-semibold text-text">{position > 0 ? `+${position}` : position}</span>
                    </>
                  )}
                </p>
              )}
              {!showMore && <span id="lot-hint" className="sr-only">1 qty = {inst.lotLabel}, tick {inst.tickSize}</span>}
            </div>

            {error && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sell-soft px-3.5 py-2.5 text-xs font-semibold text-down">
                <span>{error}</span>
                {error.toLowerCase().includes("insufficient funds") && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openChat("low-balance");
                    }}
                    className="rounded-full bg-cta-buy px-3 py-1 text-[11px] font-semibold text-white"
                  >
                    Deposit
                  </button>
                )}
              </div>
            )}

            {/* Pure White Bottom Sheet Summary Card + Full-width Pill CTA matching Screenshot 2 */}
            <div className="pt-1">
              <div aria-hidden className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-line-strong" />
              <div className="rounded-2xl border border-line bg-panel px-4 py-3 shadow-[var(--shadow-card)]">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted">Funds Required</span>
                  <SplitMoney value={margin} className="font-bold text-text-strong" />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs">
                  <span className="text-muted">Funds Available</span>
                  <span className={`num font-bold ${available < margin ? "text-down" : "text-text-strong"}`}>
                    <SplitMoney value={available} />
                    {orderValue > 0 && <span className="ml-1.5 font-normal text-muted">(Val {fmtMoney(orderValue)})</span>}
                  </span>
                </div>
                {available < margin && (
                  <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-[11px]">
                    <span className="font-medium text-sell">Low balance for this order</span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        openChat("low-balance");
                      }}
                      className="rounded-full bg-cta-buy px-3 py-1 font-semibold text-white transition hover:brightness-110"
                    >
                      Deposit now
                    </button>
                  </div>
                )}
              </div>
            </div>

            {live.platform?.marketStatus === "CLOSED" && (
              <p className="rounded-xl bg-panel-2 px-3 py-2 text-xs font-medium text-text-body">The market is closed. Orders can be placed when it reopens.</p>
            )}
            {inst.halted && <p className="rounded-xl bg-sell-soft px-3 py-2 text-xs font-medium text-sell">Trading in {inst.symbol} is currently halted.</p>}

            <button
              type="submit"
              disabled={submitting || live.platform?.marketStatus === "CLOSED"}
              className={`w-full rounded-full py-3 text-[14px] font-semibold text-white shadow-sm transition disabled:opacity-60 ${
                isBuy ? "bg-cta-buy hover:brightness-110" : "bg-sell hover:brightness-110"
              }`}
            >
              {submitting ? "Placing…" : modify ? "Modify" : isBuy ? "Buy" : "Sell"}
            </button>
          </div>
          )}
        </form>
      </div>
    </div>
  );
}

export function useInstrument(id: string | undefined): Instrument | undefined {
  const live = useLive();
  return id ? live.byId.get(id) : undefined;
}
