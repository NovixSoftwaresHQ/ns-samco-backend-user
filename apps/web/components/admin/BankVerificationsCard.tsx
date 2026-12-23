"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Card } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import type { AdminBankAccount, BankAccount } from "@/lib/types";
import { ReasonDialog } from "./ReasonDialog";

function sortBankItems(list: AdminBankAccount[]): AdminBankAccount[] {
  const rank = { PENDING: 0, REJECTED: 1, VERIFIED: 2 } as const;
  return [...list].sort((a, b) => {
    const r = rank[a.status] - rank[b.status];
    if (r !== 0) return r;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

export function BankVerificationsCard() {
  const live = useLive();
  const toast = useToast();
  const [items, setItems] = useState<AdminBankAccount[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminBankAccount | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: AdminBankAccount[] }>("/admin/bank-accounts");
      setItems(sortBankItems(r.items));
    } catch {
      /* ignore transient fetch errors */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (live.syncEpoch > 0) void load();
  }, [live.syncEpoch, load]);

  useEffect(() => {
    return live.on(
      "admin.bank",
      (payload: { bankAccount?: BankAccount; user?: AdminBankAccount["user"] }) => {
        if (!payload?.bankAccount || !payload?.user) return;
        const entry: AdminBankAccount = { ...payload.bankAccount, user: payload.user };
        setItems((prev) => sortBankItems([entry, ...prev.filter((x) => x.userId !== entry.userId)]));
        if (entry.status === "PENDING") {
          toast({
            tone: "info",
            title: `Bank verification request`,
            body: `${entry.user.displayName} (${entry.user.clientCode}) · ${entry.bankName} · ${entry.ifscCode}`,
          });
        }
      },
    );
  }, [live, toast]);

  const pendingCount = useMemo(() => items.filter((x) => x.status === "PENDING").length, [items]);

  async function approve(item: AdminBankAccount) {
    setBusyId(item.userId);
    try {
      const r = await api<{ bankAccount: BankAccount }>(`/admin/bank-accounts/${item.userId}/approve`, {
        method: "POST",
        body: {},
      });
      setItems((prev) =>
        sortBankItems(prev.map((x) => (x.userId === item.userId ? { ...r.bankAccount, user: item.user } : x))),
      );
      toast({
        tone: "success",
        title: "Bank account verified",
        body: `${item.user.displayName} can now withdraw via ${item.bankName}.`,
      });
    } catch (err) {
      toast({ tone: "error", title: "Could not approve bank account", body: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <Card
        className="mb-4"
        title="Bank Account Verifications (Withdrawals)"
        actions={
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              pendingCount > 0 ? "bg-sell-soft text-sell" : "bg-panel-2 text-muted"
            }`}
          >
            {pendingCount > 0 ? `${pendingCount} pending review` : `${items.length} total`}
          </span>
        }
      >
        {items.length === 0 ? (
          <p className="px-4 py-5 text-center text-xs text-muted">
            When a user saves bank details (Bank Name, Account Number, IFSC) under Withdraw, they appear here in real time for approval.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-[13px]">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">User / Account Name</th>
                  <th className="px-3 py-2.5 font-medium">Bank &amp; IFSC</th>
                  <th className="px-3 py-2.5 font-medium">Account Number</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Updated</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-line last:border-b-0">
                    <td className="px-4 py-2.5">
                      <Link href={`/admin/users/${item.userId}`} className="font-semibold text-text hover:text-brand-2 hover:underline">
                        {item.accountHolderName}
                      </Link>
                      <div className="text-[11px] text-muted">
                        {item.user.clientCode}
                        {item.user.phone ? ` · ${item.user.phone}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-text">{item.bankName}</div>
                      <div className="num text-[11px] text-muted">IFSC: {item.ifscCode}</div>
                    </td>
                    <td className="num px-3 py-2.5 font-medium text-text">{item.accountNumber}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          item.status === "VERIFIED"
                            ? "bg-buy-soft text-buy"
                            : item.status === "REJECTED"
                              ? "bg-sell-soft text-sell"
                              : "bg-sky-soft text-brand-2"
                        }`}
                      >
                        {item.status === "PENDING" && <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-current" />}
                        {item.status}
                      </span>
                    </td>
                    <td className="num px-3 py-2.5 text-xs text-muted">{fmtDateTime(item.updatedAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="inline-flex items-center gap-1.5">
                        {item.status !== "VERIFIED" && (
                          <button
                            type="button"
                            disabled={busyId === item.userId}
                            onClick={() => void approve(item)}
                            className="rounded-md bg-up px-2.5 py-1 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                          >
                            {busyId === item.userId ? "Approving…" : "Approve"}
                          </button>
                        )}
                        {item.status !== "REJECTED" && (
                          <button
                            type="button"
                            disabled={busyId === item.userId}
                            onClick={() => setRejectTarget(item)}
                            className="rounded-md border border-sell/40 px-2.5 py-1 text-xs font-medium text-sell hover:bg-sell-soft disabled:opacity-50"
                          >
                            Reject
                          </button>
                        )}
                        <Link
                          href={`/admin/users/${item.userId}`}
                          className="rounded-md border border-line-strong px-2.5 py-1 text-xs font-medium text-text hover:bg-hover"
                        >
                          Manage
                        </Link>
                      </span>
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
          title={`Reject bank account for ${rejectTarget.user.displayName}`}
          description={`${rejectTarget.bankName} · ${rejectTarget.accountNumber} (${rejectTarget.ifscCode})`}
          confirmLabel="Reject Bank Account"
          tone="danger"
          onClose={() => setRejectTarget(null)}
          onConfirm={async (reason) => {
            const r = await api<{ bankAccount: BankAccount }>(`/admin/bank-accounts/${rejectTarget.userId}/reject`, {
              method: "POST",
              body: { reason },
            });
            setItems((prev) =>
              sortBankItems(
                prev.map((x) => (x.userId === rejectTarget.userId ? { ...r.bankAccount, user: rejectTarget.user } : x)),
              ),
            );
            toast({ tone: "info", title: "Bank account rejected" });
          }}
        />
      )}
    </>
  );
}
