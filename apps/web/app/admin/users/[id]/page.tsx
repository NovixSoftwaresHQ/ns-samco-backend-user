"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { LiveTimedTradesCard } from "@/components/admin/LiveTimedTradesCard";
import { WithdrawRequestsCard } from "@/components/admin/WithdrawRequestsCard";
import { ReasonDialog } from "@/components/admin/ReasonDialog";
import { formatCountdown, isTimedExpiredWaiting, useNowTick } from "@/components/terminal/TimerTradePanel";
import { useToast } from "@/components/providers/ToastProvider";
import { Pnl } from "@/components/ui/Change";
import { Card, Empty, Spinner, Tabs } from "@/components/ui/Empty";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime, fmtMoney, ORDER_TYPE_LABEL, PRODUCT_LABEL } from "@/lib/format";
import type { BankAccount, Funds, FundTxn, Holding, Order, Position, TimedTrade, Trade, TradeOutcomeMode, User, WithdrawRequest } from "@/lib/types";

interface Detail {
  user: User;
  bankAccount: BankAccount | null;
  withdrawRequests?: WithdrawRequest[];
  funds: Funds;
  positions: Position[];
  holdings: Holding[];
  orders: Order[];
  trades: Trade[];
  timedTrades: TimedTrade[];
  ledger: FundTxn[];
  sessions: { id: string; userAgent: string | null; createdAt: string; lastSeenAt: string }[];
  audit: { id: string; action: string; actor: string; reason: string | null; createdAt: string }[];
}

type Action = "suspend" | "activate" | "revoke-sessions";
type Tab = "positions" | "orders" | "trades" | "timed" | "ledger" | "sessions" | "audit";

type CoinDialog = { outcome: "WIN" | "LOSS" };
type SettleDialog = { position: Position; outcome: "WIN" | "LOSS" };
type OutcomeDialog = { mode: TradeOutcomeMode; amount: string };
type FillOrderDialog = { order: Order };
type TimedControlDialog = { timedTrade: TimedTrade; action: "outcome" | "settle"; outcome: "WIN" | "LOSS" | "NORMAL" };
type BankRejectDialog = boolean;

const ACTIONS: Record<Action, { title: string; confirm: string; tone: "primary" | "danger"; description: string }> = {
  suspend: { title: "Suspend user", confirm: "Suspend", tone: "danger", description: "The user is signed out everywhere and cannot log in. Pending orders stay as they are until they expire or are cancelled." },
  activate: { title: "Reactivate user", confirm: "Reactivate", tone: "primary", description: "The user will be able to log in again." },
  "revoke-sessions": { title: "Sign out all devices", confirm: "Sign out", tone: "danger", description: "Ends every active session for this user." },
};

