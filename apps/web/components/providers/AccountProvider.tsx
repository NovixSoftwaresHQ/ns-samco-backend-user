"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { fetchTerminalBootstrap } from "@/lib/bootstrap";
import { fmtDuration } from "@/lib/format";
import type { BankAccount, Funds, Holding, Notification, Order, Position, SupportThread, TimedTrade, Watchlist, WithdrawRequest } from "@/lib/types";
import { useLive } from "./LiveProvider";
import { useToast } from "./ToastProvider";
import { wasJustSubmitted } from "@/lib/order-toasts";

interface AccountValue {
  funds: Funds | null;
  positions: Position[];
  holdings: Holding[];
  orders: Order[];
  timedTrades: TimedTrade[];
  watchlists: Watchlist[];
  unread: number;
  unreadChat: number;
  bankAccount: BankAccount | null;
  withdrawRequests: WithdrawRequest[];
  notifications: Notification[];
  loaded: boolean;
  refresh: (what?: ("funds" | "positions" | "holdings" | "orders" | "timed" | "watchlists" | "notifications" | "chat" | "bank" | "withdraws")[]) => Promise<void>;
  setWatchlists: (w: Watchlist[]) => void;
  setBankAccount: (b: BankAccount | null) => void;
  setWithdrawRequests: (w: WithdrawRequest[]) => void;
  clearUnreadChat: () => void;
}

const AccountContext = createContext<AccountValue | null>(null);

export function useAccount(): AccountValue {
  const v = useContext(AccountContext);
  if (!v) throw new Error("useAccount outside AccountProvider");
  return v;
}

const STATUS_TITLE: Record<string, string> = {
  COMPLETE: "Order executed",
  REJECTED: "Order rejected",
  CANCELLED: "Order cancelled",
};

