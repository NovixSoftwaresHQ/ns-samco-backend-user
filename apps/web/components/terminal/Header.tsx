"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmt, fmtDateTime } from "@/lib/format";
import { quotesStore, useQuote } from "@/lib/quotes-store";
import type { Instrument } from "@/lib/types";
import { useAccount, useMarkNotificationsRead } from "../providers/AccountProvider";
import { useLive } from "../providers/LiveProvider";
import { useSession } from "../providers/SessionProvider";
import { Change } from "../ui/Change";
import { IconAlert, IconBell, IconBriefcase, IconChart, IconGrid, IconLogout, IconMoon, IconOrders, IconSearch, IconSun, IconUser, IconWallet } from "../ui/Icons";
import { Logo } from "../ui/Logo";
import { Sparkline } from "../ui/Sparkline";
import { useTheme } from "../ui/useTheme";
import { useOrderWindow } from "./OrderWindow";
import { useSupportChat } from "./SupportChatModal";

export const NAV = [
  { href: "/dashboard", label: "Trade", Icon: IconGrid },
  { href: "/orders", label: "My Trades", Icon: IconOrders },
  { href: "/positions", label: "Positions", Icon: IconBriefcase },
  { href: "/holdings", label: "Holdings", Icon: IconChart },
  { href: "/funds", label: "Wallet", Icon: IconWallet },
  { href: "/alerts", label: "Alerts", Icon: IconAlert },
];

function IndexTicker({ symbol, label }: { symbol: string; label: string }) {
  const live = useLive();
  const inst = live.bySymbol.get(symbol);
  const q = useQuote(inst?.id);
  if (!inst) return null;
  const dir = Number(q?.change ?? 0);
  const sparkDir = dir > 0 ? "up" : dir < 0 ? "down" : "flat";
  return (
    <Link
      href={`/chart/${encodeURIComponent(symbol)}`}
      className="flex shrink-0 items-center gap-2.5 rounded-xl border border-white/10 bg-navy-light/70 px-3 py-1.5 transition hover:border-white/25 hover:bg-navy-light"
    >
      <div>
        <span className="block text-[10px] font-semibold tracking-wide whitespace-nowrap text-white/65 uppercase">{label}</span>
        <span className="num flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="text-[12px] font-bold text-white">{fmt(q?.ltp, 2)}</span>
          <Change value={q?.change} pct={q?.changePct} decimals={2} className="text-[10px] font-medium" />
        </span>
      </div>
      <Sparkline points={quotesStore.history(inst.id)} direction={sparkDir} width={40} height={18} filled={false} className="hidden xl:block" />
    </Link>
  );
}

