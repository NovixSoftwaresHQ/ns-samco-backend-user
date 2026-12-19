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

const ONE_MINUTE_MS = 60_000;
const FIVE_MINUTES_MS = 5 * 60_000;

function formatCountdown(remainingSec: number): string {
  const s = Math.max(0, Math.ceil(remainingSec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export function PhoneOtpFeed() {
  const live = useLive();
  const toast = useToast();
  const [items, setItems] = useState<PhoneRequestItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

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
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return live.on("admin.otp", (ev: PhoneRequestItem) => {
      if (!ev?.phone) return;
      setNowMs(Date.now());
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
        <span className="flex items-center gap-2 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1 text-down font-semibold">★ &lt;5 min</span>
          <span>· 1m OTP timer · Send OTP on WhatsApp</span>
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
          <table className="num w-full min-w-[820px]">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2 font-medium">Mobile Number</th>
                <th className="px-2 py-2 font-medium">Account Status</th>
                <th className="px-2 py-2 font-medium">User / Client ID</th>
                <th className="px-2 py-2 font-medium">Requested / 1m Timer</th>
                <th className="px-4 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const digits = item.phone.replace(/\D/g, "");
                const reqAtMs = new Date(item.requestedAt).getTime();
                const elapsedMs = Number.isFinite(reqAtMs) ? Math.max(0, nowMs - reqAtMs) : Number.POSITIVE_INFINITY;
                const underOneMin = elapsedMs < ONE_MINUTE_MS;
                const underFiveMin = elapsedMs < FIVE_MINUTES_MS;
                const remSec = Math.ceil((ONE_MINUTE_MS - elapsedMs) / 1000);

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
                    <td className="px-4 py-2.5 font-semibold text-text">
                      <span className="inline-flex items-center gap-1.5">
                        {underFiveMin && (
                          <span
                            className="text-sm leading-none text-down"
                            title="Requested under 5 minutes ago"
                            aria-label="Recent request under 5 minutes"
                          >
                            ★
                          </span>
                        )}
                        <span>{item.phone}</span>
                      </span>
                    </td>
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
                    <td className="px-2 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-muted">{fmtDateTime(item.requestedAt)}</span>
                        {underOneMin ? (
                          <span
                            className={`num inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              remSec <= 15
                                ? "bg-sell-soft text-down"
                                : "bg-buy-soft text-brand-2"
                            }`}
                          >
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
                            {formatCountdown(remSec)}
                          </span>
                        ) : (
                          <span className="rounded-full bg-panel-2 px-2 py-0.5 text-[10px] font-medium text-faint">
                            00:00
                          </span>
                        )}
                      </div>
                    </td>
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
