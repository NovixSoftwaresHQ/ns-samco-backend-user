"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Pnl } from "@/components/ui/Change";
import { Spinner } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmt } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Instrument, OptionChainRow, OptionStrategyItem, StrategyLeg } from "@/lib/types";

type Outlook = "BULLISH" | "BEARISH" | "VOLATILE" | "NEUTRAL" | "BUILDER";

interface PresetStrategy {
  name: string;
  outlook: "BULLISH" | "BEARISH" | "VOLATILE" | "NEUTRAL";
  prob: string;
  build: (rows: OptionChainRow[], risk: "LOW" | "HIGH") => {
    legs: StrategyLeg[];
    maxProfit: number;
    maxLoss: number;
    marginRequired: number;
  };
}

function lotUnitFor(spot: number) {
  return spot >= 10000 ? 25 : spot >= 1000 ? 50 : 100;
}

const PRESETS: PresetStrategy[] = [
  {
    name: "Bull Call Spread",
    outlook: "BULLISH",
    prob: "58%",
    build: (rows, risk) => {
      const atm = rows[4]!;
      const otm = rows[risk === "LOW" ? 6 : 7]!;
      const unit = lotUnitFor(atm.strike);
      const debit = Math.max(1, atm.callLtp - otm.callLtp);
      const width = Math.max(1, otm.strike - atm.strike);
      return {
        legs: [
          { optionType: "CE", side: "BUY", strike: atm.strike, ltp: atm.callLtp, lots: 1 },
          { optionType: "CE", side: "SELL", strike: otm.strike, ltp: otm.callLtp, lots: 1 },
        ],
        maxLoss: Number((debit * unit).toFixed(2)),
        maxProfit: Number((Math.max(debit * 1.4, width - debit) * unit).toFixed(2)),
        marginRequired: Number(Math.max(1500, debit * unit * 1.2).toFixed(2)),
      };
    },
  },
  {
    name: "Long Call",
    outlook: "BULLISH",
    prob: "44%",
    build: (rows, risk) => {
      const leg = rows[risk === "LOW" ? 3 : 5]!;
      const unit = lotUnitFor(leg.strike);
      const cost = Math.max(1, leg.callLtp * unit);
      return {
        legs: [{ optionType: "CE", side: "BUY", strike: leg.strike, ltp: leg.callLtp, lots: 1 }],
        maxLoss: Number(cost.toFixed(2)),
        maxProfit: Number((cost * 3).toFixed(2)),
        marginRequired: Number(cost.toFixed(2)),
      };
    },
  },
  {
    name: "Bear Put Spread",
    outlook: "BEARISH",
    prob: "57%",
    build: (rows, risk) => {
      const atm = rows[4]!;
      const otm = rows[risk === "LOW" ? 2 : 1]!;
      const unit = lotUnitFor(atm.strike);
      const debit = Math.max(1, atm.putLtp - otm.putLtp);
      const width = Math.max(1, atm.strike - otm.strike);
      return {
        legs: [
          { optionType: "PE", side: "BUY", strike: atm.strike, ltp: atm.putLtp, lots: 1 },
          { optionType: "PE", side: "SELL", strike: otm.strike, ltp: otm.putLtp, lots: 1 },
        ],
        maxLoss: Number((debit * unit).toFixed(2)),
        maxProfit: Number((Math.max(debit * 1.4, width - debit) * unit).toFixed(2)),
        marginRequired: Number(Math.max(1500, debit * unit * 1.2).toFixed(2)),
      };
    },
  },
  {
    name: "Long Put",
    outlook: "BEARISH",
    prob: "43%",
    build: (rows, risk) => {
      const leg = rows[risk === "LOW" ? 5 : 3]!;
      const unit = lotUnitFor(leg.strike);
      const cost = Math.max(1, leg.putLtp * unit);
      return {
        legs: [{ optionType: "PE", side: "BUY", strike: leg.strike, ltp: leg.putLtp, lots: 1 }],
        maxLoss: Number(cost.toFixed(2)),
        maxProfit: Number((cost * 3).toFixed(2)),
        marginRequired: Number(cost.toFixed(2)),
      };
    },
  },
  {
    name: "Long Straddle",
    outlook: "VOLATILE",
    prob: "49%",
    build: (rows) => {
      const atm = rows[4]!;
      const unit = lotUnitFor(atm.strike);
      const cost = (atm.callLtp + atm.putLtp) * unit;
      return {
        legs: [
          { optionType: "CE", side: "BUY", strike: atm.strike, ltp: atm.callLtp, lots: 1 },
          { optionType: "PE", side: "BUY", strike: atm.strike, ltp: atm.putLtp, lots: 1 },
        ],
        maxLoss: Number(cost.toFixed(2)),
        maxProfit: Number((cost * 2.5).toFixed(2)),
        marginRequired: Number(cost.toFixed(2)),
      };
    },
  },
  {
    name: "Iron Condor",
    outlook: "NEUTRAL",
    prob: "72%",
    build: (rows, risk) => {
      const callSell = rows[risk === "LOW" ? 6 : 5]!;
      const callBuy = rows[risk === "LOW" ? 8 : 7]!;
      const putSell = rows[risk === "LOW" ? 2 : 3]!;
      const putBuy = rows[risk === "LOW" ? 0 : 1]!;
      const unit = lotUnitFor(rows[4]!.strike);
      const credit = Math.max(1, callSell.callLtp - callBuy.callLtp + putSell.putLtp - putBuy.putLtp) * unit;
      return {
        legs: [
          { optionType: "CE", side: "SELL", strike: callSell.strike, ltp: callSell.callLtp, lots: 1 },
          { optionType: "CE", side: "BUY", strike: callBuy.strike, ltp: callBuy.callLtp, lots: 1 },
          { optionType: "PE", side: "SELL", strike: putSell.strike, ltp: putSell.putLtp, lots: 1 },
          { optionType: "PE", side: "BUY", strike: putBuy.strike, ltp: putBuy.putLtp, lots: 1 },
        ],
        maxProfit: Number(credit.toFixed(2)),
        maxLoss: Number((credit * 1.8).toFixed(2)),
        marginRequired: Number(Math.max(3500, credit * 2.2).toFixed(2)),
      };
    },
  },
  {
    name: "Short Straddle",
    outlook: "NEUTRAL",
    prob: "64%",
    build: (rows) => {
      const atm = rows[4]!;
      const unit = lotUnitFor(atm.strike);
      const credit = (atm.callLtp + atm.putLtp) * unit;
      return {
        legs: [
          { optionType: "CE", side: "SELL", strike: atm.strike, ltp: atm.callLtp, lots: 1 },
          { optionType: "PE", side: "SELL", strike: atm.strike, ltp: atm.putLtp, lots: 1 },
        ],
        maxProfit: Number(credit.toFixed(2)),
        maxLoss: Number((credit * 2.5).toFixed(2)),
        marginRequired: Number((credit * 2.6).toFixed(2)),
      };
    },
  },
];

