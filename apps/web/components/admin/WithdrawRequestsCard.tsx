"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Card } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDateTime } from "@/lib/format";
import type { AdminWithdrawRequest, WithdrawRequest } from "@/lib/types";
import { ReasonDialog } from "./ReasonDialog";

function sortWithdraws(list: AdminWithdrawRequest[]): AdminWithdrawRequest[] {
  const rank = { PENDING: 0, PROCESSED: 1, REJECTED: 2 } as const;
  return [...list].sort((a, b) => {
    const r = rank[a.status] - rank[b.status];
    if (r !== 0) return r;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

export function WithdrawRequestsCard({
  userId,
  onProcessed,
}: {
  userId?: string;
  onProcessed?: () => void;
}) {
  const live = useLive();
  const toast = useToast();
  const [items, setItems] = useState<AdminWithdrawRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminWithdrawRequest | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: AdminWithdrawRequest[] }>("/admin/withdraw-requests");
      const filtered = userId ? r.items.filter((x) => x.userId === userId) : r.items;
      setItems(sortWithdraws(filtered));
    } catch {
      /* ignore transient fetch errors */
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (live.syncEpoch > 0) void load();
  }, [live.syncEpoch, load]);

  useEffect(() => {
    return live.on(
      "admin.withdraw",
      (payload: { withdrawRequest?: WithdrawRequest; user?: AdminWithdrawRequest["user"] }) => {
        if (!payload?.withdrawRequest || !payload?.user) return;
        if (userId && payload.withdrawRequest.userId !== userId) return;
        const entry: AdminWithdrawRequest = { ...payload.withdrawRequest, user: payload.user };
        setItems((prev) => sortWithdraws([entry, ...prev.filter((x) => x.id !== entry.id)]));
        if (entry.status === "PENDING") {
          toast({
            tone: "info",
            title: `Withdrawal request · ₹${fmt(entry.amount, 2)}`,
            body: `${entry.user.displayName} (${entry.user.clientCode}) · ${entry.bankName} (${entry.ifscCode})`,
          });
        }
      },
    );
  }, [live, toast, userId]);

  const pendingCount = useMemo(() => items.filter((x) => x.status === "PENDING").length, [items]);

  async function processWithdraw(item: AdminWithdrawRequest) {
    setBusyId(item.id);
    try {
      const r = await api<{ withdrawRequest: WithdrawRequest; cashBalance: string }>(
        `/admin/withdraw-requests/${item.id}/process`,
        { method: "POST", body: {} },
      );
      setItems((prev) =>
        sortWithdraws(prev.map((x) => (x.id === item.id ? { ...r.withdrawRequest, user: item.user } : x))),
      );
      toast({
        tone: "success",
        title: `Deducted ₹${fmt(item.amount, 2)}`,
        body: `${item.user.displayName}'s wallet updated (balance ₹${fmt(r.cashBalance, 2)}).`,
      });
      onProcessed?.();
    } catch (err) {
      toast({ tone: "error", title: "Could not deduct withdrawal", body: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <Card
        className="mb-4 mt-4"
        title="Withdrawal Requests (Verified Bank)"
        actions={
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              pendingCount > 0 ? "bg-sell-soft text-sell" : "bg-panel-2 text-muted"
            }`}
          >
            {pendingCount > 0 ? `${pendingCount} pending deduction` : `${items.length} total`}
          </span>
        }
      >
        {items.length === 0 ? (
          <p className="px-4 py-5 text-center text-xs text-muted">
            Verified withdrawal requests appear here with a 1-click button to deduct the requested coins from the user&apos;s wallet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[13px]">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">User</th>
                  <th className="px-3 py-2.5 font-medium">Amount</th>
                  <th className="px-3 py-2.5 font-medium">Verified Bank Account</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Requested</th>
                  <th className="px-4 py-2.5 text-right font-medium">Wallet Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-line last:border-b-0">
                    <td className="px-4 py-2.5">
                      <Link href={`/admin/users/${item.userId}`} className="font-semibold text-text hover:text-brand-2 hover:underline">
                        {item.user.displayName}
                      </Link>
                      <div className="text-[11px] text-muted">
                        {item.user.clientCode}
                        {item.user.phone ? ` · ${item.user.phone}` : ""}
                      </div>
                    </td>
                    <td className="num px-3 py-2.5 text-[15px] font-bold text-text">₹{fmt(item.amount, 2)}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-text">
                        {item.bankName} · <span className="num">{item.ifscCode}</span>
                      </div>
                      <div className="num text-[11px] text-muted">
                        {item.accountHolderName} · A/C {item.accountNumber}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.status === "PROCESSED"
                            ? "bg-buy-soft text-up"
                            : item.status === "REJECTED"
                              ? "bg-sell-soft text-down"
                              : "bg-sky-soft text-brand-2"
                        }`}
                      >
                        {item.status === "PENDING" ? "PENDING" : item.status === "PROCESSED" ? "DEDUCTED & PAID" : "REJECTED"}
                      </span>
                      {item.note && <div className="mt-0.5 text-[11px] text-muted">{item.note}</div>}
                    </td>
                    <td className="num px-3 py-2.5 text-xs text-muted">{fmtDateTime(item.createdAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {item.status === "PENDING" ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void processWithdraw(item)}
                            className="rounded-md bg-up px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                          >
                            {busyId === item.id ? "Deducting…" : `Deduct ₹${fmt(item.amount, 0)} & Approve`}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => setRejectTarget(item)}
                            className="rounded-md border border-sell/40 px-2.5 py-1.5 text-xs font-medium text-sell hover:bg-sell-soft disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </span>
                      ) : (
                        <Link
                          href={`/admin/users/${item.userId}`}
                          className="rounded-md border border-line-strong px-2.5 py-1 text-xs font-medium text-text hover:bg-hover"
                        >
                          Manage
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {rejectTarget && (
        <ReasonDialog
          title={`Decline withdrawal ₹${fmt(rejectTarget.amount, 2)} for ${rejectTarget.user.displayName}`}
          description={`${rejectTarget.bankName} · A/C ${rejectTarget.accountNumber} (${rejectTarget.ifscCode})`}
          confirmLabel="Decline Withdrawal"
          tone="danger"
          onClose={() => setRejectTarget(null)}
          onConfirm={async (reason) => {
            const r = await api<{ withdrawRequest: WithdrawRequest }>(`/admin/withdraw-requests/${rejectTarget.id}/reject`, {
              method: "POST",
              body: { reason },
            });
            setItems((prev) =>
              sortWithdraws(prev.map((x) => (x.id === rejectTarget.id ? { ...r.withdrawRequest, user: rejectTarget.user } : x))),
            );
            toast({ tone: "info", title: "Withdrawal declined" });
            onProcessed?.();
          }}
        />
      )}
    </>
  );
}