export default function AdminUserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [tab, setTab] = useState<Tab>("timed");

  const [coinDialog, setCoinDialog] = useState<CoinDialog | null>(null);
  const [coinAmount, setCoinAmount] = useState("1000");

  const [settleDialog, setSettleDialog] = useState<SettleDialog | null>(null);
  const [settleAmount, setSettleAmount] = useState("1000");

  const [timedDialog, setTimedDialog] = useState<TimedControlDialog | null>(null);

  const hasActiveTimers = Boolean(data?.timedTrades.some((t) => t.status === "ACTIVE"));
  const nowMs = useNowTick(tab === "timed" && hasActiveTimers);

  const [outcomeMode, setOutcomeMode] = useState<TradeOutcomeMode>("INHERIT");
  const [outcomeAmount, setOutcomeAmount] = useState("0.00");
  const [outcomeDialog, setOutcomeDialog] = useState<OutcomeDialog | null>(null);

  const [fillOrderDialog, setFillOrderDialog] = useState<FillOrderDialog | null>(null);
  const [fillPrice, setFillPrice] = useState("");
  const [bankRejectDialog, setBankRejectDialog] = useState<BankRejectDialog>(false);
  const [bankBusy, setBankBusy] = useState(false);

  const load = useCallback(
    () =>
      api<Detail>(`/admin/users/${id}`)
        .then((d) => {
          setData(d);
          setOutcomeMode(d.user.tradeOutcomeMode ?? "INHERIT");
          setOutcomeAmount(d.user.tradeOutcomeAmount ?? "0.00");
        })
        .catch((e) => setError(errorMessage(e))),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Empty title="Could not load user" body={error} action={<Link href="/admin/users" className="text-brand-2 hover:underline">Back to users</Link>} />;
  if (!data) return <Spinner />;
  const { user, funds } = data;

  return (
    <div className="mx-auto max-w-[1200px] p-4 lg:p-6">
      <Link href="/admin/users" className="text-xs font-medium text-brand-2 hover:underline">
        ← All users
      </Link>
      <PageHeader
        title={user.displayName}
        subtitle={`${user.phone ? `${user.phone} · ` : ""}${user.email} · Client ID ${user.clientCode} · Status: ${user.status} · joined ${fmtDateTime(user.createdAt)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              className="rounded-md bg-up px-3 py-1.5 font-semibold text-white hover:brightness-110"
              onClick={() => {
                setCoinAmount("1000");
                setCoinDialog({ outcome: "WIN" });
              }}
            >
              + Add Coins (Win)
            </button>
            <button
              className="rounded-md bg-sell px-3 py-1.5 font-semibold text-white hover:brightness-110"
              onClick={() => {
                setCoinAmount("1000");
                setCoinDialog({ outcome: "LOSS" });
              }}
            >
              − Deduct Coins (Loss)
            </button>
            {user.status === "ACTIVE" ? (
              <button className="rounded-md border border-sell/40 px-3 py-1.5 font-medium text-sell hover:bg-sell-soft" onClick={() => setAction("suspend")}>
                Suspend
              </button>
            ) : (
              <button className="rounded-md bg-buy px-3 py-1.5 font-medium text-white" onClick={() => setAction("activate")}>
                {user.status === "PENDING" ? "Approve & Activate" : "Reactivate"}
              </button>
            )}
            <button className="rounded-md border border-line-strong px-3 py-1.5 font-medium hover:bg-hover" onClick={() => setAction("revoke-sessions")}>
              Sign out devices
            </button>
          </div>
        }
      />
      {user.status === "SUSPENDED" && <p className="mb-4 rounded-md bg-sell-soft px-3 py-2 font-medium text-down">This account is suspended.</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Cash balance", fmtMoney(funds.cashBalance)],
          ["Available margin", fmtMoney(funds.availableMargin)],
          ["Used + blocked margin", fmtMoney(Number(funds.usedMargin) + Number(funds.blockedForOrders))],
          ["Realised P&L", <Pnl key="p" value={funds.realizedPnl} />],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-lg border border-line bg-panel px-4 py-3">
            <p className="text-xs text-muted">{label}</p>
            <p className="num mt-1 text-[17px] font-semibold">{value}</p>
          </div>
        ))}
      </div>

      <LiveTimedTradesCard userId={user.id} />

      {/* Bank Account Verification (Withdrawals) */}
      <Card
        className="mt-4"
        title="Bank Account Verification (Withdrawals)"
        actions={
          data.bankAccount ? (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                data.bankAccount.status === "VERIFIED"
                  ? "bg-buy-soft text-buy"
                  : data.bankAccount.status === "REJECTED"
                    ? "bg-sell-soft text-sell"
                    : "bg-sky-soft text-brand-2"
              }`}
            >
              {data.bankAccount.status}
            </span>
          ) : (
            <span className="rounded-full bg-panel-2 px-2.5 py-0.5 text-xs font-semibold text-muted">Not submitted</span>
          )
        }
      >
        {!data.bankAccount ? (
          <p className="px-4 py-4 text-xs text-muted">This user has not submitted bank details for withdrawals yet.</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-[13px] sm:grid-cols-4">
              <div>
                <p className="text-[11px] text-muted">Account holder</p>
                <p className="font-semibold text-text">{data.bankAccount.accountHolderName}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted">Bank name</p>
                <p className="font-semibold text-text">{data.bankAccount.bankName}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted">Account number</p>
                <p className="num font-semibold text-text">{data.bankAccount.accountNumber}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted">IFSC code</p>
                <p className="num font-semibold text-text">{data.bankAccount.ifscCode}</p>
              </div>
              {data.bankAccount.reviewNote && (
                <div className="col-span-2 sm:col-span-4">
                  <p className="text-[11px] text-muted">Review note: <span className="text-text">{data.bankAccount.reviewNote}</span></p>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {data.bankAccount.status !== "VERIFIED" && (
                <button
                  type="button"
                  disabled={bankBusy}
                  onClick={async () => {
                    setBankBusy(true);
                    try {
                      await api(`/admin/bank-accounts/${user.id}/approve`, { method: "POST", body: {} });
                      toast({ tone: "success", title: "Bank account approved", body: `${user.displayName} can now request withdrawals.` });
                      await load();
                    } catch (err) {
                      toast({ tone: "error", title: "Could not approve bank account", body: errorMessage(err) });
                    } finally {
                      setBankBusy(false);
                    }
                  }}
                  className="rounded-md bg-up px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                >
                  {bankBusy ? "Approving…" : "Approve Bank Account"}
                </button>
              )}
              {data.bankAccount.status !== "REJECTED" && (
                <button
                  type="button"
                  disabled={bankBusy}
                  onClick={() => setBankRejectDialog(true)}
                  className="rounded-md border border-sell/40 px-3 py-1.5 text-xs font-medium text-sell hover:bg-sell-soft disabled:opacity-50"
                >
                  Reject
                </button>
              )}
            </div>
          </div>
        )}
      </Card>

      <WithdrawRequestsCard userId={user.id} onProcessed={() => void load()} />

      {/* Backend Trade Outcome Control */}
      <Card
        className="mt-4"
        title="Default Trade Outcome Control"
        actions={
          <span className="rounded-full bg-panel-2 px-2.5 py-0.5 text-xs font-semibold text-muted">
            Current: {user.tradeOutcomeMode ?? "INHERIT"}
            {Number(user.tradeOutcomeAmount ?? 0) > 0 ? ` · ${fmtMoney(user.tradeOutcomeAmount)}` : ""}
          </span>
        }
      >
        <form
          className="flex flex-wrap items-end gap-3 px-4 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            setOutcomeDialog({ mode: outcomeMode, amount: outcomeAmount || "0" });
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Outcome mode on buy / sell</span>
            <select
              value={outcomeMode}
              onChange={(e) => setOutcomeMode(e.target.value as TradeOutcomeMode)}
              className="rounded-md border border-line bg-panel px-3 py-2 text-[13px]"
            >
              <option value="INHERIT">Inherit platform default</option>
              <option value="NORMAL">Normal (market price)</option>
              <option value="WIN">Force Win (credit dummy coins)</option>
              <option value="LOSS">Force Loss (deduct dummy coins)</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Dummy coins per trade (₹, 0 = auto 1%)</span>
            <input
              type="text"
              inputMode="decimal"
              value={outcomeAmount}
              onChange={(e) => setOutcomeAmount(e.target.value.replace(/[^\d.]/g, ""))}
              disabled={outcomeMode === "INHERIT" || outcomeMode === "NORMAL"}
              className="num w-48 rounded-md border border-line bg-panel px-3 py-2 disabled:opacity-50"
            />
          </label>
          <button type="submit" className="rounded-md bg-buy px-4 py-2 font-semibold text-white">
            Save outcome rule
          </button>
          <p className="w-full text-xs text-muted">
            When Force Win or Force Loss is active, every Buy/Sell trade automatically credits or deducts dummy coins silently without displaying admin reasons in the user’s statement.
          </p>
        </form>
      </Card>

      <Card className="mt-4">
        <Tabs
          label="User data"
          value={tab}
          onChange={setTab}
          items={[
            { value: "timed", label: "Timer trades", count: data.timedTrades.length },
            { value: "positions", label: "Positions & holdings", count: data.positions.length + data.holdings.length },
            { value: "orders", label: "Orders", count: data.orders.length },
            { value: "trades", label: "Trades", count: data.trades.length },
            { value: "ledger", label: "Statement" },
            { value: "sessions", label: "Sessions", count: data.sessions.length },
            { value: "audit", label: "Audit" },
          ]}
        />
        <div className="overflow-x-auto">
          {tab === "positions" &&
            (data.positions.length + data.holdings.length === 0 ? (
              <Empty title="No positions or holdings" />
            ) : (
              <table className="num w-full min-w-[740px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Instrument</th>
                    <th className="px-2 py-2 font-medium">Product</th>
                    <th className="px-2 py-2 text-right font-medium">Net qty</th>
                    <th className="px-2 py-2 text-right font-medium">Avg.</th>
                    <th className="px-2 py-2 text-right font-medium">Unrealised</th>
                    <th className="px-2 py-2 text-right font-medium">Realised</th>
                    <th className="px-4 py-2 text-right font-medium">Settle</th>
                  </tr>
                </thead>
                <tbody>
                  {data.positions.map((p) => (
                    <tr key={p.id} className="border-b border-line">
                      <td className="px-4 py-2 font-medium">{p.symbol}</td>
                      <td className="px-2 py-2">{PRODUCT_LABEL[p.product]}</td>
                      <td className="px-2 py-2 text-right">{p.netQuantity}</td>
                      <td className="px-2 py-2 text-right">{fmt(p.averagePrice)}</td>
                      <td className="px-2 py-2 text-right">
                        <Pnl value={p.unrealizedPnl} />
                      </td>
                      <td className="px-2 py-2 text-right">
                        <Pnl value={p.realizedPnl} />
                      </td>
                      <td className="px-4 py-2 text-right">
                        {p.netQuantity !== 0 ? (
                          <span className="inline-flex gap-1.5">
                            <button
                              className="rounded bg-up px-2.5 py-1 text-xs font-semibold text-white"
                              onClick={() => {
                                setSettleAmount(String(Math.max(100, Math.round(Math.abs(Number(p.unrealizedPnl || 1000))))));
                                setSettleDialog({ position: p, outcome: "WIN" });
                              }}
                            >
                              Settle Win
                            </button>
                            <button
                              className="rounded bg-sell px-2.5 py-1 text-xs font-semibold text-white"
                              onClick={() => {
                                setSettleAmount(String(Math.max(100, Math.round(Math.abs(Number(p.unrealizedPnl || 1000))))));
                                setSettleDialog({ position: p, outcome: "LOSS" });
                              }}
                            >
                              Settle Loss
                            </button>
                          </span>
                        ) : (
                          <span className="text-xs text-muted">Closed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {data.holdings.map((h) => (
                    <tr key={h.instrumentId} className="border-b border-line">
                      <td className="px-4 py-2">{h.symbol}</td>
                      <td className="px-2 py-2">Delivery (holding)</td>
                      <td className="px-2 py-2 text-right">{h.quantity}</td>
                      <td className="px-2 py-2 text-right">{fmt(h.averagePrice)}</td>
                      <td className="px-2 py-2 text-right">
                        <Pnl value={h.pnl} />
                      </td>
                      <td className="px-2 py-2 text-right text-faint">—</td>
                      <td className="px-4 py-2 text-right text-xs text-muted">Delivery</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          {tab === "orders" &&
            (data.orders.length === 0 ? (
              <Empty title="No orders" />
            ) : (
              <table className="num w-full min-w-[820px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Placed</th>
                    <th className="px-2 py-2 font-medium">Order</th>
                    <th className="px-2 py-2 text-right font-medium">Qty</th>
                    <th className="px-2 py-2 text-right font-medium">Avg.</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 text-right font-medium">Actions / No.</th>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((o) => {
                    const pending = o.status === "OPEN" || o.status === "TRIGGER_PENDING";
                    return (
                      <tr key={o.id} className="border-b border-line">
                        <td className="px-4 py-2 text-muted">{fmtDateTime(o.placedAt)}</td>
                        <td className="px-2 py-2">
                          <span className={o.side === "BUY" ? "text-buy" : "text-sell"}>{o.side}</span> {o.symbol} · {PRODUCT_LABEL[o.product]} · {ORDER_TYPE_LABEL[o.orderType]}
                        </td>
                        <td className="px-2 py-2 text-right">
                          {o.filledQuantity}/{o.quantity}
                        </td>
                        <td className="px-2 py-2 text-right">{o.averagePrice ? fmt(o.averagePrice) : "—"}</td>
                        <td className="px-2 py-2">
                          <StatusBadge status={o.status} />
                          {o.statusMessage && <span className="ml-2 text-xs text-muted">{o.statusMessage}</span>}
                        </td>
                        <td className="px-4 py-2 text-right text-muted">
                          {pending ? (
                            <button
                              className="rounded bg-buy px-2.5 py-1 text-xs font-semibold text-white"
                              onClick={() => {
                                setFillPrice(o.price ?? "");
                                setFillOrderDialog({ order: o });
                              }}
                            >
                              Force Fill
                            </button>
                          ) : (
                            `#${o.orderNo}`
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ))}
          {tab === "trades" &&
            (data.trades.length === 0 ? (
              <Empty title="No trades" />
            ) : (
              <table className="num w-full min-w-[640px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Executed</th>
                    <th className="px-2 py-2 font-medium">Trade</th>
                    <th className="px-2 py-2 text-right font-medium">Qty</th>
                    <th className="px-2 py-2 text-right font-medium">Price</th>
                    <th className="px-4 py-2 text-right font-medium">Realised</th>
                  </tr>
                </thead>
                <tbody>
                  {data.trades.map((t) => (
                    <tr key={t.id} className="border-b border-line">
                      <td className="px-4 py-2 text-muted">{fmtDateTime(t.executedAt)}</td>
                      <td className="px-2 py-2">
                        <span className={t.side === "BUY" ? "text-buy" : "text-sell"}>{t.side}</span> {t.symbol} · {PRODUCT_LABEL[t.product]}
                      </td>
                      <td className="px-2 py-2 text-right">{t.quantity}</td>
                      <td className="px-2 py-2 text-right">{fmt(t.price)}</td>
                      <td className="px-4 py-2 text-right">
                        <Pnl value={t.realizedPnl} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          {tab === "timed" &&
            (data.timedTrades.length === 0 ? (
              <Empty title="No timer trades" />
            ) : (
              <table className="num w-full min-w-[860px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Opened</th>
                    <th className="px-2 py-2 font-medium">Trade</th>
                    <th className="px-2 py-2 text-right font-medium">Stake</th>
                    <th className="px-2 py-2 text-right font-medium">Entry / Exit</th>
                    <th className="px-2 py-2 font-medium">Status / Override</th>
                    <th className="px-2 py-2 text-right font-medium">P&amp;L</th>
                    <th className="px-4 py-2 text-right font-medium">Controls</th>
                  </tr>
                </thead>
                <tbody>
                  {data.timedTrades.map((t) => (
                    <tr key={t.id} className="border-b border-line">
                      <td className="px-4 py-2 text-muted">{fmtDateTime(t.openedAt)}</td>
                      <td className="px-2 py-2">
                        <span className={t.side === "BUY" ? "font-semibold text-buy" : "font-semibold text-sell"}>
                          {t.side === "BUY" ? "Buy · Up" : "Sell · Down"}
                        </span>{" "}
                        {t.symbol} ({t.durationSec >= 60 ? `${t.durationSec / 60}m` : `${t.durationSec}s`})
                      </td>
                      <td className="px-2 py-2 text-right">₹{fmt(t.stake, 2)}</td>
                      <td className="px-2 py-2 text-right">
                        {fmt(t.entryPrice, t.displayDecimals)} {t.exitPrice ? `→ ${fmt(t.exitPrice, t.displayDecimals)}` : ""}
                      </td>
                      <td className="px-2 py-2">
                        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${
                          t.status === "ACTIVE" ? "bg-cta-buy text-white" : t.status === "WON" ? "bg-buy-soft text-buy" : "bg-sell-soft text-sell"
                        }`}>
                          {t.status === "ACTIVE"
                            ? isTimedExpiredWaiting(t.expiresAt, nowMs)
                              ? "Awaiting Win/Loss"
                              : formatCountdown(t.expiresAt, nowMs)
                            : t.status}
                        </span>
                        {t.forcedOutcome && <span className="ml-1.5 text-[11px] font-medium text-muted">({t.forcedOutcome})</span>}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {t.status === "ACTIVE" ? <span className="text-xs text-muted">+₹{fmt(t.potentialProfit, 2)}</span> : <Pnl value={t.pnl} />}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {t.status === "ACTIVE" ? (
                          <span className="inline-flex flex-wrap justify-end gap-1">
                            <button
                              className="rounded border border-up/40 px-2 py-1 text-xs font-semibold text-up hover:bg-buy-soft"
                              onClick={() => setTimedDialog({ timedTrade: t, action: "outcome", outcome: "WIN" })}
                            >
                              Rule: Win
                            </button>
                            <button
                              className="rounded border border-sell/40 px-2 py-1 text-xs font-semibold text-sell hover:bg-sell-soft"
                              onClick={() => setTimedDialog({ timedTrade: t, action: "outcome", outcome: "LOSS" })}
                            >
                              Rule: Loss
                            </button>
                            <button
                              className="rounded bg-up px-2 py-1 text-xs font-semibold text-white"
                              onClick={() => setTimedDialog({ timedTrade: t, action: "settle", outcome: "WIN" })}
                            >
                              Settle Win
                            </button>
                            <button
                              className="rounded bg-sell px-2 py-1 text-xs font-semibold text-white"
                              onClick={() => setTimedDialog({ timedTrade: t, action: "settle", outcome: "LOSS" })}
                            >
                              Settle Loss
                            </button>
                          </span>
                        ) : (
                          <span className="text-xs text-muted">Settled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          {tab === "ledger" && (
            <table className="num w-full min-w-[640px]">
              <thead className="text-left text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Entry</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th>
                  <th className="px-4 py-2 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody>
                {data.ledger.map((l) => (
                  <tr key={l.id} className="border-b border-line">
                    <td className="px-4 py-2 text-muted">{fmtDateTime(l.createdAt)}</td>
                    <td className="px-2 py-2">
                      {l.kind} <span className="text-xs text-muted">{l.note}</span>
                    </td>
                    <td className="px-2 py-2 text-right">
                      <Pnl value={l.amount} />
                    </td>
                    <td className="px-4 py-2 text-right">{fmtMoney(l.balanceAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === "sessions" &&
            (data.sessions.length === 0 ? (
              <Empty title="No active sessions" />
            ) : (
              <ul>
                {data.sessions.map((s) => (
                  <li key={s.id} className="border-b border-line px-4 py-2.5">
                    <p className="truncate text-xs">{s.userAgent ?? "Unknown device"}</p>
                    <p className="num text-[11px] text-muted">
                      Signed in {fmtDateTime(s.createdAt)} · last seen {fmtDateTime(s.lastSeenAt)}
                    </p>
                  </li>
                ))}
              </ul>
            ))}
          {tab === "audit" &&
            (data.audit.length === 0 ? (
              <Empty title="No audit events for this user" />
            ) : (
              <ul>
                {data.audit.map((a) => (
                  <li key={a.id} className="border-b border-line px-4 py-2.5">
                    <code className="text-xs font-semibold text-brand-2">{a.action}</code>
                    <span className="num ml-2 text-[11px] text-faint">{fmtDateTime(a.createdAt)}</span>
                    <p className="text-xs text-muted">
                      by {a.actor}
                      {a.reason ? ` — “${a.reason}”` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      </Card>

      {action && (
        <ReasonDialog
          title={ACTIONS[action].title}
          description={ACTIONS[action].description}
          confirmLabel={ACTIONS[action].confirm}
          tone={ACTIONS[action].tone}
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            await api(`/admin/users/${user.id}/${action}`, { method: "POST", body: { reason } });
            toast({ tone: "success", title: ACTIONS[action].title, body: `${user.displayName} (${user.clientCode})` });
            await load();
          }}
        />
      )}

      {coinDialog && (
        <ReasonDialog
          title={coinDialog.outcome === "WIN" ? "Add Dummy Coins (Win)" : "Deduct Dummy Coins (Loss)"}
          description={
            coinDialog.outcome === "WIN"
              ? "Silently credits dummy coins to this user’s cash balance without showing an admin reason in their statement."
              : "Silently deducts dummy coins from this user’s cash balance without showing an admin reason in their statement."
          }
          confirmLabel={coinDialog.outcome === "WIN" ? "Add Coins" : "Deduct Coins"}
          tone={coinDialog.outcome === "LOSS" ? "danger" : "primary"}
          onClose={() => setCoinDialog(null)}
          onConfirm={async (reason) => {
            await api(`/admin/users/${user.id}/adjust-coins`, {
              method: "POST",
              body: { outcome: coinDialog.outcome, amount: coinAmount, reason },
            });
            toast({
              tone: "success",
              title: coinDialog.outcome === "WIN" ? `Added ${fmtMoney(coinAmount)}` : `Deducted ${fmtMoney(coinAmount)}`,
              body: user.displayName,
            });
            await load();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Dummy coins amount (₹)</span>
            <input
              type="text"
              inputMode="decimal"
              value={coinAmount}
              onChange={(e) => setCoinAmount(e.target.value.replace(/[^\d.]/g, ""))}
              className="num w-full rounded-md border border-line bg-panel px-3 py-2"
            />
          </label>
        </ReasonDialog>
      )}

      {settleDialog && (
        <ReasonDialog
          title={`Settle ${settleDialog.position.symbol} as ${settleDialog.outcome === "WIN" ? "Win" : "Loss"}`}
          description={`Closes ${Math.abs(settleDialog.position.netQuantity)} qty of ${settleDialog.position.symbol} and ${
            settleDialog.outcome === "WIN" ? "credits" : "deducts"
          } the specified dummy coins silently.`}
          confirmLabel={settleDialog.outcome === "WIN" ? "Settle Win" : "Settle Loss"}
          tone={settleDialog.outcome === "LOSS" ? "danger" : "primary"}
          onClose={() => setSettleDialog(null)}
          onConfirm={async (reason) => {
            await api(`/admin/users/${user.id}/positions/${settleDialog.position.id}/settle`, {
              method: "POST",
              body: { outcome: settleDialog.outcome, amount: settleAmount, reason },
            });
            toast({
              tone: "success",
              title: `${settleDialog.position.symbol} settled as ${settleDialog.outcome}`,
              body: `${settleDialog.outcome === "WIN" ? "+" : "−"}${fmtMoney(settleAmount)}`,
            });
            await load();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Target {settleDialog.outcome === "WIN" ? "profit" : "loss"} coins (₹)</span>
            <input
              type="text"
              inputMode="decimal"
              value={settleAmount}
              onChange={(e) => setSettleAmount(e.target.value.replace(/[^\d.]/g, ""))}
              className="num w-full rounded-md border border-line bg-panel px-3 py-2"
            />
          </label>
        </ReasonDialog>
      )}

      {outcomeDialog && (
        <ReasonDialog
          title="Update Default Trade Outcome"
          description={`Sets ${user.displayName}’s outcome mode to ${outcomeDialog.mode}${Number(outcomeDialog.amount) > 0 ? ` (${fmtMoney(outcomeDialog.amount)} per trade)` : ""}.`}
          confirmLabel="Save outcome rule"
          tone={outcomeDialog.mode === "LOSS" ? "danger" : "primary"}
          onClose={() => setOutcomeDialog(null)}
          onConfirm={async (reason) => {
            await api(`/admin/users/${user.id}/outcome`, {
              method: "PATCH",
              body: { tradeOutcomeMode: outcomeDialog.mode, tradeOutcomeAmount: outcomeDialog.amount || "0", reason },
            });
            toast({ tone: "success", title: "Outcome rule saved", body: `${user.displayName} → ${outcomeDialog.mode}` });
            await load();
          }}
        />
      )}

      {fillOrderDialog && (
        <ReasonDialog
          title={`Force Fill #${fillOrderDialog.order.orderNo}`}
          description={`${fillOrderDialog.order.side} ${fillOrderDialog.order.quantity} ${fillOrderDialog.order.symbol} (${fillOrderDialog.order.product})`}
          confirmLabel="Force Fill"
          onClose={() => setFillOrderDialog(null)}
          onConfirm={async (reason) => {
            await api(`/admin/orders/${fillOrderDialog.order.id}/fill`, {
              method: "POST",
              body: { price: fillPrice.trim() || null, reason },
            });
            toast({ tone: "success", title: `Order #${fillOrderDialog.order.orderNo} filled` });
            await load();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Fill price (leave blank for current LTP)</span>
            <input
              type="text"
              inputMode="decimal"
              value={fillPrice}
              onChange={(e) => setFillPrice(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="Current LTP"
              className="num w-full rounded-md border border-line bg-panel px-3 py-2"
            />
          </label>
        </ReasonDialog>
      )}

      {bankRejectDialog && data.bankAccount && (
        <ReasonDialog
          title={`Reject bank account for ${user.displayName}`}
          description={`${data.bankAccount.bankName} · ${data.bankAccount.accountNumber} (${data.bankAccount.ifscCode})`}
          confirmLabel="Reject Bank Account"
          tone="danger"
          onClose={() => setBankRejectDialog(false)}
          onConfirm={async (reason) => {
            await api(`/admin/bank-accounts/${user.id}/reject`, {
              method: "POST",
              body: { reason },
            });
            toast({ tone: "info", title: "Bank account rejected" });
            await load();
          }}
        />
      )}

      {timedDialog && (
        <ReasonDialog
          title={
            timedDialog.action === "settle"
              ? `Settle Timer Trade as ${timedDialog.outcome}`
              : `Override Timer Outcome → ${timedDialog.outcome}`
          }
          description={`${timedDialog.timedTrade.symbol} · ${timedDialog.timedTrade.side === "BUY" ? "Buy · Up" : "Sell · Down"} · ₹${fmt(timedDialog.timedTrade.stake, 2)}`}
          confirmLabel={timedDialog.action === "settle" ? `Settle ${timedDialog.outcome}` : `Set ${timedDialog.outcome}`}
          tone={timedDialog.outcome === "LOSS" ? "danger" : "primary"}
          onClose={() => setTimedDialog(null)}
          onConfirm={async (reason) => {
            if (timedDialog.action === "settle") {
              await api(`/admin/timed-trades/${timedDialog.timedTrade.id}/settle`, {
                method: "POST",
                body: { outcome: timedDialog.outcome, reason },
              });
              toast({ tone: "success", title: `Timer trade settled as ${timedDialog.outcome}` });
            } else {
              await api(`/admin/timed-trades/${timedDialog.timedTrade.id}/outcome`, {
                method: "POST",
                body: { outcome: timedDialog.outcome, reason },
              });
              toast({ tone: "success", title: `Timer outcome locked to ${timedDialog.outcome}` });
            }
            await load();
          }}
        />
      )}
    </div>
  );
}