function HeaderSearch() {
  const live = useLive();
  const router = useRouter();
  const openOrder = useOrderWindow();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const term = q.trim().toUpperCase();
    if (!term) return [];
    return live.instruments
      .filter((i) => i.symbol.toUpperCase().includes(term) || i.name.toUpperCase().includes(term) || i.exchange.includes(term))
      .slice(0, 8);
  }, [q, live.instruments]);

  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function go(inst: Instrument) {
    setOpen(false);
    setQ("");
    router.push(`/chart/${encodeURIComponent(inst.symbol)}`);
  }

  return (
    <div ref={ref} className="relative w-full md:w-64 xl:w-80">
      <label className="flex items-center gap-2 rounded-full border border-white/12 bg-navy-light/90 px-3.5 py-1.5 text-white transition focus-within:border-white/35">
        <IconSearch className="h-3.5 w-3.5 shrink-0 text-white/60" />
        <span className="sr-only">Quick search ticker or stock name</span>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && results[active]) {
              go(results[active]);
            } else if (e.key === "Escape") setOpen(false);
          }}
          placeholder="Search ticker, stock name"
          className="w-full bg-transparent text-xs text-white outline-none placeholder:text-white/50"
        />
      </label>
      {open && results.length > 0 && (
        <ul className="scroll-thin absolute right-0 left-0 z-[70] mt-1.5 max-h-72 overflow-y-auto rounded-[var(--radius-card)] border border-line bg-panel p-1 text-text shadow-[var(--shadow)]">
          {results.map((r, i) => (
            <li
              key={r.id}
              className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 ${i === active ? "bg-hover" : ""}`}
              onMouseEnter={() => setActive(i)}
            >
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => go(r)}>
                <div className="text-xs font-semibold text-text">
                  {r.symbol} <span className="text-[10px] font-normal text-muted">{r.exchange}</span>
                </div>
                <div className="truncate text-[11px] text-muted">{r.name}</div>
              </button>
              {r.tradable && (
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    className="rounded-full bg-cta-buy px-2 py-0.5 text-[10px] font-semibold text-white"
                    onClick={() => {
                      setOpen(false);
                      openOrder({ instrumentId: r.id, side: "BUY" });
                    }}
                  >
                    B
                  </button>
                  <button
                    type="button"
                    className="rounded-full bg-sell px-2 py-0.5 text-[10px] font-semibold text-white"
                    onClick={() => {
                      setOpen(false);
                      openOrder({ instrumentId: r.id, side: "SELL" });
                    }}
                  >
                    S
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ConnectionPill({ darkHeader = false }: { darkHeader?: boolean }) {
  const live = useLive();
  const closed = live.platform?.marketStatus === "CLOSED";
  if (live.connection !== "live") {
    return (
      <span
        className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${darkHeader ? "border border-white/15 bg-navy-light text-white/85" : "bg-sky-soft text-brand-2"
          }`}
        role="status"
      >
        <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
        {live.connection === "connecting" ? "Connecting…" : "Reconnecting…"}
      </span>
    );
  }
  return (
    <span
      className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${darkHeader
          ? closed
            ? "border border-white/12 bg-navy-light text-white/70"
            : "border border-emerald-400/25 bg-emerald-500/15 text-emerald-300"
          : closed
            ? "bg-panel-2 text-muted"
            : "bg-buy-soft text-brand-2"
        }`}
      title="Connected to the simulated market feed"
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${closed ? "bg-faint" : "bg-up"}`} />
      {closed ? "Market closed" : <>Live <span className="hidden 2xl:inline">· simulated</span></>}
    </span>
  );
}

