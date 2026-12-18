"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmt } from "@/lib/format";
import { useQuote } from "@/lib/quotes-store";
import type { Depth, Instrument, Quote } from "@/lib/types";

/** Five-level depth + OHLC. The depth is synthetic (simulated market) and labelled as such. */
export function MarketDepth({ instrument }: { instrument: Instrument }) {
  const quote = useQuote(instrument.id);
  const [depth, setDepth] = useState<Depth | null>(null);
  const seq = quote?.sequence;

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      api<{ depth: Depth; quote: Quote }>(`/market/quotes/${instrument.id}`)
        .then((r) => !cancelled && setDepth(r.depth))
        .catch(() => undefined);
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [instrument.id, seq]);

  const dp = instrument.displayDecimals;
  const maxQty = depth ? Math.max(...depth.bids.map((b) => b.quantity), ...depth.asks.map((a) => a.quantity), 1) : 1;

  return (
    <div className="mt-1 rounded-2xl border border-line bg-panel px-3.5 pt-2.5 pb-3 text-xs shadow-[var(--shadow-card)]">
      <div className="grid grid-cols-2 gap-3">
        {(["bids", "asks"] as const).map((side) => (
          <table key={side} className="num w-full">
            <caption className="sr-only">{side === "bids" ? "Bids" : "Offers"}</caption>
            <thead>
              <tr className="text-muted">
                <th className="py-1 text-left font-medium">{side === "bids" ? "Bid" : "Offer"}</th>
                <th className="py-1 text-right font-medium">Orders</th>
                <th className="py-1 text-right font-medium">Qty</th>
              </tr>
            </thead>
            <tbody>
              {(depth?.[side] ?? Array.from({ length: 5 }, () => null)).map((lvl, i) => (
                <tr key={i} className="relative">
                  <td className={`py-0.5 font-medium ${side === "bids" ? "text-up" : "text-sell"}`}>
                    {lvl ? (
                      <span className="relative">
                        <span
                          aria-hidden
                          className={`absolute inset-y-0 left-0 -z-0 rounded-sm opacity-15 ${side === "bids" ? "bg-up" : "bg-sell"}`}
                          style={{ width: `${(lvl.quantity / maxQty) * 100}%` }}
                        />
                        {fmt(lvl.price, dp)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-0.5 text-right text-muted">{lvl?.orders ?? "—"}</td>
                  <td className="py-0.5 text-right text-text">{lvl ? fmt(lvl.quantity, 0) : "—"}</td>
                </tr>
              ))}
              <tr className="border-t border-line text-muted">
                <td className="pt-1">Total</td>
                <td />
                <td className="pt-1 text-right font-medium text-text">{depth ? fmt(side === "bids" ? depth.totalBidQuantity : depth.totalAskQuantity, 0) : "—"}</td>
              </tr>
            </tbody>
          </table>
        ))}
      </div>
      <dl className="num mt-3 grid grid-cols-4 gap-2 rounded-xl bg-panel-2 p-2.5">
        {[
          ["Open", quote?.open],
          ["High", quote?.high],
          ["Low", quote?.low],
          ["Prev. close", quote?.prevClose],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-[11px] text-muted">{k}</dt>
            <dd className="font-semibold text-text">{fmt(v, dp)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[10px] text-faint">Simulated depth · {instrument.priceUnit} · lot: {instrument.lotLabel}</p>
    </div>
  );
}
