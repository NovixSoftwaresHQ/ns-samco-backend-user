"use client";

import Link from "next/link";
import { useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { useOrderWindow } from "@/components/terminal/OrderWindow";
import { Change, Pnl } from "@/components/ui/Change";
import { Dialog } from "@/components/ui/Dialog";
import { Card, Empty, Spinner, SplitCanvasHeader } from "@/components/ui/Empty";
import { api, errorMessage, newIdempotencyKey } from "@/lib/api";
import { fmt, PRODUCT_LABEL } from "@/lib/format";
import { useLivePositions } from "@/lib/pnl";
import type { Order } from "@/lib/types";

export default function PositionsPage() {
  const account = useAccount();
  const live = useLive();
  const toast = useToast();
  const openOrder = useOrderWindow();
  const { rows, total, unrealized, realized } = useLivePositions(account.positions);
  const [confirmExitAll, setConfirmExitAll] = useState(false);
  const [exiting, setExiting] = useState(false);
  const openRows = rows.filter((r) => r.netQuantity !== 0);
  const closedRows = rows.filter((r) => r.netQuantity === 0);

  async function exitAll() {
    setExiting(true);
    let ok = 0;
    const failures: string[] = [];
    for (const p of openRows) {
      try {
        const { order } = await api<{ order: Order }>("/orders", {
          method: "POST",
          idempotencyKey: newIdempotencyKey(),
          body: { instrumentId: p.instrumentId, side: p.netQuantity > 0 ? "SELL" : "BUY", product: p.product, orderType: "MARKET", validity: "DAY", quantity: Math.abs(p.netQuantity) },
        });
        if (order.status === "COMPLETE") ok++;
        else failures.push(`${p.symbol}: ${order.statusMessage ?? order.status}`);
      } catch (err) {
        failures.push(`${p.symbol}: ${errorMessage(err)}`);
      }
    }
    setExiting(false);
    setConfirmExitAll(false);
    toast({ tone: failures.length ? "error" : "success", title: `Exited ${ok} of ${openRows.length} positions`, body: failures.join(" · ") || undefined });
  }

  const table = (list: typeof rows, closed: boolean) => (
    <>
      <ul className="divide-y divide-line md:hidden">
        {list.map((p) => {
          const dp = live.byId.get(p.instrumentId)?.displayDecimals ?? 2;
          return (
            <li key={p.id} className={`space-y-2 px-4 py-3.5 ${closed ? "opacity-75" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Link href={`/chart/${encodeURIComponent(p.symbol)}`} className="text-[14px] font-bold text-text">
                      {p.symbol}
                    </Link>
                    <span className="rounded-full bg-panel-2 px-2 py-0.5 text-[10px] font-semibold text-muted">{PRODUCT_LABEL[p.product]}</span>
                  </div>
                  <p className="num mt-0.5 text-xs text-muted">
                    Qty <strong className={p.netQuantity > 0 ? "text-buy" : p.netQuantity < 0 ? "text-sell" : "text-text"}>{p.netQuantity > 0 ? `+${p.netQuantity}` : p.netQuantity}</strong> · Avg {p.netQuantity ? fmt(p.averagePrice, dp) : "—"} · LTP {fmt(p.liveLtp, dp)}
                  </p>
                </div>
                <div className="text-right">
                  <Pnl value={p.total} className="block text-[14px] font-bold" />
                  <Change pct={p.changePct} className="text-[11px]" />
                </div>
              </div>
              {!closed && (
                <div className="flex gap-2">
                  <button
                    className={`flex-1 rounded-full py-1.5 text-xs font-semibold text-white ${p.netQuantity > 0 ? "bg-cta-buy" : "bg-sell"}`}
                    onClick={() => openOrder({ instrumentId: p.instrumentId, side: p.netQuantity > 0 ? "BUY" : "SELL", product: p.product })}
                  >
                    Add
                  </button>
                  <button
                    className="flex-1 rounded-full bg-pill-idle py-1.5 text-xs font-semibold text-pill-idle-text"
                    onClick={() => openOrder({ instrumentId: p.instrumentId, side: p.netQuantity > 0 ? "SELL" : "BUY", product: p.product, quantity: Math.abs(p.netQuantity) })}
                  >
                    Exit
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="num w-full min-w-[860px]">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Product</th>
              <th className="px-2 py-2 font-medium">Instrument</th>
              <th className="px-2 py-2 text-right font-medium">Qty</th>
              <th className="px-2 py-2 text-right font-medium">Avg.</th>
              <th className="px-2 py-2 text-right font-medium">LTP</th>
              <th className="px-2 py-2 text-right font-medium">Unrealised</th>
              <th className="px-2 py-2 text-right font-medium">Realised</th>
              <th className="px-2 py-2 text-right font-medium">P&amp;L</th>
              <th className="px-2 py-2 text-right font-medium">Chg.</th>
              <th className="px-4 py-2 text-right font-medium">{closed ? "" : "Actions"}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const dp = live.byId.get(p.instrumentId)?.displayDecimals ?? 2;
              return (
                <tr key={p.id} className={`border-b border-line hover:bg-hover ${closed ? "text-muted" : ""}`}>
                  <td className="px-4 py-2.5">
                    <span className="rounded bg-panel-2 px-1.5 py-0.5 text-[11px] font-semibold text-muted">{PRODUCT_LABEL[p.product]}</span>
                  </td>
                  <td className="px-2 py-2.5">
                    <Link href={`/chart/${encodeURIComponent(p.symbol)}`} className="font-medium text-text hover:underline">
                      {p.symbol}
                    </Link>{" "}
                    <span className="text-[10px] text-faint">{p.exchange}</span>
                  </td>
                  <td className={`px-2 py-2.5 text-right font-medium ${p.netQuantity > 0 ? "text-buy" : p.netQuantity < 0 ? "text-sell" : ""}`}>{p.netQuantity > 0 ? `+${p.netQuantity}` : p.netQuantity}</td>
                  <td className="px-2 py-2.5 text-right">{p.netQuantity ? fmt(p.averagePrice, dp) : "—"}</td>
                  <td className="px-2 py-2.5 text-right">{fmt(p.liveLtp, dp)}</td>
                  <td className="px-2 py-2.5 text-right">
                    <Pnl value={p.mtm} />
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <Pnl value={p.realizedPnl} />
                  </td>
                  <td className="px-2 py-2.5 text-right font-semibold">
                    <Pnl value={p.total} />
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <Change pct={p.changePct} className="text-xs" />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!closed && (
                      <span className="inline-flex gap-1.5">
                        <button
                          className={`rounded-full px-3 py-1 text-xs font-semibold text-white transition hover:brightness-110 ${p.netQuantity > 0 ? "bg-cta-buy" : "bg-sell"}`}
                          onClick={() => openOrder({ instrumentId: p.instrumentId, side: p.netQuantity > 0 ? "BUY" : "SELL", product: p.product })}
                        >
                          Add
                        </button>
                        <button
                          className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text transition hover:text-text"
                          onClick={() => openOrder({ instrumentId: p.instrumentId, side: p.netQuantity > 0 ? "SELL" : "BUY", product: p.product, quantity: Math.abs(p.netQuantity) })}
                        >
                          Exit
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title="Positions"
        subtitle="Intraday (MIS) and carry-forward (NRML). Delivery buys are under Holdings."
        right={
          <div className="flex items-center gap-4 rounded-2xl border border-white/15 bg-navy-light px-4 py-2.5">
            <div>
              <p className="text-[11px] text-white/65">Unrealised</p>
              <Pnl value={unrealized} className="font-semibold" />
            </div>
            <div>
              <p className="text-[11px] text-white/65">Realised</p>
              <Pnl value={realized} className="font-semibold" />
            </div>
            <div className="border-l border-white/15 pl-4">
              <p className="text-[11px] text-white/65">Total P&amp;L</p>
              <Pnl value={total} className="text-[18px] font-bold" />
            </div>
          </div>
        }
      />

      <div className="mx-auto -mt-7 max-w-[1200px] space-y-4 px-4 lg:px-6">
        {!account.loaded ? (
          <Card>
            <Spinner />
          </Card>
        ) : rows.length === 0 ? (
          <Card>
            <Empty title="No positions" body="Place an intraday or carry-forward order and it will appear here with live P&L." icon="⇵" />
          </Card>
        ) : (
          <>
            <Card
              title={`Open positions (${openRows.length})`}
              actions={
                openRows.length > 0 && (
                  <button className="rounded-full border border-sell/35 bg-sell-soft px-3.5 py-1 text-xs font-semibold text-sell transition hover:brightness-95" onClick={() => setConfirmExitAll(true)}>
                    Exit all
                  </button>
                )
              }
            >
              {openRows.length ? table(openRows, false) : <p className="px-4 py-6 text-center text-muted">No open positions.</p>}
            </Card>
            {closedRows.length > 0 && <Card title={`Closed today (${closedRows.length})`}>{table(closedRows, true)}</Card>}
          </>
        )}
      </div>

      {confirmExitAll && (
        <Dialog
          title="Exit all open positions?"
          tone="alert"
          onClose={() => setConfirmExitAll(false)}
          footer={
            <>
              <button className="rounded-full bg-pill-idle px-4 py-2 text-[13px] font-semibold text-pill-idle-text transition hover:text-text" onClick={() => setConfirmExitAll(false)}>
                Keep positions
              </button>
              <button className="rounded-full bg-sell px-5 py-2 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60" disabled={exiting} onClick={() => void exitAll()}>
                {exiting ? "Exiting…" : `Exit ${openRows.length} positions`}
              </button>
            </>
          }
        >
          <p className="text-muted">This places a market order on the opposite side for each open position:</p>
          <ul className="num mt-3 space-y-1">
            {openRows.map((p) => (
              <li key={p.id} className="flex justify-between">
                <span>
                  {p.netQuantity > 0 ? "SELL" : "BUY"} {Math.abs(p.netQuantity)} {p.symbol} <span className="text-xs text-faint">{PRODUCT_LABEL[p.product]}</span>
                </span>
                <Pnl value={p.mtm} />
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}