/**
 * The signed-in trader's account state. REST is the source of truth; socket
 * events only tell us *what* to re-fetch (and are de-duplicated by version).
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  const live = useLive();
  const toast = useToast();
  const [funds, setFunds] = useState<Funds | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [timedTrades, setTimedTrades] = useState<TimedTrade[]>([]);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [unreadChat, setUnreadChat] = useState(0);
  const [bankAccount, setBankAccount] = useState<BankAccount | null>(null);
  const [withdrawRequests, setWithdrawRequests] = useState<WithdrawRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const pending = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback<AccountValue["refresh"]>(async (what) => {
    const all = what ?? ["funds", "positions", "holdings", "orders", "timed", "watchlists", "notifications", "chat", "bank", "withdraws"];
    await Promise.all(
      all.map(async (k) => {
        try {
          if (k === "funds") {
            const r = await api<{ funds: Funds }>("/funds");
            // Ignore a response that was computed before the one we already show.
            setFunds((prev) => (prev && prev.asOf > r.funds.asOf ? prev : r.funds));
          } else if (k === "positions") setPositions((await api<{ items: Position[] }>("/positions")).items);
          else if (k === "holdings") setHoldings((await api<{ items: Holding[] }>("/holdings")).items);
          else if (k === "orders") setOrders((await api<{ items: Order[] }>("/orders?scope=today&limit=200")).items);
          else if (k === "timed") setTimedTrades((await api<{ items: TimedTrade[] }>("/timed-trades?limit=50")).items);
          else if (k === "watchlists") setWatchlists((await api<{ items: Watchlist[] }>("/watchlists")).items);
          else if (k === "notifications") {
            const r = await api<{ items: Notification[]; unread: number }>("/notifications?limit=30");
            setNotifications(r.items);
            setUnread(r.unread);
          } else if (k === "chat") {
            const r = await api<{ thread: SupportThread | null }>("/support/thread");
            setUnreadChat(r.thread?.unreadByUser ?? 0);
          } else if (k === "bank") {
            const r = await api<{ bankAccount: BankAccount | null }>("/bank-account");
            setBankAccount(r.bankAccount);
          } else if (k === "withdraws") {
            const r = await api<{ items: WithdrawRequest[] }>("/withdraw-requests");
            setWithdrawRequests(r.items);
          }
        } catch {
          /* keep the last good state; the connection banner explains outages */
        }
      }),
    );
  }, []);

  const schedule = useCallback(
    (keys: string[]) => {
      keys.forEach((k) => pending.current.add(k));
      if (timer.current) return;
      timer.current = setTimeout(() => {
        const list = [...pending.current] as Parameters<AccountValue["refresh"]>[0];
        pending.current.clear();
        timer.current = null;
        void refresh(list);
      }, 150);
    },
    [refresh],
  );

  useEffect(() => {
    fetchTerminalBootstrap()
      .then((b) => {
        const a = b.account;
        setFunds(a.funds);
        setPositions(a.positions);
        setHoldings(a.holdings);
        setOrders(a.orders);
        setTimedTrades(a.timedTrades);
        setWatchlists(a.watchlists);
        setNotifications(a.notifications);
        setUnread(a.unread);
        setUnreadChat(a.unreadChat);
        setBankAccount(a.bankAccount);
        setWithdrawRequests(a.withdrawRequests ?? []);
      })
      .catch(() => void refresh())
      .finally(() => setLoaded(true));
  }, [refresh]);

  // Re-sync everything after a socket reconnect (events may have been missed).
  useEffect(() => {
    if (live.syncEpoch > 0) void refresh();
  }, [live.syncEpoch, refresh]);

  const hasActiveTimers = useMemo(() => timedTrades.some((t) => t.status === "ACTIVE"), [timedTrades]);

  useEffect(() => {
    if (!hasActiveTimers) return;
    const id = setInterval(() => {
      void refresh(["timed", "funds"]);
    }, 2000);
    return () => clearInterval(id);
  }, [hasActiveTimers, refresh]);

  useEffect(() => {
    const offs = [
      live.on("order.updated", (o: Order) => {
        setOrders((list) => {
          const idx = list.findIndex((x) => x.id === o.id);
          if (idx === -1) return [o, ...list];
          if (list[idx]!.version > o.version) return list; // stale/out-of-order event
          const copy = list.slice();
          copy[idx] = o;
          return copy;
        });
        schedule(["funds"]);
      }),
      live.on("timed.updated", (t: TimedTrade) => {
        let wasActive = false;
        setTimedTrades((list) => {
          const idx = list.findIndex((x) => x.id === t.id);
          if (idx === -1) return [t, ...list];
          wasActive = list[idx]!.status === "ACTIVE";
          const copy = list.slice();
          copy[idx] = t;
          return copy;
        });
        if (wasActive && (t.status === "WON" || t.status === "LOST")) {
          const sym = t.symbol ?? "Trade";
          const absPnl = Math.abs(Number(t.pnl)).toFixed(2);
          toast({
            tone: t.status === "WON" ? "success" : "error",
            title: t.status === "WON" ? `${sym} Timer Won (+₹${absPnl})` : `${sym} Timer Settled (-₹${absPnl})`,
            body: `${t.side === "BUY" ? "Buy · Up" : "Sell · Down"} (${fmtDuration(t.durationSec)}) · Exit ₹${t.exitPrice ?? t.entryPrice}`,
          });
        }
        schedule(["funds"]);
      }),
      live.on("positions.changed", () => schedule(["positions", "holdings", "funds"])),
      live.on("funds.changed", () => schedule(["funds", "timed"])),
      live.on("watchlists.changed", () => schedule(["watchlists"])),
      live.on("notification.created", (n: Notification) => {
        setNotifications((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list].slice(0, 30)));
        setUnread((u) => u + 1);
        if (
          n.kind === "ALERT_TRIGGERED" ||
          n.kind === "ORDER_TRIGGERED" ||
          n.kind === "SUPPORT_REPLY" ||
          n.kind === "GTT_TRIGGERED" ||
          n.kind === "PNL_GUARD_SQUAREOFF" ||
          n.kind === "STRATEGY_EXECUTED"
        ) {
          toast({ tone: "info", title: n.title, body: n.body });
        } else if ((n.kind === "ORDER_EXECUTED" || n.kind === "ORDER_REJECTED") && !wasJustSubmitted(n.body)) {
          toast({ tone: n.kind === "ORDER_REJECTED" ? "error" : "success", title: STATUS_TITLE[n.kind === "ORDER_EXECUTED" ? "COMPLETE" : "REJECTED"]!, body: n.body });
        }
      }),
      live.on("chat.message", (payload: { thread?: SupportThread }) => {
        if (payload?.thread) setUnreadChat(payload.thread.unreadByUser);
      }),
      live.on("bank.updated", (b: BankAccount) => {
        setBankAccount(b);
        if (b.status === "VERIFIED") {
          toast({
            tone: "success",
            title: "Bank account verified",
            body: `${b.bankName} (${b.ifscCode}) is verified and can now be used for withdrawals.`,
          });
        } else if (b.status === "REJECTED") {
          toast({
            tone: "error",
            title: "Bank verification rejected",
            body: b.reviewNote ?? "Please check your bank details and submit again.",
          });
        }
      }),
      live.on("withdraw.updated", (w: WithdrawRequest) => {
        setWithdrawRequests((list) => [w, ...list.filter((x) => x.id !== w.id)].slice(0, 30));
        if (w.status === "PROCESSED") {
          toast({
            tone: "success",
            title: `Withdrawal ₹${Number(w.amount).toLocaleString("en-IN")} processed`,
            body: `Deducted from your wallet for ${w.bankName}.`,
          });
          schedule(["funds"]);
        } else if (w.status === "REJECTED") {
          toast({
            tone: "error",
            title: `Withdrawal ₹${Number(w.amount).toLocaleString("en-IN")} declined`,
            body: w.note ?? "Check your withdrawal details.",
          });
        }
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [live, schedule, toast]);

  const clearUnreadChat = useCallback(() => setUnreadChat(0), []);

  const value = useMemo<AccountValue>(
    () => ({ funds, positions, holdings, orders, timedTrades, watchlists, unread, unreadChat, bankAccount, withdrawRequests, notifications, loaded, refresh, setWatchlists, setBankAccount, setWithdrawRequests, clearUnreadChat }),
    [funds, positions, holdings, orders, timedTrades, watchlists, unread, unreadChat, bankAccount, withdrawRequests, notifications, loaded, refresh, clearUnreadChat],
  );
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useMarkNotificationsRead() {
  const { refresh } = useAccount();
  return useCallback(async () => {
    await api("/notifications/read-all", { method: "POST", body: {} });
    await refresh(["notifications"]);
  }, [refresh]);
}