function NotificationsMenu() {
  const account = useAccount();
  const markRead = useMarkNotificationsRead();
  const { openChat } = useSupportChat();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button
        className="relative rounded-full p-2 text-white/75 transition hover:bg-navy-light hover:text-white"
        aria-label={`Notifications${account.unread ? `, ${account.unread} unread` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <IconBell className="h-[18px] w-[18px]" />
        {account.unread > 0 && (
          <span className="num absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-sell px-1 text-[10px] font-bold text-white">{account.unread > 9 ? "9+" : account.unread}</span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[60] bg-black/20 sm:hidden" onClick={() => setOpen(false)} aria-hidden />
          <div className="fixed inset-x-3 top-14 z-[70] overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel text-text shadow-[var(--shadow)] sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-[360px]">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="text-[14px] font-semibold">Notifications</span>
              {account.unread > 0 && (
                <button className="text-xs font-medium text-brand-2 hover:underline" onClick={() => void markRead()}>
                  Mark all read
                </button>
              )}
            </div>
            <ul className="scroll-thin max-h-[70dvh] overflow-y-auto sm:max-h-96">
              {account.notifications.length === 0 && <li className="px-4 py-8 text-center text-muted">You’re all caught up.</li>}
              {account.notifications.map((n) => (
                <li key={n.id}>
                  <button
                    className={`block w-full border-b border-line px-4 py-2.5 text-left transition hover:bg-hover ${n.readAt ? "" : "bg-buy-soft/50"}`}
                    onClick={() => {
                      setOpen(false);
                      if (n.kind === "SUPPORT_REPLY" || n.linkPath === "/chat") openChat("general");
                      else if (n.linkPath) router.push(n.linkPath);
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-text">{n.title.replace(/virtual\s*/gi, "")}</span>
                      <span className="num shrink-0 text-[11px] text-faint">{fmtDateTime(n.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">{n.body.replace(/virtual\s*/gi, "")}</p>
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

function UserMenu() {
  const { user, logout } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button
        className="flex items-center gap-2 rounded-full border border-white/12 bg-navy-light py-1 pr-3 pl-1 text-left text-white transition hover:border-white/25"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0284C7] text-[11px] font-bold text-white">
          {user.displayName.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden leading-tight sm:block">
          <span className="block max-w-[120px] truncate text-[11px] font-semibold text-white">{user.displayName}</span>
          <span className="num block text-[10px] text-white/60">{user.clientCode}</span>
        </span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[60] bg-black/20 sm:hidden" onClick={() => setOpen(false)} aria-hidden />
          <div role="menu" className="fixed top-14 right-3 z-[70] w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel py-1 text-text shadow-[var(--shadow)] sm:absolute sm:top-auto sm:right-0 sm:mt-2 sm:w-60">
            <div className="border-b border-line px-4 py-3">
              <p className="font-semibold text-text">{user.displayName}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
              <p className="num mt-1 text-[11px] text-faint">Client ID {user.clientCode} · Account</p>
            </div>
            <Link role="menuitem" href="/profile" className="flex items-center gap-2 px-4 py-2.5 text-[13px] hover:bg-hover" onClick={() => setOpen(false)}>
              <IconUser /> Profile & settings
            </Link>
            <button role="menuitem" className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] text-down hover:bg-hover" onClick={() => void logout()}>
              <IconLogout /> Log out
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function ThemeToggle({ darkHeader = false }: { darkHeader?: boolean }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      className={`rounded-full p-2 transition ${darkHeader ? "text-white/75 hover:bg-navy-light hover:text-white" : "text-muted hover:bg-hover hover:text-text"}`}
      onClick={toggle}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
    >
      {theme === "dark" ? <IconSun className="h-[18px] w-[18px]" /> : <IconMoon className="h-[18px] w-[18px]" />}
    </button>
  );
}

export function Header() {
  const pathname = usePathname();
  const { openChat } = useSupportChat();
  return (
    <header className="relative z-40 w-full max-w-full shrink-0 border-b border-white/10 bg-navy text-white">
      {/* Row 1: Top navigation pills & account actions (375px mobile safe) */}
      <div className="flex h-12 min-w-0 items-center justify-between gap-1.5 px-2.5 sm:px-3 lg:h-13 lg:gap-3 lg:px-5">
        <Link href="/dashboard" className="mr-1 flex shrink-0 items-center lg:hidden" aria-label="Samco dashboard">
          <Logo />
        </Link>
        <Link href="/dashboard" className="mr-3 hidden shrink-0 items-center lg:flex" aria-label="Samco">
          <Logo />
        </Link>
        <nav className="hidden shrink-0 items-center gap-1.5 lg:flex" aria-label="Main">
          {NAV.map((n) => {
            const active = pathname === n.href || pathname.startsWith(n.href + "/");
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold whitespace-nowrap transition ${active ? "bg-white text-[#0A1128] shadow-xs" : "text-white/75 hover:bg-navy-light hover:text-white"
                  }`}
              >
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={() => openChat("deposit")}
            className="rounded-full bg-up px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-white shadow-xs transition hover:brightness-110 sm:px-3 sm:py-1.5"
          >
            + Deposit
          </button>
          <button
            type="button"
            onClick={() => openChat("withdraw")}
            className="rounded-full border border-white/25 bg-navy-light px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-white transition hover:bg-white/15 sm:px-3 sm:py-1.5"
          >
            Withdraw
          </button>
          <span className="hidden sm:block">
            <ConnectionPill darkHeader />
          </span>
          <span className="hidden sm:block">
            <ThemeToggle darkHeader />
          </span>
          <NotificationsMenu />
          <UserMenu />
        </div>
      </div>

      {/* Row 2: Top Market Strip (Gold, US Dollars, Nifty 50) + Search (scrollable on mobile) */}
      <div className="flex flex-col gap-2 border-t border-white/8 px-2.5 py-2 sm:px-3 md:flex-row md:items-center md:justify-between md:gap-3 lg:px-5">
        <div className="scroll-thin flex min-w-0 items-center gap-2 overflow-x-auto pb-0.5 md:pb-0">
          <IndexTicker symbol="GOLD" label="Gold" />
          <IndexTicker symbol="USDINR" label="US Dollars (USD)" />
          <IndexTicker symbol="NIFTY 50" label="Nifty 50" />
        </div>
        <HeaderSearch />
      </div>
    </header>
  );
}
