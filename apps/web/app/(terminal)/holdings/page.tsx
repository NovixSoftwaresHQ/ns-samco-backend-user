"use client";

import Link from "next/link";
import { useAccount } from "@/components/providers/AccountProvider";
import { useOrderWindow } from "@/components/terminal/OrderWindow";
import { Pnl } from "@/components/ui/Change";
import { Card, Empty, Spinner, SplitCanvasHeader } from "@/components/ui/Empty";
import { fmt, fmtMoney, fmtPct } from "@/lib/format";
import { useLiveHoldings } from "@/lib/pnl";

export default function HoldingsPage() {
  const account = useAccount();
  const openOrder = useOrderWindow();
  const h = useLiveHoldings(account.holdings);

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title="Holdings"
        subtitle="Equity bought for delivery (CNC). Values update live with simulated prices."
      />

      <div className="mx-auto -mt-7 max-w-[1200px] space-y-4 px-4 lg:px-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Total investment", fmtMoney(h.invested)],
            ["Current value", fmtMoney(h.current)],
            ["Day’s P&L", <Pnl key="d" value={h.day} />],
            [
              "Total P&L",
              <span key="t">
                <Pnl value={h.pnl} /> <span className="text-xs font-medium text-muted">({fmtPct(h.pnlPct)})</span>
              </span>,
            ],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded-[var(--radius-card)] border border-line bg-panel px-5 py-4 shadow-[var(--shadow-card)]">
              <p className="text-[12px] text-muted">{label}</p>
              <p className="num mt-1 text-[20px] font-bold tracking-[-0.02em] text-text">{value}</p>
            </div>
          ))}
        </div>

        <Card title={`Holdings (${h.rows.length})`}>
          {!account.loaded ? (
            <Spinner />
          ) : h.rows.length === 0 ? (
            <Empty
              title="No holdings yet"
              body="Buy a stock with the Delivery (CNC) product to build long-term holdings."
              icon="◫"
              action={
                <Link href="/chart/RELIANCE" className="inline-block rounded-full bg-cta-buy px-5 py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110">
                  Explore RELIANCE
                </Link>
              }
            />
          ) : (
            <>
              <ul className="divide-y divide-line md:hidden">
                {h.rows.map((r) => (
                  <li key={r.instrumentId} className="space-y-2 px-4 py-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link href={`/chart/${encodeURIComponent(r.symbol)}`} className="text-[14px] font-bold text-text">
                          {r.symbol}
                        </Link>
                        <p className="num mt-0.5 text-xs text-muted">
                          {r.quantity} shares · Avg {fmt(r.averagePrice)} · LTP {fmt(r.liveLtp)}
                        </p>
                      </div>
                      <div className="text-right">
                        <Pnl value={r.pnlLive} className="block text-[14px] font-bold" />
                        <span className="num text-[11px] text-muted">{fmt(r.pnlPctLive)}%</span>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button className="flex-1 rounded-full bg-cta-buy py-1.5 text-xs font-semibold text-white" onClick={() => openOrder({ instrumentId: r.instrumentId, side: "BUY", product: "CNC" })}>
                        Buy
                      </button>
                      <button className="flex-1 rounded-full bg-pill-idle py-1.5 text-xs font-semibold text-pill-idle-text" onClick={() => openOrder({ instrumentId: r.instrumentId, side: "SELL", product: "CNC", quantity: r.quantity })}>
                        Sell
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="num w-full min-w-[860px]">
                  <thead className="bg-panel-2/60 text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-5 py-2.5 font-medium">Instrument</th>
                      <th className="px-2 py-2.5 text-right font-medium">Qty</th>
                      <th className="px-2 py-2.5 text-right font-medium">Avg. cost</th>
                      <th className="px-2 py-2.5 text-right font-medium">LTP</th>
                      <th className="px-2 py-2.5 text-right font-medium">Invested</th>
                      <th className="px-2 py-2.5 text-right font-medium">Cur. value</th>
                      <th className="px-2 py-2.5 text-right font-medium">P&amp;L</th>
                      <th className="px-2 py-2.5 text-right font-medium">Net chg.</th>
                      <th className="px-2 py-2.5 text-right font-medium">Day chg.</th>
                      <th className="px-5 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.rows.map((r) => (
                      <tr key={r.instrumentId} className="border-b border-line transition last:border-b-0 hover:bg-hover">
                        <td className="px-5 py-3">
                          <Link href={`/chart/${encodeURIComponent(r.symbol)}`} className="font-semibold text-text hover:text-brand-2 hover:underline">
                            {r.symbol}
                          </Link>{" "}
                          <span className="text-[11px] text-muted">{r.exchange}</span>
                        </td>
                        <td className="px-2 py-3 text-right font-medium">{r.quantity}</td>
                        <td className="px-2 py-3 text-right">{fmt(r.averagePrice)}</td>
                        <td className="px-2 py-3 text-right font-medium">{fmt(r.liveLtp)}</td>
                        <td className="px-2 py-3 text-right">{fmt(r.investedValue)}</td>
                        <td className="px-2 py-3 text-right font-medium">{fmt(r.current)}</td>
                        <td className="px-2 py-3 text-right font-semibold">
                          <Pnl value={r.pnlLive} />
                        </td>
                        <td className="px-2 py-3 text-right">
                          <Pnl value={r.pnlPctLive} />%
                        </td>
                        <td className="px-2 py-3 text-right">
                          <Pnl value={r.dayPct} />%
                        </td>
                        <td className="px-5 py-3 text-right">
                          <span className="inline-flex gap-1.5">
                            <button className="rounded-full bg-cta-buy px-3 py-1 text-xs font-semibold text-white transition hover:brightness-110" onClick={() => openOrder({ instrumentId: r.instrumentId, side: "BUY", product: "CNC" })}>
                              Buy
                            </button>
                            <button className="rounded-full bg-pill-idle px-3 py-1 text-xs font-semibold text-pill-idle-text transition hover:text-text" onClick={() => openOrder({ instrumentId: r.instrumentId, side: "SELL", product: "CNC", quantity: r.quantity })}>
                              Sell
                            </button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
