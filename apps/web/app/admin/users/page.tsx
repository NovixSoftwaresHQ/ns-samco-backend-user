"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { BankVerificationsCard } from "@/components/admin/BankVerificationsCard";
import { PhoneOtpFeed } from "@/components/admin/PhoneOtpFeed";
import { Pnl } from "@/components/ui/Change";
import { Card, Empty, Spinner } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, fmtMoney } from "@/lib/format";
import type { User } from "@/lib/types";

type Row = User & { cashBalance: string | null; realizedPnl: string | null; orders: number; openPositions: number };

export default function AdminUsersPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"" | "ACTIVE" | "PENDING" | "SUSPENDED">("");
  const [data, setData] = useState<{ items: Row[]; next: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string) => {
      const params = new URLSearchParams({ limit: "50" });
      if (q.trim()) params.set("q", q.trim());
      if (status) params.set("status", status);
      if (cursor) params.set("cursor", cursor);
      setErr(null);
      try {
        const r = await api<{ items: Row[]; nextCursor: string | null }>(`/admin/users?${params}`);
        setData((d) => ({ items: cursor && d ? [...d.items, ...r.items] : r.items, next: r.nextCursor }));
      } catch (e) {
        setErr(errorMessage(e));
      }
    },
    [q, status],
  );

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(t);
  }, [load]);

  return (
    <div className="mx-auto max-w-[1200px] p-4 lg:p-6">
      <PageHeader title="Users" subtitle="Search by name, mobile, e-mail or client ID." />
      <BankVerificationsCard />
      <PhoneOtpFeed />
      <div className="mt-4 mb-3 flex flex-wrap gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search users…"
          aria-label="Search users"
          className="min-w-[240px] flex-1 rounded-md border border-line bg-panel px-3 py-2 outline-none focus:border-buy"
        />
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status" className="rounded-md border border-line bg-panel px-3 py-2">
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="PENDING">Pending KYC</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </div>
      <Card>
        {err ? (
          <Empty title="Could not load users" body={err} />
        ) : data === null ? (
          <Spinner />
        ) : data.items.length === 0 ? (
          <Empty title="No users found" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="num w-full min-w-[860px]">
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">User</th>
                    <th className="px-2 py-2 font-medium">Client ID</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium">Outcome</th>
                    <th className="px-2 py-2 text-right font-medium">Cash</th>
                    <th className="px-2 py-2 text-right font-medium">Realised P&amp;L</th>
                    <th className="px-2 py-2 text-right font-medium">Orders</th>
                    <th className="px-2 py-2 text-right font-medium">Open pos.</th>
                    <th className="px-4 py-2 text-right font-medium">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((u) => (
                    <tr key={u.id} className="border-b border-line hover:bg-hover">
                      <td className="px-4 py-2.5">
                        <Link href={`/admin/users/${u.id}`} className="font-medium hover:underline">
                          {u.displayName}
                        </Link>
                        <p className="text-xs text-muted">{u.phone ? `${u.phone} · ` : ""}{u.email}</p>
                      </td>
                      <td className="px-2 py-2.5">{u.clientCode}</td>
                      <td className="px-2 py-2.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                            u.status === "ACTIVE"
                              ? "bg-buy-soft text-brand-2"
                              : u.status === "PENDING"
                                ? "bg-panel-2 text-text ring-1 ring-line"
                                : "bg-sell-soft text-down"
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-2 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            u.tradeOutcomeMode === "WIN"
                              ? "bg-buy-soft text-up"
                              : u.tradeOutcomeMode === "LOSS"
                                ? "bg-sell-soft text-down"
                                : "bg-panel-2 text-muted"
                          }`}
                        >
                          {u.tradeOutcomeMode ?? "INHERIT"}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right">{fmtMoney(u.cashBalance)}</td>
                      <td className="px-2 py-2.5 text-right">
                        <Pnl value={u.realizedPnl} />
                      </td>
                      <td className="px-2 py-2.5 text-right">{u.orders}</td>
                      <td className="px-2 py-2.5 text-right">{u.openPositions}</td>
                      <td className="px-4 py-2.5 text-right text-muted">{fmtDate(u.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.next && (
              <div className="border-t border-line p-3 text-center">
                <button className="rounded-md border border-line-strong px-4 py-1.5 font-medium hover:bg-hover" onClick={() => void load(data.next!)}>
                  Load more
                </button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
