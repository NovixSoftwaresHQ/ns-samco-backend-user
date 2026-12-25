"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { BankVerificationsCard } from "@/components/admin/BankVerificationsCard";
import { LiveTimedTradesCard } from "@/components/admin/LiveTimedTradesCard";
import { WithdrawRequestsCard } from "@/components/admin/WithdrawRequestsCard";
import { PhoneOtpFeed } from "@/components/admin/PhoneOtpFeed";
import { useLive } from "@/components/providers/LiveProvider";
import { Card, Spinner } from "@/components/ui/Empty";
import { api } from "@/lib/api";
import { fmtDateTime, fmtTime } from "@/lib/format";

interface Overview {
  users: { total: number; suspended: number; active24h: number; newToday: number };
  orders: { today: number; rejectedToday: number; pending: number; indexedPending: number };
  trades: { today: number; mostTraded: { symbol: string; trades: number }[] };
  positions: { open: number };
  support?: { openThreads: number; unreadMessages: number };
  market: { status: "OPEN" | "CLOSED"; lastTickAt: string | null; lastTickError: string | null; instruments: number; halted: string[] };
  recentAudit: { id: string; action: string; entityType: string; entityId: string; actor: string; reason: string | null; createdAt: string }[];
  serverTime: string;
}

function Kpi({ label, value, sub, href }: { label: string; value: React.ReactNode; sub?: React.ReactNode; href?: string }) {
  const body = (
    <div className="h-full rounded-lg border border-line bg-panel px-4 py-3 transition hover:border-line-strong">
      <p className="text-xs text-muted">{label}</p>
      <p className="num mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      {sub && <p className="mt-1 text-xs text-muted">{sub}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default function AdminOverviewPage() {
  const live = useLive();
  const [data, setData] = useState<Overview | null>(null);
  const load = useCallback(() => api<Overview>("/admin/overview").then(setData), []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(t);
  }, [load]);
  useEffect(() => live.on("market.status", () => void load()), [live, load]);
  useEffect(() => live.on("admin.chat", () => void load()), [live, load]);

  if (!data) return <Spinner />;
  const stale = data.market.lastTickAt ? Date.now() - Date.parse(data.market.lastTickAt) > 10_000 : true;

  return (
    <div className="mx-auto max-w-[1200px] p-4 lg:p-6">
      <PageHeader title="Platform overview" subtitle={`Server time ${fmtDateTime(data.serverTime)} IST · refreshes every 15 s`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Registered users" value={data.users.total} sub={`${data.users.newToday} new today · ${data.users.suspended} suspended`} href="/admin/users" />
        <Kpi label="Active in last 24 h" value={data.users.active24h} />
        <Kpi label="Orders today" value={data.orders.today} sub={`${data.orders.rejectedToday} rejected · ${data.orders.pending} pending`} href="/admin/orders" />
        <Kpi label="Trades today" value={data.trades.today} sub={`${data.positions.open} open positions`} />
        <Kpi
          label="Live support chats"
          value={data.support?.unreadMessages ?? 0}
          sub={`${data.support?.openThreads ?? 0} open threads`}
          href="/admin/chat"
        />
      </div>

      <LiveTimedTradesCard />
      <WithdrawRequestsCard />
      <BankVerificationsCard />
      <PhoneOtpFeed />

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <Card title="Market simulator" actions={<Link href="/admin/settings" className="text-xs font-medium text-brand-2 hover:underline">Settings</Link>}>
          <dl className="divide-y divide-line">
            <div className="flex justify-between px-4 py-2.5">
              <dt className="text-muted">Status</dt>
              <dd className={`font-semibold ${data.market.status === "OPEN" ? "text-up" : "text-muted"}`}>{data.market.status === "OPEN" ? "Open" : "Closed"}</dd>
            </div>
            <div className="flex justify-between px-4 py-2.5">
              <dt className="text-muted">Last tick</dt>
              <dd className={`num ${stale ? "text-down" : ""}`}>{data.market.lastTickAt ? fmtTime(data.market.lastTickAt) : "—"}</dd>
            </div>
            <div className="flex justify-between px-4 py-2.5">
              <dt className="text-muted">Instruments</dt>
              <dd className="num">{data.market.instruments}</dd>
            </div>
            <div className="flex justify-between px-4 py-2.5">
              <dt className="text-muted">Halted</dt>
              <dd>{data.market.halted.length ? data.market.halted.join(", ") : "None"}</dd>
            </div>
            <div className="flex justify-between px-4 py-2.5">
              <dt className="text-muted">Pending orders (DB / matcher)</dt>
              <dd className={`num ${data.orders.pending !== data.orders.indexedPending ? "text-down" : ""}`}>
                {data.orders.pending} / {data.orders.indexedPending}
              </dd>
            </div>
            {data.market.lastTickError && <div className="px-4 py-2.5 text-down">Last error: {data.market.lastTickError}</div>}
          </dl>
          <div className="border-t border-line px-4 py-3">
            <p className="mb-2 text-xs font-medium text-muted">Most traded today</p>
            {data.trades.mostTraded.length === 0 ? (
              <p className="text-muted">No trades yet today.</p>
            ) : (
              <ul className="space-y-1.5">
                {data.trades.mostTraded.map((t) => (
                  <li key={t.symbol} className="flex items-center gap-3">
                    <span className="w-24 font-medium">{t.symbol}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded bg-panel-2">
                      <span className="block h-full rounded bg-buy" style={{ width: `${(t.trades / data.trades.mostTraded[0]!.trades) * 100}%` }} />
                    </span>
                    <span className="num w-10 text-right text-muted">{t.trades}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card title="Recent administrative actions" actions={<Link href="/admin/audit" className="text-xs font-medium text-brand-2 hover:underline">Full audit log</Link>}>
          {data.recentAudit.length === 0 ? (
            <p className="px-4 py-6 text-center text-muted">No events yet.</p>
          ) : (
            <ul>
              {data.recentAudit.map((a) => (
                <li key={a.id} className="border-b border-line px-4 py-2.5 last:border-b-0">
                  <div className="flex items-center justify-between gap-2">
                    <code className="text-xs font-semibold text-brand-2">{a.action}</code>
                    <span className="num text-[11px] text-faint">{fmtDateTime(a.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    by {a.actor}
                    {a.reason ? ` — “${a.reason}”` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
