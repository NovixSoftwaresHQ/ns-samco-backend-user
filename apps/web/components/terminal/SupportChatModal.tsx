"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorMessage } from "@/lib/api";
import { fmtMoney, fmtTime } from "@/lib/format";
import type { BankAccount, SupportMessage, SupportThread, WithdrawRequest } from "@/lib/types";
import { useAccount } from "../providers/AccountProvider";
import { useLive } from "../providers/LiveProvider";
import { useSession } from "../providers/SessionProvider";
import { useToast } from "../providers/ToastProvider";
import { Spinner } from "../ui/Empty";

export type ChatTopic = "deposit" | "withdraw" | "low-balance" | "general";

const TOPIC_PREFILL: Record<ChatTopic, string> = {
  deposit: "Hi, I would like to deposit funds into my account.",
  withdraw: "",
  "low-balance": "Hi, my balance is low and I would like to deposit funds.",
  general: "",
};

interface SupportChatContextValue {
  openChat: (topic?: ChatTopic) => void;
}

const SupportChatContext = createContext<SupportChatContextValue | null>(null);

export function useSupportChat(): SupportChatContextValue {
  const v = useContext(SupportChatContext);
  if (!v) throw new Error("useSupportChat outside SupportChatProvider");
  return v;
}

export function SupportChatProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<ChatTopic>("general");
  const [draftSeed, setDraftSeed] = useState("");

  const openChat = useCallback((nextTopic: ChatTopic = "general") => {
    setTopic(nextTopic);
    setDraftSeed(TOPIC_PREFILL[nextTopic]);
    setOpen(true);
  }, []);

  return (
    <SupportChatContext.Provider value={{ openChat }}>
      {children}
      {open && <SupportChatDialog topic={topic} draftSeed={draftSeed} onClose={() => setOpen(false)} />}
    </SupportChatContext.Provider>
  );
}

