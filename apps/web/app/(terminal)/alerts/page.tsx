"use client";

import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { AlertDialog } from "@/components/terminal/AlertDialog";
import { Card, Empty, Spinner, SplitCanvasHeader } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Instrument, PriceAlert } from "@/lib/types";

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
  const toast = useToast();
  const [alerts, setAlerts] = useState<PriceAlert[] | null>(null);
  const [symbol, setSymbol] = useState("GOLD");
  const [creating, setCreating] = useState<Instrument | null>(null);

  const load = useCallback(() => api<{ items: PriceAlert[] }>("/alerts").then((r) => setAlerts(r.items)), []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => live.on("alert.updated", () => void load()), [live, load]);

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
