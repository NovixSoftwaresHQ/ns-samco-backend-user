"use client";

import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/components/providers/LiveProvider";
import { useSession } from "@/components/providers/SessionProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { AlertDialog } from "@/components/terminal/AlertDialog";
import { Card, Empty, Spinner, SplitCanvasHeader } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Instrument, PriceAlert, Segment } from "@/lib/types";

function Distance({ alert, inst }: { alert: PriceAlert; inst?: Instrument }) {
  const q = useQuote(alert.instrumentId);
  if (!q || alert.status !== "ACTIVE") return <span className="text-faint">—</span>;
  const pct = ((Number(alert.targetPrice) - Number(q.ltp)) / Number(q.ltp)) * 100;
  return (
    <span className="num text-muted">
      {fmt(q.ltp, inst?.displayDecimals ?? 2)} <span className="text-xs">({pct > 0 ? "+" : ""}{pct.toFixed(2)}% away)</span>
    </span>
  );
}

export default function AlertsPage() {
  const live = useLive();
  const { user, setUser } = useSession();
  const toast = useToast();
  const [alerts, setAlerts] = useState<PriceAlert[] | null>(null);
  const [symbol, setSymbol] = useState("GOLD");
  const [creating, setCreating] = useState<Instrument | null>(null);
  const [blockedSegments, setBlockedSegments] = useState<Segment[]>(user.blockedSegments ?? []);
  const [pnlEnabled, setPnlEnabled] = useState(Boolean(user.pnlGuardEnabled));
  const [pnlProfit, setPnlProfit] = useState(user.pnlGuardProfit ?? "");
  const [pnlLoss, setPnlLoss] = useState(user.pnlGuardLoss ?? "");
  const [savingGuard, setSavingGuard] = useState(false);

  const loadGuards = useCallback(async () => {
    try {
      const g = await api<{
        blockedSegments: Segment[];
        pnlGuardEnabled: boolean;
        pnlGuardProfit: string | null;
        pnlGuardLoss: string | null;
      }>("/guards");
      setBlockedSegments(g.blockedSegments);
      setPnlEnabled(g.pnlGuardEnabled);
      setPnlProfit(g.pnlGuardProfit ?? "");
      setPnlLoss(g.pnlGuardLoss ?? "");
    } catch {
      /* ignore */
    }
  }, []);

  const load = useCallback(() => api<{ items: PriceAlert[] }>("/alerts").then((r) => setAlerts(r.items)), []);
  useEffect(() => {
    void load();
    void loadGuards();
  }, [load, loadGuards]);
  useEffect(() => live.on("alert.updated", () => void load()), [live, load]);
  useEffect(() => live.on("guards.changed", () => void loadGuards()), [live, loadGuards]);

  async function toggleSegment(seg: Segment) {
    const next = blockedSegments.includes(seg) ? blockedSegments.filter((s) => s !== seg) : [...blockedSegments, seg];
    setBlockedSegments(next);
    try {
      const r = await api<{ blockedSegments: Segment[] }>("/guards/kill-switch", {
        method: "PUT",
        body: { blockedSegments: next },
      });
      setUser({ ...user, blockedSegments: r.blockedSegments });
      toast({
        tone: "info",
        title: `${seg} ${r.blockedSegments.includes(seg) ? "Kill Switch ON (Blocked)" : "Trading Enabled"}`,
      });
    } catch (err) {
      toast({ tone: "error", title: "Could not update Kill Switch", body: errorMessage(err) });
      void loadGuards();
    }
  }

  async function savePnlGuard(e: React.FormEvent) {
    e.preventDefault();
    setSavingGuard(true);
    try {
      const r = await api<{ pnlGuardEnabled: boolean; pnlGuardProfit: string | null; pnlGuardLoss: string | null }>("/guards/pnl", {
        method: "PUT",
        body: {
          enabled: pnlEnabled,
          profitTarget: pnlProfit.trim() || null,
          maxLoss: pnlLoss.trim() || null,
        },
      });
      toast({
        tone: "success",
        title: r.pnlGuardEnabled ? "P&L Auto Square-Off Enabled" : "P&L Guard Disabled",
      });
    } catch (err) {
      toast({ tone: "error", title: "Could not save P&L Guard", body: errorMessage(err) });
    } finally {
      setSavingGuard(false);
    }
  }

  async function remove(a: PriceAlert) {
    try {
      await api(`/alerts/${a.id}`, { method: "DELETE" });
      void load();
    } catch (err) {
      toast({ tone: "error", title: "Could not delete alert", body: errorMessage(err) });
    }
  }

  const active = alerts?.filter((a) => a.status === "ACTIVE") ?? [];
  const past = alerts?.filter((a) => a.status !== "ACTIVE") ?? [];

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title="Price alerts"
        subtitle="Get notified when a simulated price crosses your level."
        right={
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const inst = live.bySymbol.get(symbol);
              if (inst) setCreating(inst);
            }}
          >
            <label className="sr-only" htmlFor="alert-symbol">
              Instrument
            </label>
            <select id="alert-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} className="rounded-full border border-white/15 bg-navy-light px-3.5 py-2 text-[13px] font-medium text-white outline-none">
              {live.instruments.map((i) => (
                <option key={i.id} value={i.symbol} className="bg-panel text-text">
                  {i.symbol} · {i.exchange}
                </option>
              ))}
            </select>
            <button className="rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-[#0A1128] transition hover:bg-white/90">New alert</button>
          </form>
        }
      />

      <div className="mx-auto -mt-7 max-w-[1000px] space-y-4 px-4 lg:px-6">
        <div className="grid gap-4 md:grid-cols-2">
          {/* P&L Auto Square-Off Guard */}
          <Card title="P&amp;L Alert &amp; Auto Square-Off">
            <form onSubmit={savePnlGuard} className="space-y-3 p-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-muted">Target Profit (₹)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={pnlProfit}
                    onChange={(e) => setPnlProfit(e.target.value.replace(/[^\d.]/g, ""))}
                    placeholder="e.g. 5000"
                    className="num w-full rounded-xl bg-pill-idle px-3 py-2 font-semibold text-text outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-muted">Max Loss Limit (₹)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={pnlLoss}
                    onChange={(e) => setPnlLoss(e.target.value.replace(/[^\d.]/g, ""))}
                    placeholder="e.g. 2500"
                    className="num w-full rounded-xl bg-pill-idle px-3 py-2 font-semibold text-text outline-none"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 font-medium text-text">
                  <input type="checkbox" checked={pnlEnabled} onChange={(e) => setPnlEnabled(e.target.checked)} />
                  Auto-square-off all positions when hit
                </label>
                <button
                  type="submit"
                  disabled={savingGuard}
                  className="rounded-full bg-cta-buy px-4 py-1.5 font-semibold text-white transition hover:brightness-110"
                >
                  {savingGuard ? "Saving…" : "Save Guard"}
                </button>
              </div>
            </form>
          </Card>

          {/* User Segment Kill Switch */}
          <Card title="Segment Kill Switch">
            <div className="space-y-2.5 p-4 text-xs">
              <p className="text-muted">Pause trading in any segment immediately to protect yourself from over-trading.</p>
              <div className="grid grid-cols-2 gap-2">
                {(["EQUITY", "COMMODITY", "CURRENCY", "INDEX"] as const).map((seg) => {
                  const killed = blockedSegments.includes(seg);
                  return (
                    <button
                      key={seg}
                      type="button"
                      onClick={() => void toggleSegment(seg)}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 font-semibold transition ${
                        killed ? "border-sell/40 bg-sell-soft text-sell" : "border-line bg-panel-2 text-text hover:bg-hover"
                      }`}
                    >
                      <span>{seg}</span>
                      <span className="text-[10px] uppercase">{killed ? "Killed (OFF)" : "Active"}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>
        </div>

        <Card title={`Active (${active.length})`}>
          {alerts === null ? (
            <Spinner />
          ) : active.length === 0 ? (
            <Empty title="No active alerts" body="Create one here, from a chart, or from the bell icon on any watchlist row." icon="🔔" />
          ) : (
            <ul>
              {active.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5 last:border-b-0">
                  <div>
                    <p className="font-semibold text-text">
                      {a.symbol} {a.condition === "ABOVE" ? "≥" : "≤"} <span className="num">{fmt(a.targetPrice, live.bySymbol.get(a.symbol)?.displayDecimals ?? 2)}</span>
                    </p>
                    {a.note && <p className="text-xs text-muted">{a.note}</p>}
                  </div>
                  <div className="flex items-center gap-4">
                    <Distance alert={a} inst={live.byId.get(a.instrumentId)} />
                    <button className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text transition hover:text-text" onClick={() => void remove(a)}>
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {past.length > 0 && (
          <Card title="Triggered & cancelled">
            <ul>
              {past.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5 text-muted last:border-b-0">
                  <span>
                    <span className="font-semibold text-text">{a.symbol}</span> {a.condition === "ABOVE" ? "≥" : "≤"} <span className="num">{fmt(a.targetPrice, 2)}</span>
                  </span>
                  <span className="num text-xs">
                    {a.status === "TRIGGERED" ? `Triggered at ${fmt(a.triggeredPrice, 2)} · ${fmtDateTime(a.triggeredAt)}` : `Cancelled · ${fmtDateTime(a.createdAt)}`}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      {creating && <AlertDialog instrument={creating} onClose={() => setCreating(null)} onCreated={() => void load()} />}
    </div>
  );
}
