"use client";

import { useCallback, useEffect, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { useSupportChat } from "@/components/terminal/SupportChatModal";
import { Pnl } from "@/components/ui/Change";
import { Dialog } from "@/components/ui/Dialog";
import { Card, Empty, Spinner, SplitCanvasHeader } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { useLivePositions } from "@/lib/pnl";
import type { FundTxn } from "@/lib/types";

const KIND_LABEL: Record<FundTxn["kind"], string> = {
  OPENING_CREDIT: "Opening virtual funds",
  REALIZED_PNL: "Realised P&L",
  RESET: "Virtual funds reset",
  ADJUSTMENT: "Account settlement",
};

function Row({ label, value, strong, hint }: { label: string; value: React.ReactNode; strong?: boolean; hint?: string }) {
  return (
    <div className="flex items-center justify-between border-b border-line px-4 py-3 last:border-b-0">
      <span className={strong ? "font-semibold" : "text-muted"}>
        {label}
        {hint && <span className="block text-[11px] font-normal text-faint">{hint}</span>}
      </span>
      <span className={`num ${strong ? "text-[17px] font-semibold" : "font-medium"}`}>{value}</span>
    </div>
  );
}

export default function FundsPage() {
  const account = useAccount();
  const live = useLive();
  const toast = useToast();
  const { openChat } = useSupportChat();
  const f = account.funds;
  const positions = useLivePositions(account.positions);
  const [ledger, setLedger] = useState<{ items: FundTxn[]; next: string | null } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (cursor?: string) => {
    const r = await api<{ items: FundTxn[]; nextCursor: string | null }>(`/funds/transactions?limit=25${cursor ? `&cursor=${cursor}` : ""}`);
    setLedger((l) => ({ items: cursor && l ? [...l.items, ...r.items] : r.items, next: r.nextCursor }));
  }, []);

  useEffect(() => {
    void load();
  }, [load, f?.version]);

  const openPositions = account.positions.filter((p) => p.netQuantity !== 0).length + account.holdings.length;
  const pendingOrders = account.orders.filter((o) => o.status === "OPEN" || o.status === "TRIGGER_PENDING").length;

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      await api("/funds/reset", { method: "POST", body: {} });
      toast({ tone: "success", title: "Virtual funds reset", body: `Balance restored to ${fmtMoney(live.platform?.startingCapital ?? f?.startingCapital ?? 0)}` });
      setConfirm(false);
      await account.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const lowBalance = Boolean(f && Number(f.availableMargin) < 5000);

  return (
    <div className="pb-8">
      <SplitCanvasHeader
        title="Funds"
        subtitle="Manage your account balance, deposits, withdrawals, and statement."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openChat("deposit")}
              className="rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-[#0A1128] shadow-xs transition hover:bg-white/90"
            >
              Deposit
            </button>
            <button
              type="button"
              onClick={() => openChat("withdraw")}
              className="rounded-full border border-white/20 bg-navy-light px-5 py-2 text-[13px] font-semibold text-white transition hover:bg-white/15"
            >
              Withdraw
            </button>
          </div>
        }
      />

      <div className="mx-auto -mt-7 max-w-[1100px] space-y-4 px-4 lg:px-6">
        {lowBalance && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-sell/30 bg-panel px-5 py-3.5 shadow-[var(--shadow-card)]">
            <div>
              <p className="text-[14px] font-semibold text-sell">Low balance</p>
              <p className="text-xs text-muted">Your available margin is low. Start a live chat to deposit funds immediately.</p>
            </div>
            <button
              type="button"
              onClick={() => openChat("low-balance")}
              className="rounded-full bg-cta-buy px-5 py-2 text-xs font-semibold text-white transition hover:brightness-110"
            >
              Deposit via Chat
            </button>
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <Card title="Account margin &amp; balance">
            {!f ? (
              <Spinner />
            ) : (
              <div>
                <Row label="Available margin" value={fmtMoney(f.availableMargin)} strong hint="Cash − used margin − pending-order margin + unrealised losses" />
                <Row label="Used margin (positions)" value={fmtMoney(f.usedMargin)} />
                <Row label="Blocked for pending orders" value={fmtMoney(f.blockedForOrders)} />
                <Row label="Available cash" value={fmtMoney(f.cashBalance)} />
                <Row label="Opening balance" value={fmtMoney(f.openingBalance)} />
                <Row label="Realised P&L (since last reset)" value={<Pnl value={f.realizedPnl} />} />
                <Row label="Unrealised P&L (live)" value={<Pnl value={positions.unrealized} />} />
              </div>
            )}
          </Card>
          <Card
            title="Deposits &amp; withdrawals"
            actions={
              <button type="button" className="text-xs font-medium text-muted hover:text-text hover:underline" onClick={() => setConfirm(true)}>
                Reset funds
              </button>
            }
          >
            <div className="space-y-4 px-5 py-4 text-[13px] leading-relaxed text-muted">
              <p>
                Need to add or withdraw funds? Click <strong className="text-text">Deposit</strong> or <strong className="text-text">Withdraw</strong> to connect directly with support in real time.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => openChat("deposit")}
                  className="flex-1 rounded-full bg-cta-buy py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110"
                >
                  Deposit
                </button>
                <button
                  type="button"
                  onClick={() => openChat("withdraw")}
                  className="flex-1 rounded-full border border-line bg-pill-idle py-2.5 text-[13px] font-semibold text-text transition hover:bg-hover"
                >
                  Withdraw
                </button>
              </div>
              <p className="text-xs text-faint">
                Intraday (MIS) and carry-forward (NRML) orders block a share of the contract value as margin; delivery (CNC) blocks the full value.
              </p>
            </div>
          </Card>
        </div>

        <Card title="Statement">
          {ledger === null ? (
            <Spinner />
          ) : ledger.items.length === 0 ? (
            <Empty title="No entries" />
          ) : (
            <>
              <ul className="divide-y divide-line md:hidden">
                {ledger.items.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-text">{KIND_LABEL[t.kind]}</p>
                      <p className="truncate text-xs text-muted">{t.note}</p>
                      <p className="num mt-0.5 text-[11px] text-faint">{fmtDateTime(t.createdAt)}</p>
                    </div>
                    <div className="num shrink-0 text-right">
                      <Pnl value={t.amount} className="block text-[13px] font-bold" />
                      <span className="text-[11px] text-muted">Bal {fmtMoney(t.balanceAfter)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="num w-full min-w-[640px]">
                  <thead className="bg-panel-2/60 text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-5 py-2.5 font-medium">Date</th>
                      <th className="px-2 py-2.5 font-medium">Entry</th>
                      <th className="px-2 py-2.5 font-medium">Details</th>
                      <th className="px-2 py-2.5 text-right font-medium">Amount</th>
                      <th className="px-5 py-2.5 text-right font-medium">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.items.map((t) => (
                      <tr key={t.id} className="border-b border-line transition last:border-b-0 hover:bg-hover">
                        <td className="px-5 py-3 text-muted">{fmtDateTime(t.createdAt)}</td>
                        <td className="px-2 py-3 font-medium">{KIND_LABEL[t.kind]}</td>
                        <td className="px-2 py-3 text-muted">{t.note}</td>
                        <td className="px-2 py-3 text-right">
                          <Pnl value={t.amount} />
                        </td>
                        <td className="px-5 py-3 text-right font-medium">{fmtMoney(t.balanceAfter)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {ledger.next && (
                <div className="border-t border-line p-3 text-center">
                  <button className="rounded-full bg-pill-idle px-5 py-1.5 text-xs font-semibold text-pill-idle-text transition hover:text-text" onClick={() => void load(ledger.next!)}>
                    Load more
                  </button>
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      {confirm && (
        <Dialog
          title="Reset virtual funds?"
          tone="buy"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button className="rounded-full bg-pill-idle px-4 py-2 text-[13px] font-semibold text-pill-idle-text transition hover:text-text" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button className="rounded-full bg-cta-buy px-5 py-2 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60" disabled={busy || openPositions > 0} onClick={() => void reset()}>
                {busy ? "Resetting…" : "Reset funds"}
              </button>
            </>
          }
        >
          <ul className="num space-y-2">
            <li className="flex justify-between">
              <span className="text-muted">Current cash</span>
              <span>{fmtMoney(f?.cashBalance)}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">New balance</span>
              <span className="font-semibold">{fmtMoney(live.platform?.startingCapital ?? f?.startingCapital)}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Pending orders to cancel</span>
              <span>{pendingOrders}</span>
            </li>
          </ul>
          {openPositions > 0 && (
            <p className="mt-3 rounded-xl bg-sell-soft px-3 py-2 text-xs font-medium text-sell">
              You have {openPositions} open position{openPositions > 1 ? "s" : ""}/holding{openPositions > 1 ? "s" : ""}. Square them off first.
            </p>
          )}
          <p className="mt-3 text-xs text-faint">Your trade history and statement are kept; a reset entry is added to the statement.</p>
          {error && (
            <p role="alert" className="mt-3 rounded-md bg-sell-soft px-3 py-2 text-down">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
