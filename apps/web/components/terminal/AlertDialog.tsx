"use client";

import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { fmt } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Instrument, PriceAlert } from "@/lib/types";
import { Dialog } from "../ui/Dialog";
import { useToast } from "../providers/ToastProvider";

export function AlertDialog({ instrument, onClose, onCreated }: { instrument: Instrument; onClose: () => void; onCreated?: (a: PriceAlert) => void }) {
  const quote = useQuote(instrument.id);
  const toast = useToast();
  const [condition, setCondition] = useState<"ABOVE" | "BELOW">("ABOVE");
  const [target, setTarget] = useState(quote?.ltp ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const { alert } = await api<{ alert: PriceAlert }>("/alerts", { method: "POST", body: { instrumentId: instrument.id, condition, targetPrice: target, note: note || null } });
      toast({ tone: "success", title: "Alert created", body: `${instrument.symbol} ${condition === "ABOVE" ? "≥" : "≤"} ${target}` });
      onCreated?.(alert);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Price alert · ${instrument.symbol}`}
      subtitle={`${instrument.name} · ${instrument.priceUnit}`}
      tone="alert"
      onClose={onClose}
      footer={
        <>
          <button className="rounded-full bg-pill-idle px-4 py-2 text-[13px] font-semibold text-pill-idle-text transition hover:text-text" onClick={onClose}>
            Cancel
          </button>
          <button className="rounded-full bg-cta-buy px-5 py-2 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60" onClick={save} disabled={busy || !target}>
            {busy ? "Saving…" : "Create alert"}
          </button>
        </>
      }
    >
      <p className="num mb-4 rounded-xl bg-panel-2 px-3.5 py-2.5 text-xs text-muted">
        Last traded price <span className="font-semibold text-text">{fmt(quote?.ltp, instrument.displayDecimals)}</span> · {instrument.priceUnit}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-medium text-muted">Notify me when price is</span>
          <select value={condition} onChange={(e) => setCondition(e.target.value as "ABOVE" | "BELOW")} className="w-full rounded-xl border border-transparent bg-panel-2 px-3 py-2.5 text-[13px] font-medium text-text focus:border-buy focus:bg-panel focus:outline-none">
            <option value="ABOVE">At or above</option>
            <option value="BELOW">At or below</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-medium text-muted">Target price</span>
          <input value={target} onChange={(e) => setTarget(e.target.value.trim())} inputMode="decimal" className="num w-full rounded-xl border border-transparent bg-panel-2 px-3 py-2.5 text-[13px] font-medium text-text focus:border-buy focus:bg-panel focus:outline-none" />
        </label>
      </div>
      <label className="mt-3 block">
        <span className="mb-1.5 block text-[11px] font-medium text-muted">Note (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} className="w-full rounded-xl border border-transparent bg-panel-2 px-3 py-2.5 text-[13px] font-medium text-text focus:border-buy focus:bg-panel focus:outline-none" />
      </label>
      <p className="mt-2.5 text-[11px] text-muted">Tick size {instrument.tickSize}. Alerts fire once on the simulated price feed.</p>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-sell-soft px-3.5 py-2 text-xs font-medium text-down">
          {error}
        </p>
      )}
    </Dialog>
  );
}
