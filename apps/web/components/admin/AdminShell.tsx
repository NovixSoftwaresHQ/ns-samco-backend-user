"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import type { Notification } from "@/lib/types";
import { LiveProvider, useLive } from "../providers/LiveProvider";
import { SessionProvider, useSession } from "../providers/SessionProvider";
import { ToastProvider, useToast } from "../providers/ToastProvider";
import { ConnectionPill, ThemeToggle } from "../terminal/Header";
import { IconAlert, IconBell, IconChart, IconChat, IconGrid, IconList, IconLogout, IconOrders, IconUser } from "../ui/Icons";
import { Logo } from "../ui/Logo";

const NAV = [
  { href: "/admin", label: "Overview", Icon: IconGrid, exact: true },
  { href: "/admin/chat", label: "Live chats", Icon: IconChat },
  { href: "/admin/users", label: "Users", Icon: IconUser },
  { href: "/admin/orders", label: "Order monitor", Icon: IconOrders },
  { href: "/admin/instruments", label: "Instruments", Icon: IconChart },
  { href: "/admin/settings", label: "Market & settings", Icon: IconAlert },
  { href: "/admin/audit", label: "Audit log", Icon: IconList },
];

function AdminNotificationsMenu() {
  const live = useLive();
  const toast = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ items: Notification[]; unread: number }>("/notifications?limit=30");
      setItems(r.items);
      setUnread(r.unread);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (live.syncEpoch > 0) void load();
  }, [live.syncEpoch, load]);

  useEffect(() => {
    return live.on("notification.created", (n: Notification) => {
      setItems((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list].slice(0, 30)));
      setUnread((u) => u + 1);
      toast({ tone: "info", title: n.title, body: n.body });
    });
  }, [live, toast]);

  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  async function markAllRead() {
    await api("/notifications/read-all", { method: "POST", body: {} });
    setItems((list) => list.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
    setUnread(0);
  }

  async function openNotification(n: Notification) {
    setOpen(false);
    if (!n.readAt) {
      void api(`/notifications/${n.id}/read`, { method: "POST", body: {} }).catch(() => undefined);
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      setUnread((u) => Math.max(0, u - 1));
    }
    if (n.linkPath) router.push(n.linkPath);
  }

  return (
    <div ref={ref} className="relative">
      <button
        className="relative rounded-full p-2 text-muted transition hover:bg-hover hover:text-text"
        aria-label={`Admin notifications${unread ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <IconBell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="num absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-sell px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[60] bg-black/20 sm:hidden" onClick={() => setOpen(false)} aria-hidden />
          <div className="fixed inset-x-3 top-15 z-[70] overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel shadow-[var(--shadow)] sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-[370px]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="text-[14px] font-semibold">Notifications</span>
            {unread > 0 && (
              <button className="text-xs font-semibold text-brand-2 hover:underline" onClick={() => void markAllRead()}>
                Mark all read
              </button>
            )}
          </div>
          <ul className="scroll-thin max-h-96 overflow-y-auto">
            {items.length === 0 && <li className="px-4 py-8 text-center text-muted">No support notifications yet.</li>}
            {items.map((n) => (
              <li key={n.id}>
                <button
                  className={`block w-full border-b border-line px-4 py-2.5 text-left transition hover:bg-hover ${n.readAt ? "" : "bg-buy-soft/50"}`}
                  onClick={() => void openNotification(n)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-text">{n.title}</span>
                    <span className="num shrink-0 text-[11px] text-faint">{fmtDateTime(n.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">{n.body}</p>
                </button>
              </li>
            ))}
          </ul>
          </div>
        </>
      )}
    </div>
  );
}

function Sidebar({ unreadChats, onNavigate }: { unreadChats: number; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user, logout } = useSession();
  return (
    <div className="flex h-full flex-col">
      <nav className="flex-1 space-y-0.5 p-3" aria-label="Admin">
        {NAV.map(({ href, label, Icon, exact }) => {
          const active = exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");
          const badge = href === "/admin/chat" && unreadChats > 0 ? unreadChats : 0;
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 font-medium ${active ? "bg-buy-soft text-brand-2" : "text-muted hover:bg-hover hover:text-text"}`}
            >
              <span className="flex items-center gap-3">
                <Icon className="h-[18px] w-[18px]" />
                {label}
              </span>
              {badge > 0 && (
                <span className="num rounded-full bg-sell px-2 py-0.5 text-[10px] font-bold text-white">
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-line p-3">
        <p className="truncate px-3 text-[13px] font-semibold">{user.displayName}</p>
        <p className="truncate px-3 text-xs text-muted">{user.email}</p>
        <button className="mt-2 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-down hover:bg-hover" onClick={() => void logout()}>
          <IconLogout /> Log out
        </button>
      </div>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const live = useLive();
  const [unreadChats, setUnreadChats] = useState(0);

  const loadUnreadChats = useCallback(async () => {
    try {
      const r = await api<{ totalUnread: number }>("/admin/chats");
      setUnreadChats(r.totalUnread ?? 0);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void loadUnreadChats();
  }, [loadUnreadChats]);

  useEffect(() => {
    if (live.syncEpoch > 0) void loadUnreadChats();
  }, [live.syncEpoch, loadUnreadChats]);

  useEffect(() => {
    return live.on("admin.chat", () => void loadUnreadChats());
  }, [live, loadUnreadChats]);

  return (
    <div className="flex h-dvh flex-col">
      <header className="relative z-40 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
        <button className="rounded-md p-2 text-muted hover:bg-hover lg:hidden" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <Link href="/admin" aria-label="Admin overview">
          <Logo />
        </Link>
        <span className="rounded bg-brand px-2 py-0.5 text-[11px] font-bold tracking-wide text-panel uppercase">Admin console</span>
        <div className="ml-auto flex items-center gap-1.5">
          <ConnectionPill />
          <ThemeToggle />
          <AdminNotificationsMenu />
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 border-r border-line bg-panel lg:block">
          <Sidebar unreadChats={unreadChats} />
        </aside>
        {open && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Admin menu">
            <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-64 bg-panel shadow-[var(--shadow)]">
              <Sidebar unreadChats={unreadChats} onNavigate={() => setOpen(false)} />
            </aside>
          </div>
        )}
        <main id="main" className="scroll-thin min-w-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <SessionProvider role="ADMIN">
        <LiveProvider>
          <Frame>{children}</Frame>
        </LiveProvider>
      </SessionProvider>
    </ToastProvider>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-muted">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}
