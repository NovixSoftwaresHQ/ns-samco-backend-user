"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorMessage } from "@/lib/api";
import { fmtTime } from "@/lib/format";
import type { SupportMessage, SupportThread } from "@/lib/types";
import { useAccount } from "../providers/AccountProvider";
import { useLive } from "../providers/LiveProvider";
import { useToast } from "../providers/ToastProvider";
import { Spinner } from "../ui/Empty";

export type ChatTopic = "deposit" | "withdraw" | "low-balance" | "general";

const TOPIC_PREFILL: Record<ChatTopic, string> = {
  deposit: "Hi, I would like to deposit funds into my account.",
  withdraw: "Hi, I would like to withdraw funds from my account.",
  "low-balance": "Hi, my balance is low and I would like to deposit funds.",
  general: "",
};

const TOPIC_SUBTITLE: Record<ChatTopic, string> = {
  deposit: "Deposit request · Live support",
  withdraw: "Withdraw request · Live support",
  "low-balance": "Low balance · Deposit support",
  general: "Live support desk",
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
  const toast = useToast();
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [messages, setMessages] = useState<SupportMessage[] | null>(null);
  const [draft, setDraft] = useState(draftSeed);
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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
      const r = await api<{ thread: SupportThread | null; messages: SupportMessage[] }>("/support/thread");
      setThread(r.thread);
      setMessages(r.messages);
      if ((r.thread?.unreadByUser ?? 0) > 0) void markRead();
    } catch (err) {
      toast({ tone: "error", title: "Could not load support chat", body: errorMessage(err) });
      setMessages([]);
    }
  }, [markRead, toast]);

  useEffect(() => {
    void load();
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [load, onClose]);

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
        if (incoming.senderRole === "ADMIN") void markRead();
      }
    });
  }, [live, markRead]);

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

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0A1128]/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Deposit & Withdraw Support Chat"
        className="flex h-[84dvh] max-h-[680px] w-full flex-col overflow-hidden rounded-t-[24px] border border-line bg-panel shadow-[var(--shadow)] sm:h-[600px] sm:w-[460px] sm:rounded-[22px]"
      >
        {/* Header */}
        <div
          className="flex items-start justify-between border-b border-white/12 px-5 py-4 text-white"
          style={{ background: "radial-gradient(circle at top right, #313660 0%, #0A1128 75%)" }}
        >
          <div>
            <h2 className="text-[16px] font-bold text-white">Deposit &amp; Withdraw Support</h2>
            <p className="mt-0.5 text-xs text-white/75">{TOPIC_SUBTITLE[topic]}</p>
          </div>
          <div className="flex items-center gap-2">
            {thread?.status === "RESOLVED" && (
              <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                Resolved
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close support chat"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-sm text-white transition hover:bg-white/20"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Quick Topic Pills */}
        <div className="flex items-center gap-2 border-b border-line bg-panel px-4 py-2.5">
          <button
            type="button"
            onClick={() => setDraft(TOPIC_PREFILL.deposit)}
            className="rounded-full border border-sky-border bg-sky-soft px-3 py-1 text-[11px] font-semibold text-brand-2 transition hover:brightness-95"
          >
            Deposit Request
          </button>
          <button
            type="button"
            onClick={() => setDraft(TOPIC_PREFILL.withdraw)}
            className="rounded-full bg-pill-idle px-3 py-1 text-[11px] font-semibold text-pill-idle-text transition hover:text-text"
          >
            Withdraw Request
          </button>
        </div>

        {/* Messages */}
        <div ref={listRef} className="scroll-thin flex-1 space-y-3 overflow-y-auto bg-bg p-4">
          {messages === null ? (
            <Spinner label="Loading conversation" />
          ) : messages.length === 0 ? (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center">
              <p className="text-[14px] font-semibold text-text">How can we help with your funds?</p>
              <p className="mt-1 max-w-xs text-xs text-muted">
                Send your deposit or withdrawal request below. Support is notified immediately and replies appear live right here.
              </p>
            </div>
          ) : (
            messages.map((m) => {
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
            placeholder="Enter deposit / withdraw details…"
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
      </div>
    </div>
  );
}