function SupportChatDialog({
  topic,
  draftSeed,
  onClose,
}: {
  topic: ChatTopic;
  draftSeed: string;
  onClose: () => void;
}) {
  const live = useLive();
  const account = useAccount();
  const session = useSession();
  const toast = useToast();

  const [mode, setMode] = useState<"deposit" | "withdraw">(topic === "withdraw" ? "withdraw" : "deposit");
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [messages, setMessages] = useState<SupportMessage[] | null>(null);
  const [draft, setDraft] = useState(draftSeed);
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Bank verification & withdrawal state
  const bankAccount = account.bankAccount;
  const accountHolderName = bankAccount?.accountHolderName ?? session.user?.displayName ?? "";
  const [editingBank, setEditingBank] = useState(false);
  const [bankName, setBankName] = useState(bankAccount?.bankName ?? "");
  const [accountNumber, setAccountNumber] = useState(bankAccount?.accountNumber ?? "");
  const [ifscCode, setIfscCode] = useState(bankAccount?.ifscCode ?? "");
  const [savingBank, setSavingBank] = useState(false);
  const [bankErr, setBankErr] = useState<string | null>(null);

  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [requestingWithdraw, setRequestingWithdraw] = useState(false);
  const [withdrawSuccess, setWithdrawSuccess] = useState<string | null>(null);

  useEffect(() => {
    setMode(topic === "withdraw" ? "withdraw" : "deposit");
    if (topic === "withdraw") setEditingBank(false);
  }, [topic]);

  useEffect(() => {
    if (bankAccount) {
      setBankName(bankAccount.bankName);
      setAccountNumber(bankAccount.accountNumber);
      setIfscCode(bankAccount.ifscCode);
    }
  }, [bankAccount]);

  useEffect(() => {
    if (draftSeed) setDraft((curr) => (curr.trim() ? curr : draftSeed));
  }, [draftSeed]);

  const markRead = useCallback(async () => {
    account.clearUnreadChat();
    try {
      await api("/support/read", { method: "POST", body: {} });
      await account.refresh(["notifications"]);
    } catch {
      /* ignore */
    }
  }, [account]);

  const load = useCallback(async () => {
    try {
      if (mode === "withdraw") {
        await account.refresh(["bank", "funds", "withdraws"]);
        return;
      }
      const r = await api<{ thread: SupportThread | null; messages: SupportMessage[] }>("/support/thread");
      setThread(r.thread);
      setMessages(r.messages);
      if ((r.thread?.unreadByUser ?? 0) > 0) void markRead();
    } catch (err) {
      if (mode === "deposit") {
        toast({ tone: "error", title: "Could not load support chat", body: errorMessage(err) });
        setMessages([]);
      }
    }
  }, [account, markRead, mode, toast]);

  useEffect(() => {
    void load();
    if (mode === "deposit") inputRef.current?.focus();
  }, [load, mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (live.syncEpoch > 0) void load();
  }, [live.syncEpoch, load]);

  useEffect(() => {
    return live.on("chat.message", (payload: { thread?: SupportThread; message?: SupportMessage }) => {
      if (payload.thread) setThread(payload.thread);
      const incoming = payload.message;
      if (incoming) {
        setMessages((prev) => {
          const list = prev ?? [];
          return list.some((m) => m.id === incoming.id) ? list : [...list, incoming];
        });
        if (incoming.senderRole === "ADMIN" && mode === "deposit") void markRead();
      }
    });
  }, [live, markRead, mode]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages?.length]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const r = await api<{ thread: SupportThread; message: SupportMessage }>("/support/messages", {
        method: "POST",
        body: { body },
      });
      setThread(r.thread);
      setMessages((prev) => {
        const list = prev ?? [];
        return list.some((m) => m.id === r.message.id) ? list : [...list, r.message];
      });
      setDraft("");
    } catch (err) {
      toast({ tone: "error", title: "Message not sent", body: errorMessage(err) });
    } finally {
      setSending(false);
    }
  }

  async function saveBankDetails(e: React.FormEvent) {
    e.preventDefault();
    setBankErr(null);
    setSavingBank(true);
    try {
      const r = await api<{ bankAccount: BankAccount }>("/bank-account", {
        method: "POST",
        body: {
          bankName: bankName.trim(),
          accountNumber: accountNumber.replace(/\s+/g, ""),
          ifscCode: ifscCode.trim().toUpperCase(),
        },
      });
      account.setBankAccount(r.bankAccount);
      setEditingBank(false);
      toast({
        tone: "info",
        title: "Bank details saved",
        body: "Your bank account is being verified. You will be notified once approved.",
      });
    } catch (err) {
      setBankErr(errorMessage(err));
    } finally {
      setSavingBank(false);
    }
  }

  const pendingWithdrawTotal = account.withdrawRequests
    .filter((w) => w.status === "PENDING")
    .reduce((sum, w) => sum + Number(w.amount), 0);
  const withdrawableBalance = Math.max(0, Number(account.funds?.availableMargin ?? 0) - pendingWithdrawTotal);

  async function submitWithdrawal(e: React.FormEvent) {
    e.preventDefault();
    setBankErr(null);
    setWithdrawSuccess(null);
    const num = Number(withdrawAmount);
    if (!Number.isFinite(num) || num < 100) {
      setBankErr("Minimum withdrawal amount is ₹100");
      return;
    }
    if (num > withdrawableBalance) {
      setBankErr(
        pendingWithdrawTotal > 0
          ? `Only ₹${withdrawableBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })} remaining (₹${pendingWithdrawTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })} already pending).`
          : `Insufficient withdrawable balance (₹${withdrawableBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })} available).`,
      );
      return;
    }
    setRequestingWithdraw(true);
    try {
      const res = await api<{ withdrawRequest?: WithdrawRequest }>("/withdraw-request", {
        method: "POST",
        body: { amount: num },
      });
      if (res.withdrawRequest) {
        account.setWithdrawRequests([
          res.withdrawRequest,
          ...account.withdrawRequests.filter((x) => x.id !== res.withdrawRequest!.id),
        ]);
      }
      setWithdrawAmount("");
      setWithdrawSuccess(`Withdrawal request for ₹${num.toLocaleString("en-IN")} submitted.`);
      toast({
        tone: "success",
        title: "Withdrawal request submitted",
        body: `₹${num.toLocaleString("en-IN")} requested to ${bankAccount?.bankName}.`,
      });
    } catch (err) {
      setBankErr(errorMessage(err));
    } finally {
      setRequestingWithdraw(false);
    }
  }

  const headerSubtitle =
    mode === "withdraw"
      ? bankAccount?.status === "VERIFIED"
        ? "Verified bank account · Ready for withdrawals"
        : bankAccount?.status === "PENDING"
          ? "Bank verification in progress"
          : "Verify your bank account for withdrawals"
      : topic === "low-balance"
        ? "Low balance · Deposit support"
        : "Deposit request · Live support";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0A1128]/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === "withdraw" ? "Withdraw & Bank Verification" : "Deposit Support Chat"}
        className="flex h-[84dvh] max-h-[680px] w-full flex-col overflow-hidden rounded-t-[24px] border border-line bg-panel shadow-[var(--shadow)] sm:h-[600px] sm:w-[460px] sm:rounded-[22px]"
      >
        {/* Header */}
        <div
          className="flex items-start justify-between border-b border-white/12 px-5 py-4 text-white"
          style={{
            background:
              mode === "withdraw" && bankAccount?.status === "VERIFIED"
                ? "radial-gradient(circle at top right, #065F46 0%, #0A1128 75%)"
                : "radial-gradient(circle at top right, #313660 0%, #0A1128 75%)",
          }}
        >
          <div>
            <h2 className="text-[16px] font-bold text-white">
              {mode === "withdraw" ? "Withdraw & Bank Details" : "Deposit Support"}
            </h2>
            <p className="mt-0.5 text-xs text-white/75">{headerSubtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            {mode === "deposit" && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  thread?.status === "OPEN" ? "bg-emerald-500/20 text-emerald-200" : "bg-white/15 text-white/80"
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {thread ? thread.status : "Live"}
              </span>
            )}
            {mode === "withdraw" && bankAccount && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  bankAccount.status === "VERIFIED"
                    ? "bg-emerald-500/25 text-emerald-200"
                    : bankAccount.status === "REJECTED"
                      ? "bg-rose-500/25 text-rose-200"
                      : "bg-sky-400/20 text-sky-100"
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {bankAccount.status === "VERIFIED"
                  ? "Verified"
                  : bankAccount.status === "REJECTED"
                    ? "Rejected"
                    : "Pending"}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-full bg-white/10 p-1.5 text-white/80 transition hover:bg-white/20 hover:text-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Mode Switcher Pills */}
        <div className="flex items-center gap-2 border-b border-line bg-panel px-4 py-2.5">
          <button
            type="button"
            onClick={() => {
              setMode("deposit");
              if (!draft.trim()) setDraft(TOPIC_PREFILL.deposit);
            }}
            className={`rounded-full px-3.5 py-1 text-[11px] font-semibold transition ${
              mode === "deposit"
                ? "bg-cta-buy text-white shadow-xs"
                : "bg-pill-idle text-pill-idle-text hover:text-text"
            }`}
          >
            Deposit Support
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("withdraw");
              setBankErr(null);
              setWithdrawSuccess(null);
            }}
            className={`rounded-full px-3.5 py-1 text-[11px] font-semibold transition ${
              mode === "withdraw"
                ? "bg-cta-buy text-white shadow-xs"
                : "bg-pill-idle text-pill-idle-text hover:text-text"
            }`}
          >
            Withdraw Bank Account
          </button>
        </div>

        {mode === "withdraw" ? (
          <div className="scroll-thin flex-1 overflow-y-auto bg-bg p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {bankAccount?.status === "VERIFIED" && !editingBank ? (
              <div className="space-y-4">
                {/* Green Verified Card */}
                <div className="rounded-[18px] border border-up/45 bg-up/12 p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-up text-white">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6">
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-[14px] font-bold text-up">
                        Account Verified for Withdrawals
                      </p>
                      <p className="mt-0.5 text-[12px] font-medium text-text">
                        This bank account is now verified and can be used for withdrawals.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 grid grid-cols-2 gap-2.5 rounded-xl border border-up/30 bg-panel p-3 text-[12px]">
                    <div>
                      <p className="text-[11px] text-muted">Account Holder</p>
                      <p className="font-semibold text-text">{bankAccount.accountHolderName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">Bank Name</p>
                      <p className="font-semibold text-text">{bankAccount.bankName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">Account Number</p>
                      <p className="num font-semibold text-text">{bankAccount.accountNumber}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">IFSC Code</p>
                      <p className="num font-semibold text-text">{bankAccount.ifscCode}</p>
                    </div>
                  </div>
                </div>

                {/* Withdraw Request Form */}
                <form onSubmit={submitWithdrawal} className="rounded-[18px] border border-line bg-panel p-4 space-y-3">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-muted">
                      Withdrawable balance
                      {pendingWithdrawTotal > 0 && (
                        <span className="ml-1 text-[11px] text-muted">
                          (₹{pendingWithdrawTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })} pending)
                        </span>
                      )}
                    </span>
                    <span className="num font-bold text-text">{fmtMoney(withdrawableBalance)}</span>
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-muted">Withdrawal amount (₹)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Enter amount (min ₹100)"
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value.replace(/[^\d.]/g, ""))}
                      className="num w-full rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-[14px] font-semibold text-text outline-none focus:border-buy focus:bg-panel"
                    />
                  </label>
                  {bankErr && <p className="text-xs font-medium text-sell">{bankErr}</p>}
                  {withdrawSuccess && (
                    <p className="rounded-xl border border-up/35 bg-up/12 px-3 py-2 text-xs font-semibold text-up">
                      {withdrawSuccess}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={requestingWithdraw}
                    className="w-full rounded-full bg-emerald-600 px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {requestingWithdraw ? "Submitting…" : "Request Withdrawal"}
                  </button>
                </form>

                {account.withdrawRequests.length > 0 && (
                  <div className="rounded-[18px] border border-line bg-panel p-4">
                    <p className="mb-2.5 text-[12px] font-semibold text-text">Withdrawal Requests</p>
                    <ul className="space-y-2">
                      {account.withdrawRequests.slice(0, 5).map((w) => (
                        <li
                          key={w.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-line bg-panel-2 px-3 py-2 text-[12px]"
                        >
                          <div>
                            <p className="num font-bold text-text">₹{Number(w.amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                            <p className="text-[11px] text-muted">
                              {w.bankName} · {fmtTime(w.createdAt)}
                            </p>
                          </div>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                              w.status === "PROCESSED"
                                ? "bg-up/15 text-up"
                                : w.status === "REJECTED"
                                  ? "bg-sell-soft text-sell"
                                  : "bg-sky-soft text-brand-2"
                            }`}
                          >
                            {w.status === "PROCESSED" ? "Paid" : w.status === "REJECTED" ? "Declined" : "Pending"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : bankAccount?.status === "PENDING" && !editingBank ? (
              <div className="space-y-4">
                <div className="rounded-[18px] border border-sky-border bg-sky-soft/60 p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-2 text-white">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-[14px] font-bold text-text">Your bank account is being verified</p>
                      <p className="mt-0.5 text-[12px] text-muted">
                        We received your bank details. Once verified by our team, this box will turn green and you can place withdrawals.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 grid grid-cols-2 gap-2.5 rounded-xl border border-line bg-panel p-3 text-[12px]">
                    <div>
                      <p className="text-[11px] text-muted">Account Holder</p>
                      <p className="font-semibold text-text">{bankAccount.accountHolderName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">Bank Name</p>
                      <p className="font-semibold text-text">{bankAccount.bankName}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">Account Number</p>
                      <p className="num font-semibold text-text">{bankAccount.accountNumber}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">IFSC Code</p>
                      <p className="num font-semibold text-text">{bankAccount.ifscCode}</p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between px-1">
                  <span className="text-xs text-muted">Entered something wrong?</span>
                  <button
                    type="button"
                    onClick={() => setEditingBank(true)}
                    className="text-xs font-semibold text-brand-2 hover:underline"
                  >
                    Edit details
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={saveBankDetails} className="space-y-3.5 rounded-[18px] border border-line bg-panel p-4">
                <div>
                  <p className="text-[14px] font-bold text-text">Link Bank Account for Withdrawals</p>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Enter your bank details matching your registered name. Verification happens before first withdrawal.
                  </p>
                </div>

                {bankAccount?.status === "REJECTED" && (
                  <div className="rounded-xl border border-sell/35 bg-sell-soft px-3 py-2.5 text-xs text-sell">
                    <span className="font-semibold">Previous submission rejected:</span>{" "}
                    {bankAccount.reviewNote || "Please double-check your details and submit again."}
                  </div>
                )}

                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-[12px] font-medium text-muted">
                    <span>Account holder name</span>
                    <span className="text-[11px] text-muted">From signup</span>
                  </span>
                  <input
                    type="text"
                    readOnly
                    value={accountHolderName}
                    className="w-full cursor-not-allowed rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-[13px] font-semibold text-text opacity-85"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-muted">Bank name</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder="e.g. HDFC Bank, State Bank of India"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="w-full rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-[13px] text-text outline-none focus:border-buy focus:bg-panel"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-muted">Account number</span>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    placeholder="Enter 6–22 digit account number"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value.replace(/[^\d]/g, "").slice(0, 22))}
                    className="num w-full rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-[13px] text-text outline-none focus:border-buy focus:bg-panel"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-muted">IFSC code</span>
                  <input
                    type="text"
                    required
                    maxLength={11}
                    placeholder="e.g. HDFC0001234"
                    value={ifscCode}
                    onChange={(e) => setIfscCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11))}
                    className="num w-full rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-[13px] uppercase text-text outline-none focus:border-buy focus:bg-panel"
                  />
                </label>

                {bankErr && <p className="text-xs font-medium text-sell">{bankErr}</p>}

                <div className="flex items-center gap-2 pt-1">
                  {editingBank && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBank(false);
                        setBankErr(null);
                      }}
                      className="rounded-full bg-pill-idle px-4 py-2.5 text-[13px] font-semibold text-pill-idle-text hover:text-text"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingBank || !bankName.trim() || !accountNumber.trim() || !ifscCode.trim()}
                    className="flex-1 rounded-full bg-cta-buy px-5 py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                  >
                    {savingBank ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <>
            {/* Messages */}
            <div ref={listRef} className="scroll-thin flex-1 space-y-3 overflow-y-auto bg-bg p-4">
              {messages === null ? (
                <Spinner label="Loading conversation" />
              ) : messages.filter((m) => !m.body.startsWith("Withdrawal Request:")).length === 0 ? (
                <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center">
                  <p className="text-[14px] font-semibold text-text">How can we help with your deposit?</p>
                  <p className="mt-1 max-w-xs text-xs text-muted">
                    Send your deposit query below. Support is notified immediately and replies appear live right here.
                  </p>
                </div>
              ) : (
                messages
                  .filter((m) => !m.body.startsWith("Withdrawal Request:"))
                  .map((m) => {
                  const isMe = m.senderRole === "USER";
                  return (
                    <div key={m.id} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted">
                        <span className="font-semibold text-text">{isMe ? "You" : m.senderName}</span>
                        <span>•</span>
                        <span className="num">{fmtTime(m.createdAt)}</span>
                      </div>
                      <div
                        className={`max-w-[84%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap shadow-xs ${
                          isMe ? "rounded-br-sm bg-cta-buy text-white" : "rounded-bl-sm border border-line bg-panel text-text"
                        }`}
                      >
                        {m.body}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Composer */}
            <form onSubmit={send} className="flex items-end gap-2 border-t border-line bg-panel p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <label className="sr-only" htmlFor="support-modal-input">
                Message
              </label>
              <textarea
                id="support-modal-input"
                ref={inputRef}
                rows={2}
                maxLength={2000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="Enter deposit details…"
                className="max-h-28 min-h-[44px] flex-1 resize-none rounded-2xl border border-line bg-panel-2 px-3.5 py-2 text-[13px] text-text outline-none focus:border-buy focus:bg-panel"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="shrink-0 rounded-full bg-cta-buy px-5 py-2.5 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {sending ? "Sending…" : "Send"}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
