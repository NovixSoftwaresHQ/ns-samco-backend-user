"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { AccountProvider } from "../providers/AccountProvider";
import { LiveProvider, useLive } from "../providers/LiveProvider";
import { SessionProvider } from "../providers/SessionProvider";
import { ToastProvider } from "../providers/ToastProvider";
import { IconBriefcase, IconGrid, IconList, IconOrders, IconUser, IconWallet } from "../ui/Icons";
import { LogoMark } from "../ui/Logo";
import { Header, NAV } from "./Header";
import { OrderWindowProvider } from "./OrderWindow";
import { SupportChatProvider } from "./SupportChatModal";
import { Watchlist } from "./Watchlist";

const MOBILE_NAV = [
  { href: "/dashboard", label: "Dashboard", Icon: IconGrid },
  { href: "/watchlist", label: "Watchlist", Icon: IconList },
  { href: "/orders", label: "Orders", Icon: IconOrders },
  { href: "/positions", label: "Positions", Icon: IconBriefcase },
  { href: "/funds", label: "Funds", Icon: IconWallet },
];

function OfflineBanner() {
  const live = useLive();
  if (live.connection === "live") return null;
  return (
    <div role="status" className="border-b border-white/10 bg-navy-light px-4 py-1.5 text-center text-xs font-medium text-white/90">
      {live.connection === "connecting" ? "Connecting to live prices…" : "Connection lost — prices shown may be stale. Reconnecting automatically…"}
    </div>
  );
}

function DesktopSidebar() {
  const pathname = usePathname();
  const profileActive = pathname === "/profile";
  return (
    <aside className="hidden w-[72px] shrink-0 flex-col items-center justify-between border-r border-white/10 bg-navy py-3 text-white lg:flex" aria-label="Sidebar navigation">
      <div className="flex w-full flex-col items-center gap-4">
        <Link href="/dashboard" aria-label="Samco dashboard" className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.06] ring-1 ring-white/10 transition hover:bg-white/10">
          <LogoMark size={34} />
        </Link>
        <nav className="flex w-full flex-col items-center gap-1.5 px-1.5" aria-label="Primary">
          {NAV.map(({ href, label, Icon }) => {
            const active = pathname === href || pathname.startsWith(href + "/");
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex w-full flex-col items-center gap-1 rounded-2xl px-1 py-2 text-[10px] font-medium transition ${
                  active ? "bg-navy-light text-white ring-1 ring-white/15" : "text-white/60 hover:bg-white/8 hover:text-white"
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span className="truncate">{label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
      <Link
        href="/profile"
        aria-current={profileActive ? "page" : undefined}
        className={`flex w-[58px] flex-col items-center gap-1 rounded-2xl px-1 py-2 text-[10px] font-medium transition ${
          profileActive ? "bg-navy-light text-white ring-1 ring-white/15" : "text-white/60 hover:bg-white/8 hover:text-white"
        }`}
      >
        <IconUser className="h-[18px] w-[18px]" />
        <span>Settings</span>
      </Link>
    </aside>
  );
}

function MobileNav() {
  const pathname = usePathname();
  return (
    <nav className="grid shrink-0 grid-cols-5 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
      {MOBILE_NAV.map(({ href, label, Icon }) => {
        const active = pathname === href || pathname.startsWith(href + "/");
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold transition ${
              active ? "text-brand-2" : "text-muted"
            }`}
          >
            {active && <span aria-hidden className="absolute top-0 h-0.5 w-8 rounded-full bg-brand-2" />}
            <Icon className="h-5 w-5" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function KeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "/") {
        const el = document.getElementById("instrument-search") as HTMLInputElement | null;
        if (el) {
          e.preventDefault();
          el.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

export function TerminalShell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <SessionProvider role="USER">
        <LiveProvider useBootstrap>
          <AccountProvider>
            <SupportChatProvider>
              <OrderWindowProvider>
                <KeyboardShortcuts />
                <div className="flex h-dvh w-full max-w-full flex-col overflow-x-hidden bg-bg">
                  <div className="flex min-h-0 min-w-0 flex-1">
                    <DesktopSidebar />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <Header />
                      <OfflineBanner />
                      <div className="flex min-h-0 min-w-0 flex-1">
                        <main id="main" className="scroll-thin min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-bg">
                          {children}
                        </main>
                        <div className="relative hidden w-[348px] shrink-0 flex-col bg-bg pt-3 pr-4 pb-4 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-12 before:bg-navy lg:flex xl:w-[368px]">
                          <Watchlist className="relative z-10 min-h-0 flex-1 rounded-[var(--radius-card)] border border-line shadow-[var(--shadow-card)]" />
                        </div>
                      </div>
                    </div>
                  </div>
                  <MobileNav />
                </div>
              </OrderWindowProvider>
            </SupportChatProvider>
          </AccountProvider>
        </LiveProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