function PayoffSvg({ legs, spot }: { legs: StrategyLeg[]; spot: number }) {
  const unit = lotUnitFor(spot);
  const low = spot * 0.94;
  const high = spot * 1.06;
  const pts: { x: number; y: number; pnl: number }[] = [];
  for (let i = 0; i <= 20; i++) {
    const s = low + ((high - low) * i) / 20;
    let pnl = 0;
    for (const l of legs) {
      const intrinsic = l.optionType === "CE" ? Math.max(0, s - l.strike) : Math.max(0, l.strike - s);
      const legPnl = (intrinsic - l.ltp) * (l.side === "BUY" ? 1 : -1) * l.lots * unit;
      pnl += legPnl;
    }
    pts.push({ x: (i / 20) * 260, y: 0, pnl });
  }
  const minY = Math.min(...pts.map((p) => p.pnl), -100);
  const maxY = Math.max(...pts.map((p) => p.pnl), 100);
  const span = Math.max(1, maxY - minY);
  const mapY = (v: number) => 62 - ((v - minY) / span) * 52;
  const zeroY = mapY(0);
  const d = pts.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${mapY(p.pnl).toFixed(1)}`).join(" ");

  return (
    <svg viewBox="0 0 260 72" className="h-20 w-full rounded-xl bg-panel-2/60 p-1">
      <line x1="0" y1={zeroY} x2="260" y2={zeroY} stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
      <path d={d} fill="none" stroke="#10B981" strokeWidth="2.2" />
    </svg>
  );
}

export function OptionChainTab({ instrument }: { instrument: Instrument }) {
  const live = useLive();
  const account = useAccount();
  const toast = useToast();
  const quote = useQuote(instrument.id);
  const [chain, setChain] = useState<{ spot: number; atm: number; rows: OptionChainRow[] } | null>(null);
  const [strategies, setStrategies] = useState<OptionStrategyItem[]>([]);
  const [outlook, setOutlook] = useState<Outlook>("BULLISH");
  const [risk, setRisk] = useState<"LOW" | "HIGH">("LOW");
  const [selectedName, setSelectedName] = useState<string>("Bull Call Spread");
  const [builderLegs, setBuilderLegs] = useState<StrategyLeg[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([
        api<{ spot: number; atm: number; rows: OptionChainRow[] }>(`/market/option-chain/${encodeURIComponent(instrument.symbol)}`),
        api<{ items: OptionStrategyItem[] }>("/options/strategies"),
      ]);
      setChain(c);
      setStrategies(s.items);
    } catch {
      /* ignore transient */
    }
  }, [instrument.symbol]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, quote?.sequence]);

  useEffect(() => live.on("strategy.updated", () => void loadAll()), [live, loadAll]);

  const matchingPresets = useMemo(
    () => (outlook === "BUILDER" ? [] : PRESETS.filter((p) => p.outlook === outlook)),
    [outlook],
  );

  useEffect(() => {
    if (matchingPresets.length > 0 && !matchingPresets.some((p) => p.name === selectedName)) {
      setSelectedName(matchingPresets[0]!.name);
    }
  }, [matchingPresets, selectedName]);

  const activePreset = useMemo(() => {
    if (!chain || chain.rows.length < 9 || outlook === "BUILDER") return null;
    const preset = PRESETS.find((p) => p.name === selectedName) ?? PRESETS[0]!;
    return { preset, ...preset.build(chain.rows, risk) };
  }, [chain, outlook, selectedName, risk]);

  function toggleBuilderLeg(optionType: "CE" | "PE", side: "BUY" | "SELL", strike: number, ltp: number) {
    setOutlook("BUILDER");
    setBuilderLegs((prev) => {
      const exists = prev.find((l) => l.optionType === optionType && l.strike === strike && l.side === side);
      if (exists) return prev.filter((l) => !(l.optionType === optionType && l.strike === strike && l.side === side));
      return [...prev, { optionType, side, strike, ltp, lots: 1 }];
    });
  }

  async function deployStrategy(payload: {
    strategyName: string;
    outlook: "BULLISH" | "BEARISH" | "VOLATILE" | "NEUTRAL" | "CUSTOM";
    riskLevel: "LOW" | "HIGH";
    legs: StrategyLeg[];
    marginRequired: number;
    maxProfit: number;
    maxLoss: number;
  }) {
    setBusy("deploy");
    try {
      await api("/options/strategies", {
        method: "POST",
        body: {
          instrumentId: instrument.id,
          strategyName: payload.strategyName,
          outlook: payload.outlook,
          riskLevel: payload.riskLevel,
          lots: 1,
          marginRequired: payload.marginRequired,
          maxProfit: payload.maxProfit,
          maxLoss: payload.maxLoss,
          legs: payload.legs,
        },
      });
      await Promise.all([loadAll(), account.refresh(["funds"])]);
      toast({ tone: "success", title: `${payload.strategyName} deployed`, body: `${instrument.symbol} · ${payload.legs.length} leg(s)` });
    } catch (err) {
      toast({ tone: "error", title: "Could not deploy strategy", body: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  async function exitStrategy(id: string) {
    setBusy(id);
    try {
      await api(`/options/strategies/${id}/close`, { method: "POST", body: {} });
      await Promise.all([loadAll(), account.refresh(["funds"])]);
      toast({ tone: "info", title: "Strategy squared off" });
    } catch (err) {
      toast({ tone: "error", title: "Could not exit strategy", body: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  if (!chain) return <Spinner label="Loading option chain" />;

  return (
    <div className="space-y-4 p-4">
      {/* Pick Up/Down Strategy Picker */}
      <div className="rounded-2xl border border-line bg-panel-2/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-text">Pick Up / Down Option Strategy</h3>
            <p className="text-[11px] text-muted">Choose market view &amp; risk, review payoff graph, and execute in 1 click (3:20 PM IST cut-off).</p>
          </div>
          <div className="flex rounded-full bg-pill-idle p-0.5 text-[11px] font-semibold">
            {(["LOW", "HIGH"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRisk(r)}
                className={`rounded-full px-3 py-1 transition ${risk === r ? "bg-cta-buy text-white" : "text-muted hover:text-text"}`}
              >
                {r === "LOW" ? "Low Risk" : "High Risk"}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["BULLISH", "Bullish (Up)"],
              ["BEARISH", "Bearish (Down)"],
              ["VOLATILE", "Volatile"],
              ["NEUTRAL", "Neutral (Sideways)"],
              ["BUILDER", `Strategy Builder (${builderLegs.length})`],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setOutlook(val)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                outlook === val ? "bg-[#7C3AED] text-white shadow-xs" : "bg-pill-idle text-pill-idle-text hover:text-text"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {outlook !== "BUILDER" && matchingPresets.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {matchingPresets.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => setSelectedName(p.name)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  selectedName === p.name ? "bg-cta-buy text-white" : "border border-line bg-panel text-text"
                }`}
              >
                {p.name} · {p.prob} prob.
              </button>
            ))}
          </div>
        )}

        {activePreset && (
          <div className="grid gap-3 rounded-xl border border-line bg-panel p-3.5 sm:grid-cols-[1fr_220px]">
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {activePreset.legs.map((l, idx) => (
                  <span
                    key={idx}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      l.side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
                    }`}
                  >
                    {l.side} {l.strike} {l.optionType} @ ₹{fmt(l.ltp)}
                  </span>
                ))}
              </div>
              <div className="num grid grid-cols-3 gap-2 pt-1">
                <div>
                  <span className="block text-[10px] text-muted">Max Profit</span>
                  <strong className="text-up">+₹{fmt(activePreset.maxProfit)}</strong>
                </div>
                <div>
                  <span className="block text-[10px] text-muted">Max Loss</span>
                  <strong className="text-down">-₹{fmt(activePreset.maxLoss)}</strong>
                </div>
                <div>
                  <span className="block text-[10px] text-muted">Funds Req.</span>
                  <strong className="text-text">₹{fmt(activePreset.marginRequired)}</strong>
                </div>
              </div>
              <button
                type="button"
                disabled={busy === "deploy"}
                onClick={() =>
                  void deployStrategy({
                    strategyName: activePreset.preset.name,
                    outlook: activePreset.preset.outlook,
                    riskLevel: risk,
                    legs: activePreset.legs,
                    marginRequired: activePreset.marginRequired,
                    maxProfit: activePreset.maxProfit,
                    maxLoss: activePreset.maxLoss,
                  })
                }
                className="w-full rounded-full bg-[#7C3AED] py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {busy === "deploy" ? "Deploying…" : `1-Click Execute · ${activePreset.preset.name}`}
              </button>
            </div>
            <PayoffSvg legs={activePreset.legs} spot={chain.spot} />
          </div>
        )}

        {outlook === "BUILDER" && (
          <div className="rounded-xl border border-line bg-panel p-3.5 space-y-2.5">
            {builderLegs.length === 0 ? (
              <p className="text-xs text-muted">Click any B (Buy) or S (Sell) button in the Option Chain below to add Call/Put legs to your custom strategy.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {builderLegs.map((l, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => toggleBuilderLeg(l.optionType, l.side, l.strike, l.ltp)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        l.side === "BUY" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
                      }`}
                    >
                      {l.side} {l.strike} {l.optionType} @ ₹{fmt(l.ltp)} ✕
                    </button>
                  ))}
                </div>
                <PayoffSvg legs={builderLegs} spot={chain.spot} />
                <button
                  type="button"
                  disabled={busy === "deploy"}
                  onClick={() => {
                    const unit = lotUnitFor(chain.spot);
                    const req = Math.max(
                      1500,
                      builderLegs.reduce((sum, l) => sum + l.ltp * unit * (l.side === "SELL" ? 1.5 : 1), 0),
                    );
                    void deployStrategy({
                      strategyName: "Custom Option Strategy",
                      outlook: "CUSTOM",
                      riskLevel: risk,
                      legs: builderLegs,
                      marginRequired: Number(req.toFixed(2)),
                      maxProfit: Number((req * 1.5).toFixed(2)),
                      maxLoss: Number(req.toFixed(2)),
                    });
                  }}
                  className="w-full rounded-full bg-[#7C3AED] py-2 text-xs font-semibold text-white"
                >
                  Deploy Custom Strategy ({builderLegs.length} legs)
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Live Option Chain Table */}
      <div className="overflow-x-auto rounded-2xl border border-line bg-panel">
        <table className="num w-full min-w-[620px] text-xs">
          <thead className="border-b border-line text-[11px] text-muted">
            <tr>
              <th className="px-3 py-2 text-left">Call OI</th>
              <th className="px-2 py-2 text-right">Call LTP</th>
              <th className="px-2 py-2 text-center">Build CE</th>
              <th className="bg-panel-2/70 px-3 py-2 text-center font-bold text-text">Strike</th>
              <th className="px-2 py-2 text-center">Build PE</th>
              <th className="px-2 py-2 text-right">Put LTP</th>
              <th className="px-3 py-2 text-right">Put OI</th>
            </tr>
          </thead>
          <tbody>
            {chain.rows.map((r) => (
              <tr key={r.strike} className={`border-b border-line last:border-b-0 ${r.isAtm ? "bg-buy-soft/35" : ""}`}>
                <td className="px-3 py-2 text-muted">{fmt(r.callOi, 0)}</td>
                <td className="px-2 py-2 text-right font-semibold text-text">₹{fmt(r.callLtp)}</td>
                <td className="px-2 py-2 text-center">
                  <span className="inline-flex gap-1">
                    <button type="button" onClick={() => toggleBuilderLeg("CE", "BUY", r.strike, r.callLtp)} className="rounded bg-buy-soft px-1.5 py-0.5 text-[10px] font-bold text-buy">B</button>
                    <button type="button" onClick={() => toggleBuilderLeg("CE", "SELL", r.strike, r.callLtp)} className="rounded bg-sell-soft px-1.5 py-0.5 text-[10px] font-bold text-sell">S</button>
                  </span>
                </td>
                <td className="bg-panel-2/70 px-3 py-2 text-center font-bold text-text">{r.strike}</td>
                <td className="px-2 py-2 text-center">
                  <span className="inline-flex gap-1">
                    <button type="button" onClick={() => toggleBuilderLeg("PE", "BUY", r.strike, r.putLtp)} className="rounded bg-buy-soft px-1.5 py-0.5 text-[10px] font-bold text-buy">B</button>
                    <button type="button" onClick={() => toggleBuilderLeg("PE", "SELL", r.strike, r.putLtp)} className="rounded bg-sell-soft px-1.5 py-0.5 text-[10px] font-bold text-sell">S</button>
                  </span>
                </td>
                <td className="px-2 py-2 text-right font-semibold text-text">₹{fmt(r.putLtp)}</td>
                <td className="px-3 py-2 text-right text-muted">{fmt(r.putOi, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Active Option Strategies */}
      {strategies.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold tracking-wide text-muted uppercase">Deployed Option Strategies</h4>
          <div className="space-y-2">
            {strategies.slice(0, 6).map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 text-xs">
                <div>
                  <span className="font-bold text-text">{s.strategyName}</span> · <span className="text-muted">{s.underlyingSymbol}</span>
                  <span className="ml-2 rounded-full bg-panel-2 px-2 py-0.5 text-[10px] font-semibold">{s.status}</span>
                </div>
                <div className="flex items-center gap-3">
                  <Pnl value={s.pnl} className="font-semibold" />
                  {s.status === "OPEN" && (
                    <button
                      type="button"
                      disabled={busy === s.id}
                      onClick={() => void exitStrategy(s.id)}
                      className="rounded-full bg-sell px-3 py-1 text-[11px] font-semibold text-white"
                    >
                      {busy === s.id ? "…" : "Exit"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
