"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Card } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";

export interface PhoneRequestItem {
  id?: string;
  phone: string;
  exists: boolean;
  status: "NEW" | "ACTIVE" | "PENDING" | "SUSPENDED";
  displayName: string | null;
  clientCode: string | null;
  userId: string | null;
  requestedAt: string;
}

export function PhoneOtpFeed() {
  const live = useLive();
  const toast = useToast();
  const [items, setItems] = useState<PhoneRequestItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: PhoneRequestItem[] }>("/admin/phone-requests");
      setItems(r.items);
    } catch {
      /* ignore transient */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    return live.on("admin.otp", (ev: PhoneRequestItem) => {
      if (!ev?.phone) return;
      setItems((prev) => [ev, ...prev.filter((x) => x.phone !== ev.phone)].slice(0, 40));
    });
  }, [live]);

  async function approveUser(item: PhoneRequestItem) {
    if (!item.userId) return;
    setApprovingId(item.userId);
    try {
      await api(`/admin/users/${item.userId}/activate`, {
        method: "POST",
        body: { reason: "Approved via OTP & KYC feed" },
      });
      toast({
        tone: "success",
        title: `${item.displayName || item.phone} activated`,
        body: "User can now log in with OTP and trade.",
      });
      await load();
    } catch (err) {
      toast({ tone: "error", title: "Could not activate", body: errorMessage(err) });
    } finally {
      setApprovingId(null);
    }
  }

  return (
    <Card
      title="Mobile OTP & Registration Requests"
      actions={
        <span className="text-[11px] text-muted">
          Live · Send OTP manually on WhatsApp
        </span>
      }
      className="mt-4"
    >
      {!loaded ? (
        <p className="px-4 py-6 text-center text-xs text-muted">Loading requests…</p>
      ) : items.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted">
          When a user enters their mobile number on the login screen, it appears here immediately so you can see whether they are new or existing and send an OTP on WhatsApp.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="num w-full min-w-[740px]">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2 font-medium">Mobile Number</th>
                <th className="px-2 py-2 font-medium">Account Status</th>
                <th className="px-2 py-2 font-medium">User / Client ID</th>
                <th className="px-2 py-2 font-medium">Requested</th>
                <th className="px-4 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const digits = item.phone.replace(/\D/g, "");
                const badge =
                  item.status === "NEW"
                    ? { text: "New User · Wants to Register", cls: "bg-buy-soft text-brand-2" }
                    : item.status === "PENDING"
                      ? { text: "KYC Submitted · Pending Activation", cls: "bg-panel-2 text-text ring-1 ring-line" }
                      : item.status === "ACTIVE"
                        ? { text: "Existing User · Active", cls: "bg-[color-mix(in_srgb,var(--up)_14%,transparent)] text-up" }
                        : { text: "Existing User · Suspended", cls: "bg-sell-soft text-down" };

                return (
                  <tr key={item.phone} className="border-b border-line last:border-b-0 hover:bg-hover">
                    <td className="px-4 py-2.5 font-semibold text-text">{item.phone}</td>
                    <td className="px-2 py-2.5">
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                        {badge.text}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-xs">
                      {item.displayName ? (
                        <span>
                          <strong className="text-text">{item.displayName}</strong>{" "}
                          <span className="text-muted">({item.clientCode})</span>
                        </span>
                      ) : (
                        <span className="text-muted">Unregistered</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-xs text-muted">{fmtDateTime(item.requestedAt)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="inline-flex items-center gap-2">
                        <a
                          href={`https://wa.me/${digits}`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-full bg-up px-3 py-1 text-xs font-semibold text-white transition hover:brightness-110"
                        >
                          Send OTP (WhatsApp)
                        </a>
                        {item.userId && item.status === "PENDING" && (
                          <button
                            type="button"
                            disabled={approvingId === item.userId}
                            onClick={() => void approveUser(item)}
                            className="rounded-full bg-buy px-3 py-1 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                          >
                            {approvingId === item.userId ? "Approving…" : "Approve & Activate"}
                          </button>
                        )}
                        {item.userId && (
                          <Link
                            href={`/admin/users/${item.userId}`}
                            className="rounded-full border border-line-strong px-3 py-1 text-xs font-semibold text-text hover:bg-hover"
                          >
                            Manage
                          </Link>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
