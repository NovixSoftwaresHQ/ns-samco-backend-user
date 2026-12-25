"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/admin/AdminShell";
import { ReasonDialog } from "@/components/admin/ReasonDialog";
import { useLive } from "@/components/providers/LiveProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { Pnl } from "@/components/ui/Change";
import { Card, Empty, Spinner } from "@/components/ui/Empty";
import { api, errorMessage } from "@/lib/api";
import { fmt, fmtDate, fmtDateTime, fmtMoney, fmtTime } from "@/lib/format";
import type { BankAccount, Funds, SupportMessage, SupportThread, User, WithdrawRequest } from "@/lib/types";

interface ThreadSummary extends SupportThread {
  pendingWithdrawCount?: number;
  latestWithdraw?: WithdrawRequest | null;
  user: User & {
    cashBalance: string | null;
    realizedPnl: string | null;
    ordersCount: number;
    tradesCount: number;
  };
}

interface ThreadDetail {
  thread: SupportThread | null;
  messages: SupportMessage[];
  withdrawRequests?: WithdrawRequest[];
  user: User & { ordersCount: number; tradesCount: number; openPositions: number };
  funds: Funds;
  bankAccount?: BankAccount | null;
}

function AdminLiveChatsInner() {
  const live = useLive();
  const toast = useToast();
  const searchParams = useSearchParams();
  const initialUserId = searchParams.get("userId");

  const [threads, setThreads] = useState<ThreadSummary[] | null>(null);
  const [filter, setFilter] = useState<"all" | "unread" | "OPEN" | "RESOLVED">("all");
  const [q, setQ] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(initialUserId);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const [coinModal, setCoinModal] = useState<{ outcome: "WIN" | "LOSS" } | null>(null);
  const [coinAmount, setCoinAmount] = useState("1000");
  const [centerTab, setCenterTab] = useState<"chat" | "withdrawals">("chat");
  const [busyWithdrawId, setBusyWithdrawId] = useState<string | null>(null);
  const [rejectWithdrawTarget, setRejectWithdrawTarget] = useState<WithdrawRequest | null>(null);

  const listRef = useRef<HTMLDivElement>(null);

  const loadThreads = useCallback(async () => {
    try {
      const r = await api<{ items: ThreadSummary[]; totalUnread: number }>("/admin/chats");
      setThreads(r.items);
      setSelectedUserId((curr) => curr ?? r.items[0]?.userId ?? null);
    } catch (err) {
      toast({ tone: "error", title: "Could not load live chats", body: errorMessage(err) });
      setThreads([]);
    }
  }, [toast]);

  const loadDetail = useCallback(
    async (userId: string) => {
      setLoadingDetail(true);
      try {
        const d = await api<ThreadDetail>(`/admin/chats/${userId}`);
        setDetail(d);
        if ((d.thread?.unreadByAdmin ?? 0) > 0) {
          await api(`/admin/chats/${userId}/read`, { method: "POST", body: {} });
          setThreads((list) => list?.map((t) => (t.userId === userId ? { ...t, unreadByAdmin: 0 } : t)) ?? null);
        }
      } catch (err) {
        toast({ tone: "error", title: "Could not load conversation", body: errorMessage(err) });
      } finally {
        setLoadingDetail(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (initialUserId) setSelectedUserId(initialUserId);
  }, [initialUserId]);

  useEffect(() => {
    if (selectedUserId) void loadDetail(selectedUserId);
  }, [selectedUserId, loadDetail]);

  useEffect(() => {
    if (live.syncEpoch > 0) {
      void loadThreads();
      if (selectedUserId) void loadDetail(selectedUserId);
    }
  }, [live.syncEpoch, selectedUserId, loadThreads, loadDetail]);

  useEffect(() => {
    const offChat = live.on("admin.chat", (payload: { thread?: SupportThread; message?: SupportMessage }) => {
      void loadThreads();
      const incoming = payload?.message;
      const incomingThread = payload?.thread;
      if (selectedUserId && incomingThread?.userId === selectedUserId) {
        setDetail((d) => {
          if (!d) return d;
          const nextMsgs = incoming && !d.messages.some((m) => m.id === incoming.id) ? [...d.messages, incoming] : d.messages;
          return { ...d, thread: incomingThread, messages: nextMsgs };
        });
        if (incoming?.senderRole === "USER") {
          void api(`/admin/chats/${selectedUserId}/read`, { method: "POST", body: {} }).catch(() => undefined);
        }
      }
    });
    const offWithdraw = live.on(
      "admin.withdraw",
      (payload: { withdrawRequest?: WithdrawRequest; user?: { displayName: string; clientCode: string } }) => {
        void loadThreads();
        const incoming = payload?.withdrawRequest;
        if (incoming && selectedUserId && incoming.userId === selectedUserId) {
          setDetail((d) => {
            if (!d) return d;
            const existing = d.withdrawRequests ?? [];
            const next = [incoming, ...existing.filter((x) => x.id !== incoming.id)];
            return { ...d, withdrawRequests: next };
          });
        }
        if (incoming?.status === "PENDING" && payload?.user) {
          toast({
            tone: "info",
            title: `Withdrawal Request · ₹${fmt(incoming.amount, 2)}`,
            body: `${payload.user.displayName} (${payload.user.clientCode}) · ${incoming.bankName}`,
          });
        }
      },
    );
    return () => {
      offChat();
      offWithdraw();
    };
  }, [live, selectedUserId, loadThreads, toast]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [detail?.messages.length]);

  const filteredThreads = useMemo(() => {
    if (!threads) return [];
    const term = q.trim().toLowerCase();
    return threads.filter((t) => {
      if (filter === "unread" && t.unreadByAdmin <= 0) return false;
      if ((filter === "OPEN" || filter === "RESOLVED") && t.status !== filter) return false;
      if (!term) return true;
      return (
        t.user.displayName.toLowerCase().includes(term) ||
        t.user.email.toLowerCase().includes(term) ||
        t.user.clientCode.toLowerCase().includes(term)
      );
    });
  }, [threads, filter, q]);

  async function sendReply(e?: React.FormEvent) {
    e?.preventDefault();
    if (!selectedUserId) return;
    const body = reply.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const r = await api<{ thread: SupportThread; message: SupportMessage }>(`/admin/chats/${selectedUserId}/messages`, {
        method: "POST",
        body: { body },
      });
      setDetail((d) =>
        d
          ? {
              ...d,
              thread: r.thread,
              messages: d.messages.some((m) => m.id === r.message.id) ? d.messages : [...d.messages, r.message],
            }
          : d,
      );
      setReply("");
      void loadThreads();
    } catch (err) {
      toast({ tone: "error", title: "Reply not sent", body: errorMessage(err) });
    } finally {
      setSending(false);
    }
  }

  async function toggleStatus() {
    if (!selectedUserId || !detail?.thread) return;
    const next = detail.thread.status === "OPEN" ? "RESOLVED" : "OPEN";
    try {
      const r = await api<{ thread: SupportThread }>(`/admin/chats/${selectedUserId}/status`, {
        method: "PATCH",
        body: { status: next },
      });
      setDetail((d) => (d ? { ...d, thread: r.thread } : d));
      void loadThreads();
    } catch (err) {
      toast({ tone: "error", title: "Status not updated", body: errorMessage(err) });
    }
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-4.5rem)] min-h-[560px] max-w-[1440px] flex-col p-4 lg:p-6">
      <PageHeader
        title="Live support chats"
        subtitle="Real-time support chatrooms with full user profile, account, and coin management."
      />

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[310px_minmax(0,1fr)_310px]">
        {/* Left: Inbox */}
        <Card className={`flex min-h-0 flex-col overflow-hidden ${selectedUserId ? "hidden lg:flex" : "flex"}`}>
          <div className="space-y-2.5 border-b border-line p-3">
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search user, email, client ID…"
              className="w-full rounded-full border border-line bg-panel-2 px-3.5 py-1.5 text-xs outline-none focus:border-buy focus:bg-panel"
            />
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["all", "All"],
                  ["unread", "Unread"],
                  ["OPEN", "Open"],
                  ["RESOLVED", "Resolved"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setFilter(id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    filter === id ? "bg-cta-buy text-white" : "bg-pill-idle text-pill-idle-text hover:text-text"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <ul className="scroll-thin flex-1 divide-y divide-line overflow-y-auto">
            {threads === null ? (
              <li className="p-4">
                <Spinner label="Loading chats" />
              </li>
            ) : filteredThreads.length === 0 ? (
              <li className="p-6 text-center text-xs text-muted">No support conversations match your filter.</li>
            ) : (
              filteredThreads.map((t) => {
                const active = selectedUserId === t.userId;
                return (
                  <li key={t.id}>
                    <button
                      onClick={() => setSelectedUserId(t.userId)}
                      className={`flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition ${active ? "bg-buy-soft/70" : "hover:bg-hover"}`}
                    >
                      <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-xs font-bold text-white">
                        {t.user.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[13px] font-semibold text-text">{t.user.displayName}</span>
                          <span className="num shrink-0 text-[10px] text-muted">{fmtTime(t.lastMessageAt)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="num text-[11px] font-medium text-muted">{t.user.clientCode}</span>
                          <span
                            className={`rounded-full px-1.5 py-px text-[9px] font-semibold ${
                              t.status === "OPEN" ? "bg-buy-soft text-brand-2" : "bg-panel-2 text-muted"
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          {(t.pendingWithdrawCount ?? 0) > 0 && t.latestWithdraw ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-up/15 px-2 py-0.5 text-[10px] font-bold text-up">
                              WITHDRAW ₹{fmt(t.latestWithdraw.amount, 0)}
                            </span>
                          ) : (
                            <p className="truncate text-xs text-muted">{t.lastMessagePreview ?? "Verified account"}</p>
                          )}
                          <span className="flex items-center gap-1">
                            {(t.pendingWithdrawCount ?? 0) > 0 && (
                              <span className="num shrink-0 rounded-full bg-up px-1.5 py-0.5 text-[10px] font-bold text-white">
                                W:{t.pendingWithdrawCount}
                              </span>
                            )}
                            {t.unreadByAdmin > 0 && (
                              <span className="num shrink-0 rounded-full bg-sell px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {t.unreadByAdmin}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </Card>

        {/* Center: Live Chatroom */}
        <Card className={`flex min-h-0 flex-col overflow-hidden ${!selectedUserId ? "hidden lg:flex" : "flex"}`}>
          {!selectedUserId ? (
            <Empty title="Select a conversation" body="Choose a user query on the left to reply live." />
          ) : loadingDetail && !detail ? (
            <Spinner label="Loading messages" />
          ) : !detail ? (
            <Empty title="Conversation unavailable" />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <button
                    className="rounded-full border border-line px-2.5 py-1 text-xs font-semibold lg:hidden"
                    onClick={() => setSelectedUserId(null)}
                  >
                    ← Chats
                  </button>
                  <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0284C7] text-xs font-bold text-white">
                    {detail.user.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <p className="text-[14px] font-semibold text-text">
                      {detail.user.displayName} <span className="num text-xs font-normal text-muted">· {detail.user.clientCode}</span>
                    </p>
                    <p className="text-[11px] text-muted">{detail.user.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {detail.thread && (
                    <button
                      onClick={() => void toggleStatus()}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                        detail.thread.status === "OPEN"
                          ? "bg-pill-idle text-pill-idle-text hover:text-text"
                          : "bg-buy-soft text-brand-2"
                      }`}
                    >
                      {detail.thread.status === "OPEN" ? "Mark Resolved" : "Reopen Chat"}
                    </button>
                  )}
                  <Link href={`/admin/users/${detail.user.id}`} className="rounded-full bg-cta-buy px-3 py-1 text-xs font-semibold text-white">
                    Manage User
                  </Link>
                </div>
              </div>

              {(() => {
                const depositMessages = detail.messages.filter((m) => !m.body.startsWith("Withdrawal Request:"));
                const withdrawList = detail.withdrawRequests ?? [];
                const pendingWithdraws = withdrawList.filter((w) => w.status === "PENDING");
                const pendingSum = pendingWithdraws.reduce((acc, w) => acc + Number(w.amount), 0);

                return (
                  <>
                    {/* Center Tab Switcher */}
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-4 py-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCenterTab("chat")}
                          className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                            centerTab === "chat"
                              ? "bg-cta-buy text-white shadow-xs"
                              : "bg-pill-idle text-pill-idle-text hover:text-text"
                          }`}
                        >
                          Deposit &amp; Support Chat ({depositMessages.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCenterTab("withdrawals")}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                            centerTab === "withdrawals"
                              ? "bg-cta-buy text-white shadow-xs"
                              : "bg-pill-idle text-pill-idle-text hover:text-text"
                          }`}
                        >
                          <span>Withdraw Requests ({withdrawList.length})</span>
                          {pendingWithdraws.length > 0 && (
                            <span className="num rounded-full bg-up px-1.5 py-px text-[10px] font-bold text-white">
                              {pendingWithdraws.length} pending
                            </span>
                          )}
                        </button>
                      </div>
                      <span className="hidden text-[10px] text-muted sm:inline">
                        {centerTab === "withdrawals" ? "Server-verified only" : "Live customer messages"}
                      </span>
                    </div>

                    {centerTab === "withdrawals" ? (
                      <div className="scroll-thin min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-bg/50 p-4">
                        {withdrawList.length === 0 ? (
                          <div className="flex h-full min-h-[200px] flex-col items-center justify-center text-center">
                            <p className="text-[13px] font-semibold text-text">No withdrawal requests yet</p>
                            <p className="mt-1 max-w-xs text-xs text-muted">
                              Server-verified withdrawal requests from {detail.user.displayName} will appear here with 1-click wallet deduction.
                            </p>
                          </div>
                        ) : (
                          withdrawList.map((w) => (
                            <div
                              key={w.id}
                              className={`rounded-2xl border p-3.5 ${
                                w.status === "PENDING"
                                  ? "border-up/45 bg-up/10"
                                  : w.status === "PROCESSED"
                                    ? "border-line bg-panel"
                                    : "border-sell/35 bg-sell-soft/40"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="rounded-full bg-cta-buy px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                                    Verified Withdrawal
                                  </span>
                                  <span className="num text-[16px] font-bold text-text">₹{fmt(w.amount, 2)}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="num text-[11px] text-muted">{fmtDateTime(w.createdAt)}</span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      w.status === "PROCESSED"
                                        ? "bg-buy-soft text-up"
                                        : w.status === "REJECTED"
                                          ? "bg-sell-soft text-down"
                                          : "bg-up/20 text-up"
                                    }`}
                                  >
                                    {w.status === "PROCESSED" ? "DEDUCTED & PAID" : w.status}
                                  </span>
                                </div>
                              </div>

                              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                                <div>
                                  <span className="text-muted">Bank:</span>{" "}
                                  <span className="font-semibold text-text">{w.bankName}</span>
                                </div>
                                <div>
                                  <span className="text-muted">Holder:</span>{" "}
                                  <span className="font-semibold text-text">{w.accountHolderName}</span>
                                </div>
                                <div>
                                  <span className="text-muted">A/C:</span>{" "}
                                  <span className="num font-semibold text-text">{w.accountNumber}</span>
                                </div>
                                <div>
                                  <span className="text-muted">IFSC:</span>{" "}
                                  <span className="num font-semibold text-text">{w.ifscCode}</span>
                                </div>
                              </div>

                              {w.status === "PENDING" ? (
                                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busyWithdrawId === w.id}
                                    onClick={async () => {
                                      setBusyWithdrawId(w.id);
                                      try {
                                        const res = await api<{ withdrawRequest: WithdrawRequest; cashBalance: string }>(
                                          `/admin/withdraw-requests/${w.id}/process`,
                                          { method: "POST", body: {} },
                                        );
                                        toast({
                                          tone: "success",
                                          title: `Deducted ₹${fmt(w.amount, 2)}`,
                                          body: `${detail.user.displayName} wallet balance is now ₹${fmt(res.cashBalance, 2)}.`,
                                        });
                                        await loadDetail(detail.user.id);
                                        void loadThreads();
                                      } catch (err) {
                                        toast({ tone: "error", title: "Deduction failed", body: errorMessage(err) });
                                      } finally {
                                        setBusyWithdrawId(null);
                                      }
                                    }}
                                    className="rounded-full bg-up px-4 py-1.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                                  >
                                    {busyWithdrawId === w.id ? "Deducting…" : `Deduct ₹${fmt(w.amount, 2)} & Approve`}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyWithdrawId === w.id}
                                    onClick={() => setRejectWithdrawTarget(w)}
                                    className="rounded-full border border-sell/40 px-3.5 py-1.5 text-xs font-semibold text-sell transition hover:bg-sell-soft disabled:opacity-50"
                                  >
                                    Reject
                                  </button>
                                </div>
                              ) : w.note ? (
                                <p className="mt-1.5 text-[11px] text-muted">Note: {w.note}</p>
                              ) : null}
                            </div>
                          ))
                        )}
                      </div>
                    ) : (
                      <>
                        {pendingWithdraws.length > 0 && (
                          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-up/30 bg-up/10 px-4 py-2 text-xs">
                            <span className="font-medium text-text">
                              <strong className="num text-up">{pendingWithdraws.length} pending</strong> withdrawal request
                              {pendingWithdraws.length > 1 ? "s" : ""} (
                              <strong className="num">₹{fmt(pendingSum, 2)}</strong>)
                            </span>
                            <button
                              type="button"
                              onClick={() => setCenterTab("withdrawals")}
                              className="rounded-full bg-up px-3 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
                            >
                              Review &amp; Deduct →
                            </button>
                          </div>
                        )}

                        <div ref={listRef} className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto bg-bg/50 p-4">
                          {depositMessages.length === 0 ? (
                            <p className="py-10 text-center text-xs text-muted">
                              No deposit or support messages in this thread yet.
                            </p>
                          ) : (
                            depositMessages.map((m) => {
                              const isAdmin = m.senderRole === "ADMIN";
                              return (
                                <div key={m.id} className={`flex flex-col ${isAdmin ? "items-end" : "items-start"}`}>
                                  <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted">
                                    <span className="font-semibold text-text">
                                      {isAdmin ? `${m.senderName} (Support)` : detail.user.displayName}
                                    </span>
                                    <span>•</span>
                                    <span className="num">{fmtTime(m.createdAt)}</span>
                                  </div>
                                  <div
                                    className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap shadow-xs ${
                                      isAdmin ? "rounded-br-sm bg-cta-buy text-white" : "rounded-bl-sm border border-line bg-panel text-text"
                                    }`}
                                  >
                                    {m.body}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>

                        <form onSubmit={sendReply} className="flex shrink-0 items-end gap-2 border-t border-line bg-panel p-3">
                          <textarea
                            rows={1}
                            maxLength={2000}
                            value={reply}
                            onChange={(e) => setReply(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                void sendReply();
                              }
                            }}
                            placeholder={`Reply to ${detail.user.displayName}…`}
                            className="max-h-32 min-h-[40px] flex-1 resize-none rounded-2xl border border-line bg-panel-2 px-4 py-2 text-[13px] text-text outline-none focus:border-buy focus:bg-panel"
                          />
                          <button
                            type="submit"
                            disabled={!reply.trim() || sending}
                            className="shrink-0 rounded-full bg-cta-buy px-5 py-2 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                          >
                            {sending ? "Sending…" : "Send Reply"}
                          </button>
                        </form>
                      </>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </Card>

        {/* Right: User Management & Account Inspector */}
        <Card className={`flex min-h-0 flex-col overflow-hidden ${!detail ? "hidden lg:flex" : "flex"}`} title="User Management Details">
          {!detail ? (
            <p className="p-5 text-xs text-muted">Select a chat to inspect the user’s profile, registered date, balance, and outcome settings.</p>
          ) : (
            <div className="scroll-thin flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              <dl className="space-y-2.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Username</dt>
                  <dd className="text-right font-semibold text-text">{detail.user.displayName}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Client ID</dt>
                  <dd className="num font-semibold text-text">{detail.user.clientCode}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Email</dt>
                  <dd className="truncate font-medium text-text">{detail.user.email}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Registered Date</dt>
                  <dd className="num font-medium text-text">{fmtDate(detail.user.createdAt)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Last Login</dt>
                  <dd className="num font-medium text-text">{detail.user.lastLoginAt ? fmtDateTime(detail.user.lastLoginAt) : "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Account Status</dt>
                  <dd>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${detail.user.status === "ACTIVE" ? "bg-buy-soft text-up" : "bg-sell-soft text-down"}`}>
                      {detail.user.status}
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Outcome Rule</dt>
                  <dd className="font-semibold text-brand-2">
                    {detail.user.tradeOutcomeMode ?? "INHERIT"}
                    {Number(detail.user.tradeOutcomeAmount ?? 0) > 0 ? ` (${fmtMoney(detail.user.tradeOutcomeAmount)})` : ""}
                  </dd>
                </div>
              </dl>

              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">Portfolio &amp; Coins</p>
                <div className="flex justify-between">
                  <span className="text-muted">Cash Balance</span>
                  <span className="num font-bold text-text">{fmtMoney(detail.funds.cashBalance)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Available Margin</span>
                  <span className="num font-semibold text-text">{fmtMoney(detail.funds.availableMargin)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Realised P&amp;L</span>
                  <Pnl value={detail.funds.realizedPnl} className="font-semibold" />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Open Positions / Orders</span>
                  <span className="num font-semibold text-text">
                    {detail.user.openPositions} pos · {detail.user.ordersCount} orders · {detail.user.tradesCount} trades
                  </span>
                </div>
              </div>

              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">Bank Verification</p>
                {!detail.bankAccount ? (
                  <p className="text-[11px] text-muted">No bank account submitted yet.</p>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-line bg-panel-2 p-2.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-text">{detail.bankAccount.bankName}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          detail.bankAccount.status === "VERIFIED"
                            ? "bg-buy-soft text-up"
                            : detail.bankAccount.status === "REJECTED"
                              ? "bg-sell-soft text-down"
                              : "bg-sky-soft text-brand-2"
                        }`}
                      >
                        {detail.bankAccount.status}
                      </span>
                    </div>
                    <p className="text-muted">Holder: <span className="text-text">{detail.bankAccount.accountHolderName}</span></p>
                    <p className="num text-muted">A/C: <span className="text-text">{detail.bankAccount.accountNumber}</span></p>
                    <p className="num text-muted">IFSC: <span className="text-text">{detail.bankAccount.ifscCode}</span></p>
                    {detail.bankAccount.status === "PENDING" && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await api<{ bankAccount: BankAccount }>(`/admin/bank-accounts/${detail.user.id}/approve`, {
                              method: "POST",
                              body: {},
                            });
                            setDetail((d) => (d ? { ...d, bankAccount: res.bankAccount } : d));
                            toast({ tone: "success", title: "Bank account approved" });
                          } catch (err) {
                            toast({ tone: "error", title: "Approval failed", body: errorMessage(err) });
                          }
                        }}
                        className="mt-1 w-full rounded-full bg-up py-1 text-[11px] font-semibold text-white hover:brightness-110"
                      >
                        Approve Bank Account
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-line pt-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    className="rounded-full bg-up py-1.5 text-xs font-semibold text-white hover:brightness-110"
                    onClick={() => {
                      setCoinAmount("1000");
                      setCoinModal({ outcome: "WIN" });
                    }}
                  >
                    + Add Coins
                  </button>
                  <button
                    className="rounded-full bg-sell py-1.5 text-xs font-semibold text-white hover:brightness-110"
                    onClick={() => {
                      setCoinAmount("1000");
                      setCoinModal({ outcome: "LOSS" });
                    }}
                  >
                    − Deduct Coins
                  </button>
                </div>
                <Link
                  href={`/admin/users/${detail.user.id}`}
                  className="block w-full rounded-full border border-line bg-panel-2 py-2 text-center text-xs font-semibold text-brand-2 hover:bg-hover"
                >
                  Open Full User Management →
                </Link>
              </div>
            </div>
          )}
        </Card>
      </div>

      {rejectWithdrawTarget && detail && (
        <ReasonDialog
          title={`Decline withdrawal ₹${fmt(rejectWithdrawTarget.amount, 2)} for ${detail.user.displayName}`}
          description={`${rejectWithdrawTarget.bankName} · A/C ${rejectWithdrawTarget.accountNumber} (${rejectWithdrawTarget.ifscCode})`}
          confirmLabel="Decline Withdrawal"
          tone="danger"
          onClose={() => setRejectWithdrawTarget(null)}
          onConfirm={async (reason) => {
            await api(`/admin/withdraw-requests/${rejectWithdrawTarget.id}/reject`, {
              method: "POST",
              body: { reason },
            });
            toast({ tone: "info", title: "Withdrawal declined" });
            await loadDetail(detail.user.id);
            void loadThreads();
          }}
        />
      )}

      {coinModal && detail && (
        <ReasonDialog
          title={coinModal.outcome === "WIN" ? `Add Coins to ${detail.user.displayName}` : `Deduct Coins from ${detail.user.displayName}`}
          confirmLabel={coinModal.outcome === "WIN" ? "Add Coins" : "Deduct Coins"}
          tone={coinModal.outcome === "LOSS" ? "danger" : "primary"}
          onClose={() => setCoinModal(null)}
          onConfirm={async (reason) => {
            await api(`/admin/users/${detail.user.id}/adjust-coins`, {
              method: "POST",
              body: { outcome: coinModal.outcome, amount: coinAmount, reason },
            });
            toast({
              tone: "success",
              title: coinModal.outcome === "WIN" ? `Added ${fmtMoney(coinAmount)}` : `Deducted ${fmtMoney(coinAmount)}`,
              body: detail.user.displayName,
            });
            await loadDetail(detail.user.id);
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
    </div>
  );
}

export default function AdminLiveChatsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <AdminLiveChatsInner />
    </Suspense>
  );
}
