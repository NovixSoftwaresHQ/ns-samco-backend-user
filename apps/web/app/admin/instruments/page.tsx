"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { ReasonDialog } from "@/components/admin/ReasonDialog";
import { useToast } from "@/components/providers/ToastProvider";
import { Change } from "@/components/ui/Change";
import { Card, Spinner } from "@/components/ui/Empty";
import { api } from "@/lib/api";
import { fmt } from "@/lib/format";
import { quotesStore, useQuote } from "@/lib/quotes-store";
import type { Instrument } from "@/lib/types";

type Row = Instrument & { volatilityBps: number; enabled: boolean };

type Edit =
  | { kind: "toggle"; row: Row; field: "halted" | "enabled"; value: boolean }
  | { kind: "params"; row: Row }
  | { kind: "price"; row: Row };

function Ltp({ row }: { row: Row }) {
  const q = useQuote(row.id);
  return (
    <span className="num">
      {fmt(q?.ltp, row.displayDecimals)} <Change pct={q?.changePct} className="text-[11px]" />
    </span>
  );
}

function ParamsForm({ row, value, onChange }: { row: Row; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const field = (key: string, label: string, hint: string, disabled = false) => (
    <label className="block">
      <span className="mb-1 block text-xs font-medium">{label}</span>
      <input
        className="num w-full rounded-md border border-line bg-panel px-3 py-2 disabled:opacity-60"
        inputMode="numeric"
        disabled={disabled}
        value={value[key] ?? ""}
        onChange={(e) => onChange({ ...value, [key]: e.target.value.replace(/[^\d]/g, "") })}
      />
      <span className="mt-0.5 block text-[11px] text-faint">{hint}</span>
    </label>
  );
  return (
    <div className="grid grid-cols-2 gap-3">
      {field("volatilityBps", "Volatility (bps / yr)", "Market-wide; affects every user equally")}
      {field("maxQuantity", "Max order quantity", "Per order")}
      {field("marginIntradayBps", "Intraday margin (bps)", "e.g. 500 = 5% of value")}
      {field("marginCarryBps", row.segment === "EQUITY" ? "Delivery margin (bps)" : "Carry-forward margin (bps)", row.segment === "EQUITY" ? "Fixed at 100% for equity" : "≥ intraday margin", row.segment === "EQUITY")}
    </div>
  );
}

export default function AdminInstrumentsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [params, setParams] = useState<Record<string, string>>({});
  const [targetPrice, setTargetPrice] = useState("");
  const load = useCallback(() => api<{ items: Row[] }>("/admin/instruments").then((r) => setRows(r.items)), []);
  useEffect(() => {
    void load();
  }, [load]);

  function openParams(row: Row) {
    setParams({
      volatilityBps: String(row.volatilityBps),
      maxQuantity: String(row.maxQuantity),
      marginIntradayBps: String(row.marginIntradayBps),
      marginCarryBps: String(row.marginCarryBps),
    });
    setEdit({ kind: "params", row });
  }

  return (
    <div className="mx-auto max-w-[1300px] p-4 lg:p-6">
      <PageHeader title="Instruments" subtitle="Halt or disable trading, and tune market-wide simulator and margin parameters. Prices cannot be set by hand." />
      <Card>
        {rows === null ? (
          <Spinner />
        ) : (
          <div className="overflow-x-auto">
            <table className="num w-full min-w-[1000px]">
              <thead className="text-left text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="px-4 py-2 font-medium">Instrument</th>
                  <th className="px-2 py-2 font-medium">LTP</th>
                  <th className="px-2 py-2 text-right font-medium">Tick</th>
                  <th className="px-2 py-2 text-right font-medium">Multiplier</th>
                  <th className="px-2 py-2 text-right font-medium">Vol. bps</th>
                  <th className="px-2 py-2 text-right font-medium">MIS / carry margin</th>
                  <th className="px-2 py-2 text-right font-medium">Max qty</th>
                  <th className="px-2 py-2 font-medium">State</th>
                  <th className="px-4 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-line hover:bg-hover">
                    <td className="px-4 py-2">
                      <span className="font-medium">{r.symbol}</span> <span className="text-[10px] text-faint">{r.exchange}</span>
                      <p className="text-[11px] text-muted">{r.name}</p>
                    </td>
                    <td className="px-2 py-2">
                      <Ltp row={r} />
                    </td>
                    <td className="px-2 py-2 text-right">{r.tickSize}</td>
                    <td className="px-2 py-2 text-right">{r.multiplier}</td>
                    <td className="px-2 py-2 text-right">{r.volatilityBps}</td>
                    <td className="px-2 py-2 text-right">{r.tradable ? `${(r.marginIntradayBps / 100).toFixed(1)}% / ${(r.marginCarryBps / 100).toFixed(1)}%` : "—"}</td>
                    <td className="px-2 py-2 text-right">{r.tradable ? r.maxQuantity : "—"}</td>
                    <td className="px-2 py-2">
                      {!r.enabled ? (
                        <span className="rounded bg-panel-2 px-1.5 py-0.5 text-[11px] font-semibold text-muted">DISABLED</span>
                      ) : r.halted ? (
                        <span className="rounded bg-sell-soft px-1.5 py-0.5 text-[11px] font-semibold text-down">HALTED</span>
                      ) : (
                        <span className="rounded bg-buy-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-2">{r.tradable ? "TRADING" : "INDEX"}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <span className="inline-flex gap-1.5">
                        <button
                          className="rounded border border-buy/40 px-2 py-1 text-xs font-semibold text-brand-2 hover:bg-buy-soft"
                          onClick={() => {
                            const q = quotesStore.get(r.id);
                            setTargetPrice(q?.ltp ?? "");
                            setEdit({ kind: "price", row: r });
                          }}
                        >
                          Set Price
                        </button>
                        {r.tradable && (
                          <button className="rounded border border-line-strong px-2 py-1 text-xs font-medium hover:bg-panel-2" onClick={() => setEdit({ kind: "toggle", row: r, field: "halted", value: !r.halted })}>
                            {r.halted ? "Resume" : "Halt"}
                          </button>
                        )}
                        <button className="rounded border border-line-strong px-2 py-1 text-xs font-medium hover:bg-panel-2" onClick={() => openParams(r)}>
                          Parameters
                        </button>
                        <button className="rounded border border-line-strong px-2 py-1 text-xs font-medium hover:bg-panel-2" onClick={() => setEdit({ kind: "toggle", row: r, field: "enabled", value: !r.enabled })}>
                          {r.enabled ? "Disable" : "Enable"}
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {edit?.kind === "toggle" && (
        <ReasonDialog
          title={`${edit.field === "halted" ? (edit.value ? "Halt" : "Resume") : edit.value ? "Enable" : "Disable"} ${edit.row.symbol}`}
          description={
            edit.field === "halted"
              ? edit.value
                ? "New orders are rejected and pending orders will not execute until trading resumes. Prices keep moving. Users can still cancel."
                : "Orders will be accepted and pending orders become eligible to execute again."
              : edit.value
                ? "The instrument becomes visible and searchable again."
                : "The instrument is hidden from search and new orders are rejected."
          }
          confirmLabel="Confirm"
          tone={(edit.field === "halted") === edit.value ? "danger" : "primary"}
          onClose={() => setEdit(null)}
          onConfirm={async (reason) => {
            await api(`/admin/instruments/${edit.row.id}`, { method: "PATCH", body: { [edit.field]: edit.value, reason } });
            toast({ tone: "success", title: `${edit.row.symbol} updated` });
            await load();
          }}
        />
      )}
      {edit?.kind === "params" && (
        <ReasonDialog
          title={`${edit.row.symbol} parameters`}
          description="Changes apply to every user from the next tick or order. Existing positions keep their recorded margin until they change."
          confirmLabel="Save parameters"
          onClose={() => setEdit(null)}
          onConfirm={async (reason) => {
            const body: Record<string, unknown> = { reason };
            for (const k of ["volatilityBps", "maxQuantity", "marginIntradayBps", "marginCarryBps"] as const) {
              const v = Number(params[k]);
              if (params[k] && v !== edit.row[k]) body[k] = v;
            }
            if (edit.row.segment === "EQUITY") delete body.marginCarryBps;
            if (Object.keys(body).length === 1) throw new Error("Nothing changed");
            await api(`/admin/instruments/${edit.row.id}`, { method: "PATCH", body });
            toast({ tone: "success", title: `${edit.row.symbol} parameters saved` });
            await load();
          }}
        >
          <ParamsForm row={edit.row} value={params} onChange={setParams} />
        </ReasonDialog>
      )}
      {edit?.kind === "price" && (
        <ReasonDialog
          title={`Set ${edit.row.symbol} Live Price`}
          description="Immediately updates the live market quote, charts, and triggers any matching pending orders."
          confirmLabel="Update price"
          onClose={() => setEdit(null)}
          onConfirm={async (reason) => {
            await api(`/admin/instruments/${edit.row.id}/price`, {
              method: "POST",
              body: { price: targetPrice, reason },
            });
            toast({ tone: "success", title: `${edit.row.symbol} price updated` });
            await load();
          }}
        >
          <div className="space-y-2.5">
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Target price (tick {edit.row.tickSize})</span>
              <input
                type="text"
                inputMode="decimal"
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value.replace(/[^\d.]/g, ""))}
                className="num w-full rounded-md border border-line bg-panel px-3 py-2"
              />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[-0.05, -0.01, 0.01, 0.05].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => {
                    const base = Number(targetPrice || quotesStore.get(edit.row.id)?.ltp || 0);
                    if (base > 0) setTargetPrice((base * (1 + pct)).toFixed(edit.row.displayDecimals));
                  }}
                  className={`num rounded-full px-2.5 py-1 text-xs font-semibold ${pct > 0 ? "bg-buy-soft text-up" : "bg-sell-soft text-down"}`}
                >
                  {pct > 0 ? `+${pct * 100}%` : `${pct * 100}%`}
                </button>
              ))}
            </div>
          </div>
        </ReasonDialog>
      )}
    </div>
  );
}
